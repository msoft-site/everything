/**
 * Bank accounts and trust: account balances, trust held per matter, account
 * ledgers with running balances, and a three-way reconciliation check.
 */
import '../styles/billing.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, card, pill, emptyState, dataTable, select, textInput, searchBox, moneyInput, field, stat } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { openDialog } from '../ui/dialog.js';
import { openMenu } from '../ui/menu.js';
import { matterLink, contactLink, moneyCell, matterPicker, rememberSort, saveSort } from './common.js';
import { openAccountDialog, openTrustDialog, deleteTransaction } from './money-dialogs.js';
import { accountBalance, ledger, matterAccountBalance } from '../core/finance.js';
import { reconcileTrust, shiftRange } from '../core/billing-ops.js';
import { formatMoney } from '../core/money.js';
import { formatDate, namedRange, RANGE_OPTIONS } from '../core/dates.js';
import { matches, matterLabel, contactName, formatAddress } from '../core/format.js';
import { downloadCsv } from '../core/csv.js';

export function render(ctx) {
  return ctx.params.id ? accountDetail(ctx) : overview(ctx);
}

// ---- Overview --------------------------------------------------------------------------

function overview(ctx) {
  const store = app.store;
  const accountsNode = h('div');
  const statsNode = h('div');
  const trustNode = h('div');
  let q = '';
  let onlyLow = false;

  function draw() {
    const accounts = store.all('accounts');
    const tx = store.all('transactions');
    let trustTotal = 0;
    let opTotal = 0;
    for (const a of accounts) {
      const bal = accountBalance(a, tx);
      if (a.type === 'trust') trustTotal += bal;
      else opTotal += bal;
    }
    const held = trustRows();
    const low = held.filter((r) => r.low).length;
    statsNode.replaceChildren(
      h(
        'div.stats',
        stat({ label: '托管账户余额', value: formatMoney(trustTotal), icon: 'vault' }),
        stat({ label: '运营资金余额', value: formatMoney(opTotal), icon: 'landmark' }),
        stat({ label: '有托管资金的案件', value: String(held.filter((r) => r.balance > 0).length) }),
        stat({ label: '低于托管最低限额', value: String(low), tone: low ? 'warning' : null, onClick: low ? () => ((onlyLow = true), drawTrust()) : null }),
      ),
    );
    accountsNode.replaceChildren(
      accounts.length
        ? h(
            'div.acct-grid',
            [...accounts]
              .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'trust' ? -1 : 1))
              .map((a) =>
                h(
                  'article.card.acct-card',
                  h(
                    'div.acct-card-head',
                    h('span.acct-icon', { 'data-type': a.type }, icon(a.type === 'trust' ? 'vault' : 'landmark', 18)),
                    h(
                      'div.grow',
                      h('h2.acct-name', h('a', { href: `#/accounts/${a.id}` }, a.name)),
                      h('div.subtle.small', [a.institution, a.last4 ? `尾号 ${a.last4}` : ''].filter(Boolean).join(' · ') || '暂无开户行信息'),
                    ),
                    h('button.icon-btn.sm', { type: 'button', 'aria-label': `编辑${a.name}`, title: '编辑账户', onClick: () => openAccountDialog({ account: a }) }, icon('pencil', 15)),
                  ),
                  h('div.acct-balance.num', formatMoney(accountBalance(a, tx))),
                  h(
                    'div.row',
                    pill(a.type === 'trust' ? '托管账户' : '运营账户', a.type === 'trust' ? 'violet' : 'accent'),
                    a.isDefault ? pill('默认', 'neutral') : null,
                    h('div.spacer'),
                    h('a.btn.sm', { href: `#/accounts/${a.id}` }, '查看明细账'),
                  ),
                ),
              ),
          )
        : emptyState({
            icon: 'landmark',
            title: '暂无银行账户',
            text: '请添加律所运营账户与客户资金托管账户，以便精确追踪每一笔收款与托管资金变动。',
            actions: [
              h('button.btn.primary', { type: 'button', onClick: () => openAccountDialog({ type: 'trust' }) }, icon('plus', 16), '添加托管账户'),
              h('button.btn', { type: 'button', onClick: () => openAccountDialog({ type: 'operating' }) }, '添加运营账户'),
            ],
          }),
    );
    drawTrust();
  }

  function trustRows() {
    const trustAccts = lookup.trustAccounts();
    const ids = new Set(trustAccts.map((a) => a.id));
    const per = new Map();
    for (const t of store.all('transactions')) {
      if (!ids.has(t.accountId) || !t.matterId) continue;
      per.set(t.matterId, (per.get(t.matterId) || 0) + (t.type === 'withdrawal' ? -Math.abs(t.amountCents) : Math.abs(t.amountCents)));
    }
    for (const m of store.all('matters')) if (Number(m.trustMinimumCents) > 0 && !per.has(m.id) && m.status !== 'closed') per.set(m.id, 0);
    return [...per.entries()]
      .map(([matterId, balance]) => {
        const m = lookup.matter(matterId);
        const min = Number(m?.trustMinimumCents) || 0;
        return { id: matterId, matter: m, balance, min, low: min > 0 && balance < min };
      })
      .filter((r) => r.matter);
  }

  const trustTable = dataTable({
    caption: '各案件托管资金明细',
    columnsKey: 'trust-matters',
    sort: rememberSort('trust-matters', { id: 'balance', dir: 'desc' }),
    onSort: (v) => saveSort('trust-matters', v),
    rowHeight: 44,
    maxHeight: '520px',
    columns: [
      { id: 'matter', label: '案件', fixed: true, render: (r) => matterLink(r.id), sort: (r) => r.matter.displayNumber },
      { id: 'client', label: '客户', render: (r) => contactLink(r.matter.clientId), sort: (r) => lookup.contactName(r.matter.clientId) },
      { id: 'balance', label: '托管余额', align: 'r', render: (r) => h(`span.num.strong${r.low ? '.text-warning' : ''}`, formatMoney(r.balance)), sort: (r) => r.balance },
      { id: 'min', label: '最低限额', align: 'r', render: (r) => (r.min ? moneyCell(r.min) : h('span.subtle', '无')), sort: (r) => r.min },
      { id: 'flag', label: '状态', render: (r) => (r.low ? pill('低于限额', 'warning') : r.balance > 0 ? pill('资金充足', 'success') : pill('无余额', 'neutral')), sort: (r) => (r.low ? 0 : 1) },
      {
        id: 'actions',
        label: '',
        srLabel: '操作',
        fixed: true,
        width: '60px',
        render: (r) =>
          h(
            'button.icon-btn.sm',
            {
              type: 'button',
              'aria-label': `${r.matter.displayNumber} 的托管资金操作`,
              onClick: (e) =>
                openMenu(
                  e.currentTarget,
                  [
                    { label: '存入资金', icon: 'arrow-down', run: () => openTrustDialog({ type: 'deposit', matterId: r.id }) },
                    { label: '提取资金', icon: 'arrow-up', disabled: r.balance <= 0, run: () => openTrustDialog({ type: 'withdrawal', matterId: r.id }) },
                    { label: '转至运营账户', icon: 'transfer', disabled: r.balance <= 0, run: () => openTrustDialog({ type: 'transfer', matterId: r.id }) },
                    { separator: true },
                    { label: '打印托管明细账', icon: 'printer', run: () => printTrustLedger(r.id) },
                  ],
                  { align: 'end', label: '托管资金操作' },
                ),
            },
            icon('more', 16),
          ),
      },
    ],
    mobile: (r) =>
      h(
        'a.list-item',
        { href: `#/matters/${r.id}?tab=transactions` },
        h('span.grow', h('span.title', r.matter.displayNumber), h('span.sub', lookup.contactName(r.matter.clientId))),
        h(`span.num.strong${r.low ? '.text-warning' : ''}`, formatMoney(r.balance)),
      ),
    empty: () => emptyState({ compact: true, icon: 'vault', title: '暂无托管资金', text: '录入一笔预付托管存款即可开启该案件的托管明细账。', headingLevel: 3 }),
    footer: (rows) => [h('span', h('strong', String(rows.length)), ' 个案件'), h('span', '合计 ', h('strong', formatMoney(rows.reduce((n, r) => n + r.balance, 0))))],
  });

  const visibleTrustRows = () => trustRows().filter((r) => (!onlyLow || r.low) && (!q || matches(`${r.matter.displayNumber} ${r.matter.description} ${lookup.contactName(r.matter.clientId)}`, q)));
  // Built once, so a redraw from a background sync doesn't take focus or
  // half-typed text away from the search box or the card's buttons.
  const search = searchBox({
    value: q,
    placeholder: '搜索案件',
    label: '搜索托管余额',
    onInput: (v) => {
      q = v;
      trustTable.setRows(visibleTrustRows());
    },
  });
  const lowFilter = h('span', { style: { display: 'contents' } });
  const trustCard = h(
    'section.card.list-card',
    { 'aria-labelledby': 'trust-head' },
    h(
      'div.card-head',
      h('h2.grow#trust-head', '各案件托管资金'),
      h('button.btn.sm', { type: 'button', onClick: () => openTrustDialog({ type: 'deposit' }) }, icon('arrow-down', 14), '存入'),
      h('button.btn.sm', { type: 'button', onClick: () => openTrustDialog({ type: 'withdrawal' }) }, icon('arrow-up', 14), '提取'),
      h('button.btn.sm', { type: 'button', onClick: () => openTrustDialog({ type: 'transfer' }) }, icon('transfer', 14), h('span.hide-sm', '转运营')),
    ),
    h('div.toolbar', search, lowFilter),
    trustTable.node,
  );

  function drawTrust() {
    const hasTrust = lookup.trustAccounts().length > 0;
    if (!hasTrust) {
      trustNode.replaceChildren();
      return;
    }
    trustTable.setRows(visibleTrustRows());
    const hadFocus = lowFilter.contains(document.activeElement);
    lowFilter.replaceChildren(onlyLow ? h('button.btn.sm', { type: 'button', onClick: () => ((onlyLow = false), drawTrust()) }, icon('x', 14), '仅看低于限额') : '');
    if (hadFocus && !onlyLow) search.input.focus();
    if (trustCard.parentNode !== trustNode) trustNode.replaceChildren(trustCard);
  }

  draw();
  ctx.watch(['accounts', 'transactions', 'matters', 'contacts'], draw);

  return {
    title: '账户',
    node: h(
      'div.page',
      pageHeader({
        title: '账户',
        subtitle: '管理律所运营账户与客户资金托管账户。托管资金归属委托人，并按案件独立核算。',
        actions: [
          h('button.btn', { type: 'button', onClick: () => openTrustDialog({ type: 'deposit' }) }, icon('vault', 16), '托管存入'),
          h('button.btn.primary', { type: 'button', onClick: () => openAccountDialog() }, icon('plus', 16), '新建账户'),
        ],
      }),
      statsNode,
      accountsNode,
      trustNode,
    ),
  };
}

