/**
 * One form for service entries (work that was done) and work orders (work
 * to do, tracked through statuses). The route decides which.
 */
import { h } from '../ui/dom.js';
import { formPage, openFormDialog } from '../ui/form.js';
import { app, lookup } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { vehicleName, formatDecimal } from '../core/format.js';
import { REPAIR_CLASSES, WORK_ORDER_STATUSES } from '../core/status.js';
import { saveServiceEntry, completeWorkOrder, meterWarnings, matchingReminders, stockOnHand } from '../core/actions.js';
import { partsUsed } from '../core/totals.js';
import { options, emptyPage, meterUnitLabel } from './common.js';
import { lineItemsEditor, totalsEditor, linksEditor } from './line-items.js';

export function render(ctx) {
  const store = app.store;
  const isWO = ctx.route.path.startsWith('/work-orders');
  const coll = isWO ? 'workOrders' : 'serviceEntries';
  const existing = ctx.params.id ? store.get(coll, ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage(isWO ? '未找到该维修工单' : '未找到该维保记录', '可能已被删除。');
  const today = app.today();
  const fromIssue = ctx.query.issue ? store.get('issues', ctx.query.issue) : null;
  const fromReminder = ctx.query.reminder ? store.get('reminders', ctx.query.reminder) : null;
  const vehicleId = existing?.vehicleId || ctx.query.vehicle || fromIssue?.vehicleId || fromReminder?.vehicleId || null;
  const rec = existing || {
    vehicleId,
    date: today,
    issueDate: today,
    status: 'open',
    repairClass: fromIssue ? 'non_scheduled' : 'scheduled',
    meter: lookup.vehicle(vehicleId)?.meter ?? null,
    lineItems: fromReminder ? [{ id: crypto.randomUUID?.() || String(Date.now()), taskId: fromReminder.taskId, laborRate: app.settings().laborRate || null, parts: [] }] : [],
    issueIds: fromIssue ? [fromIssue.id] : [],
    reminderIds: fromReminder ? [fromReminder.id] : [],
  };

  const links = linksEditor({ issueIds: rec.issueIds || [], reminderIds: rec.reminderIds || [], vehicleId: rec.vehicleId, docId: existing?.id || null });
  const totals = totalsEditor(rec);
  const items = lineItemsEditor(rec.lineItems || [], {
    onChange: (list) => {
      totals.setItems(list);
      links.setTasks(list.map((li) => li.taskId));
    },
  });
  links.setTasks((rec.lineItems || []).map((li) => li.taskId));
  const warn = h('div.form-warning', { role: 'status', 'aria-live': 'polite' });
  let unitV = rec.vehicleId;
  const unit = () => meterUnitLabel(lookup.vehicle(unitV));

  const detailFields = isWO
    ? [
        { id: 'vehicleId', label: '车辆', type: 'picker', required: true, options: options.vehicles({ keep: rec.vehicleId }), span: 2 },
        { id: 'status', label: '状态', type: 'select', required: true, options: () => WORK_ORDER_STATUSES.filter((s) => s.id !== 'completed' || existing?.status === 'completed').map((s) => ({ value: s.id, label: s.label })) },
        { id: 'repairClass', label: '维修类别', type: 'select', required: true, options: () => REPAIR_CLASSES.map((c) => ({ value: c.id, label: c.label })), hint: '计划保养、非计划维修或紧急抢修。' },
        { id: 'issueDate', label: '开单日期', type: 'date', required: true },
        { id: 'startDate', label: '计划开始日期', type: 'date' },
        { id: 'dueDate', label: '预计完成日期', type: 'date', validate: (v, all) => (v && all.startDate && v < all.startDate ? '不能早于计划开始日期。' : null) },
        { id: 'meter', label: '里程读数', type: 'number', min: 0, unit },
        { id: 'assigneeId', label: '指派给', type: 'picker', options: options.contacts(null, rec.assigneeId), placeholder: '未指派' },
        { id: 'vendorId', label: '供应商', type: 'picker', options: options.vendors('service', rec.vendorId), placeholder: '内部车间', hint: '如需外协维修，请选择供应商。' },
        { id: 'invoiceNumber', label: '发票号或采购单号' },
        { id: 'notes', label: '维修说明与备注', type: 'textarea', span: 2, rows: 3 },
      ]
    : [
        { id: 'vehicleId', label: '车辆', type: 'picker', required: true, options: options.vehicles({ keep: rec.vehicleId }), span: 2 },
        { id: 'date', label: '完成日期', type: 'date', required: true, validate: (v) => (v > today ? '未来的计划维保请使用“维修工单”。' : null) },
        { id: 'startDate', label: '开始日期', type: 'date', validate: (v, all) => (v && all.date && v > all.date ? '不能晚于完成日期。' : null) },
        { id: 'meter', label: '维保时里程', type: 'number', min: 0, unit },
        { id: 'repairClass', label: '维修类别', type: 'select', required: true, options: () => REPAIR_CLASSES.map((c) => ({ value: c.id, label: c.label })) },
        { id: 'vendorId', label: '供应商', type: 'picker', options: options.vendors('service', rec.vendorId), placeholder: '内部车间' },
        { id: 'reference', label: '单据号/参考号', placeholder: '发票号或工单号' },
        { id: 'notes', label: '备注', type: 'textarea', span: 2, rows: 3 },
      ];

  const label = isWO ? (existing ? `工单 #${existing.number}` : '新建维修工单') : existing ? '编辑维保记录' : '新增维保记录';
  const page = formPage({
    title: existing && isWO ? `编辑工单 #${existing.number}` : label,
    crumbs: [isWO ? { label: '维修工单', href: '#/work-orders' } : { label: '维保记录', href: '#/service' }, existing ? { label: isWO ? `#${existing.number}` : vehicleName(lookup.vehicle(existing.vehicleId)), href: `#/${isWO ? 'work-orders' : 'service'}/${existing.id}` } : { label: '新建' }],
    record: rec,
    saveLabel: isWO ? (existing ? '保存工单' : '创建工单') : '保存维保记录',
    sections: [
      { id: 'details', title: '基本信息', icon: 'file', fields: detailFields, after: warn },
      {
        id: 'items',
        title: '维保明细',
        icon: 'list',
        fields: [
          { id: 'lineItems', label: '维保明细', type: 'custom', noLabel: true, span: 2, render: () => items, get: () => null },
          { id: 'totals', label: '费用汇总', type: 'custom', noLabel: true, span: 2, render: () => totals, get: () => null },
        ],
      },
      { id: 'links', title: '关联故障与提醒', icon: 'check-check', fields: [{ id: 'links', label: '关联解决', type: 'custom', noLabel: true, span: 2, render: () => links, get: () => null }] },
    ],
    onChange: (vals, fid) => {
      if (fid === 'vehicleId') {
        links.setVehicle(vals.vehicleId);
        unitV = vals.vehicleId;
        const v = lookup.vehicle(vals.vehicleId);
        if (!existing && v?.meter != null && (vals.meter === null || vals.meter === '')) page.form.set('meter', v.meter);
      }
      if (fid === 'vehicleId' || fid === 'meter' || fid === 'date') {
        const w = meterWarnings(store, { vehicleId: vals.vehicleId, value: vals.meter, date: vals.date || vals.issueDate || today, ignoreSource: existing ? { type: 'service', id: existing.id } : null });
        warn.replaceChildren(...w.map((t) => h('p', t)));
      }
    },
    onCancel: () => back(existing ? `/${isWO ? 'work-orders' : 'service'}/${existing.id}` : isWO ? '/work-orders' : '/service'),
    onSave: async (v) => {
      // Build on the stored record, not the one the form opened with: files
      // and other changes may have arrived meanwhile.
      const cur = existing && store.get(coll, existing.id);
      if (existing && !cur) {
        toast(`该${isWO ? '维修工单' : '维保记录'}已被删除，更改未保存。`, { type: 'error' });
        return false;
      }
      const lineItems = items.value;
      const { discount, taxPercent } = totals.value;
      const { issueIds, reminderIds } = links.value;
      const base = { ...v, lineItems, discount, taxPercent, issueIds, reminderIds, vendorId: v.vendorId || null };
      delete base.links;
      delete base.totals;
      if (!isWO) {
        const saved = saveServiceEntry(store, { attachments: [], ...(cur || {}), ...base, startDate: v.startDate || v.date }, app.settings());
        page.form.markClean();
        toast(existing ? '维保记录已保存' : '维保记录已添加');
        navigate(`/service/${saved.id}`, { replace: !existing });
        return;
      }
      let wo;
      if (existing) {
        wo = store.put('workOrders', { ...cur, ...base, assigneeId: v.assigneeId || null, dueDate: v.dueDate || null, startDate: v.startDate || null, completedDate: v.status === 'completed' ? existing.completedDate : null });
        // Keep a completed work order's service entry and the parts taken
        // from stock in step with its edits (an entry deleted from service
        // history stays deleted).
        if (wo.status === 'completed' && existing.status === 'completed' && store.get('serviceEntries', wo.serviceEntryId)) completeWorkOrder(store, wo, { date: wo.completedDate || today, meter: wo.meter }, app.settings());
      } else wo = store.put('workOrders', { attachments: [], ...base, number: await store.nextNumber('workOrders'), assigneeId: v.assigneeId || null, dueDate: v.dueDate || null, startDate: v.startDate || null });
      if (v.status === 'in_progress' || v.status === 'on_hold') {
        const veh = lookup.vehicle(wo.vehicleId);
        const shop = app.settings().vehicleStatuses.find((s) => s.id === 'in_shop');
        if (shop && veh && veh.status === 'active' && !existing) store.patch('vehicles', veh.id, { status: 'in_shop' });
      }
      page.form.markClean();
      toast(existing ? '工单已保存' : `工单 #${wo.number} 已创建`);
      navigate(`/work-orders/${wo.id}`, { replace: !existing });
    },
  });
  return { node: page.node, title: label, dirty: () => page.form.dirty() };
}

/**
 * The meter to complete at. The work order's was read when it was opened;
 * if the vehicle has been driven since, completing at that reading would
 * roll the vehicle's meter back.
 */
function completionMeter(wo, v) {
  const at = wo.meter === null || wo.meter === undefined || wo.meter === '' ? null : Number(wo.meter);
  return v?.meter != null && (at === null || Number(v.meter) > at) ? v.meter : at;
}

/** Ask for the completion date and meter, then complete the work order. */
export function completeDialog(wo) {
  const store = app.store;
  const v = lookup.vehicle(wo.vehicleId);
  // Reminders the work satisfies: the linked ones plus any whose task is on a line.
  const linked = new Set(wo.reminderIds || []);
  const candidates = [...new Map([...matchingReminders(store, wo.vehicleId, wo.lineItems), ...[...linked].map((id) => store.get('reminders', id)).filter(Boolean)].map((r) => [r.id, r])).values()];
  // Parts that would take stock below zero (beyond what an earlier completion took).
  const before = wo.stockUsed || (wo.stockDeducted ? Object.fromEntries(partsUsed(wo)) : {});
  const short = [...partsUsed(wo)]
    .map(([pid, qty]) => ({ part: lookup.part(pid), need: qty - (before[pid] || 0) }))
    .filter((x) => x.part && x.need > 0 && x.need > stockOnHand(x.part))
    .map((x) => h('p', `${x.part.description || x.part.number}：需要 ${formatDecimal(x.need, 2)}，当前库存 ${formatDecimal(stockOnHand(x.part), 2)}。`));
  const meterWarn = h('div.form-warning', { role: 'status', 'aria-live': 'polite' });
  return openFormDialog({
    title: `完工工单 #${wo.number}`,
    intro: '完工后将自动生成车辆维保记录、解决关联的故障与提醒，并从库存中扣减所用配件。',
    record: { date: app.today(), meter: completionMeter(wo, v), active: v?.status === 'in_shop', ...Object.fromEntries(candidates.map((r) => [`rem_${r.id}`, true])) },
    fields: [
      { id: 'date', label: '完工日期', type: 'date', required: true, validate: (d) => (d > app.today() ? '完工日期不能晚于今天。' : null) },
      { id: 'meter', label: '完工里程', type: 'number', min: 0, unit: meterUnitLabel(v) },
      v?.status === 'in_shop' ? { id: 'active', label: '恢复运营', type: 'checkbox', checkLabel: '将车辆状态恢复为“运营中”', span: 2 } : null,
      ...candidates.map((r) => ({ id: `rem_${r.id}`, label: '维保提醒', type: 'checkbox', checkLabel: `同时完成“${lookup.taskName(r.taskId) || '维保'}”提醒`, span: 2 })),
    ].filter(Boolean),
    after: [short.length ? h('div.form-warning', { role: 'status' }, h('p', h('strong', '库存不足：完工后以下配件库存将变为负数。')), short) : null, meterWarn],
    // A meter out of line with the vehicle's other readings, as the service form warns.
    onChange: (vals, fid) => {
      if (fid !== 'meter' && fid !== 'date') return;
      const w = meterWarnings(store, { vehicleId: wo.vehicleId, value: vals.meter, date: vals.date || app.today(), ignoreSource: wo.serviceEntryId ? { type: 'service', id: wo.serviceEntryId } : null });
      meterWarn.replaceChildren(...w.map((t) => h('p', t)));
    },
    saveLabel: '确认完工',
    onSave: (vals) => {
      const current = store.get('workOrders', wo.id);
      if (!current) {
        toast('该工单已被删除。', { type: 'error' });
        return null;
      }
      const reminderIds = candidates.filter((r) => vals[`rem_${r.id}`]).map((r) => r.id);
      const entry = completeWorkOrder(store, { ...current, reminderIds }, vals, app.settings());
      if (vals.active) store.patch('vehicles', wo.vehicleId, { status: 'active' });
      toast(`工单 #${wo.number} 已完工`);
      return entry;
    },
  });
}
