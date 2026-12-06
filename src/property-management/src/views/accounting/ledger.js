/** General ledger: every transaction, newest first, with filters. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { pageHeader, searchBox, select, dataTable, emptyState, moreButton } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { setQuery } from '../../ui/router.js';
import { TX_KINDS } from '../../core/ledger.js';
import { matches } from '../../core/format.js';
import { money, date, propertySelect, accountSelect, exportCSV, csvMoney, rememberSort, saveSort } from '../common.js';
import { kindLabel, txTitle, txTotal, txPropertyName, voidPill, runTx } from './shared.js';

export function render(ctx) {
  const store = app.store;
  const q = ctx.query;
  const state = {
    q: q.q || '',
    kind: q.kind || '',
    property: q.property || '',
    account: q.account || '',
    from: q.from || '',
    to: q.to || '',
    voided: q.voided === '1',
    sort: rememberSort('ledger', { id: 'date', dir: 'desc' }),
  };

  const set = (patch) => {
    Object.assign(state, patch);
    setQuery({ q: state.q, kind: state.kind, property: state.property, account: state.account, from: state.from, to: state.to, voided: state.voided ? '1' : '' });
    results.redraw();
  };

  const search = searchBox({ value: state.q, placeholder: '搜索备注、参考号、租户或供应商', label: '搜索交易', onInput: (v) => set({ q: v }) });
  const kind = select({ value: state.kind, options: [{ value: '', label: '全部类型' }, ...Object.entries(TX_KINDS).map(([value, label]) => ({ value, label }))], 'aria-label': '交易类型' });
  kind.addEventListener('change', () => set({ kind: kind.value }));
  const property = propertySelect({ value: state.property, empty: '全部房产', 'aria-label': '房产' });
  property.addEventListener('change', () => set({ property: property.value }));
  const account = accountSelect({ value: state.account, empty: '全部科目', 'aria-label': '科目' });
  account.addEventListener('change', () => set({ account: account.value }));
  const from = h('input.input', { type: 'date', value: state.from, 'aria-label': '开始日期' });
  const to = h('input.input', { type: 'date', value: state.to, 'aria-label': '结束日期' });
  from.addEventListener('change', () => set({ from: from.value }));
  to.addEventListener('change', () => set({ to: to.value }));
  const voided = h('input', { type: 'checkbox', checked: state.voided });
  voided.addEventListener('change', () => set({ voided: voided.checked }));

  function filtered() {
    return store.all('transactions').filter((t) => {
      if (t.voided && !state.voided) return false;
      if (state.kind && t.kind !== state.kind) return false;
      if (state.from && t.date < state.from) return false;
      if (state.to && t.date > state.to) return false;
      if (state.property && t.propertyId !== state.property && !t.lines.some((l) => l.propertyId === state.property)) return false;
      if (state.account && !t.lines.some((l) => l.accountId === state.account)) return false;
      if (state.q && !matches(`${t.memo} ${t.ref} ${txTitle(t)} ${kindLabel(t.kind)}`, state.q)) return false;
      return true;
    });
  }

  const results = ctx.live(() => {
    const rows = filtered();
    const total = rows.reduce((s, t) => s + (t.voided ? 0 : txTotal(t)), 0);
    const any = store.all('transactions').length;
    return [
      h('div.acct-results-meta', h('span', { role: 'status' }, `共 ${rows.length.toLocaleString()} 笔交易`), rows.length ? h('span.subtle', `合计 ${money(total)}`) : null),
      dataTable({
        caption: '交易明细',
        rows,
        sort: state.sort,
        onSort: (s) => {
          state.sort = s;
          saveSort('ledger', s);
          results.redraw();
        },
        rowHref: (t) => `#/transactions/${t.id}`,
        columns: [
          { id: 'date', label: '日期', sort: (t) => `${t.date}|${t.createdAt || ''}`, render: (t) => h('span.nowrap', date(t.date)) },
          { id: 'kind', label: '类型', sort: (t) => kindLabel(t.kind), render: (t) => h('span.nowrap', kindLabel(t.kind), t.voided ? [' ', voidPill()] : null) },
          {
            id: 'desc',
            label: '摘要',
            sort: (t) => txTitle(t),
            render: (t) => h('span.acct-desc', h('span.truncate', txTitle(t)), t.memo && t.memo !== txTitle(t) ? h('span.acct-memo.truncate', t.memo) : null),
          },
          { id: 'property', label: '房产', sort: (t) => txPropertyName(t), render: (t) => h('span.truncate', txPropertyName(t)) },
          { id: 'ref', label: '参考号', sort: (t) => t.ref || '', render: (t) => h('span.subtle', t.ref || '') },
          { id: 'amount', label: '金额', align: 'r', sort: (t) => txTotal(t), render: (t) => h(`span.num${t.voided ? '.struck' : ''}`, money(txTotal(t))) },
        ],
        mobile: (t) =>
          h(
            'a.mobile-row',
            { href: `#/transactions/${t.id}` },
            h('div.grow', { style: { minWidth: 0 } }, h('div.m-title', txTitle(t)), h('div.m-sub', `${kindLabel(t.kind)} · ${date(t.date)}${t.ref ? ' · ' + t.ref : ''}`)),
            h('div.m-end', h(`span.num${t.voided ? '.struck' : ''}`, money(txTotal(t))), t.voided ? voidPill() : null),
          ),
        empty: any
          ? emptyState({ compact: true, icon: 'search', title: '没有匹配的交易', text: '请尝试调整筛选条件或日期范围。', headingLevel: 3 })
          : emptyState({ icon: 'book', title: '暂无交易记录', text: '收款、费用、账单与日记账分录都将汇总显示在此处。', headingLevel: 3 }),
      }),
    ];
  }, ['transactions', 'accounts', 'leases', 'tenants', 'vendors', 'owners', 'properties']);

  const exportRows = () =>
    exportCSV(
      `transactions-${app.today()}`,
      [
        { label: '日期', value: (t) => t.date },
        { label: '类型', value: (t) => kindLabel(t.kind) },
        { label: '摘要', value: (t) => txTitle(t) },
        { label: '备注', value: (t) => t.memo },
        { label: '房产', value: (t) => txPropertyName(t) },
        { label: '参考号', value: (t) => t.ref },
        { label: '金额', value: (t) => csvMoney(txTotal(t)) },
        { label: '已作废', value: (t) => (t.voided ? '是' : '') },
      ],
      filtered().sort((a, b) => (a.date < b.date ? 1 : -1)),
    );

  const header = pageHeader({
    title: '总分类账',
    subtitle: '名下全部房产的完整交易记录',
    actions: [
      moreButton((btn) =>
        openMenu(btn, [
          { label: '账户间转账', icon: 'transfer', run: () => runTx('transferDialog') },
          { label: '录入直接支出', icon: 'wallet', run: () => runTx('expenseDialog', {}) },
          { separator: true },
          { label: '导出为 CSV', icon: 'download', run: exportRows },
        ]),
      ),
      h('button.btn.primary', { type: 'button', onClick: () => runTx('journalDialog', {}) }, icon('plus', 16), '录入分录'),
    ],
  });

  return {
    node: h(
      'div.page.acct-page',
      header,
      h(
        'section.card.list-card',
        { 'aria-label': '交易明细' },
        h(
          'div.toolbar.acct-filters',
          search,
          kind,
          property,
          account,
          h('div.acct-dates', from, h('span.subtle', { 'aria-hidden': 'true' }, '至'), to),
          h('label.check', voided, h('span', '显示已作废')),
        ),
        results,
      ),
    ),
    title: '总分类账',
  };
}

