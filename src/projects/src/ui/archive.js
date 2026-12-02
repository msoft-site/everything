import { el, clear } from '../lib/dom.js';
import { icon } from './icons.js';
import { store, docArchive } from '../lib/store.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { relativeTime } from '../lib/util.js';
import { dueBadge, priorityBadge } from './bits.js';

/**
 * Archived tasks of one project: out of the board, timeline, milestones, and
 * every count, but kept whole. Unlike the trash there is no expiry — archive
 * is where finished work goes to stop being noise.
 */
export function openTaskArchive(projectId) {
  const doc = store.getDoc(projectId);
  if (!doc) return null;

  const list = el('div.recover-list');

  function render() {
    clear(list);
    const items = [...docArchive(doc)].sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
    if (!items.length) {
      list.append(el('p.form-hint', {}, '暂无已归档任务。你可以在任务详情页归档单个任务，或在分栏菜单中归档整个已完成分栏。'));
      return;
    }
    for (const task of items) {
      const column = doc.columns.find((c) => c.id === task.columnId);
      list.append(el('div.recover-row', {},
        el('div.recover-main', {},
          el('div.recover-title', {}, task.title || '未命名任务'),
          el('div.recover-sub', {}, [
            column ? `原属分栏：${column.name}` : '原分栏已删除',
            task.archivedAt ? `归档于 ${relativeTime(task.archivedAt)}` : null,
          ].filter(Boolean).join(' · '))
        ),
        el('span.recover-badges', {}, priorityBadge(task.priority), dueBadge(task, true)),
        el('button.btn.btn-ghost.btn-sm', {
          type: 'button',
          html: icon('unarchive', 14, 2),
          // Named with its row, like the delete button beside it.
          'aria-label': `取消归档 ${task.title || '未命名任务'}`,
          onclick: () => {
            store.unarchiveTask(projectId, task.id);
            render();
            toast('已取消归档', { icon: 'unarchive' });
          },
        }, ' 取消归档'),
        el('button.icon-btn.small', {
          type: 'button',
          html: icon('trash', 15, 2),
          'aria-label': `删除 ${task.title || '未命名任务'}`,
          title: '移至回收站',
          // Straight to the trash, which is itself undoable — no confirm.
          onclick: () => {
            store.trashArchivedTask(projectId, task.id);
            render();
            toast('已移至回收站', {
              icon: 'trash',
              duration: 7000,
              action: {
                label: '撤销',
                onClick: () => {
                  store.restoreTask(projectId, task.id);
                  store.archiveTask(projectId, task.id);
                  render();
                },
              },
            });
          },
        })
      ));
    }
  }

  render();
  return openModal({
    title: '已归档任务',
    dismissOnBack: true,
    content: el('div', {},
      el('p.form-hint', {}, '已归档的任务会完整保留所有数据（评论、附件、日期），但不会显示在看板和任务统计中。'),
      list
    ),
  });
}
