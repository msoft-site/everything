import { el, clear } from '../lib/dom.js';
import { icon } from './icons.js';
import { store, docTrash, TRASH_DAYS } from '../lib/store.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { relativeTime } from '../lib/util.js';

/**
 * The trash is the safety net behind the undo toasts: a delete anyone
 * noticed too late is still recoverable for TRASH_DAYS. Everything here is
 * either restore (cheap) or delete forever (confirmed).
 */

const NOTE = `项目或任务在删除 ${TRASH_DAYS} 天后将被永久清除。`;

function trashRow({ title, sub, deletedAt, dot, onRestore, onPurge, purgeTitle, purgeMessage }) {
  return el('div.recover-row', {},
    dot ? el('span.dot.dot-lg', { style: { background: dot }, 'aria-hidden': 'true' }) : null,
    el('div.recover-main', {},
      el('div.recover-title', {}, title),
      el('div.recover-sub', {}, [sub, deletedAt ? `删除于 ${relativeTime(deletedAt)}` : null]
        .filter(Boolean).join(' · '))
    ),
    el('button.btn.btn-ghost.btn-sm', {
      type: 'button',
      html: icon('undo', 14, 2),
      // Named with its row, like the delete button beside it: a list of
      // buttons that all say "Restore" tells a screen reader nothing about
      // which one restores what.
      'aria-label': `恢复 ${title}`,
      onclick: onRestore,
    }, ' 恢复'),
    el('button.icon-btn.small', {
      type: 'button',
      html: icon('trash', 15, 2),
      'aria-label': `彻底删除 ${title}`,
      title: '彻底删除',
      onclick: async () => {
        const ok = await confirmDialog({
          title: purgeTitle,
          message: purgeMessage,
          confirmLabel: '彻底删除',
        });
        if (ok) onPurge();
      },
    })
  );
}

/** Deleted tasks of one project. */
export function openTaskTrash(projectId) {
  const doc = store.getDoc(projectId);
  if (!doc) return null;

  const list = el('div.recover-list');
  const emptyBtn = el('button.btn.btn-danger-ghost.btn-sm', {
    type: 'button',
    html: icon('trash', 14, 2),
    onclick: async () => {
      const n = docTrash(doc).length;
      const ok = await confirmDialog({
        title: '清空回收站？',
        message: `${n} 个任务及其附件将被彻底删除，无法恢复。`,
        confirmLabel: '清空回收站',
      });
      if (!ok) return;
      store.emptyTrash(projectId);
      render();
    },
  }, ' 清空回收站');

  function render() {
    clear(list);
    const items = [...docTrash(doc)].sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
    emptyBtn.hidden = !items.length;
    if (!items.length) {
      list.append(el('p.form-hint', {}, '回收站为空。已删除的任务会先暂存在这里。'));
      return;
    }
    for (const task of items) {
      const column = doc.columns.find((c) => c.id === task.columnId);
      list.append(trashRow({
        title: task.title || '未命名任务',
        sub: column ? `原属分栏：${column.name}` : '原分栏已删除',
        deletedAt: task.deletedAt,
        onRestore: () => {
          store.restoreTask(projectId, task.id);
          render();
          toast('已恢复任务', { icon: 'undo' });
        },
        onPurge: () => { store.purgeTask(projectId, task.id); render(); },
        purgeTitle: '彻底删除此任务？',
        purgeMessage: `“${task.title}”及其附件将永久删除，无法恢复。`,
      }));
    }
  }

  render();
  return openModal({
    title: '回收站',
    dismissOnBack: true,
    content: el('div', {},
      el('div.row.row-between.trash-head', {}, el('p.form-hint.grow', {}, NOTE), emptyBtn),
      list
    ),
  });
}

/** Deleted projects, whose documents are still on disk. */
export function openProjectTrash() {
  const list = el('div.recover-list');

  function render() {
    clear(list);
    const items = [...store.deletedProjects].sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
    if (!items.length) {
      list.append(el('p.form-hint', {}, '暂无已删除的项目。'));
      return;
    }
    for (const entry of items) {
      list.append(trashRow({
        title: entry.name,
        dot: entry.color,
        deletedAt: entry.deletedAt,
        onRestore: async () => {
          try {
            await store.restoreProject(entry.id);
            render();
            toast('已恢复项目', { icon: 'undo' });
          } catch (err) {
            console.error(err);
            toast('恢复失败，请检查网络连接', { icon: 'cloudOff' });
          }
        },
        onPurge: async () => {
          try {
            await store.purgeProject(entry.id);
            render();
          } catch (err) {
            console.error(err);
            toast('删除失败，请检查网络连接', { icon: 'cloudOff' });
          }
        },
        purgeTitle: `彻底删除「${entry.name}」？`,
        purgeMessage: '项目内的所有任务、评论和附件都将永久删除，无法恢复。',
      }));
    }
  }

  render();
  const onChange = (e) => { if (e.detail?.scope === 'projects') render(); };
  store.addEventListener('change', onChange);

  return openModal({
    title: '已删除的项目',
    dismissOnBack: true,
    onClose: () => store.removeEventListener('change', onChange),
    content: el('div', {}, el('p.form-hint', {}, NOTE), list),
  });
}