// ---- Account ledger --------------------------------------------------------------------

function accountDetail(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  const account = () => store.get('accounts', id);
  if (!account()) {
    return h(
      'div.page',
      emptyState({ icon: 'landmark', title: '未找到该账户', text: '该账户可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/accounts' }, '返回账户列表')] }),
    );
  }
  const state = { range: ctx.query.range || 'all', from: ctx.query.from || '', to: ctx.query.to || '', matterId: ctx.query.matter || '' };
  if (state.from || state.to) state.range = 'custom';
  else applyPreset();
  function applyPreset() {
    const r = namedRange(state.range, app.today(), app.settings().weekStart);
    state.from = r ? r[0] : '';
    state.to = r ? r[1] : '';
  }
  const headNode = h('div');
  const reconNode = h('div');

  const rangeSel = select({ name: 'range', 'aria-label': '日期范围', value: state.range, options: [...RANGE_OPTIONS, { value: 'custom', label: '自定义范围' }] });
  const fromI = textInput({ type: 'date', value: state.from, 'aria-label': '开始日期' });
  const toI = textInput({ type: 'date', value: state.to, 'aria-label': '结束日期' });
  rangeSel.addEventListener('change', () => {
    state.range = rangeSel.value;
    if (state.range !== 'custom') applyPreset();
    syncRange();
  });
  for (const el of [fromI, toI]) el.addEventListener('change', () => ((state.range = 'custom'), (state.from = fromI.value), (state.to = toI.value), syncRange()));
  const prev = h('button.icon-btn.bordered', { type: 'button', 'aria-label': '上一周期', onClick: () => step(-1) }, icon('chevron-left', 16));
  const next = h('button.icon-btn.bordered', { type: 'button', 'aria-label': '下一周期', onClick: () => step(1) }, icon('chevron-right', 16));
  function step(dir) {
    const r = shiftRange(state.from, state.to, dir);
    if (!r) return;
    [state.from, state.to] = r;
    state.range = 'custom';
    syncRange();
  }
  function syncRange() {
    rangeSel.value = state.range;
    fromI.value = state.from;
    toI.value = state.to;
    prev.disabled = next.disabled = !(state.from && state.to);
    setQuery(state.range === 'custom' ? { range: '', from: state.from, to: state.to } : { range: state.range === 'all' ? '' : state.range, from: '', to: '' });
    refresh();
  }
  const matterF = matterPicker({
    name: 'matterFilter',
    value: state.matterId,
    label: '按案件筛选',
    placeholder: '全部案件',
    onChange: (v) => ((state.matterId = v), setQuery({ matter: v }), refresh()),
  });
  matterF.classList.add('toolbar-picker');

  const table = dataTable({
    caption: '账户明细账',
    columnsKey: 'ledger',
    sort: null,
    columns: [
      { id: 'date', label: '日期', width: '112px', fixed: true, render: (t) => formatDate(t.date) },
      {
        id: 'description',
        label: '摘要',
        render: (t) => h('span', { title: t.description || '' }, t.description || (t.type === 'deposit' ? '存入' : '支出'), t.payee ? h('span.subtle', `（收款方：${t.payee}）`) : null),
      },
      { id: 'matter', label: '案件', render: (t) => (t.matterId ? matterLink(t.matterId) : h('span.subtle', '无')) },
      { id: 'contact', label: '联系人', hidden: true, render: (t) => (t.contactId ? contactLink(t.contactId) : '') },
      { id: 'reference', label: '凭证号', render: (t) => t.reference || '' },
      { id: 'deposit', label: '存入', align: 'r', render: (t) => (t.type !== 'withdrawal' ? h('span.num.text-success', formatMoney(Math.abs(t.amountCents))) : '') },
      { id: 'withdrawal', label: '支出', align: 'r', render: (t) => (t.type === 'withdrawal' ? h('span.num', formatMoney(Math.abs(t.amountCents))) : '') },
      { id: 'balance', label: '余额', align: 'r', render: (t) => h(`span.num.strong${t.balance < 0 ? '.text-danger' : ''}`, formatMoney(t.balance)) },
      {
        id: 'actions',
        label: '',
        srLabel: '操作',
        fixed: true,
        width: '52px',
        render: (t) =>
          h(
            'button.icon-btn.sm',
            {
              type: 'button',
              'aria-label': `删除 ${formatDate(t.date)} 金额为 ${formatMoney(t.amountCents)} 的流水记录`,
              title: t.paymentId ? '关联账单收款记录' : '删除',
              disabled: !!t.paymentId || null,
              onClick: () => deleteTransaction(store.get('transactions', t.id)),
            },
            icon('trash', 15),
          ),
      },
    ],
    mobile: (t) =>
      h(
        'div.list-item',
        h('span.grow', h('span.title', t.description || (t.type === 'deposit' ? '存入' : '支出')), h('span.sub', [formatDate(t.date), lookup.matter(t.matterId)?.displayNumber].filter(Boolean).join(' · '))),
        h(
          'span.stack-sm.r',
          h(`span.num.strong${t.type === 'withdrawal' ? '' : '.text-success'}`, `${t.type === 'withdrawal' ? '-' : '+'}${formatMoney(Math.abs(t.amountCents))}`),
          h('span.num.subtle.small', formatMoney(t.balance)),
        ),
      ),
    empty: () => emptyState({ compact: true, icon: 'list', title: '暂无交易流水', text: '当前时间段内无资金变动记录。', headingLevel: 3 }),
    footer: (rows) => {
      let dep = 0;
      let wd = 0;
      for (const t of rows) {
        if (t.type === 'withdrawal') wd += Math.abs(t.amountCents);
        else dep += Math.abs(t.amountCents);
      }
      return [
        h('span', h('strong', String(rows.length)), ' 笔交易'),
        h('span', '总存入 ', h('strong', formatMoney(dep))),
        h('span', '总支出 ', h('strong', formatMoney(wd))),
        // Rows are newest first.
        rows.length ? h('span', '期末余额 ', h('strong', formatMoney(rows[0].balance))) : null,
      ];
    },
  });

  /** Ledger rows for the filters; running balance covers all earlier history. */
  function rows() {
    const a = account();
    const all = ledger(store.all('transactions'), { accountId: a.id, matterId: state.matterId || null, opening: state.matterId ? 0 : Number(a.openingBalanceCents) || 0 });
    return all.filter((t) => (!state.from || t.date >= state.from) && (!state.to || t.date <= state.to)).reverse();
  }

  function drawHead() {
    const a = account();
    if (!a) return;
    const bal = accountBalance(a, store.all('transactions'));
    headNode.replaceChildren(
      pageHeader({
        title: a.name,
        crumbs: [{ label: '账户', href: '#/accounts' }, { label: a.name }],
        subtitle: [
          pill(a.type === 'trust' ? '托管账户' : '运营账户', a.type === 'trust' ? 'violet' : 'accent'),
          h('span', [a.institution, a.last4 ? `尾号 ${a.last4}` : ''].filter(Boolean).join(' · ')),
          h('span', '当前余额 ', h('strong.num', formatMoney(bal))),
        ],
        actions: [
          a.type === 'trust' ? h('button.btn', { type: 'button', onClick: () => openTrustDialog({ type: 'deposit', accountId: a.id }) }, icon('arrow-down', 16), '存入') : null,
          a.type === 'trust' ? h('button.btn', { type: 'button', onClick: () => openTrustDialog({ type: 'withdrawal', accountId: a.id }) }, icon('arrow-up', 16), '提取') : null,
          h('button.btn', { type: 'button', onClick: () => openAccountDialog({ account: a }) }, icon('pencil', 16), '编辑'),
          h('button.btn', { type: 'button', onClick: exportCsv }, icon('download', 16), h('span.hide-sm', '导出')),
        ],
      }),
    );
  }

  function exportCsv() {
    const a = account();
    const safeName = a.name.replace(/[^\p{L}\p{N}_-]+/gu, '-') || 'account';
    downloadCsv(`${safeName}-明细账.csv`, [
      ['日期', '摘要', '案件', '联系人', '凭证号', '存入', '支出', '余额'],
      ...table.rows
        .slice()
        .reverse()
        .map((t) => [
          t.date,
          t.description || '',
          lookup.matter(t.matterId)?.displayNumber || '',
          t.contactId ? lookup.contactName(t.contactId) : '',
          t.reference || '',
          t.type !== 'withdrawal' ? (Math.abs(t.amountCents) / 100).toFixed(2) : '',
          t.type === 'withdrawal' ? (Math.abs(t.amountCents) / 100).toFixed(2) : '',
          (t.balance / 100).toFixed(2),
        ]),
    ]);
  }

  // Three-way reconciliation (trust accounts only). Nothing is stored.
  let statement = null;
  const stmtInput = moneyInput({ name: 'statement', placeholder: '输入银行对账单期末余额' });
  stmtInput.addEventListener('input', () => {
    statement = stmtInput.value.trim() ? stmtInput.cents : null;
    drawRecon();
  });
  const reconOut = h('div.recon-out', { role: 'status', 'aria-live': 'polite' });
  function drawRecon() {
    const a = account();
    if (!a || a.type !== 'trust') {
      reconNode.replaceChildren();
      return;
    }
    const r = reconcileTrust({ account: a, transactions: store.all('transactions'), statementCents: statement });
    const cell = (label, value, ok) =>
      h(
        'div.recon-cell',
        h('span.recon-label', label),
        h('span.recon-value.num', value),
        ok === null ? null : h(`span.recon-flag.${ok ? 'ok' : 'bad'}`, icon(ok ? 'circle-check' : 'alert', 14), ok ? '一致' : '存在差异'),
      );
    reconOut.replaceChildren(
      ...[
        h(
          'div.recon-grid',
          cell('银行对账单余额', r.bank === null ? '未输入' : formatMoney(r.bank), r.bank === null ? null : r.bankDiff === 0),
          cell('账户账面余额', formatMoney(r.book), null),
          cell('客户托管分户账合计', formatMoney(r.clients), r.clientsDiff === 0),
        ),
        r.unassigned
          ? h(
              'div.notice.warning',
              icon('warning', 16),
              h('span', `该账户中有 ${formatMoney(r.unassigned)} 未关联至任何案件${Number(a.openingBalanceCents) ? '（包含期初余额）' : ''}。每笔托管交易均应归属至具体客户案件。`),
            )
          : null,
        r.negative.length
          ? h(
              'div.notice.danger',
              icon('alert', 16),
              h(
                'span',
                `共有 ${r.negative.length} 个案件出现负托管余额：`,
                r.negative.map((n, i) => [i ? '、' : '', matterLink(n.matterId, { short: true })]),
              ),
            )
          : null,
        r.bank !== null && r.bankDiff !== 0
          ? h(
              'div.notice.warning',
              icon('warning', 16),
              h(
                'span',
                `银行对账单余额比账面余额${r.bankDiff > 0 ? '高出' : '少'} ${formatMoney(Math.abs(r.bankDiff))}。请核查未达支票、在途存款或漏记流水。`,
              ),
            )
          : null,
        r.balanced && r.bank !== null ? h('div.notice.success', icon('shield-check', 16), h('span', '三方余额完全一致。')) : null,
      ].filter(Boolean),
    );
    reconNode.replaceChildren(
      card({
        title: '三方对账核验',
        actions: h('button.btn.sm', { type: 'button', onClick: () => printTrustLedger('') }, icon('printer', 14), '打印客户托管账'),
        body: h(
          'div.stack',
          h('p.subtle', '核对银行对账单余额、本账户总账余额与各客户案件分户账合计，三者应完全一致。此处输入的金额仅用于临时核验，不会被保存。'),
          field('银行对账单期末余额', stmtInput),
          reconOut,
        ),
      }),
    );
  }

  function refresh() {
    if (!account()) return;
    drawHead();
    table.setRows(rows());
    drawRecon();
  }
  syncRange();
  ctx.watch(['accounts', 'transactions', 'matters', 'contacts'], refresh);

  return {
    title: account()?.name || '账户',
    node: h(
      'div.page.acct-page',
      headNode,
      h(
        'section.card.list-card.ledger-card',
        { 'aria-label': '账户明细账' },
        h(
          'div.toolbar',
          h('div.range-group', { role: 'group', 'aria-label': '日期范围' }, prev, rangeSel, fromI, h('span.subtle', { 'aria-hidden': 'true' }, '至'), toI, next),
          matterF,
          h('div.spacer'),
          table.columnsButton(),
        ),
        table.node,
      ),
      reconNode,
    ),
  };
}

