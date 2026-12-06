/** Billing: bills by status, and outstanding balances per client. */
import '../styles/billing.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, navTabs, segmented, searchBox, dataTable, emptyState, stat } from '../ui/components.js';
import { setQuery, navigate } from '../ui/router.js';
import { openDialog } from '../ui/dialog.js';
import { openMenu } from '../ui/menu.js';
import { matterLink, contactLink, billStatusPill, moneyCell, rememberSort, saveSort } from './common.js';
import { openPaymentDialog } from './money-dialogs.js';
import { billTotals, billPaid, billBalance, billStatus, BILL_STATUS } from '../core/finance.js';
import { BILL_TABS, billTab, outstandingByClient, openBillsForClient } from '../core/billing-ops.js';
import { approveBills, issueBills, voidBills, deleteDrafts } from './billing-actions.js';
import { formatMoney } from '../core/money.js';
import { formatDate } from '../core/dates.js';
import { matches, contactName, formatAddress } from '../core/format.js';
import { downloadCsv } from '../core/csv.js';
import { where } from '../core/derive.js';

export function render(ctx) {
  const tab = ctx.params.tab === 'outstanding' ? 'outstanding' : 'bills';
  const header = pageHeader({
    title: '账单与收费',
    actions: [
      h('button.btn', { type: 'button', onClick: () => openPaymentDialog() }, icon('hand-coins', 16), '记录收款'),
      h('a.btn.primary', { href: '#/billing/new' }, icon('plus', 16), '生成账单'),
    ],
    tabs: navTabs(
      [
        { href: '#/billing', label: '账单', current: tab === 'bills' },
        { href: '#/billing/outstanding', label: '未结余额', current: tab === 'outstanding' },
      ],
      '账单视图',
    ),
  });
  const body = tab === 'outstanding' ? outstandingView(ctx) : billsView(ctx);
  return { title: tab === 'outstanding' ? '未结余额' : '账单与收费', node: h('div.page.fill', header, body.stats || null, body.node) };
}

// ---- Bills --------------------------------------------------------------------------

