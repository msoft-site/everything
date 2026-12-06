import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { openFormDialog } from '../ui/form.js';
import { app, lookup, canEdit, canDelete } from '../app.js';
import { vehicleName } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { recordMeter, meterWarnings, recomputeVehicleMeter } from '../core/actions.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { pill } from '../ui/components.js';
import { vehicleCell, meterText, options, dash, meterUnitLabel, sourceLink } from './common.js';

export function render(ctx) {
  const store = app.store;
  const editable = canEdit('meters');
  const list = renderList(ctx, {
    key: 'meters',
    title: '里程记录',
    coll: 'meters',
    watch: ['vehicles'],
    csvName: 'meter-history',
    actions: editable ? [h('button.btn.primary', { type: 'button', onClick: () => openMeterDialog({}) }, icon('plus', 16), '新增读数')] : [],
    tabs: [
      { id: 'all', label: '全部', filter: (m) => !m.void },
      { id: 'manual', label: '手动录入', filter: (m) => !m.void && !m.source },
      { id: 'void', label: '已作废', filter: (m) => m.void },
    ],
    filters: [
      fieldFilter('vehicle', '车辆', 'vehicleId', options.vehicles({ includeArchived: true })),
      fieldFilter('source', '来源', (m) => m.source?.type || 'manual', () => [
        { value: 'manual', label: '手动录入' },
        { value: 'fuel', label: '油耗记录' },
        { value: 'service', label: '维保记录' },
        { value: 'inspection', label: '点检记录' },
        { value: 'assignment', label: '车辆分配' },
      ]),
    ],
    defaultSort: { id: 'date', dir: 'desc' },
    search: (m) => [vehicleName(lookup.vehicle(m.vehicleId)), m.value, m.note].join(' '),
    columns: [
      { id: 'vehicle', label: '车辆', render: (m) => vehicleCell(m.vehicleId), sort: (m) => vehicleName(lookup.vehicle(m.vehicleId)), csv: (m) => vehicleName(lookup.vehicle(m.vehicleId)) },
      { id: 'date', label: '日期', render: (m) => formatDate(m.date), sort: (m) => `${m.date}${String(m.value).padStart(12, '0')}`, csv: (m) => m.date },
      { id: 'value', label: '读数', align: 'r', render: (m) => h(`span.num${m.void ? '.struck' : ''}`, meterText(m.value, lookup.vehicle(m.vehicleId))), sort: (m) => Number(m.value) },
      { id: 'source', label: '来源', render: (m) => sourceLink(m), sort: (m) => m.source?.type || 'manual' },
      { id: 'note', label: '备注', render: (m) => (m.void ? pill('已作废', 'gray') : m.note || dash()), sort: (m) => m.note || '' },
      editable ? { id: 'actions', label: '', srLabel: '操作', fixed: true, render: (m) => (!m.source ? h('button.link-btn', { type: 'button', onClick: () => openMeterDialog(m) }, '编辑') : '') } : null,
    ].filter(Boolean),
    mobile: (m) => h('div.grow', h('div.row', h('strong.grow.truncate', vehicleName(lookup.vehicle(m.vehicleId))), h('span.num', meterText(m.value, lookup.vehicle(m.vehicleId)))), h('div.subtle', `${formatDate(m.date)} · ${sourceLink(m).textContent ?? sourceLink(m)}`)),
    empty: { icon: 'gauge', title: '暂无里程记录', text: '读数会自动来自油耗、维保和点检记录，您也可以在此手动添加。' },
  });
  if (ctx.query.new && editable) setTimeout(() => openMeterDialog({ vehicleId: ctx.query.vehicle || null }));
  return list;
}

/** Add or edit a manual meter reading. */
export function openMeterDialog(rec = {}) {
  const store = app.store;
  const existing = rec.id ? store.get('meters', rec.id) : null;
  // Follows the vehicle picked in the form (an hour meter reads "hr").
  const unit = (vals) => meterUnitLabel(lookup.vehicle(vals?.vehicleId ?? rec.vehicleId));
  const warn = h('div.form-warning', { role: 'status', 'aria-live': 'polite' });
  return openFormDialog({
    title: existing ? '编辑里程读数' : '新增里程读数',
    record: { date: app.today(), ...rec },
    fields: [
      { id: 'vehicleId', label: '车辆', type: 'picker', required: true, options: options.vehicles({ keep: rec.vehicleId }), span: 2 },
      { id: 'value', label: '读数', type: 'number', required: true, min: 0, unit },
      // A future date would make the reading the vehicle's meter until that day.
      { id: 'date', label: '日期', type: 'date', required: true, validate: (v) => (v > app.today() ? '日期不能晚于今天。' : null) },
      { id: 'note', label: '备注', span: 2 },
      existing ? { id: 'void', label: '作废', type: 'checkbox', checkLabel: '作废此读数（保留记录但不计入里程计算）', span: 2 } : null,
    ].filter(Boolean),
    onChange: (vals) => {
      const w = meterWarnings(store, { vehicleId: vals.vehicleId, value: vals.value, date: vals.date, ignoreId: existing?.id });
      warn.replaceChildren(...w.map((t) => h('p', icon('warning', 15), t)));
    },
    extraFooter: existing && canDelete('meters')
      ? ({ close }) =>
          h(
            'button.btn.subtle-danger',
            {
              type: 'button',
              onClick: async () => {
                if (!(await confirmDialog({ title: '删除读数？', message: '车辆当前里程将根据其余读数重新计算。', confirmLabel: '删除', danger: true }))) return;
                store.remove('meters', existing.id);
                recomputeVehicleMeter(store, existing.vehicleId);
                close();
                toast('读数已删除');
              },
            },
            icon('trash', 15),
            '删除',
          )
      : null,
    after: warn,
    onSave: (v) => {
      if (existing) {
        store.put('meters', { ...existing, vehicleId: v.vehicleId, value: v.value, date: v.date, note: v.note, void: v.void });
        recomputeVehicleMeter(store, v.vehicleId);
        if (existing.vehicleId !== v.vehicleId) recomputeVehicleMeter(store, existing.vehicleId);
      } else {
        recordMeter(store, { vehicleId: v.vehicleId, value: v.value, date: v.date, note: v.note });
      }
      toast(existing ? '读数已保存' : '读数已添加');
    },
  });
}
