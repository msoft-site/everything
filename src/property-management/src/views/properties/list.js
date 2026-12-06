/** Properties: the portfolio at a glance, with occupancy, rent and balances. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, stat, searchBox, chips, dataTable, emptyState, moreButton } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { setQuery } from '../../ui/router.js';
import { formatAddress, displayName, matches, pluralize } from '../../core/format.js';
import { propertyTypeLabel, propertyGroup } from '../../core/settings.js';
import { money, balanceCell, rememberSort, saveSort, exportCSV, csvMoney } from '../common.js';
import { propertyFigures, occupancyBar } from './shared.js';

const FILTERS = [
  { id: 'all', label: '全部', match: (p) => p.active !== false },
  { id: 'residential', label: '住宅', match: (p) => p.active !== false && propertyGroup(p.type) === 'Residential' },
  { id: 'commercial', label: '商业', match: (p) => p.active !== false && propertyGroup(p.type) === 'Commercial' },
  { id: 'inactive', label: '已停用', match: (p) => p.active === false },
];

function ownerNames(p) {
  return (p.owners || [])
    .map((o) => displayName(lookup.owner(o.ownerId)))
    .filter(Boolean)
    .join(', ');
}

export function render(ctx) {
  const store = app.store;
  const state = {
    q: ctx.query.q || '',
    filter: FILTERS.some((f) => f.id === ctx.query.filter) ? ctx.query.filter : 'all',
    sort: rememberSort('properties', { id: 'name', dir: 'asc' }),
  };

  const header = pageHeader({
    title: '房产项目',
    actions: [
      moreButton((btn) =>
        openMenu(btn, [
          { label: '导出为 CSV', icon: 'download', run: exportAll },
          { label: '租金台账', icon: 'file-signature', href: '#/leases' },
          { label: '空置单元', icon: 'door', href: '#/listings' },
        ]),
      ),
      h('a.btn.primary', { href: '#/properties/new' }, icon('plus', 16), '新建房产'),
    ],
  });

  const search = searchBox({
    value: state.q,
    placeholder: '按名称或地址搜索',
    label: '搜索房产',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      results.redraw();
    },
  });

  const figures = new Map();
  const fig = (p) => {
    let f = figures.get(p.id);
    if (!f) figures.set(p.id, (f = propertyFigures(p.id)));
    return f;
  };

  const statsNode = ctx.live(() => {
    figures.clear();
    const active = store.all('properties').filter((p) => p.active !== false);
    let units = 0;
    let occupied = 0;
    let rent = 0;
    for (const p of active) {
      const f = fig(p);
      units += f.units;
      occupied += f.occupied;
      rent += f.rent;
    }
    const rate = units ? Math.round((occupied / units) * 100) : 0;
    return h(
      'div.stats.list-stats',
      stat({ label: '房产数量', value: String(active.length), sub: `共 ${units} 套单元` }),
      stat({ label: '出租率', value: `${rate}%`, sub: `已租 ${occupied} / 共 ${units} 套`, tone: rate >= 90 ? 'success' : rate < 75 && units ? 'warning' : null }),
      stat({ label: '空置单元', value: String(units - occupied), href: '#/listings', sub: '查看招租房源' }),
      stat({ label: '月租金合计', value: money(rent), sub: '来自当前生效租约' }),
    );
  }, ['properties', 'units', 'leases', 'transactions']);

  const filterNode = ctx.live(() => {
    const all = store.all('properties');
    return chips({
      label: '筛选',
      selected: state.filter,
      onSelect: (id) => {
        state.filter = id;
        setQuery({ filter: id === 'all' ? '' : id });
        filterNode.redraw();
        results.redraw();
      },
      items: FILTERS.map((f) => ({ id: f.id, label: f.label, count: all.filter(f.match).length })),
    });
  }, ['properties']);

  const columns = [
    {
      id: 'name',
      label: '房产名称',
      sort: (p) => p.name,
      render: (p) => h('div', h('div.primary-cell', p.name), h('div.sub', formatAddress(p.address) || '暂无地址')),
    },
    { id: 'type', label: '类型', sort: (p) => propertyTypeLabel(p.type), render: (p) => propertyTypeLabel(p.type) },
    { id: 'units', label: '单元数', align: 'r', sort: (p) => fig(p).units, render: (p) => h('span.num', String(fig(p).units)) },
    { id: 'occ', label: '出租率', sort: (p) => fig(p).rate, render: (p) => occupancyBar(fig(p).occupied, fig(p).units) },
    { id: 'owners', label: '业主', sort: (p) => ownerNames(p), render: (p) => ownerNames(p) || h('span.subtle', '无') },
    { id: 'manager', label: '管理员', sort: (p) => lookup.member(p.managerId)?.name || '', render: (p) => lookup.member(p.managerId)?.name || h('span.subtle', '未指派') },
    { id: 'balance', label: '未结欠款', align: 'r', sort: (p) => fig(p).balance, render: (p) => balanceCell(fig(p).balance) },
    { id: 'rent', label: '月租金', align: 'r', sort: (p) => fig(p).rent, render: (p) => h('span.num', money(fig(p).rent)) },
  ];

  function rows() {
    const f = FILTERS.find((x) => x.id === state.filter) || FILTERS[0];
    return store.all('properties').filter((p) => f.match(p) && (!state.q || matches(`${p.name} ${formatAddress(p.address)} ${ownerNames(p)}`, state.q)));
  }

  const results = ctx.live(() => {
    const list = rows();
    const total = store.all('properties').length;
    return [
      h('div.sr-only', { role: 'status' }, `共 ${list.length} 个房产`),
      dataTable({
        caption: '房产列表',
        rows: list,
        sort: state.sort,
        onSort: (s) => {
          state.sort = s;
          saveSort('properties', s);
          results.redraw();
        },
        rowHref: (p) => `#/properties/${p.id}`,
        columns,
        mobile: (p) => {
          const f = fig(p);
          return h(
            'a.mobile-row',
            { href: `#/properties/${p.id}` },
            h('div.grow', h('div.m-title', p.name), h('div.m-sub', `${propertyTypeLabel(p.type)} · 已租 ${f.occupied}/${f.units}`)),
            h('div.m-end', h('span.num', money(f.rent)), f.balance > 0 ? h('span.num.owed', `欠 ${money(f.balance)}`) : null),
          );
        },
        empty: total
          ? emptyState({ compact: true, icon: 'search', title: '无匹配房产', text: '请尝试更换搜索关键词或筛选条件。', headingLevel: 3 })
          : emptyState({
              icon: 'building',
              title: '添加您的第一个房产项目',
              text: '房产用于管理您的房源单元、租约与财务账簿。从填写地址开始，随后即可添加单元。',
              actions: [h('a.btn.primary', { href: '#/properties/new' }, icon('plus', 16), '新建房产')],
              headingLevel: 3,
            }),
      }),
    ];
  }, ['properties', 'units', 'leases', 'transactions', 'owners', 'team']);

  function exportAll() {
    exportCSV(
      'properties',
      [
        { label: '房产名称', value: (p) => p.name },
        { label: '类型', value: (p) => propertyTypeLabel(p.type) },
        { label: '地址', value: (p) => formatAddress(p.address) },
        { label: '单元数', value: (p) => fig(p).units },
        { label: '已出租', value: (p) => fig(p).occupied },
        { label: '业主', value: ownerNames },
        { label: '管理员', value: (p) => lookup.member(p.managerId)?.name || '' },
        { label: '月租金', value: (p) => csvMoney(fig(p).rent) },
        { label: '未结欠款', value: (p) => csvMoney(fig(p).balance) },
        { label: '状态', value: (p) => (p.active === false ? '已停用' : '启用中') },
      ],
      store.all('properties'),
    );
  }

  return {
    node: h('div.page', header, statsNode, h('section.card.list-card', { 'aria-label': '房产列表' }, h('div.toolbar', search, h('div.grow'), filterNode), results)),
    title: '房产项目',
  };
}
