import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { app, lookup, canEdit } from '../app.js';
import { vehicleName, contactName, formatNumber } from '../core/format.js';
import { vehicleStatusMeta, OWNERSHIP } from '../core/status.js';
import { vehicleCell, vehicleStatusPill, meterText, contactCell, dash, vehicleThumb, operatorOf, archiveBulk } from './common.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { importVehicles } from './importers.js';

export function render(ctx) {
  const store = app.store;
  const settings = () => app.settings();
  const openIssues = () => {
    const m = new Map();
    for (const i of store.all('issues')) if (i.status === 'open') m.set(i.vehicleId, (m.get(i.vehicleId) || 0) + 1);
    return m;
  };
  let issueCounts = openIssues();
  ctx.onDispose(store.subscribe((c) => c.has('issues') && (issueCounts = openIssues())));

  const editable = canEdit('vehicles');
  const list = renderList(ctx, {
    key: 'vehicles',
    title: '车辆列表',
    coll: 'vehicles',
    watch: ['contacts', 'issues', 'assignments'],
    csvName: 'vehicles',
    actions: editable ? [h('a.btn.primary', { href: '#/vehicles/new' }, icon('plus', 16), '添加车辆')] : [],
    more: editable ? [{ label: '从 CSV 导入', icon: 'upload', run: () => importVehicles() }] : [],
    tabs: [
      { id: 'all', label: '全部', filter: (v) => !v.archived },
      { id: 'assigned', label: '已分配', filter: (v) => !v.archived && operatorOf(v) },
      { id: 'unassigned', label: '未分配', filter: (v) => !v.archived && !operatorOf(v) },
      { id: 'archived', label: '已归档', filter: (v) => v.archived },
    ],
    filters: [
      fieldFilter('type', '类型', 'type', () => settings().vehicleTypes.map((t) => ({ value: t, label: t }))),
      fieldFilter('status', '状态', 'status', () => settings().vehicleStatuses.map((s) => ({ value: s.id, label: s.label, dot: s.color }))),
      fieldFilter('group', '分组', 'groupId', () => (settings().groups || []).map((g) => ({ value: g.id, label: g.name }))),
      fieldFilter('fuel', '燃料类型', 'fuelType', () => settings().fuelTypes.map((t) => ({ value: t, label: t }))),
      {
        id: 'label',
        label: '标签',
        options: () => [...new Set(store.all('vehicles').flatMap((v) => v.labels || []))].sort().map((l) => ({ value: l, label: l })),
        match: (v, vals) => (v.labels || []).some((l) => vals.has(l)),
      },
    ],
    defaultSort: { id: 'name', dir: 'asc' },
    search: (v) => [vehicleName(v), v.vin, v.plate, v.make, v.model, v.year, v.type, ...(v.labels || []), contactName(lookup.contact(operatorOf(v)))].join(' '),
    rowHref: (v) => `#/vehicles/${v.id}`,
    columns: [
      { id: 'name', label: '名称', fixed: true, render: (v) => h('span.cell-vehicle', vehicleThumb(v, 'sm'), h('span.cell-text', h('span.cell-title', vehicleName(v)), (v.labels || []).length ? h('span.cell-labels', v.labels.map((l) => h('span.mini-tag', l))) : null)), sort: (v) => vehicleName(v) },
      { id: 'year', label: '年份', render: (v) => v.year || dash(), sort: (v) => Number(v.year) || null },
      { id: 'make', label: '品牌', render: (v) => v.make || dash(), sort: (v) => v.make || '' },
      { id: 'model', label: '型号', render: (v) => v.model || dash(), sort: (v) => v.model || '' },
      { id: 'vin', label: '车架号 (VIN)', cls: 'mono', render: (v) => v.vin || dash(), sort: (v) => v.vin || '' },
      { id: 'status', label: '状态', render: (v) => vehicleStatusPill(v.status, { dot: true }), sort: (v) => vehicleStatusMeta(settings(), v.status).label, csv: (v) => vehicleStatusMeta(settings(), v.status).label },
      { id: 'type', label: '类型', render: (v) => v.type || dash(), sort: (v) => v.type || '' },
      { id: 'group', label: '分组', render: (v) => lookup.groupName(v.groupId) || dash(), sort: (v) => lookup.groupName(v.groupId) },
      { id: 'meter', label: '当前里程', align: 'r', render: (v) => (v.meter != null ? h('span.num', meterText(v.meter, v)) : dash()), sort: (v) => (v.meter == null ? null : Number(v.meter)) },
      { id: 'plate', label: '车牌号', render: (v) => v.plate || dash(), sort: (v) => v.plate || '' },
      { id: 'operator', label: '驾驶员', render: (v) => (operatorOf(v) ? contactCell(operatorOf(v)) : h('span.subtle', '未分配')), sort: (v) => contactName(lookup.contact(operatorOf(v))) },
      { id: 'issues', label: '未解决故障', align: 'r', render: (v) => (issueCounts.get(v.id) ? h('a.count-link', { href: `#/issues?f_vehicle=${v.id}` }, String(issueCounts.get(v.id))) : dash()), sort: (v) => issueCounts.get(v.id) || 0 },
      { id: 'fuelType', label: '燃料类型', hidden: true, render: (v) => v.fuelType || dash(), sort: (v) => v.fuelType || '' },
      { id: 'ownership', label: '所有权', hidden: true, render: (v) => OWNERSHIP.find((o) => o.id === v.ownership)?.label || dash(), sort: (v) => v.ownership || '', csv: (v) => OWNERSHIP.find((o) => o.id === v.ownership)?.label || '' },
      { id: 'color', label: '颜色', hidden: true, render: (v) => v.color || dash(), sort: (v) => v.color || '' },
      { id: 'registration', label: '注册地区', hidden: true, render: (v) => v.registrationState || dash(), sort: (v) => v.registrationState || '' },
    ],
    mobile: (v) =>
      h(
        'div.vehicle-card',
        vehicleThumb(v, 'md'),
        h('div.grow', h('div.row', h('strong.truncate.grow', vehicleName(v)), vehicleStatusPill(v.status, { dot: true })), h('div.subtle.truncate', [v.year, v.make, v.model].filter(Boolean).join(' ')), h('div.subtle.truncate', [meterText(v.meter, v), operatorOf(v) ? contactName(lookup.contact(operatorOf(v))) : '未分配'].filter(Boolean).join(' · '))),
      ),
    bulk: editable
      ? [
          { label: '更改状态', icon: 'circle-dot', run: (rows, btn) => bulkSet(rows, 'status', 'status', btn) },
          { label: '更改分组', icon: 'layers', run: (rows, btn) => bulkSet(rows, 'groupId', 'group', btn) },
          archiveBulk('vehicles', '车辆'),
        ]
      : null,
    empty: {
      icon: 'truck',
      title: '添加您的第一辆车',
      text: '车辆是车队管理的核心：点检、故障、维保、油耗和成本都将关联到具体车辆。',
      action: editable ? () => h('a.btn.primary', { href: '#/vehicles/new' }, icon('plus', 16), '添加车辆') : null,
    },
  });

  function bulkSet(rows, field, kind, btn) {
    return new Promise((resolve) => {
      const items =
        kind === 'status'
          ? settings().vehicleStatuses.map((s) => ({ label: s.label, run: () => apply(s.id, s.label) }))
          : [{ label: '无分组', run: () => apply(null, '无分组') }, ...(settings().groups || []).map((g) => ({ label: g.name, run: () => apply(g.id, g.name) }))];
      function apply(value, label) {
        for (const v of rows) store.patch('vehicles', v.id, { [field]: value });
        toast(`已将 ${rows.length} 辆车设为“${label}”`);
        resolve(true);
      }
      openMenu(btn, items, { label: kind === 'status' ? '设置状态' : '设置分组' });
    });
  }

  return list;
}

export async function confirmArchive(v) {
  return confirmDialog({
    title: v.archived ? '恢复车辆？' : '归档车辆？',
    message: v.archived ? `${vehicleName(v)} 将重新显示在列表和提醒中。` : `${vehicleName(v)} 将从列表、提醒和仪表盘中隐藏，历史记录仍会保留。`,
    confirmLabel: v.archived ? '恢复' : '归档',
  });
}

export { formatNumber };
