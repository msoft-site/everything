/** Budgets by property and year, with year-to-date variance. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, dataTable, emptyState, field, select } from '../../ui/components.js';
import { formDialog } from '../../ui/dialog.js';
import { toast } from '../../ui/toast.js';
import { navigate } from '../../ui/router.js';
import { budgetVsActual, incomeStatement, budgetForMonth } from '../../core/financials.js';
import { money, propertySelect } from '../common.js';
import { stmtCell } from './shared.js';

/** Totals of a budget for a whole year. */
export function budgetTotals(budget) {
  let income = 0;
  let expense = 0;
  for (const line of budget.lines || []) {
    const a = lookup.account(line.accountId);
    let year = 0;
    for (let m = 1; m <= 12; m++) year += budgetForMonth(line, m);
    if (a?.type === 'income') income += year;
    else if (a?.type === 'expense') expense += year;
  }
  return { income, expense, net: income - expense };
}

export function render(ctx) {
  const store = app.store;

  const body = ctx.live(() => {
    const today = app.today();
    const rows = store
      .all('budgets')
      .slice()
      .sort((a, b) => b.year - a.year || (lookup.property(a.propertyId)?.name || '').localeCompare(lookup.property(b.propertyId)?.name || ''))
      .map((b) => {
        const t = budgetTotals(b);
        const y = String(b.year);
        const to = today.slice(0, 4) === y ? today : `${y}-12-31`;
        const bva = String(b.year) <= today.slice(0, 4) ? budgetVsActual(store, { budgetId: b.id, from: `${y}-01-01`, to }) : null;
        const variance = bva ? bva.totals.net.actual - bva.totals.net.budget : 0;
        return { b, ...t, variance, ytd: !!bva };
      });
    return h(
      'section.card.list-card',
      { 'aria-label': '预算列表' },
      dataTable({
        caption: '预算列表',
        rows,
        rowHref: (r) => `#/budgets/${r.b.id}`,
        columns: [
          { id: 'prop', label: '房产', render: (r) => h('span.primary-link', lookup.property(r.b.propertyId)?.name || '已删除房产') },
          { id: 'year', label: '年份', render: (r) => String(r.b.year) },
          { id: 'inc', label: '预算收入', align: 'r', render: (r) => h('span.num', money(r.income)) },
          { id: 'exp', label: '预算支出', align: 'r', render: (r) => h('span.num', money(r.expense)) },
          { id: 'net', label: '预算净额', align: 'r', render: (r) => stmtCell(r.net, { strong: true }) },
          { id: 'var', label: '截至目前净差异', align: 'r', render: (r) => (r.ytd ? h(`span.num.${r.variance >= 0 ? 'acct-good' : 'acct-bad'}`, `${r.variance >= 0 ? '+' : '-'}${money(Math.abs(r.variance))}`) : h('span.subtle', '尚未开始')) },
        ],
        mobile: (r) =>
          h('a.mobile-row', { href: `#/budgets/${r.b.id}` }, h('div.grow', h('div.m-title', lookup.property(r.b.propertyId)?.name || '已删除房产'), h('div.m-sub', `${r.b.year} · 预算净额 ${money(r.net)}`)), h('div.m-end', r.ytd ? h(`span.num.${r.variance >= 0 ? 'acct-good' : 'acct-bad'}`, money(r.variance)) : null)),
        empty: emptyState({
          icon: 'calculator',
          title: '暂无预算',
          text: '为每处房产制定年度收支预算，并实时追踪实际执行偏差。',
          headingLevel: 3,
          actions: [h('button.btn.primary', { type: 'button', onClick: newBudget }, icon('plus', 16), '新建预算')],
        }),
      }),
    );
  }, ['budgets', 'transactions', 'accounts', 'properties']);

  return {
    node: h('div.page.acct-page', pageHeader({ title: '预算管理', actions: [h('button.btn.primary', { type: 'button', onClick: newBudget }, icon('plus', 16), '新建预算')] }), body),
    title: '预算管理',
  };
}

/** Create a budget; offers to start from last year's actual results. */
export async function newBudget({ propertyId = '' } = {}) {
  const store = app.store;
  const thisYear = Number(app.today().slice(0, 4));
  const property = propertySelect({ name: 'propertyId', value: propertyId });
  const year = select({ name: 'year', value: String(thisYear), options: [thisYear - 1, thisYear, thisYear + 1].map((y) => ({ value: String(y), label: String(y) })) });
  const start = select({
    name: 'start',
    value: 'actuals',
    options: [
      { value: 'actuals', label: '基于去年实际收支' },
      { value: 'copy', label: '复制去年预算' },
      { value: 'blank', label: '空白预算' },
    ],
  });
  const res = await formDialog({
    title: '新建预算',
    submitLabel: '创建预算',
    body: h('div.form-grid', field('房产', property, { required: true, span2: true }), field('年份', year), field('初始数据来源', start)),
    onSubmit: () => {
      const y = Number(year.value);
      const pid = property.value;
      const id = `bg-${pid}-${y}`;
      if (store.get('budgets', id)) {
        toast('该房产本年度已有预算，正在为您打开。');
        return store.get('budgets', id);
      }
      let lines = [];
      if (start.value === 'copy') {
        const prev = store.get('budgets', `bg-${pid}-${y - 1}`);
        lines = prev ? structuredClone(prev.lines || []) : [];
        if (!prev) toast('去年暂无预算，已为您创建空白预算。');
      } else if (start.value === 'actuals') {
        const is = incomeStatement(store, { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, propertyIds: [pid] });
        lines = [...is.income, ...is.expense].map((r) => ({ accountId: r.accountId, monthly: Math.round(r.amount / 1200) * 100 }));
      }
      return store.put('budgets', { id, propertyId: pid, year: y, lines });
    },
  });
  if (res && res !== true) navigate(`/budgets/${res.id}`);
  return res;
}
