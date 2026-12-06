import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { openFormDialog } from '../ui/form.js';
import { app, lookup, canEdit } from '../app.js';
import { vehicleName, contactName } from '../core/format.js';
import { formatDate, relativeDays, formatInterval, INTERVAL_UNITS, addDays } from '../core/dates.js';
import { renewalState, completeRenewal } from '../core/reminders.js';
import { statusPill, pill } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { vehicleCell, contactCell, options, dash, deleteWithUndo, money } from './common.js';

export function render(ctx) {
  const kind = ctx.route.path.startsWith('/contact-renewals') ? 'contact' : 'vehicle';
  const editable = canEdit('renewals');
  const today = app.today();
  const st = (r) => (r.done ? 'done' : renewalState(r, today, app.settings()).status);
  // Renewals of archived or deleted vehicles and contacts are not due: as
  // on the dashboard and in Needs attention, they stay out of the open tabs.
  const activeOwner = (r) => {
    const o = kind === 'contact' ? lookup.contact(r.contactId) : lookup.vehicle(r.vehicleId);
    return Boolean(o) && !o.archived;
  };
  const ownerName = (r) => (kind === 'contact' ? contactName(lookup.contact(r.contactId)) : vehicleName(lookup.vehicle(r.vehicleId)));
  const types = () => (kind === 'contact' ? app.settings().contactRenewalTypes : app.settings().vehicleRenewalTypes);
  const list = renderList(ctx, {
    key: `renewals-${kind}`,
    title: kind === 'contact' ? '人员证件续期' : '车辆证件续期',
    intro: kind === 'contact' ? '驾驶证、体检证明及人员需定期续期的资质证件。' : '行驶证年审、商业保险、尾气检测及其他有到期日的事项。',
    rows: () => app.store.all('renewals').filter((r) => (r.kind || 'vehicle') === kind),
    coll: 'renewals',
    watch: ['vehicles', 'contacts'],
    csvName: `${kind}-renewals`,
    actions: editable ? [h('button.btn.primary', { type: 'button', onClick: () => openRenewalDialog({ kind }) }, icon('plus', 16), '新增续期')] : [],
    tabs: [
      { id: 'open', label: '全部未完成', filter: (r) => !r.done && activeOwner(r) },
      { id: 'overdue', label: '已逾期', dot: 'red', filter: (r) => activeOwner(r) && st(r) === 'overdue' },
      { id: 'due_soon', label: '即将到期', dot: 'orange', filter: (r) => activeOwner(r) && st(r) === 'due_soon' },
      { id: 'done', label: '已完成', filter: (r) => r.done },
    ],
    filters: [
      kind === 'contact' ? fieldFilter('contact', '联系人', 'contactId', options.contacts()) : fieldFilter('vehicle', '车辆', 'vehicleId', options.vehicles({ includeArchived: true })),
      fieldFilter('type', '类型', 'type', () => types().map((t) => ({ value: t, label: t }))),
    ],
    defaultSort: { id: 'due', dir: 'asc' },
    search: (r) => [ownerName(r), r.type, r.notes].join(' '),
    columns: [
      kind === 'contact'
        ? { id: 'owner', label: '联系人', render: (r) => contactCell(r.contactId), sort: ownerName, csv: ownerName }
        : { id: 'owner', label: '车辆', render: (r) => vehicleCell(r.vehicleId), sort: ownerName, csv: ownerName },
      { id: 'type', label: '续期类型', render: (r) => (editable ? h('button.link-btn', { type: 'button', onClick: () => openRenewalDialog(r) }, r.type) : r.type), sort: (r) => r.type },
      { id: 'status', label: '状态', render: (r) => (r.done ? pill('已完成', 'green') : statusPill('reminder', st(r))), sort: (r) => ['overdue', 'due_soon', 'snoozed', 'upcoming', 'done'].indexOf(st(r)) },
      { id: 'due', label: '到期日期', render: (r) => (r.dueDate ? h('span', formatDate(r.dueDate), h('span.cell-sub', relativeDays(r.dueDate, today))) : dash()), sort: (r) => r.dueDate || '9999' },
      { id: 'repeat', label: '重复周期', render: (r) => formatInterval(r.repeat) || '单次' },
      { id: 'last', label: '上次完成', render: (r) => (r.history?.length ? formatDate(r.history.at(-1).date) : dash()), sort: (r) => r.history?.at(-1)?.date || '' },
      editable ? { id: 'act', label: '', srLabel: '操作', fixed: true, render: (r) => (r.done ? '' : h('button.btn.sm', { type: 'button', onClick: () => resolveRenewal(r) }, icon('check', 14), '处理')) } : null,
    ].filter(Boolean),
    // On a phone the table is hidden, so the card opens the renewal.
    rowClick: editable ? (r) => openRenewalDialog(r) : null,
    mobile: (r) => h('div.grow', h('div.row', h('strong.grow.truncate', `${r.type}：${ownerName(r)}`), r.done ? pill('已完成', 'green') : statusPill('reminder', st(r))), h('div.subtle', r.dueDate ? `${formatDate(r.dueDate)}，${relativeDays(r.dueDate, today)}` : '')),
    empty: { icon: 'calendar-clock', title: '暂无续期提醒', text: kind === 'contact' ? '添加驾驶证和资质证件的到期日期，以便在过期前收到提醒。' : '添加行驶证和商业保险的到期日期，以便在过期前收到提醒。' },
  });
  if (ctx.query.new && editable) setTimeout(() => openRenewalDialog({ kind, vehicleId: ctx.query.vehicle || null }));
  return list;
}

