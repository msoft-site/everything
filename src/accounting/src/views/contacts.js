/** Customers and vendors: the list, and one contact's page. */
import { el, swap } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { dataTable, sortRows } from '../ui/table.js';
import { amountNode, statusBadge, dateText, initials } from '../ui/format.js';
import { toast, toastError } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { navigate } from '../ui/router.js';
import { download } from '../ui/dom.js';
import { pageHead, splitButton, searchBox, emptyState, viewState, tabs, menuButton } from './page.js';
import { store } from '../lib/store.js';
import { typeLabel } from '../lib/txn.js';
import { formatMoney } from '../lib/money.js';
import { today } from '../lib/dates.js';
import { toCSV } from '../lib/csv.js';
import { openContactForm } from '../forms/contact.js';
import { openTxnForm, openTxn } from '../forms/index.js';
import { openImport } from './importer.js';

export function renderContacts(main, route) {
  const kind = route.name === 'vendors' ? 'vendor' : 'customer';
  const Kind = kind === 'vendor' ? '供应商' : '客户';
  const st = viewState(`contacts:${kind}`, { q: '', show: 'active', sort: { key: 'name', dir: 'asc' } });
  const balances = store.contactBalances(kind);
  const info = store.docInfo();
  const now = today();
  const overdueBy = new Map();
  const openBy = new Map();
  for (const t of store.txns.values()) {
    if (t.voided || t.type !== (kind === 'vendor' ? 'bill' : 'invoice')) continue;
    const open = info.open.get(t.id) || 0;
    if (open <= 0) continue;
    openBy.set(t.contactId, (openBy.get(t.contactId) || 0) + 1);
    if (t.dueDate && t.dueDate < now) overdueBy.set(t.contactId, (overdueBy.get(t.contactId) || 0) + open);
  }
  const q = st.q.trim().toLowerCase();
  let rows = store.contactsOf(kind, { includeInactive: st.show !== 'active' }).filter((c) => (st.show !== 'inactive' || c.active === false));
  if (q) rows = rows.filter((c) => [c.displayName, c.company, c.email, c.phone].join(' ').toLowerCase().includes(q));
  const columns = [
    { key: 'name', label: Kind, primary: true, render: (c) => el('div', {}, el('div.cell-main', {}, c.displayName, c.active === false ? el('span.badge', { style: { marginLeft: '8px' } }, '已停用') : null), c.company && c.company !== c.displayName ? el('div.cell-sub', {}, c.company) : null), sortValue: (c) => c.displayName.toLowerCase() },
    { key: 'email', label: '电子邮箱', hideMobile: true, render: (c) => c.email || '', sortValue: (c) => c.email || '' },
    { key: 'phone', label: '联系电话', hideMobile: true, render: (c) => c.phone || c.mobile || '', sortable: false },
    { key: 'open', label: kind === 'vendor' ? '未付账单' : '未收发票', align: 'right', hideMobile: true, render: (c) => String(openBy.get(c.id) || ''), sortValue: (c) => openBy.get(c.id) || 0 },
    { key: 'overdue', label: '已逾期', align: 'right', hideMobile: true, render: (c) => (overdueBy.get(c.id) ? amountNode(overdueBy.get(c.id)) : ''), sortValue: (c) => overdueBy.get(c.id) || 0 },
    { key: 'balance', label: '未结余额', align: 'right', amount: true, render: (c) => amountNode(balances.get(c.id) || 0), sortValue: (c) => balances.get(c.id) || 0 },
    {
      key: 'action', label: '操作', srLabel: '操作', className: 'actions-cell', sortable: false,
      render: (c) => el('div.row', { style: { justifyContent: 'flex-end' } },
        kind === 'customer'
          ? el('button.row-link', { type: 'button', onclick: () => openTxnForm({ type: 'invoice', draft: { contactId: c.id } }) }, '开发票')
          : el('button.row-link', { type: 'button', onclick: () => openTxnForm({ type: 'bill', draft: { contactId: c.id } }) }, '录账单')),
    },
  ];
  rows = sortRows(rows, columns, st.sort);
  const totalOpen = rows.reduce((s, c) => s + (balances.get(c.id) || 0), 0);
  const totalOverdue = rows.reduce((s, c) => s + (overdueBy.get(c.id) || 0), 0);

  const table = dataTable({
    columns, rows, ariaLabel: `${Kind}列表`,
    sort: st.sort, onSort: (s) => { st.sort = s; renderContacts(main, route); },
    onRowClick: (c) => navigate(`${kind}/${c.id}`),
    empty: emptyState({ iconName: kind === 'vendor' ? 'vendor' : 'users', title: q ? '无匹配结果' : `暂无${Kind}`, text: q ? '请尝试其他搜索关键词。' : `添加您的${Kind}信息，方便开具单据、跟踪往来余额并生成统计报表。`, action: q ? null : el('button.btn.btn-primary', { type: 'button', onclick: () => openContactForm({ kind }) }, `添加${Kind}`) }),
  });

  const exportCsv = () => download(toCSV([
    ['显示名称', '公司名称', '名', '姓', '电子邮箱', '联系电话', '街道地址', '城市', '省/直辖市', '邮编', '国家/地区', '未结余额', '备注'],
    ...rows.map((c) => [c.displayName, c.company || '', c.firstName || '', c.lastName || '', c.email || '', c.phone || '', c.billAddr?.line1 || '', c.billAddr?.city || '', c.billAddr?.state || '', c.billAddr?.zip || '', c.billAddr?.country || '', ((balances.get(c.id) || 0) / 100).toFixed(2), c.notes || '']),
  ]), `${kind}s-${today()}.csv`, 'text/csv');

  swap(main, el('div.page', {},
    pageHead({
      title: Kind,
      crumbs: kind === 'vendor' ? [['采购支出', 'expenses'], ['供应商']] : [['销售应收', 'sales'], ['客户管理']],
      actions: [splitButton(`新建${Kind}`, () => openContactForm({ kind }), [{ label: `批量导入${Kind}`, icon: 'upload', onClick: () => openImport(kind === 'vendor' ? 'vendors' : 'customers') }, { label: '导出为 CSV', icon: 'download', onClick: exportCsv }])],
    }),
    el('div.stat-row', {},
      el('div.stat', {}, el('div.kpi-label', {}, '未结余额'), el('div.kpi-value', {}, formatMoney(totalOpen))),
      el('div.stat', {}, el('div.kpi-label', {}, '已逾期'), el('div.kpi-value', { class: totalOverdue ? 'neg' : '' }, formatMoney(totalOverdue))),
      el('div.stat', {}, el('div.kpi-label', {}, `${Kind}数量`), el('div.kpi-value', {}, String(rows.length)))),
    el('div.toolbar', {},
      searchBox({ value: st.q, placeholder: `搜索${Kind}`, label: `搜索${Kind}`, onInput: (v) => { st.q = v; renderContacts(main, route); main.querySelector('input[type="search"]')?.focus(); } }),
      el('select.select', { 'aria-label': '筛选状态', onchange: (e) => { st.show = e.target.value; renderContacts(main, route); } },
        ...[['active', '启用中'], ['all', '全部'], ['inactive', '已停用']].map(([v, l]) => el('option', { value: v, selected: st.show === v }, l)))),
    table.root));
}

