import { el } from '../lib/dom.js';
import { icon } from '../ui/icons.js';
import { store, compareTasks } from '../lib/store.js';
import { todayISO, isOverdue, fmtDay } from '../lib/dates.js';
import { taskCard } from '../ui/taskrow.js';
import { openTaskForm } from '../ui/taskform.js';
import { quickAddBar } from '../ui/quickadd.js';
import { moveOverdueToToday } from '../ui/quickactions.js';
import { plural } from '../lib/util.js';

/** Today: overdue first, then due today, then today's completions. */
export function todayView() {
  const today = todayISO();
  const open = store.tasks.filter((t) => !t.done);
  const overdue = open.filter((t) => isOverdue(t, today)).sort(compareTasks);
  const dueToday = open.filter((t) => t.due === today).sort(compareTasks);
  const doneToday = store.completedTasks().filter((t) =>
    t.completedAt && todayISO(new Date(t.completedAt)) === today);

  const total = overdue.length + dueToday.length + doneToday.length;
  const doneShare = total ? doneToday.length / total : 0;

  const root = el('div', {},
    el('header.view-head', {},
      el('div', {},
        el('h1.view-title', {}, '今天'),
        el('p.view-sub', {}, fmtDay(today))
      ),
      el('div.view-actions', {},
        el('button.btn.btn-primary', {
          html: icon('plus', 15, 2.4),
          onclick: () => openTaskForm({ due: today }),
        }, ' 添加今日任务')
      )
    ),
    quickAddBar({ defaultDue: today })
  );

  if (total > 0) {
    root.append(el('div.card', {},
      el('div.day-progress', {},
        el('div.progress', { role: 'progressbar', 'aria-valuenow': Math.round(doneShare * 100), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': '今日完成进度' },
          el('div', { style: { width: `${doneShare * 100}%` } })),
        el('span.label', {}, `已完成 ${doneToday.length}/${total}`)
      )
    ));
  }

  if (overdue.length) {
    root.append(
      el('div.section-label.danger', {}, '已逾期', el('span.count', {}, `${overdue.length} 项`),
        el('button.section-action', {
          onclick: () => moveOverdueToToday(overdue),
        }, '全部移至今天')),
      taskCard(overdue, { showList: true })
    );
  }

  if (dueToday.length) {
    root.append(
      el('div.section-label', {}, '今日到期', el('span.count', {}, `${dueToday.length} 项`)),
      taskCard(dueToday, { showList: true })
    );
  }

  if (!overdue.length && !dueToday.length) {
    root.append(el('div.card', { style: { marginTop: '16px' } }, el('div.empty', {},
      el('div.empty-icon', { html: icon('checkBig', 26) }),
      el('h3', {}, doneToday.length ? '全部搞定' : '今天暂无到期任务'),
      el('p', {}, doneToday.length
        ? '今天到期的任务已全部完成，享受轻松一刻吧。'
        : '为今天添加一条新任务，或前往“即将到来”查看后续安排。')
    )));
  }

  if (doneToday.length) {
    root.append(
      el('div.section-label', {}, '今日已完成', el('span.count', {}, `${doneToday.length} 项`)),
      taskCard(doneToday, { showList: true })
    );
  }

  return root;
}
