import { todayISO, addDays, nextWeekday, weekdayOf, fmtDay, relativeDue } from '../lib/dates.js';
import { store } from '../lib/store.js';
import { toast } from './toast.js';
import { openTaskForm } from './taskform.js';

/** "This weekend": the coming Saturday — or today, mid-weekend. */
function weekendOf(today) {
  const dow = weekdayOf(today);
  return dow === 6 || dow === 0 ? today : nextWeekday(today, 6);
}

/**
 * Quick reschedule entries for a row's action menu: the postpones people
 * reach for constantly, one tap instead of a trip through the edit form.
 * Every reschedule gets an Undo toast.
 */
export function quickRescheduleActions(task, {
  today = todayISO(),
  startMonday = store.settings.startMonday !== false,
} = {}) {
  const options = [
    { label: '今天到期', date: today },
    { label: '明天', date: addDays(today, 1) },
    { label: '本周末', date: weekendOf(today) },
    { label: '下周', date: nextWeekday(today, startMonday ? 1 : 0) },
  ].filter((o, i, all) =>
    // Skip the task's current date, and days already offered under an
    // earlier label (Fri: "Tomorrow" and "This weekend" are both Saturday).
    o.date !== task.due && all.findIndex((x) => x.date === o.date) === i);

  const actions = options.map((o) => ({
    icon: 'calendarClock',
    label: o.label,
    sub: fmtDay(o.date),
    date: o.date,
    onClick: () => reschedule(task, o.date),
  }));

  if (task.repeat && task.due) {
    actions.push({
      icon: 'skip',
      label: '跳过本次循环',
      sub: '直接移至下一次循环，不记录完成',
      onClick: async () => {
        const next = await store.skipOccurrence(task.id);
        if (next) toast(`已跳过，下次到期：${relativeDue(next)}`, { icon: 'repeat' });
      },
    });
  }
  actions.push({
    icon: 'calendar',
    label: '选择日期…',
    sub: '在编辑表单中指定任意日期',
    onClick: () => openTaskForm({ task }),
  });
  if (task.due) {
    actions.push({
      icon: 'x',
      label: '清除截止日期',
      onClick: () => reschedule(task, null),
    });
  }
  return actions;
}

async function reschedule(task, due) {
  const undo = await store.rescheduleTasks([task.id], due);
  if (!undo.length) return;
  const rel = due ? relativeDue(due) : '';
  toast(due ? `截止日期已设为${rel}` : '已清除截止日期', {
    icon: 'calendarClock',
    action: { label: '撤销', onClick: () => store.restoreDues(undo) },
  });
}

/** Shared by the Today view: everything overdue lands on today, undoable. */
export async function moveOverdueToToday(tasks) {
  const undo = await store.rescheduleTasks(tasks.map((t) => t.id), todayISO());
  if (!undo.length) return;
  toast(`已将 ${undo.length} 项任务移至今天`, {
    icon: 'calendarClock',
    action: { label: '撤销', onClick: () => store.restoreDues(undo) },
  });
}
