/** Vendors: who does the work, what is open with them, and what you owe. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { pageHeader, chips, dataTable, emptyState, searchBox } from '../../ui/components.js';
import { setQuery } from '../../ui/router.js';
import { money, date, rememberSort, saveSort, exportCSV, personAvatar, csvMoney } from '../common.js';
import { displayName, secondaryName, primaryEmail, primaryPhone, matches } from '../../core/format.js';
import { isOpenWorkOrder, insuranceState } from './shared.js';

export function insuranceCell(v, today) {
  if (!v.insuranceExpires) return h('span.subtle', '未备案');
  const st = insuranceState(v, today);
  return h(`span.nowrap${st === 'expired' ? '.overdue' : st === 'soon' ? '.due-soon' : ''}`, st ? icon('warning', 13) : null, st === 'expired' ? `已过期 ${date(v.insuranceExpires, { month: 'short', day: 'numeric', year: 'numeric' })}` : date(v.insuranceExpires, { month: 'short', day: 'numeric', year: 'numeric' }));
}

export function render(ctx) {
  const store = app.store;
  const state = { q: ctx.query.q || '', category: ctx.query.category || 'all', showInactive: ctx.query.inactive === '1', sort: rememberSort('vendors', { id: 'name', dir: 'asc' }) };
  const search = searchBox({
    value: state.q,
    placeholder: '按名称、分类、电话或邮箱搜索',
    label: '搜索供应商',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      body.redraw();
    },
  });

  const body = ctx.live(() => {
    const today = app.today();
    const ledger = app.ledger();
    const all = store.all('vendors');
    const openCount = new Map();
    for (const w of store.all('workOrders')) if (w.vendorId && isOpenWorkOrder(w)) openCount.set(w.vendorId, (openCount.get(w.vendorId) || 0) + 1);
    if (!all.length) {
      return h('section.card', emptyState({ icon: 'truck', title: '暂无供应商', text: '添加与您合作的水电工、保洁及耗材供应商。', headingLevel: 2, actions: [h('a.btn.primary', { href: '#/vendors/new' }, icon('plus', 16), '新建供应商')] }));
    }
    const visible = all.filter((v) => state.showInactive || v.active !== false);
    const cats = [...new Set(visible.map((v) => v.category).filter(Boolean))].sort();
    const rows = visible.filter((v) => (state.category === 'all' || v.category === state.category) && (!state.q || matches(`${displayName(v)} ${secondaryName(v)} ${v.category || ''} ${(v.emails || []).join(' ')} ${(v.phones || []).join(' ')}`, state.q)));
    const inactive = all.length - all.filter((v) => v.active !== false).length;
    return h(
      'section.card.list-card',
      { 'aria-label': '供应商列表' },
      h(
        'div.toolbar',
        search,
        h('div.grow'),
        inactive
          ? h('label.check', h('input', { type: 'checkbox', checked: state.showInactive, onChange: (e) => ((state.showInactive = e.target.checked), setQuery({ inactive: e.target.checked ? '1' : '' }), body.redraw()) }), `显示已停用（${inactive}）`)
          : null,
      ),
      cats.length > 1
        ? h(
            'div.toolbar.sub-toolbar',
            chips({
              label: '分类',
              selected: state.category,
              onSelect: (id) => {
                state.category = id;
                setQuery({ category: id === 'all' ? '' : id });
                body.redraw();
              },
              items: [{ id: 'all', label: '全部', count: visible.length }, ...cats.map((c) => ({ id: c, label: c, count: visible.filter((v) => v.category === c).length }))],
            }),
          )
        : null,
      h('div.sr-only', { role: 'status' }, `共 ${rows.length} 家供应商`),
      dataTable({
        caption: '供应商列表',
        rows,
        sort: state.sort,
        onSort: (s) => {
          state.sort = s;
          saveSort('vendors', s);
          body.redraw();
        },
        rowHref: (v) => `#/vendors/${v.id}`,
        columns: [
          { id: 'name', label: '名称', cls: 'primary-cell', sort: (v) => displayName(v).toLowerCase(), render: (v) => h('span.person-cell', personAvatar({ firstName: displayName(v) }, { size: 'sm' }), h('span', displayName(v), v.active === false ? h('span.pill', { style: { marginLeft: '6px' } }, '已停用') : null, secondaryName(v) ? h('span.sub', { style: { display: 'block' } }, secondaryName(v)) : null)) },
          { id: 'category', label: '分类', sort: (v) => v.category || '', render: (v) => v.category || h('span.subtle', '无') },
          { id: 'phone', label: '电话', render: (v) => primaryPhone(v) || h('span.subtle', '无') },
          { id: 'email', label: '电子邮箱', render: (v) => (primaryEmail(v) ? h('span.truncate.email-cell', primaryEmail(v)) : h('span.subtle', '无')) },
          { id: 'open', label: '未结工单', align: 'r', sort: (v) => openCount.get(v.id) || 0, render: (v) => (openCount.get(v.id) ? String(openCount.get(v.id)) : h('span.subtle', '0')) },
          { id: 'owed', label: '应付欠款', align: 'r', sort: (v) => ledger.vendorOwed(v.id), render: (v) => (ledger.vendorOwed(v.id) ? h('span.num', money(ledger.vendorOwed(v.id))) : h('span.subtle.num', money(0))) },
          { id: 'insurance', label: '保险有效期', sort: (v) => v.insuranceExpires || '', render: (v) => insuranceCell(v, today) },
        ],
        mobile: (v) =>
          h(
            'a.mobile-row',
            { href: `#/vendors/${v.id}` },
            h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', displayName(v)), h('div.m-sub', [v.category, primaryPhone(v)].filter(Boolean).join(' · '))),
            h('div.m-end', ledger.vendorOwed(v.id) ? h('span.num', money(ledger.vendorOwed(v.id))) : null, insuranceState(v, today) ? h('span.overdue', icon('warning', 13), '保险预警') : null),
          ),
        empty: emptyState({ compact: true, icon: 'search', title: '没有匹配的供应商', text: '请尝试其他搜索条件或分类。', headingLevel: 3 }),
      }),
    );
  }, ['vendors', 'workOrders', 'transactions']);

  const exportBtn = h(
    'button.icon-btn.bordered',
    {
      type: 'button',
      'aria-label': '导出供应商为 CSV',
      title: '导出 CSV',
      onClick: () => {
        const ledger = app.ledger();
        exportCSV('vendors', [
          { label: '名称', value: (v) => displayName(v) },
          { label: '联系人', value: (v) => secondaryName(v) },
          { label: '分类', value: (v) => v.category || '' },
          { label: '电话', value: (v) => primaryPhone(v) },
          { label: '电子邮箱', value: (v) => primaryEmail(v) },
          { label: '保险到期日', value: (v) => v.insuranceExpires || '' },
          { label: '应付金额', value: (v) => csvMoney(ledger.vendorOwed(v.id)) },
        ], store.all('vendors'));
      },
    },
    icon('download'),
  );
  return { node: h('div.page', pageHeader({ title: '供应商', actions: [exportBtn, h('a.btn.primary', { href: '#/vendors/new' }, icon('plus', 16), '新建供应商')] }), body), title: '供应商' };
}