/** Mark done: rolls forward by the repeat interval, or asks for the next date. */
export function resolveRenewal(r) {
  const next = r.repeat?.every ? completeRenewal(r, { date: app.today() }).dueDate : null;
  return openFormDialog({
    title: `处理续期：${r.type}`,
    intro: next ? `下次到期日期将按重复周期自动顺延，如新有效期不同可手动修改。` : '请输入新的到期日期，如不再续期可留空。',
    record: { date: app.today(), nextDue: next },
    fields: [
      { id: 'date', label: '完成日期', type: 'date', required: true },
      { id: 'cost', label: '费用', type: 'money', hint: '将同步记录为该车辆的一笔费用支出。', show: () => r.kind !== 'contact' },
      { id: 'nextDue', label: '下次到期日期', type: 'date' },
    ],
    saveLabel: '标记完成',
    onSave: (v) => {
      const current = app.store.get('renewals', r.id);
      if (!current) return toast('该续期提醒已被删除。', { type: 'error' });
      const done = completeRenewal(current, { date: v.date, nextDue: v.nextDue || null, cost: v.cost });
      if (!v.nextDue) {
        done.dueDate = null;
        done.done = true;
      }
      app.store.put('renewals', done);
      if (v.cost && r.kind !== 'contact') {
        const s = app.settings();
        const type = s.expenseTypes.find((t) => t.toLowerCase() === String(r.type).toLowerCase()) || s.expenseTypes.find((t) => (t === '年检注册费' || t === 'Registration') && /regist|年审|年检/i.test(r.type)) || '其他';
        app.store.put('expenses', { vehicleId: r.vehicleId, date: v.date, type, amount: v.cost, notes: `${r.type} 续期`, vendorId: null, attachments: [] });
      }
      toast(`${r.type} 已完成${done.dueDate ? `，下次到期：${formatDate(done.dueDate)}` : ''}`);
    },
  });
}

export function openRenewalDialog(rec = {}) {
  const store = app.store;
  const existing = rec.id ? store.get('renewals', rec.id) : null;
  const kind = existing?.kind || rec.kind || 'vehicle';
  const s = app.settings();
  const types = kind === 'contact' ? s.contactRenewalTypes : s.vehicleRenewalTypes;
  return openFormDialog({
    title: existing ? `编辑 ${existing.type}` : kind === 'contact' ? '新增人员证件续期' : '新增车辆证件续期',
    record: { type: types[0], dueDate: addDays(app.today(), 30), repeatEvery: existing?.repeat?.every ?? 1, repeatUnit: existing?.repeat?.unit || 'years', repeats: existing ? Boolean(existing.repeat?.every) : true, ...rec },
    fields: [
      kind === 'contact' ? { id: 'contactId', label: '联系人', type: 'picker', required: true, options: options.contacts(null, rec.contactId), span: 2 } : { id: 'vehicleId', label: '车辆', type: 'picker', required: true, options: options.vehicles({ keep: rec.vehicleId }), span: 2 },
      { id: 'type', label: '续期类型', type: 'select', required: true, options: () => types },
      // A completed renewal has no due date; entering one reopens it.
      { id: 'dueDate', label: '到期日期', type: 'date', required: !existing?.done, hint: existing?.done ? '已完成。输入新日期可重新开启提醒。' : null },
      { id: 'repeats', label: '周期重复', type: 'switch', checkLabel: '每次续期后自动重复提醒', span: 2 },
      { id: 'repeatEvery', label: '每隔', type: 'number', min: 1, show: (v) => v.repeats },
      { id: 'repeatUnit', label: '单位', type: 'select', required: true, options: () => INTERVAL_UNITS.map((u) => ({ value: u.id, label: u.label })), show: (v) => v.repeats },
      { id: 'dueSoonDays', label: '提前提醒', type: 'number', min: 0, unit: '天', placeholder: String(s.dueSoon.days) },
      { id: 'notes', label: '备注', type: 'textarea', rows: 2, span: 2 },
    ],
    extraFooter: existing ? ({ close }) => h('button.btn.subtle-danger', { type: 'button', onClick: async () => (await deleteWithUndo('renewals', existing, { label: '续期提醒' })) && close() }, icon('trash', 15), '删除') : null,
    onSave: (v) => {
      store.put('renewals', {
        ...(existing || { history: [] }),
        kind,
        vehicleId: kind === 'vehicle' ? v.vehicleId : null,
        contactId: kind === 'contact' ? v.contactId : null,
        type: v.type,
        dueDate: v.dueDate || null,
        done: Boolean(existing?.done && !v.dueDate),
        repeat: v.repeats && v.repeatEvery ? { every: v.repeatEvery, unit: v.repeatUnit } : null,
        dueSoonDays: v.dueSoonDays,
        notes: v.notes,
      });
      toast(existing ? '续期提醒已保存' : '续期提醒已添加');
    },
  });
}

export { money };