/** Printable trust ledger for one matter (pick one in the dialog when matterId is empty). */
export function printTrustLedger(matterId) {
  const store = app.store;
  const trustIds = new Set(lookup.trustAccounts().map((a) => a.id));
  const withTrust = [
    ...new Set(
      store
        .all('transactions')
        .filter((t) => trustIds.has(t.accountId) && t.matterId)
        .map((t) => t.matterId),
    ),
  ]
    .map((id) => lookup.matter(id))
    .filter(Boolean);
  // A matter asked for by name (say, one with a minimum but no deposit yet) is always offered.
  if (matterId && lookup.matter(matterId) && !withTrust.some((m) => m.id === matterId)) withTrust.push(lookup.matter(matterId));
  if (!withTrust.length) {
    import('../ui/toast.js').then((m) => m.toast('目前尚无包含托管交易的案件。', { type: 'info' }));
    return;
  }
  let current = matterId || withTrust[0].id;
  const sel = select({
    name: 'ledgerMatter',
    'aria-label': '案件',
    value: current,
    options: withTrust.sort((a, b) => (a.number || 0) - (b.number || 0)).map((m) => ({ value: m.id, label: matterLabel(m) })),
  });
  const docNode = h('div');
  const firm = app.settings().firm;
  function draw() {
    const m = lookup.matter(current);
    const rowsAll = ledger(
      store.all('transactions').filter((t) => trustIds.has(t.accountId)),
      { matterId: current },
    );
    const c = lookup.contact(m?.clientId);
    const balance = lookup.trustAccounts().reduce((n, a) => n + matterAccountBalance(current, a.id, store.all('transactions')), 0);
    docNode.replaceChildren(
      h(
        'article.print-doc.statement',
        h(
          'div.doc-head',
          h(
            'div',
            h('div.doc-firm', firm.name || '您的律所'),
            h('div.doc-muted.pre', formatAddress({ street: firm.street, city: firm.city, region: firm.region, postal: firm.postal, country: firm.country }, { multiline: true })),
          ),
          h('div.doc-title-block', h('h2.doc-title', '客户托管资金明细账'), h('div.doc-muted', `截至 ${formatDate(app.today())}`)),
        ),
        h(
          'div.doc-parties',
          h('div', h('div.doc-label', '客户'), h('div.strong', contactName(c))),
          h('div', h('div.doc-label', '案件'), h('div.strong', m?.displayNumber || ''), h('div', m?.description || '')),
        ),
        h(
          'table.table-plain.doc-table',
          h('thead', h('tr', h('th', '日期'), h('th', '摘要'), h('th', '凭证号'), h('th.r', '存入'), h('th.r', '支出'), h('th.r', '余额'))),
          h(
            'tbody',
            rowsAll.map((t) =>
              h(
                'tr',
                h('td.nowrap', formatDate(t.date)),
                h('td', t.description || ''),
                h('td', t.reference || ''),
                h('td.r.num', t.type !== 'withdrawal' ? formatMoney(Math.abs(t.amountCents)) : ''),
                h('td.r.num', t.type === 'withdrawal' ? formatMoney(Math.abs(t.amountCents)) : ''),
                h('td.r.num', formatMoney(t.balance)),
              ),
            ),
          ),
          h('tfoot', h('tr', h('td', { colspan: '5' }, '当前托管资金余额'), h('td.r.num', formatMoney(balance)))),
        ),
      ),
    );
  }
  sel.addEventListener('change', () => ((current = sel.value), draw()));
  draw();
  openDialog({
    title: '客户托管资金明细账',
    size: 'wide',
    cls: 'statement-dialog',
    body: h('div.stack', h('div.no-print', field('案件', sel)), docNode),
    footer: ({ close }) => [
      h('div.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '关闭'),
      h('button.btn.primary', { type: 'button', onClick: () => window.print() }, icon('printer', 16), '打印'),
    ],
  });
}
