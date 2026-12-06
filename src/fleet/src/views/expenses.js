import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { openFormDialog } from '../ui/form.js';
import { app, lookup, canEdit } from '../app.js';
import { vehicleName } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { vehicleCell, vendorCell, money, options, deleteWithUndo } from './common.js';

export function render(ctx) {
  const editable = canEdit('expenses');
  const s = () => app.settings();
  const list = renderList(ctx, {
    key: 'expenses',
    title: '费用记录',
    intro: '除油电费和维保费以外的支出：保险、年检、过路费、停车费、月供等。',
    coll: 'expenses',
    watch: ['vehicles', 'vendors'],
    csvName: 'expenses',
    actions: editable ? [h('button.btn.primary', { type: 'button', onClick: () => openExpenseDialog({}) }, icon('plus', 16), '新增费用')] : [],
    filters: [
      fieldFilter('vehicle', '车辆', 'vehicleId', options.vehicles({ includeArchived: true })),
      // Types renamed or removed in settings stay on older expenses.
      fieldFilter('type', '类型', 'type', () => [...new Set([...s().expenseTypes, ...app.store.all('expenses').map((e) => e.type).filter(Boolean)])].map((t) => ({ value: t, label: t }))),
      fieldFilter('vendor', '供应商', 'vendorId', options.vendors()),
    ],
    defaultSort: { id: 'date', dir: 'desc' },
    search: (e) => [vehicleName(lookup.vehicle(e.vehicleId)), e.type, e.notes, lookup.vendorName(e.vendorId)].join(' '),
    summary: (rows) => h('div.grid-totals', h('span.subtle', '合计'), h('strong.money', money(rows.reduce((a, e) => a + (Number(e.amount) || 0), 0)))),
    columns: [
      { id: 'vehicle', label: '车辆', render: (e) => vehicleCell(e.vehicleId), sort: (e) => vehicleName(lookup.vehicle(e.vehicleId)), csv: (e) => vehicleName(lookup.vehicle(e.vehicleId)) },
      { id: 'date', label: '日期', render: (e) => editable ? h('button.link-btn', { type: 'button', onClick: () => openExpenseDialog(e) }, formatDate(e.date)) : formatDate(e.date), sort: (e) => e.date },
      { id: 'type', label: '类型', render: (e) => e.type, sort: (e) => e.type },
      { id: 'vendor', label: '供应商', render: (e) => vendorCell(e.vendorId), sort: (e) => lookup.vendorName(e.vendorId) },
      { id: 'notes', label: '备注', render: (e) => h('span.truncate.max-30', e.notes || ''), sort: (e) => e.notes || '' },
      { id: 'amount', label: '金额', align: 'r', render: (e) => h('span.money', money(e.amount)), sort: (e) => Number(e.amount) || 0, csv: (e) => (Number(e.amount) / 100).toFixed(2) },
    ],
    // On a phone the table is hidden, so the card opens the expense.
    rowClick: editable ? (e) => openExpenseDialog(e) : null,
    mobile: (e) => h('div.grow', h('div.row', h('strong.grow.truncate', e.type), h('span.money', money(e.amount))), h('div.subtle.truncate', `${vehicleName(lookup.vehicle(e.vehicleId))} · ${formatDate(e.date)}`)),
    bulk: editable
      ? [
          {
            label: '删除',
            icon: 'trash',
            danger: true,
            run: async (rows) => {
              if (!(await confirmDialog({ title: `删除 ${rows.length} 条费用记录？`, message: '此操作不可撤销。', confirmLabel: '删除', danger: true }))) return false;
              app.store.bulkRemove('expenses', rows.map((r) => r.id));
              toast(`已删除 ${rows.length} 条费用记录`);
            },
          },
        ]
      : null,
    empty: { icon: 'receipt', title: '暂无费用记录', text: '记录每辆车的保险、年检、过路费等支出，以掌握完整的车辆运营成本。' },
  });
  if (ctx.query.new && editable) setTimeout(() => openExpenseDialog({ vehicleId: ctx.query.vehicle || null }));
  return list;
}

export function openExpenseDialog(rec = {}) {
  const store = app.store;
  const existing = rec.id ? store.get('expenses', rec.id) : null;
  const s = app.settings();
  return openFormDialog({
    title: existing ? '编辑费用' : '新增费用',
    record: { date: app.today(), type: s.expenseTypes[0], ...rec },
    fields: [
      { id: 'vehicleId', label: '车辆', type: 'picker', required: true, options: options.vehicles({ keep: rec.vehicleId }), span: 2 },
      { id: 'type', label: '费用类型', type: 'select', required: true, options: () => s.expenseTypes },
      { id: 'amount', label: '金额', type: 'money', required: true },
      { id: 'date', label: '日期', type: 'date', required: true },
      { id: 'vendorId', label: '供应商', type: 'picker', options: options.vendors(null, rec.vendorId), placeholder: '无供应商' },
      { id: 'notes', label: '备注', type: 'textarea', span: 2, rows: 2 },
    ],
    extraFooter: existing ? ({ close }) => h('button.btn.subtle-danger', { type: 'button', onClick: async () => (await deleteWithUndo('expenses', existing, { label: '费用记录' })) && close() }, icon('trash', 15), '删除') : null,
    onSave: (v) => {
      store.put('expenses', { ...(existing || { attachments: [] }), ...v, vendorId: v.vendorId || null });
      toast(existing ? '费用记录已保存' : '费用记录已添加');
    },
  });
}