export function renderContact(main, route) {
  const c = store.contact(route.params[0]);
  if (!c) {
    swap(main, el('div.page', {}, emptyState({ title: '未找到该往来单位', text: '可能已被删除。', action: el('a.btn', { href: '#/customers' }, '返回客户列表') })));
    return;
  }
  const kind = c.kind;
  const st = viewState(`contact:${c.id}`, { tab: 'txns' });
  const balance = store.contactBalances(kind).get(c.id) || 0;
  const info = store.docInfo();
  const now = today();
  let overdue = 0;
  const txns = store.txnList((t) => t.contactId === c.id || (t.lines || []).some((l) => l.contactId === c.id || l.customerId === c.id));
  for (const t of txns) if ((t.type === 'invoice' || t.type === 'bill') && !t.voided && t.dueDate && t.dueDate < now) overdue += Math.max(0, info.open.get(t.id) || 0);

  const columns = [
    { key: 'date', label: '日期', render: (t) => dateText(t.date), sortable: false },
    { key: 'type', label: '类型', primary: true, render: (t) => el('span.cell-main', {}, typeLabel(t.type)), sortable: false },
    { key: 'num', label: '编号', render: (t) => t.num || '', sortable: false },
    { key: 'due', label: '到期日', hideMobile: true, render: (t) => dateText(t.dueDate), sortable: false },
    { key: 'amount', label: '金额', align: 'right', amount: true, render: (t) => amountNode(store.total(t)), sortable: false },
    { key: 'open', label: '未结余额', align: 'right', render: (t) => (['invoice', 'bill', 'payment', 'billPayment', 'creditMemo', 'vendorCredit'].includes(t.type) ? amountNode(store.openBalance(t.id)) : ''), sortable: false },
    { key: 'status', label: '状态', render: (t) => statusBadge(store.status(t)), sortable: false },
  ];
  const table = dataTable({ columns, rows: txns, ariaLabel: `${c.displayName} 的交易记录`, onRowClick: (t) => openTxn(t.id), empty: emptyState({ title: '暂无交易记录', text: kind === 'vendor' ? '该供应商的账单和支出将显示在这里。' : '该客户的发票和收款记录将显示在这里。' }) });

  const addr = c.billAddr || {};
  const details = el('dl.keyval', {},
    c.company ? [el('dt', {}, '公司名称'), el('dd', {}, c.company)] : null,
    c.email ? [el('dt', {}, '电子邮箱'), el('dd', {}, el('a', { href: `mailto:${c.email}` }, c.email))] : null,
    c.phone ? [el('dt', {}, '联系电话'), el('dd', {}, el('a', { href: `tel:${c.phone}` }, c.phone))] : null,
    c.mobile ? [el('dt', {}, '手机号码'), el('dd', {}, c.mobile)] : null,
    c.website ? [el('dt', {}, '网站'), el('dd', {}, c.website)] : null,
    addr.line1 ? [el('dt', {}, '开票地址'), el('dd', { style: { whiteSpace: 'pre-line' } }, [addr.line1, addr.line2, [addr.city, addr.state, addr.zip].filter(Boolean).join(' '), addr.country].filter(Boolean).join('\n'))] : null,
    c.terms ? [el('dt', {}, '付款条款'), el('dd', {}, (store.settings.terms || []).find((t) => t.id === c.terms)?.name || '')] : null,
    kind === 'vendor' && c.defaultAccountId ? [el('dt', {}, '默认费用分类'), el('dd', {}, store.accountName(c.defaultAccountId))] : null,
    c.notes ? [el('dt', {}, '备注'), el('dd', { style: { whiteSpace: 'pre-line' } }, c.notes)] : null);

  const newItems = kind === 'customer'
    ? [['销售发票', 'invoice'], ['收款单', 'payment'], ['报价单', 'estimate'], ['销售收据', 'salesReceipt'], ['贷记凭证', 'creditMemo'], ['退款收据', 'refundReceipt']]
    : [['应付账单', 'bill'], ['费用支出', 'expense'], ['支票', 'check'], ['账单付款', 'billPayment'], ['采购订单', 'purchaseOrder'], ['供应商抵免单', 'vendorCredit']];

  const remove = async () => {
    const used = store.contactInUse(c.id);
    const ok = await confirmDialog({ title: used ? `确定要停用“${c.displayName}”吗？` : `确定要删除“${c.displayName}”吗？`, message: used ? '该往来单位已有交易记录，因此只能停用而无法删除，历史记录仍会保留在报表中。' : '该往来单位将被永久删除。', confirmLabel: used ? '停用' : '删除', danger: !used });
    if (!ok) return;
    try {
      const r = store.deleteContact(c.id);
      toast(r === 'inactive' ? '已停用' : '已删除');
      if (r === 'deleted') navigate(kind === 'vendor' ? 'vendors' : 'customers');
    } catch (err) { toastError(err); }
  };

  swap(main, el('div.page', {},
    pageHead({
      title: el('span.row', {}, el('span.avatar.avatar-lg', { 'aria-hidden': 'true' }, initials(c.displayName)), c.displayName),
      crumbs: kind === 'vendor' ? [['供应商', 'vendors'], [c.displayName]] : [['客户管理', 'customers'], [c.displayName]],
      actions: [
        el('button.btn', { type: 'button', onclick: () => openContactForm({ kind, contact: c }) }, '编辑'),
        menuButton('更多', [
          kind === 'customer' ? { label: '客户对账单', icon: 'printer', onClick: () => navigate(`report/openInvoices?contact=${c.id}`) } : null,
          { label: c.active === false ? '重新启用' : '停用', onClick: () => store.saveContact({ ...c, active: c.active === false }) },
          { label: '删除', icon: 'trash', danger: true, onClick: remove },
        ].filter(Boolean)),
        splitButton('新建交易', () => openTxnForm({ type: newItems[0][1], draft: { contactId: c.id } }), newItems.map(([label, type]) => ({ label, onClick: () => openTxnForm({ type, draft: { contactId: c.id } }) }))),
      ],
    }),
    el('div.stat-row', {},
      el('div.stat', {}, el('div.kpi-label', {}, '未结余额'), el('div.kpi-value', {}, formatMoney(balance))),
      el('div.stat', {}, el('div.kpi-label', {}, '已逾期'), el('div.kpi-value', { class: overdue ? 'neg' : '' }, formatMoney(overdue)))),
    tabs([['txns', '交易明细'], ['details', `${kind === 'vendor' ? '供应商' : '客户'}资料`]], st.tab, (k) => { st.tab = k; renderContact(main, route); }),
    st.tab === 'txns' ? table.root : el('div.card', {}, el('div.card-body', {}, details))));
}
