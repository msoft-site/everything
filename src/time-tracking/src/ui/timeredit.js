/**
 * Edit the running timer in place: project, task, billable, start time.
 * Fixes the classic "started the timer wrong or late" without making the
 * user discard elapsed time or stop-and-edit.
 */

import { el } from './dom.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, fieldError, nativeError, projectSelect, switchField } from './fields.js';
import { store } from '../lib/store.js';

const pad2 = (n) => String(n).padStart(2, '0');

export function openTimerEdit() {
  const t = store.timer;
  if (!t) return;

  const started = new Date(t.startedAt);
  const project = projectSelect(store, t.projectId, { allowEmpty: false });
  const task = el('input.input', {
    type: 'text', value: t.task, placeholder: '例如：设计评审',
    autocomplete: 'off', maxLength: 120,
  });
  const startInput = el('input.input', {
    type: 'time',
    value: `${pad2(started.getHours())}:${pad2(started.getMinutes())}`,
    required: true,
  });
  const startErr = fieldError(startInput);
  // An empty or half-typed time never reaches the handler below: the
  // browser stops the submit first, so it needs its own wording here.
  nativeError(startInput, startErr, '请输入计时器开始时间');
  const billable = switchField('可计费', t.billable);
  const save = el('button.btn.btn-primary.btn-block', { type: 'submit' }, '保存更改');

  const form = el('form.form', {
    onsubmit: async (e) => {
      e.preventDefault();
      startErr.hide();
      const [hh, mm] = startInput.value.split(':').map(Number);
      // Unchanged time keeps the exact original start (seconds included);
      // a moved time starts clean on the minute.
      let startedAt = t.startedAt;
      if (hh !== started.getHours() || mm !== started.getMinutes()) {
        startedAt = new Date(started.getFullYear(), started.getMonth(), started.getDate(), hh, mm, 0).getTime();
      }
      if (startedAt > Date.now()) {
        startErr.show('开始时间不能晚于当前时间');
        startInput.focus();
        return;
      }
      save.disabled = true;
      try {
        await store.retagTimer({
          projectId: project.value,
          task: task.value,
          billable: billable.input.checked,
          startedAt,
        });
      } catch (err) {
        console.error(err);
        save.disabled = false;
        toast('无法保存，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      modal.close();
      toast('计时器已更新');
    },
  },
    field('项目', project),
    field('任务', task),
    el('div', {},
      field('开始时间', startInput, { hint: '仅可在计时器启动当天内调整，记录也将归属该日期。' }),
      startErr
    ),
    billable,
    save
  );

  const modal = openModal({ title: '编辑计时器', content: form });
}
