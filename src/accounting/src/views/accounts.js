/** Chart of accounts, and an account's register. */
import { el, swap } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { dataTable } from '../ui/table.js';
import { amountNode, dateText } from '../ui/format.js';
import { toast, toastError } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { openMenu } from '../ui/menu.js';
import { navigate } from '../ui/router.js';
import { download } from '../ui/dom.js';
import { selectInput } from '../ui/fields.js';
import { pageHead, splitButton, searchBox, emptyState, viewState } from './page.js';
import { store } from '../lib/store.js';
import { ACCOUNT_TYPES, isBalanceSheet, typeInfo, descendantIds } from '../lib/accounts.js';
import { typeLabel } from '../lib/txn.js';
import { PERIODS, periodRange, today } from '../lib/dates.js';
import { toCSV } from '../lib/csv.js';
import { openAccountForm } from '../forms/account.js';
import { openTxn, openTxnForm } from '../forms/index.js';

export function renderAccounts(main) {
  const st = viewState('accounts', { q: '', type: 'all', show: 'active' });
  const q = st.q.trim().toLowerCase();
  const rows = store.chart({ includeInactive: st.show !== 'active' })
    .filter(({ account: a }) => (st.type === 'all' || a.type === st.type) && (st.show !== 'inactive' || a.active === false))
    .filter(({ account: a }) => !q || `${a.number || ''} ${a.name} ${a.description || ''}`.toLowerCase().includes(q));
  const bankBalances = new Map();
  for (const l of store.bankLines.values()) bankBalances.set(l.accountId, true);
  const columns = [
    { key: 'name', label: '科目名称', primary: true, render: ({ account: a, depth }) => el('div', { style: { paddingLeft: `${depth * 20}px` } }, el('span.cell-main', {}, a.number ? `${a.number} ` : '', a.name), a.active === false ? el('span.badge', { style: { marginLeft: '8px' } }, '已停用') : null, a.role ? el('span.sr-only', {}, '（系统科目）') : null), sortable: false },
    { key: 'type', label: '科目类型', render: ({ account: a }) => ACCOUNT_TYPES[a.type].label, sortable: false },
    { key: 'desc', label: '说明', hideMobile: true, render: ({ account: a }) => el('span.truncate', { style: { maxWidth: '260px', display: 'inline-block' } }, a.description || ''), sortable: false },
    { key: 'balance', label: '余额', align: 'right', amount: true, render: ({ account: a }) => (isBalanceSheet(a.type) ? amountNode(store.accountBalance(a.id, { includeSubs: false })) : ''), sortable: false },
    {
      key: 'action', label: '操作', srLabel: '操作', className: 'actions-cell', sortable: false,
      render: ({ account: a }) => {
        const more = el('button.icon-btn', { type: 'button', 'aria-label': `更多关于 ${a.name} 的操作`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', html: icon('chevDown', 16) });
        more.addEventListener('click', () => openMenu(more, [
          { label: '编辑', icon: 'pencil', onClick: () => openAccountForm({ account: a }) },
          { label: '查看报表', icon: 'reports', onClick: () => navigate(`report/gl?accounts=${a.id}`) },
          a.type === 'bank' || a.type === 'creditCard' ? { label: '去对账', icon: 'scale', onClick: () => navigate(`reconcile/${a.id}`) } : null,
          a.active === false ? { label: '重新启用', onClick: () => store.saveAccount({ ...a, active: true }) } : null,
          !a.role ? { label: a.active === false ? '删除' : '停用或删除', icon: 'trash', danger: true, onClick: () => removeAccount(a) } : null,
        ].filter(Boolean), { align: 'end' }));
        return el('div.row', { style: { justifyContent: 'flex-end' } },
          el('a.row-link', { href: `#/register/${a.id}` }, isBalanceSheet(a.type) ? '查看明细账' : '查看报表'), more);
      },
    },
  ];
  const table = dataTable({
    columns, rows, rowKey: (r) => r.account.id, ariaLabel: '会计科目表',
    onRowClick: (r) => navigate(`register/${r.account.id}`),
    empty: emptyState({ iconName: 'bank', title: '无匹配的会计科目', text: '请尝试调整筛选条件。' }),
  });
  const exportCsv = () => download(toCSV([['科目编码', '科目名称', '科目类型', '说明', '余额'], ...rows.map(({ account: a }) => [a.number || '', store.accountName(a.id, { withNumber: false }), ACCOUNT_TYPES[a.type].label, a.description || '', isBalanceSheet(a.type) ? (store.accountBalance(a.id, { includeSubs: false }) / 100).toFixed(2) : ''])]), `chart-of-accounts-${today()}.csv`, 'text/csv');
  swap(main, el('div.page', {},
    pageHead({ title: '会计科目表', crumbs: [['财务会计', 'accounts'], ['会计科目表']], actions: [el('a.btn', { href: '#/report/accountList' }, '查看报表'), splitButton('新建科目', () => openAccountForm(), [{ label: '导出为 CSV', icon: 'download', onClick: exportCsv }])] }),
    el('div.toolbar', {},
      searchBox({ value: st.q, placeholder: '按名称或编码筛选', label: '筛选科目', onInput: (v) => { st.q = v; renderAccounts(main); main.querySelector('input[type="search"]')?.focus(); } }),
      selectInput({ options: [['all', '全部科目类型'], ...Object.entries(ACCOUNT_TYPES).map(([k, v]) => [k, v.label])], value: st.type, ariaLabel: '科目类型', onChange: (v) => { st.type = v; renderAccounts(main); } }),
      selectInput({ options: [['active', '启用中'], ['all', '全部'], ['inactive', '已停用']], value: st.show, ariaLabel: '显示状态', onChange: (v) => { st.show = v; renderAccounts(main); } }),
      el('div.toolbar-end', {}, el('button.icon-btn', { type: 'button', 'aria-label': '导出为 CSV', title: '导出为 CSV', html: icon('download', 18), onclick: exportCsv }), el('button.icon-btn', { type: 'button', 'aria-label': '打印', title: '打印', html: icon('printer', 18), onclick: () => window.print() }))),
    table.root));
}

async function removeAccount(a) {
  const inUse = store.accountInUse(a.id);
  const ok = await confirmDialog({
    title: inUse ? `确定要停用“${a.name}”吗？` : `确定要删除“${a.name}”吗？`,
    message: inUse ? '该科目已有交易记录或子科目，因此只能停用而无法删除，历史数据仍会保留在报表中。' : '该科目尚无任何交易记录，将被永久删除。',
    confirmLabel: inUse ? '停用' : '删除', danger: !inUse,
  });
  if (!ok) return;
  try {
    const r = store.deleteAccount(a.id);
    toast(r === 'inactive' ? '科目已停用' : '科目已删除');
  } catch (err) { toastError(err); }
}

export function renderRegister(main, route) {
  const a = store.account(route.params[0]);
  if (!a) {
    swap(main, el('div.page', {}, emptyState({ title: '未找到该科目', action: el('a.btn', { href: '#/accounts' }, '返回会计科目表') })));
    return;
  }
  const st = viewState(`register:${a.id}`, { period: 'all', q: '', subs: true });
  const range = periodRange(st.period, { now: today(), fiscalStartMonth: store.settings.fiscalStartMonth });
  const ids = st.subs ? [...descendantIds(a.id, [...store.accounts.values()])] : [a.id];
  const L = store.ledger('accrual');
  const reg = L.register(ids, range);
  const sign = typeInfo(a.type).sign;
  const bs = isBalanceSheet(a.type);
  const q = st.q.trim().toLowerCase();
  let rows = reg.rows;
  if (q) rows = rows.filter((r) => `${r.txn.num || ''} ${store.contactName(r.txn.contactId)} ${r.memo || r.txn.memo || ''} ${typeLabel(r.txn.type)}`.toLowerCase().includes(q));
  rows = rows.slice().reverse();
  const card = a.type === 'creditCard';
  const liability = sign < 0;
  const incLabel = a.type === 'bank' ? '存入' : card ? '消费' : liability ? '增加' : '增加';
  const decLabel = a.type === 'bank' ? '支出' : card ? '还款' : '减少';
  const columns = [
    { key: 'date', label: '日期', render: (r) => dateText(r.txn.date), sortable: false },
    { key: 'num', label: '参考编号', hideMobile: true, render: (r) => r.txn.num || r.txn.ref || '', sortable: false },
    { key: 'type', label: '类型', render: (r) => typeLabel(r.txn.type), sortable: false },
    { key: 'payee', label: '往来单位', primary: true, render: (r) => el('span.cell-main', {}, store.contactName(r.txn.contactId) || ''), sortable: false },
    { key: 'acct', label: '对方科目', hideMobile: true, render: (r) => store.splitName(r.txn, a.id), sortable: false },
    { key: 'memo', label: '摘要', hideMobile: true, render: (r) => el('span.truncate', { style: { maxWidth: '220px', display: 'inline-block' } }, r.memo || r.txn.memo || ''), sortable: false },
    { key: 'dec', label: decLabel, align: 'right', render: (r) => (r.amount * sign < 0 ? amountNode(-r.amount * sign) : ''), sortable: false },
    { key: 'inc', label: incLabel, align: 'right', render: (r) => (r.amount * sign > 0 ? amountNode(r.amount * sign) : ''), sortable: false },
    { key: 'rec', label: '状态', mobileLabel: '状态', render: (r) => { const s = store.reconcileStatus(r.txn.id, a.id); return s ? el('span.badge', { title: s === 'R' ? '已对账' : '已清分', class: s === 'R' ? 'badge-positive' : 'badge-info' }, s, el('span.sr-only', {}, s === 'R' ? ' 已对账' : ' 已清分')) : ''; }, sortable: false },
    bs ? { key: 'bal', label: '余额', align: 'right', amount: true, render: (r) => amountNode(r.balance * sign), sortable: false } : null,
  ].filter(Boolean);
  const table = dataTable({
    columns, rows, rowKey: (r) => `${r.txn.id}:${r.postingIdx}`, ariaLabel: `${a.name} 明细账`,
    onRowClick: (r) => openTxn(r.txn.id),
    empty: emptyState({ title: '该期间暂无交易记录', text: '使用此科目的交易记录将显示在这里。' }),
  });
  const newTypes = a.type === 'bank'
    ? [['费用支出', 'expense'], ['支票', 'check'], ['存入款项', 'deposit'], ['账户转账', 'transfer'], ['记账凭证', 'journal']]
    : a.type === 'creditCard' ? [['费用支出', 'expense'], ['信用卡退款', 'ccCredit'], ['信用卡还款', 'ccPayment'], ['记账凭证', 'journal']]
      : [['记账凭证', 'journal']];
  const draftFor = (type) => {
    if (type === 'deposit' || type === 'expense' || type === 'check' || type === 'ccCredit') return { accountId: a.id };
    if (type === 'transfer') return { fromId: a.id };
    if (type === 'ccPayment') return a.type === 'creditCard' ? { ccAccountId: a.id } : { bankAccountId: a.id };
    return {};
  };
  swap(main, el('div.page', {},
    pageHead({
      title: store.accountName(a.id),
      crumbs: [['会计科目表', 'accounts'], [a.name]],
      sub: bs ? el('div.register-balance', {}, el('span.kpi-label', {}, '期末余额'), el('span.kpi-value', {}, amountNode(reg.closing * sign))) : null,
      actions: [
        el('a.btn', { href: `#/report/gl?accounts=${a.id}` }, '查看报表'),
        a.type === 'bank' || a.type === 'creditCard' ? el('a.btn', { href: `#/reconcile/${a.id}` }, '对账') : null,
        el('button.btn', { type: 'button', onclick: () => openAccountForm({ account: a }) }, '编辑科目'),
        splitButton('记一笔', () => openTxnForm({ type: newTypes[0][1], draft: draftFor(newTypes[0][1]) }), newTypes.map(([l, t]) => ({ label: l, onClick: () => openTxnForm({ type: t, draft: draftFor(t) }) }))),
      ].filter(Boolean),
    }),
    el('div.toolbar', {},
      searchBox({ value: st.q, placeholder: '搜索摘要、往来单位或编号', label: '搜索明细账', onInput: (v) => { st.q = v; renderRegister(main, route); main.querySelector('input[type="search"]')?.focus(); } }),
      selectInput({ options: PERIODS.filter(([k]) => k !== 'custom'), value: st.period, ariaLabel: '日期范围', onChange: (v) => { st.period = v; renderRegister(main, route); } }),
      [...store.accounts.values()].some((x) => x.parentId === a.id) ? el('label.check', {}, el('input', { type: 'checkbox', checked: st.subs, onchange: (e) => { st.subs = e.target.checked; renderRegister(main, route); } }), '包含子科目') : null,
      el('div.toolbar-end', {}, el('span.muted', {}, `共 ${rows.length} 笔交易`))),
    table.root));
}
