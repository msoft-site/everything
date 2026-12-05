/** Recurring transactions, sales tax, and the audit log. */
import { el, swap } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { dataTable } from '../ui/table.js';
import { amountNode, dateText } from '../ui/format.js';
import { toast } from '../ui/toast.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { field, textInput, moneyInput } from '../ui/fields.js';
import { openMenu } from '../ui/menu.js';
import { navigate } from '../ui/router.js';
import { pageHead, emptyState, viewState, tabs } from './page.js';
import { store } from '../lib/store.js';
import { TXN_TYPES, typeLabel, txnTotal } from '../lib/txn.js';
import { describeSchedule, dueDates } from '../lib/recurring.js';
import { formatMoney } from '../lib/money.js';
import { today, periodRange, formatRange } from '../lib/dates.js';
import { salesTaxLiability } from '../lib/reports.js';
import { openRecurringForm } from '../forms/recurring.js';
import { openTxnForm, openTxn } from '../forms/index.js';
import { createFromTemplate, runRecurring } from '../lib/recurring-run.js';

// --------------------------------------------------------------- recurring

export function renderRecurring(main) {
  const rows = [...store.recurring.values()].sort((a, b) => (a.nextDate || '').localeCompare(b.nextDate || ''));
  const now = today();
  const columns = [
    { key: 'name', label: '模板名称', primary: true, render: (r) => el('span.cell-main', {}, r.name), sortable: false },
    { key: 'type', label: '交易类型', render: (r) => typeLabel(r.type), sortable: false },
    { key: 'mode', label: '执行方式', hideMobile: true, render: (r) => (r.mode === 'reminder' ? '到期提醒' : '定时自动'), sortable: false },
    { key: 'interval', label: '重复周期', hideMobile: true, render: (r) => describeSchedule(r), sortable: false },
    { key: 'prev', label: '上次生成日期', hideMobile: true, render: (r) => dateText(r.lastCreated), sortable: false },
    { key: 'next', label: '下次执行日期', render: (r) => (r.active === false ? el('span.badge', {}, '已暂停') : el('span', {}, dateText(r.nextDate), dueDates(r, now, 1).length ? el('span.badge.badge-warning', { style: { marginLeft: '8px' } }, '已到期') : null)), sortable: false },
    { key: 'name2', label: '客户或供应商', hideMobile: true, render: (r) => store.contactName(r.template?.contactId), sortable: false },
    { key: 'amount', label: '金额', align: 'right', amount: true, render: (r) => amountNode(txnTotal(r.template || {}, store.ctx())), sortable: false },
    {
      key: 'action', label: '操作', srLabel: '操作', className: 'actions-cell', sortable: false,
      render: (r) => {
        const b = el('button.btn.btn-sm', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, '操作', el('span', { html: icon('chevDown', 14) }));
        b.addEventListener('click', () => openMenu(b, [
          { label: '立即使用一次', icon: 'plus', onClick: () => openTxnForm({ type: r.type, draft: { ...structuredClone(r.template), date: today() } }) },
          { label: '按计划立即生成', icon: 'repeat', disabled: !dueDates(r, now, 1).length, onClick: () => { const n = runRecurring(store, { only: r.id, includeReminders: true }); toast(`已生成 ${n} 笔交易`); } },
          { label: '编辑计划', icon: 'pencil', onClick: () => openRecurringForm({ rule: r }) },
          { label: r.active === false ? '恢复执行' : '暂停', icon: r.active === false ? 'repeat' : 'ban', onClick: () => store.put('recurring', { ...r, active: r.active === false }) },
          { label: '复制模板', icon: 'copy', onClick: () => store.put('recurring', { ...structuredClone(r), id: undefined, name: `${r.name}（副本）`, count: 0 }) },
          'sep',
          { label: '删除', icon: 'trash', danger: true, onClick: async () => { if (await confirmDialog({ title: `确定要删除“${r.name}”吗？`, message: '此前已由该模板生成的交易记录仍会保留。', confirmLabel: '删除', danger: true })) store.remove('recurring', r.id); } },
        ], { align: 'end' }));
        return b;
      },
    },
  ];
  const table = dataTable({
    columns, rows, ariaLabel: '周期交易',
    onRowClick: (r) => openRecurringForm({ rule: r }),
    empty: emptyState({ iconName: 'repeat', title: '暂无周期交易模板', text: '打开任意销售发票、应付账单、费用支出或记账凭证，点击底部的“设为周期交易”即可将其保存为定期模板。' }),
  });
  swap(main, el('div.page', {},
    pageHead({ title: '周期交易', crumbs: [['财务会计', 'banking'], ['周期交易']], actions: [el('button.btn.btn-primary', { type: 'button', onclick: () => newTemplate() }, '新建模板')] }),
    table.root));
}

