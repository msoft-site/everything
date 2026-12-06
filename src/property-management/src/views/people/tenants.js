/** Tenants: everyone on a lease, filtered by current, future or past. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, searchBox, chips, dataTable, emptyState, moreButton } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { setQuery } from '../../ui/router.js';
import { personName, primaryEmail, primaryPhone, matches, telHref } from '../../core/format.js';
import { balanceCell, money, rememberSort, saveSort, exportCSV, csvMoney, personAvatar } from '../common.js';
import { tenantStatus, primaryLease, TENANT_STATUS, tonePill } from '../properties/shared.js';

const FILTERS = [
  { id: 'current', label: '在租', match: (s) => s === 'current' },
  { id: 'future', label: '待入住', match: (s) => s === 'future' },
  { id: 'past', label: '往期', match: (s) => s === 'past' || s === 'none' },
  { id: 'all', label: '全部', match: () => true },
];

export function render(ctx) {
  const store = app.store;
  const state = {
    q: ctx.query.q || '',
    filter: FILTERS.some((f) => f.id === ctx.query.status) ? ctx.query.status : 'current',
    sort: rememberSort('tenants', { id: 'name', dir: 'asc' }),
  };

  let cache = new Map();
  const info = (t) => {
    let i = cache.get(t.id);
    if (!i) {
      const lease = primaryLease(t.id);
      i = { status: tenantStatus(t.id), lease, balance: lease ? app.ledger().lease(lease.id).balance : 0 };
      cache.set(t.id, i);
    }
    return i;
  };

  const header = pageHeader({
    title: '租户',
    actions: [
      moreButton((btn) => openMenu(btn, [{ label: '导出为 CSV', icon: 'download', run: exportAll }, { label: '应收欠款', icon: 'scale', href: '#/balances' }])),
      h('a.btn.primary', { href: '#/tenants/new' }, icon('plus', 16), '新建租户'),
    ],
  });

  const search = searchBox({
    value: state.q,
    placeholder: '按姓名、邮箱、电话或单元搜索',
    label: '搜索租户',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      results.redraw();
    },
  });

  const filterNode = ctx.live(() => {
    cache = new Map();
    const all = store.all('tenants');
    return chips({
      label: '显示',
      selected: state.filter,
      onSelect: (id) => {
        state.filter = id;
        setQuery({ status: id === 'current' ? '' : id });
        filterNode.redraw();
        results.redraw();
      },
      items: FILTERS.map((f) => ({ id: f.id, label: f.label, count: all.filter((t) => f.match(info(t).status)).length })),
    });
  }, ['tenants', 'leases', 'transactions']);

  const unitText = (t) => (info(t).lease ? lookup.leaseLabel(info(t).lease) : '');

  const columns = [
    {
      id: 'name',
      label: '姓名',
      sort: (t) => `${t.lastName || ''} ${t.firstName || ''}`.trim() || t.company || '',
      render: (t) => h('span.rn-person', personAvatar(t, { size: 'sm' }), h('span', h('span.primary-cell', personName(t)), t.company && (t.firstName || t.lastName) ? h('span.sub', ` ${t.company}`) : null)),
    },
    { id: 'unit', label: '单元', sort: unitText, render: (t) => (info(t).lease ? h('a', { href: `#/leases/${info(t).lease.id}` }, unitText(t)) : h('span.subtle', '无租约')) },
    { id: 'phone', label: '电话', render: (t) => (primaryPhone(t) ? h('a', { href: telHref(primaryPhone(t)) }, primaryPhone(t)) : '') },
    { id: 'email', label: '电子邮箱', sort: primaryEmail, render: (t) => (primaryEmail(t) ? h('a.truncate.rn-email', { href: `mailto:${primaryEmail(t)}` }, primaryEmail(t)) : '') },
    { id: 'balance', label: '余额', align: 'r', sort: (t) => info(t).balance, render: (t) => (info(t).lease ? balanceCell(info(t).balance) : '') },
    { id: 'status', label: '状态', sort: (t) => info(t).status, render: (t) => tonePill(TENANT_STATUS[info(t).status].label, TENANT_STATUS[info(t).status].tone) },
  ];

  const rows = () => {
    const f = FILTERS.find((x) => x.id === state.filter);
    return store.all('tenants').filter((t) => f.match(info(t).status) && (!state.q || matches(`${personName(t)} ${t.company || ''} ${(t.emails || []).join(' ')} ${(t.phones || []).join(' ')} ${unitText(t)}`, state.q)));
  };

  const results = ctx.live(() => {
    const list = rows();
    return [
      h('div.sr-only', { role: 'status' }, `共 ${list.length} 位租户`),
      dataTable({
        caption: '租户列表',
        rows: list,
        sort: state.sort,
        onSort: (s) => {
          state.sort = s;
          saveSort('tenants', s);
          results.redraw();
        },
        rowHref: (t) => `#/tenants/${t.id}`,
        columns,
        mobile: (t) =>
          h(
            'a.mobile-row',
            { href: `#/tenants/${t.id}` },
            personAvatar(t),
            h('div.grow', h('div.m-title', personName(t)), h('div.m-sub', unitText(t) || primaryPhone(t) || primaryEmail(t) || '无租约')),
            h('div.m-end', info(t).balance > 0 ? h('span.num.owed', money(info(t).balance)) : null),
          ),
        empty: store.all('tenants').length
          ? emptyState({ compact: true, icon: 'search', title: '没有匹配的租户', text: '请尝试其他搜索或筛选条件。', headingLevel: 3 })
          : emptyState({ icon: 'users', title: '暂无租户', text: '创建租约时可添加租户，也可以先在此处录入租户资料。', headingLevel: 3, actions: [h('a.btn.primary', { href: '#/tenants/new' }, icon('plus', 16), '新建租户')] }),
      }),
    ];
  }, ['tenants', 'leases', 'transactions', 'units', 'properties']);

  function exportAll() {
    exportCSV(
      'tenants',
      [
        { label: '名', value: (t) => t.firstName },
        { label: '姓', value: (t) => t.lastName },
        { label: '公司', value: (t) => t.company },
        { label: '电子邮箱', value: (t) => (t.emails || []).join('; ') },
        { label: '电话', value: (t) => (t.phones || []).join('; ') },
        { label: '单元', value: unitText },
        { label: '状态', value: (t) => TENANT_STATUS[info(t).status].label },
        { label: '余额', value: (t) => csvMoney(info(t).balance) },
      ],
      rows(),
    );
  }

  return {
    node: h('div.page', header, h('section.card.list-card', { 'aria-label': '租户列表' }, h('div.toolbar', search, h('div.grow'), filterNode), results)),
    title: '租户',
  };
}
