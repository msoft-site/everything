import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { openFormDialog } from '../ui/form.js';
import { app, lookup, canEdit } from '../app.js';
import { vehicleName } from '../core/format.js';
import { formatDate, addDays } from '../core/dates.js';
import { reminderState, describeSchedule, compliance } from '../core/reminders.js';
import { statusPill } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { navigate } from '../ui/router.js';
import { vehicleCell, options, dash, meterText, dueText } from './common.js';

const ORDER = { overdue: 0, due_soon: 1, snoozed: 2, upcoming: 3 };

export function render(ctx) {
  const store = app.store;
  const today = app.today();
  const editable = canEdit('reminders');
  const cache = new Map();
  const st = (r) => {
    let x = cache.get(r);
    if (!x) cache.set(r, (x = reminderState(r, lookup.vehicle(r.vehicleId), today, app.settings())));
    return x;
  };
  const activeVehicle = (r) => lookup.vehicle(r.vehicleId) && !lookup.vehicle(r.vehicleId).archived && !r.archived;
  const list = renderList(ctx, {
    key: 'reminders',
    title: '维保提醒',
    coll: 'reminders',
    watch: ['vehicles', 'serviceTasks', 'meters'],
    csvName: 'service-reminders',
    actions: editable ? [h('a.btn', { href: '#/service-programs' }, icon('layers', 15), '维保方案'), h('a.btn.primary', { href: '#/reminders/new' }, icon('plus', 16), '新增提醒')] : [],
    stats: () =>
      ctx.live(() => {
        const rows = store.all('reminders').filter(activeVehicle);
        const over = rows.filter((r) => st(r).status === 'overdue');
        const soon = rows.filter((r) => st(r).status === 'due_soon');
        const hist = rows.flatMap((r) => r.history || []);
        const comp = hist.length ? Math.round((hist.filter((x) => x.onTime).length / hist.length) * 100) : null;
        return h(
          'div.metric-row.card.stat-strip',
          metricBox('逾期车辆数', new Set(over.map((r) => r.vehicleId)).size, 'red'),
          metricBox('即将到期车辆数', new Set(soon.map((r) => r.vehicleId)).size, 'orange'),
          metricBox('已推迟', rows.filter((r) => st(r).status === 'snoozed').length),
          metricBox('按期维保率', comp === null ? '-' : `${comp}%`),
        );
      }, ['reminders', 'vehicles']),
    tabs: [
      { id: 'all', label: '全部', filter: activeVehicle },
      { id: 'due_soon', label: '即将到期', dot: 'orange', filter: (r) => activeVehicle(r) && st(r).status === 'due_soon' },
      { id: 'overdue', label: '已逾期', dot: 'red', filter: (r) => activeVehicle(r) && st(r).status === 'overdue' },
      { id: 'snoozed', label: '已推迟', filter: (r) => activeVehicle(r) && st(r).status === 'snoozed' },
    ],
    filters: [
      fieldFilter('vehicle', '车辆', 'vehicleId', options.vehicles()),
      fieldFilter('task', '维保项目', 'taskId', options.tasks()),
      fieldFilter('group', '车辆分组', (r) => lookup.vehicle(r.vehicleId)?.groupId || '', () => (app.settings().groups || []).map((g) => ({ value: g.id, label: g.name }))),
      fieldFilter('program', '维保方案', (r) => r.programId || '', () => [{ value: '', label: '无方案' }, ...store.all('servicePrograms').map((p) => ({ value: p.id, label: p.name }))]),
    ],
    defaultSort: { id: 'status', dir: 'asc' },
    search: (r) => [vehicleName(lookup.vehicle(r.vehicleId)), lookup.taskName(r.taskId)].join(' '),
    rowHref: (r) => `#/reminders/${r.id}`,
    columns: [
      { id: 'vehicle', label: '车辆', render: (r) => vehicleCell(r.vehicleId, { sub: false }), sort: (r) => vehicleName(lookup.vehicle(r.vehicleId)), csv: (r) => vehicleName(lookup.vehicle(r.vehicleId)) },
      { id: 'task', label: '维保项目', render: (r) => h('span.cell-text', h('span.cell-title', lookup.taskName(r.taskId) || '维保'), h('span.cell-sub', describeSchedule(r, lookup.vehicle(r.vehicleId)?.meterUnit))), sort: (r) => lookup.taskName(r.taskId), csv: (r) => lookup.taskName(r.taskId) },
      { id: 'status', label: '状态', render: (r) => statusPill('reminder', st(r).status), sort: (r) => ORDER[st(r).status] * 1e7 + (st(r).daysLeft ?? 1e6), csv: (r) => st(r).status },
      { id: 'next', label: '下次到期', render: (r) => { const s = st(r); const v = lookup.vehicle(r.vehicleId); return h('span.cell-text', h('span', [s.nextDate ? formatDate(s.nextDate) : '', s.nextMeter != null ? meterText(s.nextMeter, v) : ''].filter(Boolean).join(' 或 ') || '-'), h(`span.cell-sub${s.status === 'overdue' ? '.danger-text' : ''}`, dueText(s, v, today))); }, sort: (r) => st(r).nextDate || '' },
      { id: 'last', label: '上次完成', render: (r) => (r.lastDate ? h('span.cell-text', h('span', formatDate(r.lastDate)), r.lastMeter != null ? h('span.cell-sub', meterText(r.lastMeter, lookup.vehicle(r.vehicleId))) : null) : dash()), sort: (r) => r.lastDate || '' },
      { id: 'compliance', label: '按期率', align: 'r', render: (r) => { const c = compliance(r); return c === null ? dash() : `${Math.round(c * 100)}%`; }, sort: (r) => compliance(r) },
      { id: 'program', label: '维保方案', hidden: true, render: (r) => store.get('servicePrograms', r.programId)?.name || dash(), sort: (r) => store.get('servicePrograms', r.programId)?.name || '' },
      editable ? { id: 'act', label: '', srLabel: '操作', fixed: true, render: (r) => h('button.btn.sm', { type: 'button', onClick: () => resolveReminder(r) }, icon('check', 14), '处理') } : null,
    ].filter(Boolean),
    mobile: (r) => h('div.grow', h('div.row', h('strong.grow.truncate', lookup.taskName(r.taskId) || '维保'), statusPill('reminder', st(r).status)), h('div.subtle.truncate', `${vehicleName(lookup.vehicle(r.vehicleId))} · ${dueText(st(r), lookup.vehicle(r.vehicleId), today)}`)),
    bulk: editable
      ? [
          { label: '推迟两周', icon: 'bell-off', run: (rows) => (rows.forEach((r) => store.patch('reminders', r.id, { snoozedUntil: addDays(app.today(), 14) })), toast(`已推迟 ${rows.length} 条提醒`)) },
          {
            label: '删除',
            icon: 'trash',
            danger: true,
            run: (rows) => {
              const removed = rows.map((r) => store.get('reminders', r.id)).filter(Boolean);
              store.bulkRemove('reminders', removed.map((r) => r.id));
              toast(`已删除 ${removed.length} 条提醒`, { action: { label: '撤销', run: () => removed.forEach((r) => store.restore('reminders', r)) } });
            },
          },
        ]
      : null,
    empty: { icon: 'bell', title: '暂无维保提醒', text: '维保提醒可按日期、里程或工时自动提示预防性保养到期。', action: () => h('a.btn.primary', { href: '#/reminders/new' }, icon('plus', 16), '新增提醒') },
  });
  ctx.onDispose(store.subscribe(() => cache.clear()));
  return list;
}

