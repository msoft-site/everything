/** Reconcile: start (pick account, statement date and balance), then tick off transactions. */
import { el, swap } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { field, moneyInput, dateInput, selectInput } from '../ui/fields.js';
import { amountNode, dateText } from '../ui/format.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { navigate } from '../ui/router.js';
import { pageHead, emptyState, viewState, tabs, pageDraft } from './page.js';
import { openTxn } from '../forms/index.js';
import { store } from '../lib/store.js';
import { typeLabel } from '../lib/txn.js';
import { formatMoney } from '../lib/money.js';
import { formatDate, today, endOfMonth, addMonths } from '../lib/dates.js';
import { typeInfo } from '../lib/accounts.js';
import { candidates, summarize, finishRecord, lastReconciliation, draftReconciliation, beginningBalance, undoLast } from '../lib/reconcile.js';

export function renderReconcile(main, route) {
  const accounts = store.accountsOfType('bank', 'creditCard', 'otherCurrentAsset');
  const accountId = route.params[0];
  if (!accountId) return renderStart(main, route, accounts);
  const account = store.account(accountId);
  if (!account) return renderStart(main, route, accounts);
  const draft = draftReconciliation(store, accountId);
  if (!draft) return renderStart(main, route, accounts, accountId);
  return renderSession(main, account, draft);
}

function renderStart(main, route, accounts, preselect = null) {
  // What the user has entered so far survives a re-render (a change synced
  // from another tab or device) for as long as they stay on this page.
  const form = pageDraft(route, 'reconcileStart', () => {
    const accountId = preselect || accounts[0]?.id || null;
    const l = accountId ? lastReconciliation(store, accountId) : null;
    return { accountId, statementDate: l ? endOfMonth(addMonths(l.statementDate, 1)) : endOfMonth(addMonths(today(), -1)), ending: null };
  });
  let { accountId, statementDate, ending } = form;
  const last = () => (accountId ? lastReconciliation(store, accountId) : null);
  const sel = selectInput({ options: accounts.map((a) => [a.id, a.name]), value: accountId, ariaLabel: '账户', onChange: (v) => { accountId = form.accountId = v; paintInfo(); } });
  const date = dateInput({ value: statementDate, ariaLabel: '对账截止日期', onChange: (v) => { statementDate = form.statementDate = v; } });
  const end = moneyInput({ value: ending, allowNegative: true, ariaLabel: '期末余额', onChange: (v) => { ending = form.ending = v; } });
  const info = el('div.keyval');
  function paintInfo() {
    const l = last();
    const sign = typeInfo(store.account(accountId)?.type).sign;
    info.replaceChildren(
      el('dt', {}, '期初余额'), el('dd', {}, formatMoney(beginningBalance(store, accountId) * sign)),
      el('dt', {}, '上次对账截止日期'), el('dd', {}, l ? formatDate(l.statementDate) : '从未对账'));
  }
  if (accountId) paintInfo();
  const history = [...store.recons.values()].filter((r) => r.status === 'done').sort((a, b) => b.statementDate.localeCompare(a.statementDate));
  swap(main, el('div.page', {},
    pageHead({ title: '账目对账', crumbs: [['财务会计', 'banking'], ['账目对账']], actions: [el('a.btn', { href: '#/report/reconDiscrepancy' }, '对账后变动检查')] }),
    !accounts.length ? emptyState({ iconName: 'scale', title: '暂无可对账的账户', text: '请先添加银行存款或信用卡账户。' }) : el('div.recon-start', {},
      el('div.card', {}, el('div.card-body.stack', {},
        el('h2', { style: { fontSize: '17px' } }, '您要对哪个账户进行对账？'),
        field('账户', sel),
        info,
        el('h2', { style: { fontSize: '17px', marginTop: '8px' } }, '输入对账单信息'),
        el('p.field-hint', {}, '请输入银行或信用卡对账单上的期末日期和期末余额。'),
        el('div.form-grid', {}, field('期末余额', end, { required: true }), field('对账截止日期', date, { required: true })),
        el('div', {}, el('button.btn.btn-primary', {
          type: 'button',
          onclick: () => {
            if (ending === null || ending === undefined) { toast('请输入对账单期末余额。'); end.input.focus(); return; }
            const existing = draftReconciliation(store, accountId);
            store.put('recons', { ...(existing || {}), accountId, statementDate, endingBalance: ending, status: 'draft', clearedIds: existing?.clearedIds || autoTick(accountId, statementDate) });
            navigate(`reconcile/${accountId}`);
          },
        }, '开始对账')))),
      history.length ? el('div.card', {}, el('div.card-head', {}, el('h2.card-title', {}, '历史对账记录')), el('div.card-body', {},
        el('table.grid', {},
          el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, '账户'), el('th', { scope: 'col' }, '对账截止日期'), el('th.num', { scope: 'col' }, '期末余额'), el('th.num', { scope: 'col' }, '差异调整'), el('th', { scope: 'col' }, el('span.sr-only', {}, '操作')))),
          el('tbody', {}, history.slice(0, 20).map((r) => el('tr', {},
            el('td', {}, store.account(r.accountId)?.name || ''),
            el('td', {}, formatDate(r.statementDate)),
            el('td.num', {}, formatMoney(r.endingBalance)),
            el('td.num', {}, r.adjustmentId ? formatMoney(store.total(store.txn(r.adjustmentId) || {}) || 0) : ''),
            el('td.actions-cell', {}, lastReconciliation(store, r.accountId)?.id === r.id ? el('button.row-link', { type: 'button', onclick: async () => {
              if (await confirmDialog({ title: '撤销此次对账？', message: '撤销后，本次对账的交易将恢复为未对账状态。如果此前误操作完成了对账，可以使用此功能撤回。', confirmLabel: '确定撤销', danger: true })) { undoLast(store, r.accountId); toast('已撤销对账'); }
            } }, '撤销') : null))))))) : null)));
}