function newTemplate() {
  const types = ['invoice', 'bill', 'expense', 'check', 'deposit', 'transfer', 'journal', 'salesReceipt'];
  const pick = el('div.stack', {}, el('p', {}, '请选择要定期重复的交易类型。填写单据内容后，点击底部的“设为周期交易”即可保存。'),
    el('div.chip-row', { style: { flexWrap: 'wrap' } }, types.map((t) => el('button.chip', { type: 'button', onclick: () => { dlg.close(); openTxnForm({ type: t }); } }, TXN_TYPES[t].label))));
  const dlg = openDialog({ title: '新建周期交易模板', body: pick });
}

// --------------------------------------------------------------- sales tax

export function renderSalesTax(main) {
  const st = viewState('salestax', { period: 'lastQuarter' });
  const range = periodRange(st.period, { now: today(), fiscalStartMonth: store.settings.fiscalStartMonth });
  const rep = salesTaxLiability(store, range);
  const liability = store.accountBalance(store.roleAccount('salesTax'));
  const rates = store.taxRateList({ includeInactive: true });
  const columns = [
    { key: 'name', label: '税率名称', primary: true, render: (r) => el('span.cell-main', {}, r.name, r.active === false ? el('span.badge', { style: { marginLeft: '8px' } }, '已停用') : null), sortable: false },
    { key: 'agency', label: '税务机关', render: (r) => r.agency || '', sortable: false },
    { key: 'rate', label: '税率', align: 'right', render: (r) => `${(r.rate / 100).toFixed(r.rate % 100 ? 2 : 0)}%`, sortable: false },
    { key: 'action', label: '操作', srLabel: '操作', className: 'actions-cell', sortable: false, render: (r) => el('button.row-link', { type: 'button', onclick: () => editRate(r) }, '编辑') },
  ];
  const periodSel = el('select.select', { 'aria-label': '统计期间', onchange: (e) => { st.period = e.target.value; renderSalesTax(main); } },
    [['thisMonth', '本月'], ['lastMonth', '上月'], ['thisQuarter', '本季度'], ['lastQuarter', '上季度'], ['thisYear', '本年'], ['lastYear', '去年']].map(([v, l]) => el('option', { value: v, selected: st.period === v }, l)));
  const totalTax = rep.rows.at(-1).values[3];
  swap(main, el('div.page', {},
    pageHead({ title: '税费核算', crumbs: [['税费核算', 'sales-tax'], ['税费核算']], actions: [el('a.btn', { href: '#/report/salesTax' }, '应交税费报表'), el('button.btn', { type: 'button', onclick: () => editRate(null) }, '新增税率'), el('button.btn.btn-primary', { type: 'button', onclick: () => recordPayment(liability) }, '登记缴税')] }),
    el('div.stat-row', {},
      el('div.stat', {}, el('div.kpi-label', {}, '当前应交税额'), el('div.kpi-value', {}, formatMoney(liability))),
      el('div.stat', {}, el('div.kpi-label', {}, `已收税额 (${formatRange(range.from, range.to)})`), el('div.kpi-value', {}, formatMoney(totalTax)), el('div.field', { style: { marginTop: '6px' } }, periodSel))),
    el('h2.section-title', {}, '税率设置'),
    dataTable({ columns, rows: rates, ariaLabel: '税率列表', onRowClick: (r) => editRate(r), empty: emptyState({ iconName: 'percent', title: '暂无税率', text: '请添加您在销售时适用的税率。' }) }).root));
}

function editRate(rate) {
  const r = rate ? structuredClone(rate) : { name: '', rate: 0, agency: '', active: true };
  const name = textInput({ value: r.name });
  name.addEventListener('input', () => { r.name = name.value; });
  const agency = textInput({ value: r.agency || '' });
  agency.addEventListener('input', () => { r.agency = agency.value; });
  const pct = textInput({ value: r.rate ? String(r.rate / 100) : '', inputMode: 'decimal' });
  pct.addEventListener('input', () => { r.rate = Math.round((parseFloat(pct.value) || 0) * 100); });
  const active = el('label.check', {}, el('input', { type: 'checkbox', checked: r.active !== false, onchange: (e) => { r.active = e.target.checked; } }), '启用中');
  const dlg = openDialog({
    title: rate ? '编辑税率' : '新增税率',
    body: el('div.stack', {}, field('税率名称', name, { required: true }), el('div.form-grid', {}, field('税率 (%)', pct, { hint: '例如：13 或 6' }), field('主管税务机关', agency)), active),
    footer: el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.close() }, '取消'), el('button.btn.btn-primary', { type: 'button', onclick: () => { if (!r.name.trim()) { name.focus(); return; } store.put('taxRates', r); toast('税率已保存'); dlg.close(); } }, '保存')),
    initialFocus: name,
  });
}