function metricBox(label, value, tone) {
  return h(`div.metric${value && tone ? '.tone-' + tone : ''}`, h('span.metric-label', label), h('span.metric-value', String(value)));
}

/** Resolve: record the service (best), or just mark it done. */
export function resolveReminder(r) {
  const v = lookup.vehicle(r.vehicleId);
  openFormDialog({
    title: `处理提醒：${lookup.taskName(r.taskId) || '维保'}`,
    intro: '建议录入维保记录以保留作业明细和费用历史；如已在别处处理，也可直接标记为已完成。',
    record: { how: canEdit('serviceEntries') ? 'service' : 'done', date: app.today(), meter: v?.meter ?? null },
    fields: [
      {
        id: 'how',
        label: '处理方式',
        type: 'select',
        required: true,
        span: 2,
        options: () => [canEdit('serviceEntries') ? { value: 'service', label: '录入维保记录' } : null, canEdit('workOrders') ? { value: 'wo', label: '创建维修工单' } : null, { value: 'done', label: '仅标记为已完成' }].filter(Boolean),
      },
      { id: 'date', label: '完成日期', type: 'date', required: true, show: (x) => x.how === 'done' },
      { id: 'meter', label: '完成时里程', type: 'number', min: 0, show: (x) => x.how === 'done' },
    ],
    saveLabel: '继续',
    onSave: async (x) => {
      if (x.how === 'service') return navigate(`/service/new?vehicle=${r.vehicleId}&reminder=${r.id}`);
      if (x.how === 'wo') return navigate(`/work-orders/new?vehicle=${r.vehicleId}&reminder=${r.id}`);
      const { completeReminder } = await import('../core/reminders.js');
      const current = app.store.get('reminders', r.id);
      if (!current) return toast('该提醒已被删除。', { type: 'error' });
      app.store.put('reminders', completeReminder(current, { date: x.date, meter: x.meter }, v, app.settings()));
      toast('提醒已处理');
    },
  });
}
