/**
 * One budget: a month-by-month plan per account, and budget vs actual.
 * The plan grid saves each cell as you leave it and updates totals in place,
 * so typing is never interrupted by a redraw.
 */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, card, select, field, moneyInput, stat, moreButton } from '../../ui/components.js';
import { formDialog, confirmDialog } from '../../ui/dialog.js';
import { openMenu } from '../../ui/menu.js';
import { toast } from '../../ui/toast.js';
import { currentRoute, navigate } from '../../ui/router.js';
import { centsToInput, parseMoney } from '../../core/money.js';
import { compareAccounts } from '../../core/accounts.js';
import { budgetVsActual, budgetForMonth } from '../../core/financials.js';
import { money, detailTabs, accountSelect, exportCSV, csvMoney } from '../common.js';
import { stmtCell, notFound } from './shared.js';
import { budgetTotals } from './budgets.js';

const MONTHS = Array.from({ length: 12 }, (_, i) => `${i + 1}月`);

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  const budget = store.get('budgets', id);
  if (!budget) return notFound('预算', { href: '#/budgets', label: '返回预算列表' });
  const propertyName = lookup.property(budget.propertyId)?.name || '已删除房产';

  const head = ctx.live(() => {
    const b = store.get('budgets', id);
    if (!b) return null;
    const t = budgetTotals(b);
    return [
      pageHeader({
        title: `${propertyName} · ${b.year}`,
        crumbs: [{ label: '预算管理', href: '#/budgets' }],
        subtitle: '年度预算',
        actions: [
          moreButton((btn) =>
            openMenu(btn, [
              { label: '导出为 CSV', icon: 'download', run: () => exportBudget(b) },
              { separator: true },
              { label: '删除预算', icon: 'trash', danger: true, run: () => removeBudget(b) },
            ]),
          ),
        ],
      }),
      h('div.stats', stat({ label: '预算收入', value: money(t.income) }), stat({ label: '预算支出', value: money(t.expense) }), stat({ label: '预算净额', value: money(t.net), tone: t.net < 0 ? 'danger' : 'success' })),
    ];
  }, ['budgets', 'accounts']);

  let period = 'ytd'; // budget vs actual period, kept across redraws
  const tabs = detailTabs(
    { query: currentRoute().query },
    [
      { id: 'plan', label: '月度计划' },
      { id: 'actual', label: '预算与实际对比' },
    ],
    (tab) => (tab === 'plan' ? planTab() : actualTab()),
    { label: '预算分页' },
  );

  async function removeBudget(b) {
    const ok = await confirmDialog({ title: '删除此预算？', message: `将删除 ${propertyName} 的 ${b.year} 年度预算，您的交易记录不会受到影响。`, confirmLabel: '删除', danger: true });
    if (!ok) return;
    const removed = store.remove('budgets', b.id);
    navigate('/budgets');
    toast('已删除预算', { action: { label: '撤销', run: () => store.restore('budgets', removed) } });
  }

  function exportBudget(b) {
    const lines = sortedLines(b);
    exportCSV(
      `budget-${propertyName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${b.year}`,
      [{ label: '科目', value: (l) => lookup.account(l.accountId)?.name || '' }, ...MONTHS.map((m, i) => ({ label: m, value: (l) => csvMoney(budgetForMonth(l, i + 1)) })), { label: '合计', value: (l) => csvMoney(yearOf(l)) }],
      lines,
    );
  }

  // ---- Plan grid -------------------------------------------------------------------------

  function sortedLines(b) {
    return (b.lines || []).filter((l) => lookup.account(l.accountId)).sort((x, y) => compareAccounts(lookup.account(x.accountId), lookup.account(y.accountId)));
  }

  const yearOf = (line) => {
    let s = 0;
    for (let m = 1; m <= 12; m++) s += budgetForMonth(line, m);
    return s;
  };

  /** Update one line with fn(months[]) and save. */
  function saveLine(accountId, fn) {
    store.patch('budgets', id, (b) => {
      b.lines = (b.lines || []).map((l) => {
        if (l.accountId !== accountId) return l;
        const months = Array.from({ length: 12 }, (_, i) => budgetForMonth(l, i + 1));
        return { accountId, months: fn(months) };
      });
      return b;
    });
  }

  function planTab() {
    const wrap = h('div.stack.acct-stack');
    const draw = () => wrap.replaceChildren(...planContent(store.get('budgets', id), draw));
    draw();
    return wrap;
  }

  function planContent(b, redraw) {
    const lines = sortedLines(b);
    const totalCells = { income: [], expense: [], net: [] };
    const rowTotals = new Map();
    const values = new Map(lines.map((l) => [l.accountId, Array.from({ length: 12 }, (_, i) => budgetForMonth(l, i + 1))]));

    function refreshTotals() {
      for (const kind of ['income', 'expense', 'net']) {
        for (let m = 0; m <= 12; m++) {
          let v = 0;
          for (const l of lines) {
            const t = lookup.account(l.accountId).type;
            const months = values.get(l.accountId);
            const cell = m === 12 ? months.reduce((s, x) => s + x, 0) : months[m];
            if (kind === 'net') v += t === 'income' ? cell : -cell;
            else if (t === kind) v += cell;
          }
          totalCells[kind][m].replaceChildren(stmtCell(v, { strong: true }));
        }
      }
      for (const [accId, el] of rowTotals) el.replaceChildren(h('span.num.strong', money(values.get(accId).reduce((s, x) => s + x, 0))));
    }

    const cellInput = (accountId, m, label) => {
      const months = values.get(accountId);
      const input = h('input.input.num.acct-cell', { type: 'text', inputmode: 'decimal', value: months[m] ? centsToInput(months[m]) : '', placeholder: '0', 'aria-label': label, autocomplete: 'off' });
      input.addEventListener('change', () => {
        const c = parseMoney(input.value) ?? 0;
        input.value = c ? centsToInput(c) : '';
        months[m] = c;
        saveLine(accountId, (arr) => ((arr[m] = c), arr));
        refreshTotals();
      });
      input.addEventListener('keydown', (e) => {
        // Enter moves down like a spreadsheet.
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const inputs = [...input.closest('table').querySelectorAll(`input[data-m="${m}"]`)];
        inputs[inputs.indexOf(input) + 1]?.focus();
      });
      input.dataset.m = String(m);
      return input;
    };

    const fill = async (accountId, name) => {
      const amt = moneyInput({ name: 'amount' });
      const res = await formDialog({
        title: '每月填入相同金额',
        submitLabel: '填充全部月份',
        body: h('div.stack', h('p.muted', `将「${name}」的全年 12 个月均设为同一金额。`), field('月度金额', amt, { required: true })),
        onSubmit: () => amt.cents,
      });
      if (res === null || res === true) return;
      saveLine(accountId, () => Array(12).fill(res));
      redraw();
    };

    const removeLine = (accountId) => {
      store.patch('budgets', id, (bb) => ((bb.lines = (bb.lines || []).filter((l) => l.accountId !== accountId)), bb));
      redraw();
    };

    const section = (type, title) => {
      const rows = lines.filter((l) => lookup.account(l.accountId).type === type);
      return [
        h('tr.acct-grid-section', h('th', { scope: 'rowgroup', colspan: 15 }, title)),
        rows.length
          ? rows.map((l) => {
              const a = lookup.account(l.accountId);
              const totalEl = h('td.r');
              rowTotals.set(l.accountId, totalEl);
              return h(
                'tr',
                h('th.acct-grid-name', { scope: 'row' }, h('span.truncate', a.name)),
                MONTHS.map((mLabel, m) => h('td', cellInput(l.accountId, m, `${a.name}，${mLabel}`))),
                totalEl,
                h(
                  'td.acct-act',
                  h('button.icon-btn.sm', {
                    type: 'button',
                    'aria-label': `${a.name} 的操作`,
                    onClick: (e) =>
                      openMenu(e.currentTarget, [
                        { label: '每月填入相同金额', icon: 'repeat', run: () => fill(l.accountId, a.name) },
                        { label: '从预算中移除', icon: 'trash', danger: true, run: () => removeLine(l.accountId) },
                      ]),
                  }, icon('more', 16)),
                ),
              );
            })
          : h('tr', h('td.subtle', { colspan: 15 }, `此预算暂未包含${type === 'income' ? '收入' : '支出'}科目。`)),
      ];
    };

    const totalRow = (kind, label) => {
      for (let m = 0; m <= 12; m++) totalCells[kind][m] = h('td.r');
      return h(`tr.acct-grid-total${kind === 'net' ? '.net' : ''}`, h('th', { scope: 'row' }, label), totalCells[kind].slice(0, 12), totalCells[kind][12], h('td'));
    };

    const used = new Set(lines.map((l) => l.accountId));
    const addSel = accountSelect({ value: '', empty: '向预算添加科目', filter: (a) => (a.type === 'income' || a.type === 'expense') && !used.has(a.id), 'aria-label': '待添加科目' });
    const addBtn = h('button.btn.sm', {
      type: 'button',
      onClick: () => {
        if (!addSel.value) return addSel.focus();
        const accountId = addSel.value;
        store.patch('budgets', id, (bb) => ((bb.lines = [...(bb.lines || []), { accountId, months: Array(12).fill(0) }]), bb));
        redraw();
        requestAnimationFrame(() => document.querySelector(`.acct-budget-grid input[aria-label^="${CSS.escape(lookup.account(accountId).name)}"]`)?.focus());
      },
    }, icon('plus', 14), '添加');

    const table = h(
      'table.table.acct-budget-grid',
      h('caption.sr-only', '按科目列示月度预算'),
      h('thead', h('tr', h('th', { scope: 'col' }, '科目'), MONTHS.map((m) => h('th.r', { scope: 'col' }, m)), h('th.r', { scope: 'col' }, '合计'), h('th', { scope: 'col' }, h('span.sr-only', '操作')))),
      h('tbody', section('income', '收入'), totalRow('income', '收入合计'), section('expense', '支出'), totalRow('expense', '支出合计')),
      h('tfoot', totalRow('net', '净额')),
    );
    refreshTotals();
    return [
      card({
        title: '月度预算计划',
        flush: true,
        actions: h('div.row.acct-wrap', addSel, addBtn),
        body: [h('div.table-wrap', { tabindex: '0', role: 'region', 'aria-label': '月度预算表格' }, table), h('p.acct-hint', '离开单元格即自动保存，按 Enter 键可快速跳至下一行。')],
      }),
    ];
  }

  // ---- Budget vs actual -------------------------------------------------------------------

  function actualTab() {
    const region = ctx.live(() => actualContent(), ['transactions', 'budgets', 'accounts']);
    return region;

    function actualContent() {
      const b = store.get('budgets', id);
      if (!b) return null;
      const y = Number(b.year);
      const today = app.today();
      const ranges = {
        ytd: [`${y}-01-01`, today.slice(0, 4) === String(y) ? today : `${y}-12-31`],
        year: [`${y}-01-01`, `${y}-12-31`],
        q1: [`${y}-01-01`, `${y}-03-31`],
        q2: [`${y}-04-01`, `${y}-06-30`],
        q3: [`${y}-07-01`, `${y}-09-30`],
        q4: [`${y}-10-01`, `${y}-12-31`],
      };
      // A year that has not started has no year to date yet.
      const future = y > Number(today.slice(0, 4));
      const shown = future && period === 'ytd' ? 'year' : period;
      const sel = select({
        value: shown,
        'aria-label': '统计周期',
        options: [
          ...(future ? [] : [{ value: 'ytd', label: '本年至今' }]),
          { value: 'year', label: '全年' },
          { value: 'q1', label: '第一季度' },
          { value: 'q2', label: '第二季度' },
          { value: 'q3', label: '第三季度' },
          { value: 'q4', label: '第四季度' },
        ],
      });
      sel.addEventListener('change', () => {
        period = sel.value;
        region.redraw();
        region.querySelector('select')?.focus();
      });
      // Year to date compares whole months: the budget for the current
      // month counts in full once the month has started.
      const [from, to] = ranges[shown];
      const r = budgetVsActual(store, { budgetId: id, from, to });
      const varCell = (v) => h(`span.num.${v >= 0 ? 'acct-good' : 'acct-bad'}`, `${v >= 0 ? '+' : '-'}${money(Math.abs(v))}`);
      const pctCell = (row) => (row.pct === null ? h('span.subtle', '未设预算') : h('span.num', `${Math.round(row.pct * 100)}%`));
      const group = (type, title) => {
        const rows = r.rows.filter((x) => x.type === type);
        const t = r.totals[type];
        const v = type === 'income' ? t.actual - t.budget : t.budget - t.actual;
        return [
          h('tr.acct-grid-section', h('th', { scope: 'rowgroup', colspan: 5 }, title)),
          rows.map((x) => h('tr', h('th', { scope: 'row' }, h('a', { href: `#/accounts/${x.accountId}` }, x.name)), h('td.r', h('span.num', money(x.budget))), h('td.r', h('span.num', money(x.actual))), h('td.r', varCell(x.variance)), h('td.r', pctCell(x)))),
          h('tr.acct-grid-total', h('th', { scope: 'row' }, `${title}合计`), h('td.r', stmtCell(t.budget, { strong: true })), h('td.r', stmtCell(t.actual, { strong: true })), h('td.r', varCell(v)), h('td.r', t.budget ? h('span.num', `${Math.round((t.actual / t.budget) * 100)}%`) : '')),
        ];
      };
      const netVar = r.totals.net.actual - r.totals.net.budget;
      return card({
        title: '预算与实际对比',
        flush: true,
        actions: sel,
        body: h(
          'div.table-wrap',
          { tabindex: '0', role: 'region', 'aria-label': '预算与实际对比' },
          h(
            'table.table.acct-bva',
            h('caption.sr-only', '预算与实际对比'),
            h('thead', h('tr', h('th', { scope: 'col' }, '科目'), h('th.r', { scope: 'col' }, '预算'), h('th.r', { scope: 'col' }, '实际'), h('th.r', { scope: 'col' }, '差异'), h('th.r', { scope: 'col' }, '执行率'))),
            h('tbody', group('income', '收入'), group('expense', '支出')),
            h('tfoot', h('tr.acct-grid-total.net', h('th', { scope: 'row' }, '净额'), h('td.r', stmtCell(r.totals.net.budget, { strong: true })), h('td.r', stmtCell(r.totals.net.actual, { strong: true })), h('td.r', varCell(netVar)), h('td'))),
          ),
        ),
      });
    }
  }

  return { node: h('div.page.acct-page', h('div.stack.acct-stack', head, tabs.node)), title: `${propertyName} 预算` };
}