function recordPayment(owed) {
  let amount = owed;
  const bank = store.accountsOfType('bank')[0]?.id;
  const amt = moneyInput({ value: owed, ariaLabel: '缴税金额', onChange: (v) => { amount = v || 0; } });
  const dlg = openDialog({
    title: '登记税款缴纳',
    body: el('div.stack', {}, el('p', {}, `当前应交税费余额为 ${formatMoney(owed)}。登记向税务机关缴纳的税款后，系统将从您的银行账户扣减并冲减“应交税费”。`), field('缴税金额', amt)),
    footer: el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.close() }, '取消'), el('button.btn.btn-primary', {
      type: 'button',
      onclick: () => {
        dlg.close();
        openTxnForm({ type: 'expense', draft: { accountId: bank, memo: '缴纳税款', lines: [{ accountId: store.roleAccount('salesTax'), amount, desc: '缴纳税款' }] } });
      },
    }, '继续')),
  });
}

// --------------------------------------------------------------- audit log

export function renderAudit(main) {
  const st = viewState('audit', { kind: 'all' });
  const items = [];
  const label = { txns: '交易', contacts: '往来单位', items: '商品/服务', accounts: '会计科目', rules: '对账规则', recurring: '周期模板', taxRates: '税率', recons: '对账记录' };
  for (const [col, name] of Object.entries(label)) {
    if (st.kind !== 'all' && st.kind !== col) continue;
    for (const r of store[col].values()) {
      const what = col === 'txns' ? `${typeLabel(r.type)}${r.num ? ` #${r.num}` : ''}${r.contactId ? `，${store.contactName(r.contactId)}` : ''}`
        : col === 'contacts' ? r.displayName : col === 'accounts' ? store.accountName(r.id) : col === 'recons' ? `${store.account(r.accountId)?.name || ''} 截至 ${r.statementDate}` : r.name;
      items.push({ id: `${col}:${r.id}`, col, name, what, at: r.updatedAt || r.createdAt || 0, created: (r.updatedAt || 0) - (r.createdAt || 0) < 1000, rec: r });
    }
  }
  items.sort((a, b) => b.at - a.at);
  const rows = items.slice(0, 2000);
  const columns = [
    { key: 'at', label: '变更时间', render: (r) => (r.at ? new Date(r.at).toLocaleString() : ''), sortable: false },
    { key: 'event', label: '操作类型', render: (r) => (r.created ? '新增' : '修改'), sortable: false },
    { key: 'name', label: '对象类型', render: (r) => r.name, sortable: false },
    { key: 'what', label: '名称/摘要', primary: true, render: (r) => el('span.cell-main', {}, r.what || ''), sortable: false },
    { key: 'amount', label: '金额', align: 'right', render: (r) => (r.col === 'txns' ? amountNode(store.total(r.rec)) : ''), sortable: false },
  ];
  swap(main, el('div.page', {},
    pageHead({ title: '审计日志', crumbs: [['财务会计', 'banking'], ['审计日志']] }),
    tabs([['all', '全部'], ['txns', '交易'], ['contacts', '往来单位'], ['accounts', '会计科目'], ['items', '商品服务']], st.kind, (k) => { st.kind = k; renderAudit(main); }, { label: '筛选' }),
    el('p.field-hint', { style: { marginBottom: '10px' } }, '按时间倒序展示账簿的最近变更记录（已删除的记录不在此列）。'),
    dataTable({
      columns, rows, ariaLabel: '审计日志',
      onRowClick: (r) => {
        if (r.col === 'txns') openTxn(r.rec.id);
        else if (r.col === 'contacts') navigate(`${r.rec.kind}/${r.rec.id}`);
        else if (r.col === 'accounts') navigate(`register/${r.rec.id}`);
      },
      empty: emptyState({ iconName: 'history', title: '暂无变更记录' }),
    }).root));
}

export { createFromTemplate };
