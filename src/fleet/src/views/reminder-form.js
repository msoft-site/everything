import { formPage } from '../ui/form.js';
import { app, lookup } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { INTERVAL_UNITS } from '../core/dates.js';
import { vehicleName } from '../core/format.js';
import { options, emptyPage } from './common.js';
import { quickTask } from './line-items.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('reminders', ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage('未找到该提醒', '可能已被删除。');
  const s = app.settings();
  const v0 = lookup.vehicle(existing?.vehicleId || ctx.query.vehicle);
  const rec = existing
    ? { ...existing, every: existing.interval?.every ?? null, unit: existing.interval?.unit || 'months', byTime: Boolean(existing.interval?.every), byMeter: Boolean(existing.meterInterval) }
    : { vehicleIds: ctx.query.vehicle ? [ctx.query.vehicle] : [], every: 6, unit: 'months', byTime: true, byMeter: true, meterInterval: 5000, lastDate: app.today(), lastMeter: v0?.meter ?? null };
  let meterTouched = false;
  // Counted by meter alone, a reminder with no meter to count from never
  // comes due.
  const startMeterError = (m, all) => {
    if (!all.byMeter || all.byTime) return null;
    if (existing) return m == null ? '请填写上次完成时的里程。' : null;
    if (m != null && meterTouched) return null;
    const none = (all.vehicleIds || []).map((vid) => lookup.vehicle(vid)).find((veh) => veh && (veh.meter == null || veh.meter === ''));
    return none ? `${vehicleName(none)} 尚无里程读数，请填写上次完成时的里程。` : null;
  };
  const page = formPage({
    title: existing ? '编辑维保提醒' : '新增维保提醒',
    crumbs: [{ label: '维保提醒', href: '#/reminders' }, { label: existing ? lookup.taskName(existing.taskId) || '提醒' : '新建' }],
    record: rec,
    saveLabel: existing ? '保存提醒' : '添加提醒',
    sections: [
      {
        id: 'what',
        title: '车辆与维保项目',
        fields: [
          existing ? { id: 'vehicleId', label: '车辆', type: 'picker', required: true, options: options.vehicles({ keep: rec.vehicleId }), span: 2 } : { id: 'vehicleIds', label: '车辆', type: 'multipicker', required: true, options: options.vehicles({ keep: rec.vehicleIds }), span: 2, hint: '选择多辆车时，将为每辆车分别创建一条提醒。' },
          { id: 'taskId', label: '维保项目', type: 'picker', required: true, options: options.tasks(rec.taskId), span: 2, create: { label: (q) => (q ? `创建项目 “${q}”` : '创建新维保项目'), run: (q, done) => quickTask(q).then((t) => t && done(t.id)) } },
        ],
      },
      {
        id: 'schedule',
        title: '提醒周期',
        intro: '时间间隔与里程间隔任一条件先达到即触发到期提醒。',
        fields: [
          { id: 'byTime', label: '按时间', type: 'switch', checkLabel: '按固定时间间隔重复', span: 2 },
          { id: 'every', label: '每隔', type: 'number', min: 1, show: (v) => v.byTime, validate: (v, all) => (all.byTime && !v ? '请输入间隔数值。' : null) },
          { id: 'unit', label: '单位', type: 'select', required: true, options: () => INTERVAL_UNITS.map((u) => ({ value: u.id, label: u.label })), show: (v) => v.byTime },
          { id: 'byMeter', label: '按里程/工时', type: 'switch', checkLabel: '按固定里程或工时间隔重复', span: 2, validate: (v, all) => (!v && !all.byTime ? '请至少开启按时间或按里程间隔之一。' : null) },
          { id: 'meterInterval', label: '每隔', type: 'number', min: 1, unit: '英里、公里或小时', show: (v) => v.byMeter, validate: (v, all) => (all.byMeter && !v ? '请输入里程间隔。' : null) },
        ],
      },
      {
        id: 'start',
        title: '上次完成时间',
        intro: '周期将从上次完成时开始计算；如不清楚，可使用今天和当前里程。',
        fields: [
          { id: 'lastDate', label: '上次完成日期', type: 'date' },
          { id: 'lastMeter', label: '当时里程', type: 'number', min: 0, hint: existing ? null : '留空则默认使用每辆车的当前里程。', validate: startMeterError },
        ],
      },
      {
        id: 'alerts',
        title: '即将到期阈值',
        fields: [
          { id: 'dueSoonDays', label: '提前天数', type: 'number', min: 0, placeholder: String(s.dueSoon.days), hint: '留空则使用车队默认设置。' },
          { id: 'dueSoonMeter', label: '提前里程', type: 'number', min: 0, placeholder: String(s.dueSoon.meter) },
        ],
      },
    ],
    onChange: (v, fid) => {
      if (fid === 'lastMeter') meterTouched = true;
    },
    onCancel: () => back(existing ? `/reminders/${existing.id}` : '/reminders'),
    onSave: (v) => {
      const base = {
        taskId: v.taskId,
        interval: v.byTime && v.every ? { every: v.every, unit: v.unit } : null,
        meterInterval: v.byMeter ? v.meterInterval : null,
        lastDate: v.lastDate || null,
        lastMeter: v.lastMeter,
        dueSoonDays: v.dueSoonDays,
        dueSoonMeter: v.dueSoonMeter,
      };
      if (existing) {
        // Build on the stored reminder: a service entry may have completed
        // it while the form was open.
        const cur = store.get('reminders', existing.id);
        if (!cur) {
          toast('该提醒已被删除，更改未保存。', { type: 'error' });
          return false;
        }
        // A one-time next due override stays unless the schedule it overrides changed.
        const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
        const startKept = same(base.lastDate, existing.lastDate || null) && same(base.lastMeter, existing.lastMeter);
        const keep = v.vehicleId === existing.vehicleId && same(base.interval, existing.interval?.every ? existing.interval : null) && same(base.meterInterval, existing.meterInterval || null) && startKept;
        // Unless the last completion was edited here, keep the one recorded meanwhile.
        if (startKept) Object.assign(base, { lastDate: cur.lastDate ?? null, lastMeter: cur.lastMeter ?? null });
        store.put('reminders', { ...cur, ...base, vehicleId: v.vehicleId, nextDate: keep ? cur.nextDate ?? null : null, nextMeter: keep ? cur.nextMeter ?? null : null });
        page.form.markClean();
        toast('提醒已保存');
        navigate(`/reminders/${existing.id}`);
        return;
      }
      // The prefilled meter is the first vehicle's; unless one was typed,
      // each vehicle counts from its own current meter.
      const meterOf = (vid) => (meterTouched && v.lastMeter != null ? v.lastMeter : (lookup.vehicle(vid)?.meter ?? null));
      const made = v.vehicleIds.map((vid) => store.put('reminders', { ...base, vehicleId: vid, programId: null, history: [], lastMeter: meterOf(vid), startDate: base.lastDate, startMeter: meterOf(vid) }));
      page.form.markClean();
      toast(made.length === 1 ? `已为 ${vehicleName(lookup.vehicle(made[0].vehicleId))} 添加提醒` : `已添加 ${made.length} 条提醒`);
      navigate(made.length === 1 ? `/reminders/${made[0].id}` : '/reminders', { replace: true });
    },
  });
  return { node: page.node, title: existing ? '编辑提醒' : '新增提醒', dirty: () => page.form.dirty() };
}
