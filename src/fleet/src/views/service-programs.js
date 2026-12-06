import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList } from '../ui/grid.js';
import { app, lookup, canEdit } from '../app.js';
import { formatInterval } from '../core/dates.js';

export function render(ctx) {
  const store = app.store;
  const editable = canEdit('servicePrograms');
  return renderList(ctx, {
    key: 'service-programs',
    title: '保养方案',
    intro: '保养方案是可批量应用于多辆车的周期保养计划，每辆车都会按方案中的项目自动生成维保提醒。',
    coll: 'servicePrograms',
    watch: ['vehicles', 'serviceTasks'],
    actions: editable ? [h('a.btn.primary', { href: '#/service-programs/new' }, icon('plus', 16), '新建方案')] : [],
    defaultSort: { id: 'name', dir: 'asc' },
    search: (p) => [p.name, p.description].join(' '),
    rowHref: (p) => `#/service-programs/${p.id}`,
    columns: [
      { id: 'name', label: '名称', fixed: true, render: (p) => h('span.cell-text', h('span.cell-title', p.name), p.description ? h('span.cell-sub', p.description) : null), sort: (p) => p.name },
      { id: 'tasks', label: '保养周期', render: (p) => h('span.truncate', (p.schedules || []).map((s) => `${lookup.taskName(s.taskId)}（${[formatInterval(s.interval).replace(/^每\s*/, ''), s.meterInterval ? `${s.meterInterval.toLocaleString()}` : ''].filter(Boolean).join(' 或 ')}）`).join('、')) },
      { id: 'count', label: '项目数', align: 'r', render: (p) => String((p.schedules || []).length), sort: (p) => (p.schedules || []).length },
      { id: 'vehicles', label: '车辆数', align: 'r', render: (p) => String((p.vehicleIds || []).filter((id) => store.get('vehicles', id)).length), sort: (p) => (p.vehicleIds || []).length },
    ],
    mobile: (p) => h('div.grow', h('strong', p.name), h('div.subtle', `${(p.schedules || []).length} 个项目 · ${(p.vehicleIds || []).length} 辆车`)),
    empty: { icon: 'layers', title: '暂无保养方案', text: '创建如“轻型车常规保养”的方案并设定项目与周期，再将车辆加入方案。', action: () => h('a.btn.primary', { href: '#/service-programs/new' }, icon('plus', 16), '新建方案') },
  });
}
