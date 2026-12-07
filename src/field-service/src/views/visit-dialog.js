/** Edit one visit of a job (date, time, crew, notes, done). */
import { h } from '../ui/dom.js';
import { app } from '../app.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { field, textInput, textarea } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { assigneePicker } from './common.js';
import { newId } from '../core/ids.js';
import { minutesToTime, timeToMinutes } from '../core/dates.js';

/**
 * visitId null = add a new visit to the job.
 * defaults: { date, start, end } for new visits (e.g. from a calendar click).
 */
export function visitDialog(jobId, visitId = null, defaults = {}) {
  const store = app.store;
  const job = store.get('jobs', jobId);
  if (!job) return;
  const existing = visitId ? job.visits.find((v) => v.id === visitId) : null;
  const v = existing
    ? // Scheduling an undated visit (from the Unscheduled list): start on the day in view.
      { ...structuredClone(existing), date: existing.date || defaults.date || null }
    : {
        id: newId(),
        date: defaults.date || app.today(),
        start: defaults.start ?? job.schedule?.startTime ?? '09:00',
        end: defaults.end ?? job.schedule?.endTime ?? '10:00',
        assignees: [...(job.assignees || [])],
        completedAt: null,
        notes: '',
      };
  const date = textInput({ type: 'date', value: v.date || '' });
  const start = textInput({ type: 'time', value: v.start || '', step: 900 });
  const end = textInput({ type: 'time', value: v.end || '', step: 900 });
  start.addEventListener('input', () => {
    const len = (timeToMinutes(v.end) ?? 0) - (timeToMinutes(v.start) ?? 0);
    v.start = start.value;
    if (len > 0 && start.value) end.value = v.end = minutesToTime(timeToMinutes(start.value) + len);
  });
  end.addEventListener('input', () => (v.end = end.value));
  const notes = textarea({ value: v.notes || '', rows: 3, placeholder: '本次上门的特别注意事项' });
  const done = h('input', { type: 'checkbox', checked: !!v.completedAt });
  const team = assigneePicker(v.assignees, () => {});

  openDialog({
    title: existing ? `工单 #${job.number} 的上门安排` : `为工单 #${job.number} 添加上门安排`,
    body: h(
      'div.stack',
      h('p.muted', job.title || ''),
      h('div.form-grid.three', field('日期', date), field('开始时间', start), field('结束时间', end)),
      h('div.field', h('span.field-label', '团队成员'), team),
      field('上门备注', notes),
      h('label.check', done, '已完成'),
    ),
    footer: ({ close }) => [
      existing
        ? h(
            'button.btn.ghost.subtle-danger',
            {
              type: 'button',
              onClick: async () => {
                close();
                if (!(await confirmDialog({ title: '删除此次上门安排？', message: '该上门安排将从工单和日程中移除。', confirmLabel: '删除上门安排', danger: true }))) return;
                const before = structuredClone(store.get('jobs', jobId));
                store.patch('jobs', jobId, (j) => ((j.visits = j.visits.filter((x) => x.id !== v.id)), j));
                toast('已删除上门安排', { action: { label: '撤销', run: () => store.put('jobs', before) } });
              },
            },
            '删除',
          )
        : null,
      h('div.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            if (!date.value) {
              date.setAttribute('aria-invalid', 'true');
              date.focus();
              return;
            }
            if (start.value && end.value && end.value <= start.value) {
              end.setAttribute('aria-invalid', 'true');
              end.focus();
              toast('结束时间必须晚于开始时间。', { type: 'error' });
              return;
            }
            store.patch('jobs', jobId, (j) => {
              // On top of the visit as it is now: it may have been invoiced
              // (or changed otherwise) on another device while this was open.
              const cur = (j.visits || []).find((x) => x.id === v.id) || v;
              const next = {
                ...cur,
                date: date.value,
                start: start.value,
                end: end.value,
                assignees: v.assignees,
                notes: notes.value,
                completedAt: done.checked ? cur.completedAt || v.completedAt || new Date().toISOString() : null,
              };
              // An open, dated visit schedules the job: its undated placeholder goes.
              const others = (j.visits || []).filter((x) => x.id !== v.id && (x.date || x.completedAt || next.completedAt));
              j.visits = [...others, next].sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
              return j;
            });
            toast(existing ? '上门安排已更新' : '已添加上门安排');
            close();
          },
        },
        existing ? '保存更改' : '添加上门',
      ),
    ],
  });
}
