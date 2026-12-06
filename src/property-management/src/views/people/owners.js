/** Rental owners: who owns each property, with their share and fees. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { pageHeader, searchBox, dataTable, emptyState, moreButton } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { setQuery } from '../../ui/router.js';
import { displayName, secondaryName, primaryEmail, primaryPhone, matches, telHref, pluralize } from '../../core/format.js';
import { rememberSort, saveSort, exportCSV, personAvatar } from '../common.js';

export function ownedProperties(ownerId) {
  return app.store
    .all('properties')
    .filter((p) => (p.owners || []).some((o) => o.ownerId === ownerId))
    .map((p) => ({ property: p, pct: p.owners.find((o) => o.ownerId === ownerId).pct }));
}

export function render(ctx) {
  const store = app.store;
  const state = { q: ctx.query.q || '', sort: rememberSort('owners', { id: 'name', dir: 'asc' }) };

  const header = pageHeader({
    title: '业主',
    actions: [moreButton((btn) => openMenu(btn, [{ label: '导出为 CSV', icon: 'download', run: exportAll }])), h('a.btn.primary', { href: '#/owners/new' }, icon('plus', 16), '新建业主')],
  });

  const search = searchBox({
    value: state.q,
    placeholder: '按姓名、邮箱或房产搜索',
    label: '搜索业主',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      results.redraw();
    },
  });

  const propsText = (o) =>
    ownedProperties(o.id)
      .map((x) => x.property.name)
      .join('、');

  const columns = [
    { id: 'name', label: '姓名/名称', sort: displayName, render: (o) => h('span.rn-person', personAvatar({ firstName: displayName(o) }, { size: 'sm' }), h('span', h('span.primary-cell', displayName(o)), secondaryName(o) ? h('span.sub', ` ${secondaryName(o)}`) : null)) },
    {
      id: 'properties',
      label: '名下房产',
      sort: (o) => ownedProperties(o.id).length,
      render: (o) => {
        const list = ownedProperties(o.id);
        if (!list.length) return h('span.subtle', '无');
        return h('span', list.slice(0, 2).map((x, i) => [i ? '、' : '', h('a', { href: `#/properties/${x.property.id}` }, x.property.name), x.pct !== 100 ? h('span.subtle', ` (${x.pct}%)`) : null]), list.length > 2 ? h('span.subtle', ` 等共 ${list.length} 处`) : null);
      },
    },
    { id: 'fee', label: '管理费', align: 'r', sort: (o) => Number(o.managementFee) || 0, render: (o) => (o.managementFee ? h('span.num', `${o.managementFee}%`) : h('span.subtle', '无')) },
    { id: 'phone', label: '电话', render: (o) => (primaryPhone(o) ? h('a', { href: telHref(primaryPhone(o)) }, primaryPhone(o)) : '') },
    { id: 'email', label: '电子邮箱', sort: primaryEmail, render: (o) => (primaryEmail(o) ? h('a.truncate.rn-email', { href: `mailto:${primaryEmail(o)}` }, primaryEmail(o)) : '') },
  ];

  const rows = () => store.all('owners').filter((o) => !state.q || matches(`${displayName(o)} ${secondaryName(o)} ${(o.emails || []).join(' ')} ${(o.phones || []).join(' ')} ${propsText(o)}`, state.q));

  const results = ctx.live(() => {
    const list = rows();
    return [
      h('div.sr-only', { role: 'status' }, `共 ${list.length} 位业主`),
      dataTable({
        caption: '业主列表',
        rows: list,
        sort: state.sort,
        onSort: (s) => {
          state.sort = s;
          saveSort('owners', s);
          results.redraw();
        },
        rowHref: (o) => `#/owners/${o.id}`,
        columns,
        mobile: (o) =>
          h(
            'a.mobile-row',
            { href: `#/owners/${o.id}` },
            personAvatar({ firstName: displayName(o) }),
            h('div.grow', h('div.m-title', displayName(o)), h('div.m-sub', propsText(o) || primaryEmail(o) || '暂无房产')),
            h('div.m-end', h('span.subtle', pluralize(ownedProperties(o.id).length, '处房产'))),
          ),
        empty: store.all('owners').length
          ? emptyState({ compact: true, icon: 'search', title: '没有匹配的业主', text: '请尝试其他搜索条件。', headingLevel: 3 })
          : emptyState({ icon: 'briefcase', title: '暂无业主', text: '添加您所管理房产的个人或公司业主，然后在各房产页面中关联。', headingLevel: 3, actions: [h('a.btn.primary', { href: '#/owners/new' }, icon('plus', 16), '新建业主')] }),
      }),
    ];
  }, ['owners', 'properties']);

  function exportAll() {
    exportCSV(
      'rental-owners',
      [
        { label: '姓名/名称', value: displayName },
        { label: '联系人', value: secondaryName },
        { label: '电子邮箱', value: (o) => (o.emails || []).join('; ') },
        { label: '电话', value: (o) => (o.phones || []).join('; ') },
        { label: '名下房产', value: (o) => ownedProperties(o.id).map((x) => `${x.property.name} (${x.pct}%)`).join('; ') },
        { label: '管理费比例 %', value: (o) => o.managementFee ?? '' },
        { label: '协议开始日期', value: (o) => o.agreementStart || '' },
        { label: '协议结束日期', value: (o) => o.agreementEnd || '' },
      ],
      rows(),
    );
  }

  return {
    node: h('div.page', header, h('section.card.list-card', { 'aria-label': '业主列表' }, h('div.toolbar', search), results)),
    title: '业主',
  };
}
