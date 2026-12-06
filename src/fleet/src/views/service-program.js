import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { formPage, picker, multiPicker } from '../ui/form.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { newId } from '../core/ids.js';
import { INTERVAL_UNITS } from '../core/dates.js';
import { parseDecimal } from '../core/money.js';
import { syncProgramReminders, removeProgram } from '../core/actions.js';
import { options, emptyPage } from './common.js';
import { quickTask } from './line-items.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('servicePrograms', ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage('未找到保养方案', '该方案可能已被删除。');
  let schedules = structuredClone(existing?.schedules || [{ id: newId(), taskId: null, interval: { every: 6, unit: 'months' }, meterInterval: 5000 }]);

  const list = h('div.sched-list');
  function draw() {
    list.replaceChildren(
      ...schedules.map((s, i) => {
        const task = picker({ label: `项目 ${i + 1}`, placeholder: '选择维保项目', items: options.tasks(), value: s.taskId, allowClear: false, create: { label: (q) => (q ? `创建项目“${q}”` : '创建新项目'), run: (q, done) => quickTask(q).then((t) => t && ((s.taskId = t.id), done(t.id))) }, onChange: (v) => (s.taskId = v) });
        const every = h('input.input.sm.num', { type: 'text', inputmode: 'numeric', value: s.interval?.every ?? '', 'aria-label': `项目 ${i + 1} 时间间隔`, placeholder: '无' });
        const unit = h('select.select.sm', { 'aria-label': `项目 ${i + 1} 间隔单位` }, INTERVAL_UNITS.map((u) => h('option', { value: u.id }, u.label)));
        unit.value = s.interval?.unit || 'months';
        const meter = h('input.input.sm.num', { type: 'text', inputmode: 'numeric', value: s.meterInterval ?? '', 'aria-label': `项目 ${i + 1} 里程间隔`, placeholder: '无' });
        // Intervals are whole numbers above zero; anything else means none.
        const whole = (el) => {
          const n = parseDecimal(el.value);
          const ok = Number.isInteger(n) && n > 0;
          ok || !el.value.trim() ? el.removeAttribute('aria-invalid') : el.setAttribute('aria-invalid', 'true');
          return ok ? n : null;
        };
        const upd = () => {
          const n = whole(every);
          s.interval = n ? { every: n, unit: unit.value } : null;
          s.meterInterval = whole(meter);
        };
        every.addEventListener('input', upd);
        unit.addEventListener('change', upd);
        meter.addEventListener('input', upd);
        return h(
          'div.sched-row',
          h('div.sched-task', task),
          h('div.sched-int', h('span.subtle', '每'), every, unit),
          h('div.sched-int', h('span.subtle', '或每'), meter, h('span.subtle', '英里 / 公里 / 小时')),
          h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除项目 ${i + 1}`, onClick: () => (schedules.splice(i, 1), draw()) }, icon('trash', 15)),
        );
      }),
      h('button.btn.sm', { type: 'button', onClick: () => (schedules.push({ id: newId(), taskId: null, interval: { every: 12, unit: 'months' }, meterInterval: null }), draw()) }, icon('plus', 15), '添加项目'),
    );
  }
  draw();
  // Archived vehicles already in the program keep their name; new ones come from the active list.
  const inProgram = new Set(existing?.vehicleIds || []);
  const vehicleItems = () => options.vehicles({ includeArchived: true })().filter((o) => !lookup.vehicle(o.value)?.archived || inProgram.has(o.value));
  const vehicles = multiPicker({ items: vehicleItems, value: existing?.vehicleIds || [], label: '适用车辆', placeholder: '添加车辆' });
  const page = formPage({
    title: existing ? existing.name : '新建保养方案',
    crumbs: [{ label: '保养方案', href: '#/service-programs' }, { label: existing ? existing.name : '新建' }],
    record: existing || {},
    saveLabel: existing ? '保存方案' : '创建方案',
    extraActions: existing && canEdit('servicePrograms')
      ? h('button.btn.subtle-danger', {
          type: 'button',
          onClick: async () => {
            if (!(await confirmDialog({ title: '删除保养方案？', message: '该方案关联的所有车辆维保提醒将被移除，已完成的维保历史记录不受影响。', confirmLabel: '删除方案', danger: true }))) return;
            removeProgram(store, existing, app.today());
            page.form.markClean();
            toast('保养方案已删除');
            navigate('/service-programs');
          },
        }, icon('trash', 15), '删除')
      : null,
    sections: [
      { id: 'about', title: '方案信息', fields: [{ id: 'name', label: '方案名称', required: true, span: 2, placeholder: '例如：轻型车常规保养' }, { id: 'description', label: '说明', type: 'textarea', rows: 2, span: 2 }] },
      { id: 'schedules', title: '保养周期', intro: '每个项目按时间间隔、里程间隔或先到为准触发提醒。', fields: [{ id: 'sched', label: '保养周期', type: 'custom', noLabel: true, span: 2, render: () => Object.defineProperty(list, 'value', { get: () => JSON.stringify(schedules), configurable: true }) }] },
      { id: 'vehicles', title: '适用车辆', intro: '此处每辆车都会为每个项目生成维保提醒，自今日及当前里程起算。', fields: [{ id: 'veh', label: '适用车辆', type: 'custom', noLabel: true, span: 2, render: () => vehicles }] },
    ],
    onCancel: () => back('/service-programs'),
    onSave: (v) => {
      // Build on the stored record, not the one the form opened with: files
      // and other changes may have arrived meanwhile.
      const cur = existing && store.get('servicePrograms', existing.id);
      if (existing && !cur) {
        toast('该保养方案已被删除，更改未保存。', { type: 'error' });
        return false;
      }
      const valid = schedules.filter((s) => s.taskId && (s.interval?.every || s.meterInterval));
      if (!valid.length) {
        toast('请至少添加一个设置了周期的维保项目。', { type: 'error' });
        return false;
      }
      const program = store.put('servicePrograms', { ...(cur || { archived: false }), name: v.name, description: v.description, schedules: valid, vehicleIds: vehicles.value });
      syncProgramReminders(store, program, app.today());
      page.form.markClean();
      toast(existing ? '方案已保存，维保提醒已更新。' : `方案已创建，共生成 ${valid.length * vehicles.value.length} 条维保提醒`);
      navigate('/service-programs');
    },
  });
  return { node: page.node, title: existing ? existing.name : '新建保养方案', dirty: () => page.form.dirty() };
}

export { lookup };
