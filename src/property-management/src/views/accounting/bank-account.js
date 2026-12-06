/**
 * One bank account: register with running balance, reconciliation against a
 * bank statement, and reconciliation history.
 */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { pageHeader, card, dataTable, emptyState, field, moneyInput, statusPill, stat, moreButton } from '../../ui/components.js';
import { formDialog, confirmDialog } from '../../ui/dialog.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { currentRoute } from '../../ui/router.js';
import { addMonths, endOfMonth, startOfMonth } from '../../core/dates.js';
import { generalLedger, unreconciledLines, clearedBalance, reconciledIds, lastReconciliation } from '../../core/financials.js';
import { money, date, detailTabs, exportCSV, csvMoney } from '../common.js';
import { accountDialog, kindLabel, txTitle, stmtCell, notFound, clearedMark, runTx } from './shared.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let mode = 'view';
  const today = app.today();
  const range = { from: ctx.query.from || startOfMonth(addMonths(today, -2)), to: ctx.query.to || today };

  const root = h('div.page.acct-page');
  let region = null;

  function show() {
    const account = store.get('accounts', id);
    if (!account || !account.bank) {
      root.replaceChildren(notFound('银行账户', { href: '#/banking', label: '返回银行账户' }));
      return;
    }
    const open = openRec();
    if (mode === 'reconcile' && open) region = ctx.live(() => reconcileView(account, openRec()), ['transactions', 'accounts']);
    else {
      mode = 'view';
      region = ctx.live(() => accountView(store.get('accounts', id)), ['transactions', 'accounts', 'reconciliations', 'leases', 'tenants', 'vendors', 'owners']);
    }
    root.replaceChildren(region);
  }

  const openRec = () => store.all('reconciliations').find((r) => r.accountId === id && r.status === 'open') || null;

  // ---- Account view ----------------------------------------------------------------

  function accountView(account) {
    if (!account) return notFound('银行账户', { href: '#/banking', label: '返回银行账户' });
    const balance = app.ledger().account(account.id);
    const open = openRec();
    const last = lastReconciliation(store, account.id);
    // The live route, not ctx: the selected tab must survive redraws.
    const tabs = detailTabs(
      { query: currentRoute().query },
      [
        { id: 'register', label: '交易流水' },
        { id: 'reconciliations', label: '对账记录' },
      ],
      (tab) => (tab === 'register' ? registerTab(account) : historyTab(account)),
      { label: '银行账户分页' },
    );
    return h(
      'div.stack.acct-stack',
      pageHeader({
        title: account.name,
        crumbs: [{ label: '银行账户', href: '#/banking' }],
        subtitle: [account.last4 ? `尾号 ${account.last4}` : null, account.description].filter(Boolean).join(' · '),
        actions: [
          moreButton((btn) =>
            openMenu(btn, [
              { label: '编辑账户', icon: 'pencil', run: () => accountDialog(account) },
              { label: '账户间转账', icon: 'transfer', run: () => runTx('transferDialog') },
              { label: '在会计科目表中查看', icon: 'list', href: `#/accounts/${account.id}` },
            ]),
          ),
          h('button.btn.primary', { type: 'button', onClick: () => (open ? enterReconcile() : startReconcile(account)) }, icon('check-check', 16), open ? '继续对账' : '开始对账'),
        ],
      }),
      h(
        'div.stats',
        stat({ label: '当前余额', value: money(balance), tone: balance < 0 ? 'danger' : null }),
        stat({ label: '最近对账', value: last ? date(last.statementDate) : '从未对账', sub: last ? `对账单余额 ${money(last.statementBalance)}` : '将此流水账与银行对账单核对' }),
        stat({ label: '未对账交易', value: unreconciledLines(store, account.id, today).length.toLocaleString(), sub: '截至今日的交易' }),
      ),
      open
        ? h(
            'div.notice.accent',
            icon('info'),
            h('span.grow', `截至 ${date(open.statementDate)} 的银行对账单正在对账中。`),
            h('button.btn.sm', { type: 'button', onClick: enterReconcile }, '继续对账'),
          )
        : null,
      tabs.node,
    );
  }

  function registerTab(account) {
    const from = h('input.input', { type: 'date', value: range.from, 'aria-label': '开始日期' });
    const to = h('input.input', { type: 'date', value: range.to, 'aria-label': '结束日期' });
    const apply = () => {
      range.from = from.value;
      range.to = to.value;
      region.redraw();
    };
    from.addEventListener('change', apply);
    to.addEventListener('change', apply);
    const [g] = generalLedger(store, { from: range.from, to: range.to, accountIds: [account.id] });
    const opening = g?.opening || 0;
    const rows = (g?.rows || []).slice().reverse();
    const done = reconciledIds(store, account.id);
    const exportRows = () =>
      exportCSV(
        `${account.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-register`,
        [
          { label: '日期', value: (r) => r.date },
          { label: '类型', value: (r) => kindLabel(r.tx.kind) },
          { label: '摘要', value: (r) => txTitle(r.tx) },
          { label: '参考号', value: (r) => r.tx.ref },
          { label: '存入', value: (r) => (r.amount > 0 ? csvMoney(r.amount) : '') },
          { label: '支出', value: (r) => (r.amount < 0 ? csvMoney(-r.amount) : '') },
          { label: '余额', value: (r) => csvMoney(r.balance) },
          { label: '已对账', value: (r) => (done.has(r.tx.id) ? '是' : '') },
        ],
        g?.rows || [],
      );
    return h(
      'section.card.list-card',
      { 'aria-label': '交易流水' },
      h('div.toolbar.acct-filters', h('div.acct-dates', from, h('span.subtle', { 'aria-hidden': 'true' }, '至'), to), h('div.grow'), h('button.btn.sm', { type: 'button', onClick: exportRows }, icon('download', 14), '导出 CSV')),
      dataTable({
        caption: `${account.name} 交易流水`,
        rows,
        rowHref: (r) => `#/transactions/${r.tx.id}`,
        columns: [
          { id: 'date', label: '日期', render: (r) => h('span.nowrap', date(r.date)) },
          { id: 'desc', label: '摘要', render: (r) => h('span.acct-desc', h('span.truncate', txTitle(r.tx)), h('span.acct-memo', [kindLabel(r.tx.kind), r.tx.ref].filter(Boolean).join(' · '))) },
          { id: 'clr', label: '', srLabel: '对账状态', render: (r) => clearedMark(done.has(r.tx.id)) },
          { id: 'in', label: '存入', align: 'r', render: (r) => (r.amount > 0 ? h('span.num', money(r.amount)) : '') },
          { id: 'out', label: '支出', align: 'r', render: (r) => (r.amount < 0 ? h('span.num', money(-r.amount)) : '') },
          { id: 'bal', label: '余额', align: 'r', render: (r) => stmtCell(r.balance) },
        ],
        mobile: (r) =>
          h(
            'a.mobile-row',
            { href: `#/transactions/${r.tx.id}` },
            h('div.grow', { style: { minWidth: 0 } }, h('div.m-title', txTitle(r.tx)), h('div.m-sub', `${date(r.date)} · ${kindLabel(r.tx.kind)}`)),
            h('div.m-end', h(`span.num${r.amount < 0 ? '' : '.acct-in'}`, r.amount < 0 ? `-${money(-r.amount)}` : `+${money(r.amount)}`), h('span.subtle.acct-small', money(r.balance))),
          ),
        empty: emptyState({ compact: true, icon: 'landmark', title: '该期间内暂无交易', text: '请扩大日期范围以查看更多记录。', headingLevel: 3 }),
      }),
      h('div.acct-opening', h('span', `${date(range.from)} 期初余额`), stmtCell(opening)),
    );
  }

  function historyTab(account) {
    const recs = store
      .all('reconciliations')
      .filter((r) => r.accountId === account.id)
      .sort((a, b) => (a.statementDate < b.statementDate ? 1 : -1));
    const latest = recs.find((r) => r.status === 'reconciled');
    return h(
      'section.card.list-card',
      { 'aria-label': '对账记录' },
      dataTable({
        caption: '对账记录',
        rows: recs,
        columns: [
          { id: 'date', label: '对账单日期', render: (r) => date(r.statementDate) },
          { id: 'bal', label: '对账单余额', align: 'r', render: (r) => stmtCell(r.statementBalance) },
          { id: 'n', label: '已核对笔数', align: 'r', render: (r) => h('span.num', (r.cleared || []).length.toLocaleString()) },
          { id: 'on', label: '完成日期', render: (r) => (r.reconciledOn ? date(r.reconciledOn) : h('span.subtle', '尚未完成')) },
          { id: 'status', label: '状态', render: (r) => statusPill(r.status) },
          {
            id: 'act',
            label: '',
            srLabel: '操作',
            render: (r) =>
              r.status === 'open'
                ? h('button.btn.sm', { type: 'button', onClick: enterReconcile }, '继续')
                : r === latest && !openRec()
                  ? h('button.btn.sm.ghost', { type: 'button', onClick: () => undoReconciliation(r) }, '撤销')
                  : null,
          },
        ],
        mobile: (r) => h('div.mobile-row', h('div.grow', h('div.m-title', `对账单 ${date(r.statementDate)}`), h('div.m-sub', `已核对 ${(r.cleared || []).length} 笔`)), h('div.m-end', stmtCell(r.statementBalance), statusPill(r.status))),
        empty: emptyState({ compact: true, icon: 'check-check', title: '暂无对账记录', text: '建议每月与银行对账单核对一次，确保账实相符。', headingLevel: 3 }),
      }),
    );
  }

  async function undoReconciliation(r) {
    const ok = await confirmDialog({
      title: '撤销此次对账？',
      message: `截至 ${date(r.statementDate)} 的对账单将重新打开，您可以修改已核对的交易勾选项。`,
      confirmLabel: '重新打开',
    });
    if (!ok) return;
    store.patch('reconciliations', r.id, { status: 'open', reconciledOn: null });
    toast('已重新打开该次对账');
  }

  // ---- Reconcile -------------------------------------------------------------------------

  async function startReconcile(account) {
    const last = lastReconciliation(store, account.id);
    let suggested = endOfMonth(addMonths(startOfMonth(today), -1));
    if (last && suggested <= last.statementDate) suggested = endOfMonth(addMonths(startOfMonth(last.statementDate), 1));
    const dateIn = h('input.input', { type: 'date', name: 'statementDate', value: suggested });
    const bal = moneyInput({ name: 'statementBalance', placeholder: '0.00' });
    const rec = await formDialog({
      title: '与银行对账单核对',
      submitLabel: '开始对账',
      body: h(
        'div.stack',
        h('p.muted', '请输入银行对账单的截止日期和期末余额，随后勾选对账单上出现的每一笔交易。'),
        h('div.form-grid', field('对账单截止日期', dateIn, { required: true }), field('期末余额', bal, { required: true, hint: last ? `上次对账单：${date(last.statementDate)}，余额 ${money(last.statementBalance)}` : null })),
      ),
      onSubmit: () => {
        if (last && dateIn.value <= last.statementDate) {
          toast(`请选择晚于上次已对账日期（${date(last.statementDate)}）的日期。`, { type: 'error' });
          return false;
        }
        return store.put('reconciliations', { accountId: account.id, statementDate: dateIn.value, statementBalance: bal.cents, cleared: [], status: 'open' });
      },
    });
    if (rec) enterReconcile();
  }

  function enterReconcile() {
    mode = 'reconcile';
    show();
  }

  function leaveReconcile() {
    mode = 'view';
    show();
  }

  function reconcileView(account, rec) {
    if (!rec) {
      queueMicrotask(leaveReconcile);
      return h('div');
    }
    const lines = unreconciledLines(store, account.id, rec.statementDate);
    const valid = new Set(lines.map((l) => l.tx.id));
    const cleared = new Set((rec.cleared || []).filter((tid) => valid.has(tid)));
    let saveTimer = null;
    // Selections save while the reconciliation is open; once it is
    // finished or discarded, a save still pending must not touch it.
    const save = () => {
      saveTimer = null;
      if (store.get('reconciliations', rec.id)?.status === 'open') store.patch('reconciliations', rec.id, { cleared: [...cleared] });
    };
    const persist = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 400);
    };
    ctx.onDispose(() => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        save();
      }
    });

    const clearedEl = h('span.acct-rec-value');
    const diffEl = h('span.acct-rec-value');
    const countEl = h('span.subtle');
    const finishBtn = h('button.btn.primary', { type: 'button', onClick: () => finish() }, icon('check', 16), '完成对账');
    const boxes = new Map();

    function update() {
      const bal = clearedBalance(store, account.id, [...cleared]);
      const diff = rec.statementBalance - bal;
      clearedEl.textContent = money(bal);
      diffEl.textContent = money(diff);
      diffEl.parentElement.classList.toggle('ok', diff === 0);
      diffEl.parentElement.classList.toggle('off', diff !== 0);
      countEl.textContent = `已选 ${cleared.size} / ${lines.length} 笔`;
      finishBtn.disabled = diff !== 0;
      finishBtn.title = diff === 0 ? '' : '差额为 0 时方可完成对账';
      for (const [tid, box] of boxes) box.checked = cleared.has(tid);
    }

    const toggle = (tid, on) => {
      if (on) cleared.add(tid);
      else cleared.delete(tid);
      persist();
      update();
    };

    async function finish() {
      clearTimeout(saveTimer);
      saveTimer = null;
      store.patch('reconciliations', rec.id, { cleared: [...cleared], status: 'reconciled', reconciledOn: today, clearedBalance: rec.statementBalance });
      toast(`已完成截至 ${date(rec.statementDate)} 的对账`);
      leaveReconcile();
    }

    async function cancel() {
      const ok = await confirmDialog({ title: '放弃此次对账？', message: '当前的勾选进度将丢失，账户流水本身不受影响。', confirmLabel: '放弃', danger: true });
      if (!ok) return;
      clearTimeout(saveTimer);
      saveTimer = null;
      store.remove('reconciliations', rec.id);
      leaveReconcile();
    }

    const deposits = lines.filter((l) => l.amount > 0);
    const withdrawals = lines.filter((l) => l.amount < 0);
    const table = (title, list) =>
      card({
        title,
        count: list.length,
        flush: true,
        actions: list.length
          ? h(
              'div.row',
              h('button.btn.sm.ghost', { type: 'button', onClick: () => (list.forEach((l) => cleared.add(l.tx.id)), persist(), update()) }, '全选'),
              h('button.btn.sm.ghost', { type: 'button', onClick: () => (list.forEach((l) => cleared.delete(l.tx.id)), persist(), update()) }, '清空'),
            )
          : null,
        body: list.length
          ? h(
              'ul.acct-rec-list',
              list.map((l) => {
                const box = h('input', { type: 'checkbox', checked: cleared.has(l.tx.id), onChange: (e) => toggle(l.tx.id, e.target.checked) });
                boxes.set(l.tx.id, box);
                return h(
                  'li',
                  h(
                    'label.acct-rec-row',
                    box,
                    h('span.acct-rec-date', date(l.date)),
                    h('span.acct-desc.grow', h('span.truncate', txTitle(l.tx)), h('span.acct-memo', [kindLabel(l.tx.kind), l.tx.ref].filter(Boolean).join(' · '))),
                    h('span.num', money(Math.abs(l.amount))),
                  ),
                );
              }),
            )
          : h('div.section-empty', '暂无待核对交易。'),
      });

    const node = h(
      'div.stack.acct-stack',
      pageHeader({
        title: `对账：${account.name}`,
        crumbs: [
          { label: '银行账户', href: '#/banking' },
          { label: account.name, href: `#/banking/${account.id}` },
        ],
        subtitle: `对账单截止日期 ${date(rec.statementDate)}`,
        actions: [h('button.btn', { type: 'button', onClick: cancel }, '放弃'), h('button.btn', { type: 'button', onClick: leaveReconcile }, '暂存进度'), finishBtn],
      }),
      h(
        'div.acct-rec-bar',
        { role: 'status', 'aria-live': 'polite' },
        h('div', h('span.acct-rec-label', '对账单期末余额'), h('span.acct-rec-value', money(rec.statementBalance))),
        h('div', h('span.acct-rec-label', '已核对余额'), clearedEl),
        h('div.acct-rec-diff', h('span.acct-rec-label', '差额'), diffEl),
        h('div.acct-rec-count', countEl),
      ),
      h('div.acct-grid.even', table('存入与入账', deposits), table('付款与支出', withdrawals)),
    );
    update();
    return node;
  }

  show();
  return { node: root, title: store.get('accounts', id)?.name || '银行账户' };
}