/** Pre-tick what the bank feed already cleared, up to the statement date. */
function autoTick(accountId, statementDate) {
  return candidates(store, accountId, statementDate).filter((c) => c.cleared).map((c) => c.txn.id);
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function renderSession(main, account, draft) {
  const st = viewState(`recon:${draft.id}`, { tab: 'all' });
  const selected = new Set(draft.clearedIds || []);
  const items = candidates(store, account.id, draft.statementDate);
  const sign = typeInfo(account.type).sign;
  const card = account.type === 'creditCard';
  const sum = summarize(store, account.id, { endingBalance: draft.endingBalance, selected, items });
  const save = () => store.put('recons', { ...draft, clearedIds: [...selected] }, { silent: true });

  const header = el('div.recon-summary', {},
    el('div.recon-figure', {}, el('div.kpi-label', {}, '对账单期末余额'), el('div.kpi-value', {}, formatMoney(sum.ending))),
    el('div.recon-op', { 'aria-hidden': 'true' }, '-'),
    el('div.recon-figure', {}, el('div.kpi-label', {}, '已勾对余额'), el('div.kpi-value', {}, formatMoney(sum.cleared)),
      el('div.cell-sub', {}, `期初 ${formatMoney(sum.beginning)} + ${sum.nIn} 笔${card ? '消费' : '存入'} ${formatMoney(sum.increases)} - ${sum.nOut} 笔${card ? '还款' : '支出'} ${formatMoney(sum.decreases)}`)),
    el('div.recon-op', { 'aria-hidden': 'true' }, '='),
    el('div.recon-figure', { role: 'status', 'aria-live': 'polite' }, el('div.kpi-label', {}, '差额'), el(`div.kpi-value${sum.difference ? '.neg' : ''}`, {}, formatMoney(sum.difference)), sum.difference === 0 ? el('div.cell-sub', { style: { color: 'var(--positive)' } }, el('span', { html: icon('ok', 13) }), ' 账实已平衡') : null));

  let list = items;
  if (st.tab === 'in') list = items.filter((c) => c.amount * sign > 0);
  if (st.tab === 'out') list = items.filter((c) => c.amount * sign < 0);
  const table = el('table.grid', { 'aria-label': '待对账交易' });
  const allBox = el('input', { type: 'checkbox', 'aria-label': '全选' });
  allBox.checked = list.length > 0 && list.every((c) => selected.has(c.txn.id));
  allBox.addEventListener('change', () => { for (const c of list) if (allBox.checked) selected.add(c.txn.id); else selected.delete(c.txn.id); save(); rerender(); });
  table.append(el('thead', {}, el('tr', {},
    el('th', { scope: 'col' }, '日期'), el('th', { scope: 'col' }, '清分来源'), el('th', { scope: 'col' }, '类型'), el('th', { scope: 'col' }, '编号'), el('th', { scope: 'col' }, '往来单位'), el('th', { scope: 'col' }, '摘要'),
    el('th.num', { scope: 'col' }, card ? '消费' : '支出'), el('th.num', { scope: 'col' }, card ? '还款' : '存入'), el('th.check-cell', { scope: 'col' }, allBox))));
  const tb = el('tbody');
  for (const c of list) {
    const on = selected.has(c.txn.id);
    const cb = el('input', { type: 'checkbox', checked: on, 'aria-label': `勾选 ${typeLabel(c.txn.type)} ${formatDate(c.txn.date)} ${formatMoney(Math.abs(c.amount))}` });
    cb.addEventListener('change', () => { if (cb.checked) selected.add(c.txn.id); else selected.delete(c.txn.id); save(); rerender(); });
    const natural = c.amount * sign;
    const tr = el('tr.clickable', { class: on ? 'is-selected' : '' },
      el('td', {}, dateText(c.txn.date)), el('td', {}, c.cleared ? '银行流水' : ''), el('td', {}, el('button.row-link', { type: 'button', onclick: () => openTxn(c.txn.id) }, typeLabel(c.txn.type))), el('td', {}, c.txn.num || c.txn.ref || ''),
      el('td', {}, store.contactName(c.txn.contactId)), el('td', {}, el('span.truncate', { style: { maxWidth: '220px', display: 'inline-block' } }, c.txn.memo || '')),
      el('td.num', {}, card ? (natural > 0 ? amountNode(natural) : '') : (natural < 0 ? amountNode(-natural) : '')),
      el('td.num', {}, card ? (natural < 0 ? amountNode(-natural) : '') : (natural > 0 ? amountNode(natural) : '')),
      el('td.check-cell', {}, cb));
    tr.addEventListener('click', (e) => { if (!e.target.closest('button, input')) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); } });
    tb.append(tr);
  }
  table.append(tb);

  const finish = async () => {
    let adjustmentId = null;
    if (sum.difference !== 0) {
      const ok = await confirmDialog({ title: '账簿与对账单尚有差额', message: `当前差额为 ${formatMoney(sum.difference)}。您可以继续核对查找原因，或直接生成一笔“对账差异调整”分录使账实相符。`, confirmLabel: '生成调整分录并完成', cancelLabel: '继续核对' });
      if (!ok) return;
      const diffDebit = sum.difference * sign; // natural -> debit sign
      const disc = store.roleAccount('reconDiscrepancy');
      const adj = store.saveTxn({ type: 'journal', date: draft.statementDate, num: store.nextNumber('journal'), memo: `${account.name} 对账差异调整`, lines: [
        { accountId: account.id, debit: Math.max(diffDebit, 0), credit: Math.max(-diffDebit, 0), desc: '对账差异调整' },
        { accountId: disc, debit: Math.max(-diffDebit, 0), credit: Math.max(diffDebit, 0), desc: '对账差异调整' },
      ] }, { allowLocked: true });
      adjustmentId = adj.id;
      selected.add(adj.id);
    }
    const rec = finishRecord(store, { accountId: account.id, statementDate: draft.statementDate, endingBalance: draft.endingBalance, selected, draftId: draft.id, adjustmentId });
    store.put('recons', rec);
    toast(`${account.name} 已完成截至 ${formatDate(draft.statementDate)} 的对账`);
    navigate('reconcile');
  };

  function rerender() { renderSession(main, account, store.recons.get(draft.id) || draft); }

  swap(main, el('div.page', {},
    pageHead({
      title: `对账：${account.name}`,
      crumbs: [['账目对账', 'reconcile'], [account.name]],
      sub: el('span.muted', {}, `对账截止日期 ${formatDate(draft.statementDate)}`),
      actions: [
        el('button.btn', { type: 'button', onclick: () => { store.put('recons', { ...draft, status: 'draft' }); toast('已暂存对账进度'); navigate('reconcile'); } }, '暂存进度'),
        el('button.btn', { type: 'button', onclick: async () => { if (await confirmDialog({ title: '取消本次对账？', message: '本次对账的勾选记录将被丢弃。', confirmLabel: '放弃对账', danger: true })) { store.remove('recons', draft.id); navigate('reconcile'); } } }, '取消'),
        el('button.btn.btn-primary', { type: 'button', onclick: finish }, '完成对账'),
      ],
    }),
    header,
    tabs([['all', '全部', items.length], ['out', card ? '还款' : '支出', items.filter((c) => c.amount * sign < 0).length], ['in', card ? '消费' : '存入', items.filter((c) => c.amount * sign > 0).length]], st.tab, (k) => { st.tab = k; rerender(); }, { label: '筛选交易' }),
    items.length ? el('div.table-wrap', {}, el('div.table-scroll', {}, table)) : emptyState({ iconName: 'ok', title: '暂无待对账交易', text: '截至该对账日期的所有交易均已完成对账。' })));
}