function billsView(ctx) {
  const store = app.store;
  const state = { tab: BILL_TABS.some((t) => t.id === ctx.query.status) ? ctx.query.status : 'unpaid', q: ctx.query.q || '' };
  const today = app.today();
  // Each bill's own payments (grouped once per change), so per-bill money is
  // not a scan of every payment.
  const paysOf = (b) => where(store, 'payments', 'billId', b.id);
  const statusOf = (b) => billStatus(b, paysOf(b), today);
  const statsNode = h('div');
  const segWrap = h('div');
  const bulk = h('div.bulk-bar', { hidden: true });

  const columns = [
    { id: 'number', label: '账单号', fixed: true, width: '96px', render: (b) => h('span.strong', `#${b.number}`), sort: (b) => b.number },
    { id: 'client', label: '委托人', render: (b) => contactLink(b.clientId), sort: (b) => lookup.contactName(b.clientId) },
    { id: 'matter', label: '案件', render: (b) => matterLink(b.matterId), sort: (b) => lookup.matter(b.matterId)?.displayNumber || '' },
    { id: 'issue', label: '开票日期', width: '120px', render: (b) => formatDate(b.issueDate), sort: (b) => b.issueDate },
    { id: 'due', label: '到期日期', width: '120px', render: (b) => (statusOf(b) === 'overdue' ? h('span.text-danger', formatDate(b.dueDate)) : formatDate(b.dueDate)), sort: (b) => b.dueDate },
    { id: 'total', label: '总金额', align: 'r', render: (b) => moneyCell(billTotals(b).total), sort: (b) => billTotals(b).total },
    { id: 'paid', label: '已收款', align: 'r', render: (b) => moneyCell(billPaid(b, paysOf(b)), { muted: true }), sort: (b) => billPaid(b, paysOf(b)) },
    { id: 'balance', label: '未结余额', align: 'r', render: (b) => moneyCell(billBalance(b, paysOf(b)), { muted: true }), sort: (b) => billBalance(b, paysOf(b)) },
    { id: 'status', label: '状态', render: (b) => billStatusPill(statusOf(b)), sort: (b) => statusOf(b) },
  ];

  const table = dataTable({
    caption: '账单',
    columns,
    columnsKey: 'bills',
    sort: rememberSort('bills', { id: 'number', dir: 'desc' }),
    onSort: (v) => saveSort('bills', v),
    rowHref: (b) => `#/bills/${b.id}`,
    selectable: true,
    onSelectionChange: drawBulk,
    mobile: (b) =>
      h(
        'a.list-item',
        { href: `#/bills/${b.id}` },
        h(
          'span.grow',
          h('span.title', `账单 #${b.number} · ${lookup.contactName(b.clientId)}`),
          h('span.sub', [lookup.matter(b.matterId)?.displayNumber, `到期 ${formatDate(b.dueDate)}`].filter(Boolean).join(' · ')),
        ),
        h('span.stack-sm.r', h('span.num.strong', formatMoney(billTotals(b).total)), billStatusPill(statusOf(b))),
      ),
    empty: () =>
      store.all('bills').length
        ? emptyState({ compact: true, icon: 'search', title: '暂无匹配的账单', text: '请尝试选择其他状态或调整搜索关键词。', headingLevel: 3 })
        : emptyState({
            icon: 'receipt-text',
            title: '暂无账单',
            text: '从尚未开票的工时与费用中生成账单，或先向托管账户收取预付款。',
            actions: [h('a.btn.primary', { href: '#/billing/new' }, icon('plus', 16), '生成账单'), h('a.btn', { href: '#/accounts' }, '托管账户')],
            headingLevel: 3,
          }),
    footer: (rows) => {
      let total = 0;
      let balance = 0;
      for (const b of rows) {
        total += billTotals(b).total;
        balance += billBalance(b, paysOf(b));
      }
      return [
        h('span', '共 ', h('strong', String(rows.length)), ' 份账单'),
        h('span', '总金额 ', h('strong', formatMoney(total))),
        h('span', '未结余额 ', h('strong', formatMoney(balance))),
      ];
    },
  });

  // Rows a filter hides leave the selection, so the bulk bar is redrawn
  // with them (and with fresh copies of the bills still selected).
  function setRows() {
    table.setRows(rows());
    drawBulk(table.selected);
  }

  function rows() {
    const t = billTab(state.tab);
    return store.all('bills').filter((b) => {
      if (!t.match(statusOf(b))) return false;
      if (state.q) {
        const m = lookup.matter(b.matterId);
        if (!matches(`#${b.number} ${b.number} ${lookup.contactName(b.clientId)} ${m?.displayNumber || ''} ${m?.description || ''}`, state.q)) return false;
      }
      return true;
    });
  }

  function drawStats() {
    const pays = store.all('payments');
    let draft = 0;
    let unpaid = 0;
    let overdue = 0;
    let collected = 0;
    const month = today.slice(0, 7);
    for (const b of store.all('bills')) {
      const st = statusOf(b);
      if (st === 'draft' || st === 'pending') draft += billTotals(b).total;
      if (st === 'unpaid' || st === 'partial' || st === 'overdue') unpaid += billBalance(b, paysOf(b));
      if (st === 'overdue') overdue += billBalance(b, paysOf(b));
    }
    for (const p of pays) if (p.date?.slice(0, 7) === month) collected += Number(p.amountCents) || 0;
    statsNode.replaceChildren(
      h(
        'div.stats',
        stat({ label: '草稿 / 待审批', value: formatMoney(draft), onClick: () => setTab('draft') }),
        stat({ label: '未付款', value: formatMoney(unpaid), tone: unpaid ? 'warning' : null, onClick: () => setTab('unpaid') }),
        stat({ label: '已逾期', value: formatMoney(overdue), tone: overdue ? 'danger' : null, onClick: () => setTab('overdue') }),
        stat({ label: '本月已收款', value: formatMoney(collected), tone: 'success' }),
      ),
    );
  }

  function drawSeg() {
    const all = store.all('bills');
    const counts = Object.fromEntries(BILL_TABS.map((t) => [t.id, 0]));
    for (const b of all) {
      const st = statusOf(b);
      for (const t of BILL_TABS) if (t.match(st)) counts[t.id]++;
    }
    segWrap.replaceChildren(segmented({ label: '账单状态', value: state.tab, items: BILL_TABS.map((t) => ({ value: t.id, label: t.label, count: counts[t.id] })), onChange: setTab }));
  }

  function setTab(id) {
    state.tab = id;
    setQuery({ status: id === 'unpaid' ? '' : id });
    drawSeg();
    table.clearSelection();
    setRows();
  }

  function drawBulk(sel) {
    bulk.hidden = !sel.size;
    if (!sel.size) return;
    const chosen = [...sel].map((id) => store.get('bills', id)).filter(Boolean);
    const pendingOrDraft = chosen.filter((b) => b.status === 'draft' || b.status === 'pending');
    // Redrawn on every refresh, so keep keyboard focus on the same button.
    const focused = bulk.contains(document.activeElement) ? document.activeElement.textContent : null;
    bulk.replaceChildren(
      h('span', `已选择 ${sel.size} 项`),
      h('div.spacer'),
      pendingOrDraft.length ? h('button.btn.sm', { type: 'button', onClick: () => approve(pendingOrDraft) }, icon('check', 15), '审批') : null,
      pendingOrDraft.length ? h('button.btn.sm', { type: 'button', onClick: () => issue(pendingOrDraft) }, icon('send', 15), '开具') : null,
      h('button.btn.sm', { type: 'button', onClick: () => exportCsv(chosen) }, icon('download', 15), '导出'),
      h(
        'button.btn.sm',
        {
          type: 'button',
          onClick: (e) =>
            openMenu(e.currentTarget, [
              { label: '作废账单', icon: 'x', danger: true, run: () => voidSelected(chosen) },
              { label: '删除草稿', icon: 'trash', danger: true, disabled: !pendingOrDraft.length, run: () => deleteSelected(pendingOrDraft) },
            ]),
        },
        '更多',
        icon('chevron-down', 14),
      ),
      h('button.btn.sm.ghost', { type: 'button', onClick: () => table.clearSelection() }, '清除'),
    );
    if (focused !== null) ([...bulk.querySelectorAll('button')].find((x) => x.textContent === focused) || bulk.querySelector('button'))?.focus();
  }

  function approve(list) {
    approveBills(list);
    table.clearSelection();
  }

  function issue(list) {
    issueBills(list);
    table.clearSelection();
  }

  async function voidSelected(list) {
    if (await voidBills(list)) table.clearSelection();
  }

  async function deleteSelected(list) {
    if (await deleteDrafts(list)) table.clearSelection();
  }

  function exportCsv(list) {
    const head = ['账单号', '委托人', '案件', '开票日期', '到期日期', '状态', '律师费', '代垫费用', '折扣', '税费', '总金额', '已收款', '未结余额'];
    downloadCsv(`bills-${today}.csv`, [
      head,
      ...list.map((b) => {
        const t = billTotals(b);
        return [
          String(b.number),
          lookup.contactName(b.clientId),
          lookup.matter(b.matterId)?.displayNumber || '',
          b.issueDate,
          b.dueDate,
          BILL_STATUS[statusOf(b)]?.label || statusOf(b),
          t.fees / 100,
          t.expenses / 100,
          t.discount / 100,
          t.tax / 100,
          t.total / 100,
          billPaid(b, paysOf(b)) / 100,
          billBalance(b, paysOf(b)) / 100,
        ].map((v) => (typeof v === 'number' ? v.toFixed(2) : v));
      }),
    ]);
  }

  const search = searchBox({
    value: state.q,
    placeholder: '账单号、委托人或案件',
    label: '搜索账单',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      setRows();
    },
  });

  function refresh() {
    drawStats();
    drawSeg();
    setRows();
  }
  refresh();
  ctx.watch(['bills', 'payments', 'contacts', 'matters'], refresh);

  return {
    stats: statsNode,
    node: h(
      'section.card.list-card',
      { 'aria-label': '账单列表' },
      h(
        'div.toolbar',
        segWrap,
        search,
        h('div.spacer'),
        table.columnsButton(),
        h('button.btn', { type: 'button', onClick: () => exportCsv(table.rows) }, icon('download', 16), h('span.hide-sm', '导出')),
      ),
      bulk,
      table.node,
    ),
  };
}

// ---- Outstanding balances -------------------------------------------------------------

function outstandingView(ctx) {
  const store = app.store;
  const today = app.today();
  let q = ctx.query.q || '';
  const data = () =>
    outstandingByClient({
      matters: store.all('matters'),
      bills: store.all('bills'),
      payments: store.all('payments'),
      activities: store.all('activities'),
      transactions: store.all('transactions'),
      accounts: store.all('accounts'),
      today,
    });
  const columns = [
    { id: 'client', label: '委托人', fixed: true, render: (r) => contactLink(r.clientId), sort: (r) => lookup.contactName(r.clientId) },
    { id: 'matters', label: '案件数', align: 'r', render: (r) => h('span.num', String(r.matters)), sort: (r) => r.matters },
    { id: 'wip', label: '未开票', align: 'r', render: (r) => moneyCell(r.wip, { muted: true }), sort: (r) => r.wip },
    { id: 'outstanding', label: '未结余额', align: 'r', render: (r) => h('span.num.strong', formatMoney(r.outstanding)), sort: (r) => r.outstanding },
    { id: 'current', label: '未到期', align: 'r', render: (r) => moneyCell(r.aging.current, { muted: true }), sort: (r) => r.aging.current },
    { id: 'd30', label: '1–30 天', align: 'r', render: (r) => moneyCell(r.aging.d30, { muted: true }), sort: (r) => r.aging.d30 },
    { id: 'd60', label: '31–60 天', align: 'r', render: (r) => moneyCell(r.aging.d60, { muted: true }), sort: (r) => r.aging.d60 },
    { id: 'd90', label: '61–90 天', align: 'r', render: (r) => moneyCell(r.aging.d90, { muted: true }), sort: (r) => r.aging.d90 },
    { id: 'd90plus', label: '90 天以上', align: 'r', render: (r) => moneyCell(r.aging.d90plus, { muted: true, tone: r.aging.d90plus ? 'danger' : null }), sort: (r) => r.aging.d90plus },
    { id: 'trust', label: '托管余额', align: 'r', render: (r) => moneyCell(r.trust, { muted: true }), sort: (r) => r.trust },
    { id: 'last', label: '最近收款', render: (r) => (r.lastPayment ? formatDate(r.lastPayment) : h('span.subtle', '无')), sort: (r) => r.lastPayment },
    {
      id: 'actions',
      label: '',
      srLabel: '操作',
      fixed: true,
      width: '60px',
      render: (r) => h('button.icon-btn.sm', { type: 'button', 'aria-label': `${lookup.contactName(r.clientId)} 的操作`, onClick: (e) => rowMenu(e.currentTarget, r) }, icon('more', 16)),
    },
  ];
  const table = dataTable({
    caption: '按委托人汇总的未结余额',
    columns: columns.map((c) => ({ ...c })),
    rows: [],
    sort: rememberSort('outstanding', { id: 'outstanding', dir: 'desc' }),
    onSort: (v) => saveSort('outstanding', v),
    columnsKey: 'outstanding',
    mobile: (r) =>
      h(
        'a.list-item',
        { href: `#/contacts/${r.clientId}` },
        h('span.grow', h('span.title', lookup.contactName(r.clientId)), h('span.sub', `未开票 ${formatMoney(r.wip)} · 托管余额 ${formatMoney(r.trust)}`)),
        h('span.num.strong', formatMoney(r.outstanding)),
      ),
    empty: () => emptyState({ icon: 'coins', title: '暂无未结余额', text: '存在未开票工作、未付账单或托管资金的委托人将显示在此处。', headingLevel: 3 }),
    footer: (rows) => {
      const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
      return [
        h('span', '共 ', h('strong', String(rows.length)), ' 位委托人'),
        h('span', '未开票 ', h('strong', formatMoney(sum((r) => r.wip)))),
        h('span', '未结余额 ', h('strong', formatMoney(sum((r) => r.outstanding)))),
        h('span', '逾期 90 天以上 ', h('strong', formatMoney(sum((r) => r.aging.d90plus)))),
        h('span', '托管余额 ', h('strong', formatMoney(sum((r) => r.trust)))),
      ];
    },
  });

  function rowMenu(anchor, r) {
    openMenu(
      anchor,
      [
        {
          label: '记录收款',
          icon: 'hand-coins',
          disabled: !r.outstanding,
          run: () => openPaymentDialog({ billId: openBillsForClient(r.clientId, store.all('bills'), store.all('payments'), today, store.all('matters'))[0]?.bill.id || null }),
        },
        { label: '查看对账单', icon: 'file', run: () => showStatement(r.clientId) },
        { label: '打开联系人', icon: 'contact', run: () => navigate(`/contacts/${r.clientId}`) },
      ],
      { align: 'end', label: '委托人操作' },
    );
  }

  function refresh() {
    const rows = data().filter((r) => !q || matches(lookup.contactName(r.clientId), q));
    table.setRows(rows);
  }
  const search = searchBox({
    value: q,
    placeholder: '搜索委托人',
    label: '搜索委托人',
    onInput: (v) => {
      q = v;
      setQuery({ q: v });
      refresh();
    },
  });
  refresh();
  ctx.watch(['bills', 'payments', 'activities', 'transactions', 'matters', 'contacts', 'accounts'], refresh);
  return {
    node: h(
      'section.card.list-card',
      { 'aria-label': '未结余额' },
      h(
        'div.toolbar',
        search,
        h('div.spacer'),
        table.columnsButton(),
        h(
          'button.btn',
          {
            type: 'button',
            onClick: () =>
              downloadCsv(`outstanding-balances-${today}.csv`, [
                ['委托人', '案件数', '未开票', '未结余额', '未到期', '1–30 天', '31–60 天', '61–90 天', '90 天以上', '托管余额', '最近收款'],
                ...table.rows.map((r) => [
                  lookup.contactName(r.clientId),
                  r.matters,
                  ...[r.wip, r.outstanding, r.aging.current, r.aging.d30, r.aging.d60, r.aging.d90, r.aging.d90plus, r.trust].map((v) => (v / 100).toFixed(2)),
                  r.lastPayment,
                ]),
              ]),
          },
          icon('download', 16),
          h('span.hide-sm', '导出'),
        ),
      ),
      table.node,
    ),
  };
}

/** A printable statement of a client's open bills. */
export function showStatement(clientId) {
  const store = app.store;
  const today = app.today();
  const c = lookup.contact(clientId);
  const firm = app.settings().firm;
  const open = openBillsForClient(clientId, store.all('bills'), store.all('payments'), today, store.all('matters'));
  const total = open.reduce((n, r) => n + r.balance, 0);
  const addr = c?.addresses?.find((a) => a.primary) || c?.addresses?.[0];
  openDialog({
    title: '委托人对账单',
    size: 'wide',
    cls: 'statement-dialog',
    body: h(
      'article.print-doc.statement',
      h(
        'div.doc-head',
        h(
          'div',
          h('div.doc-firm', firm.name || '本律师事务所'),
          h('div.doc-muted.pre', formatAddress({ street: firm.street, city: firm.city, region: firm.region, postal: firm.postal, country: firm.country }, { multiline: true })),
        ),
        h('div.doc-title-block', h('h2.doc-title', '账户对账单'), h('div.doc-muted', `截至 ${formatDate(today)}`)),
      ),
      h('div.doc-to', h('div.doc-label', '委托人'), h('div.strong', contactName(c)), addr ? h('div.doc-muted.pre', formatAddress(addr, { multiline: true })) : null),
      open.length
        ? h(
            'table.table-plain.doc-table',
            h('thead', h('tr', h('th', '账单号'), h('th', '案件'), h('th', '开票日期'), h('th', '到期日期'), h('th.r', '总金额'), h('th.r', '已收款'), h('th.r', '未结余额'))),
            h(
              'tbody',
              open.map((r) =>
                h(
                  'tr',
                  h('td', `#${r.bill.number}`),
                  h('td', lookup.matter(r.bill.matterId)?.displayNumber || ''),
                  h('td', formatDate(r.bill.issueDate)),
                  h('td', r.status === 'overdue' ? h('span.text-danger', formatDate(r.bill.dueDate)) : formatDate(r.bill.dueDate)),
                  h('td.r.num', formatMoney(r.total)),
                  h('td.r.num', formatMoney(r.paid)),
                  h('td.r.num', formatMoney(r.balance)),
                ),
              ),
            ),
            h('tfoot', h('tr', h('td', { colspan: '6' }, '未结余额合计'), h('td.r.num', formatMoney(total)))),
          )
        : h('p.doc-muted', '暂无未结余额，谢谢。'),
    ),
    footer: ({ close }) => [
      h('div.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '关闭'),
      h('button.btn.primary', { type: 'button', onClick: () => window.print() }, icon('printer', 16), '打印'),
    ],
  });
}
