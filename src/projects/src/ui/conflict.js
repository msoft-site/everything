import { el } from '../lib/dom.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { clearHistory } from './history.js';
import { parseRoute, projectHash } from '../lib/routes.js';
import { safeFileName } from '../lib/util.js';

/**
 * "This project changed somewhere else."
 *
 * A clear choice beats a clever merge: reload and take theirs, or keep
 * yours and overwrite. Neither is destructive without a way back — the
 * local copy can be downloaded first, and the version being replaced is
 * still the one on disk until "Keep mine" is pressed.
 */

const open = new Set(); // one dialog per project at a time

/** The in-memory document, as a file, so nothing is lost either way. */
function downloadLocalCopy(projectId) {
  const doc = store.getDoc(projectId);
  if (!doc) return;
  const name = store.projectEntry(projectId)?.name || 'project';
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `${safeFileName(name)}-local-copy.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function openConflictDialog(projectId) {
  if (open.has(projectId)) return null;
  open.add(projectId);

  const name = store.projectEntry(projectId)?.name || '此项目';
  const busy = (on, label) => {
    for (const b of content.querySelectorAll('button')) b.disabled = on;
    if (on) status.textContent = label;
    else status.textContent = '';
  };
  const status = el('p.form-hint', { role: 'status' });

  async function reload() {
    busy(true, '正在重新加载…');
    try {
      // Leave any open task sheet first: it holds a reference into the
      // document that is about to be replaced.
      const route = parseRoute(location.hash);
      if (route.name === 'project' && route.id === projectId && route.taskId) {
        location.replace(projectHash(projectId, route.tab));
      }
      await store.reloadProject(projectId);
      // The document this project's undo stack was aimed at is gone.
      clearHistory(projectId);
      modal.close();
      toast('已从云端账号重新加载最新版本', { icon: 'cloud' });
    } catch (err) {
      console.error(err);
      busy(false);
      status.textContent = '重新加载失败，请检查网络连接后重试。';
    }
  }

  async function keepMine() {
    busy(true, '正在保存你的副本…');
    try {
      const saved = await store.forceSave(projectId);
      if (!saved) throw new Error('still conflicted');
      modal.close();
      toast('已保留并保存你的当前版本', { icon: 'cloud' });
    } catch (err) {
      console.error(err);
      busy(false);
      status.textContent = '保存失败，请检查网络连接后重试。';
    }
  }

  const content = el('div.conflict', {},
    el('div.conflict-lead', {},
      el('span.conflict-ic', { html: icon('cloudOff', 22, 2), 'aria-hidden': 'true' }),
      el('p', {}, `「${name}」在当前窗口加载后，已在其他位置（如另一个标签页或设备）保存过更新。目前尚未发生任何覆盖。`)
    ),
    el('ul.conflict-list', {},
      el('li', {}, el('strong', {}, '重新加载'), '：拉取另一处的版本，当前窗口加载后所做的修改将丢失。'),
      el('li', {}, el('strong', {}, '保留我的版本'), '：使用当前窗口的内容覆盖另一处的版本。')
    ),
    status,
    el('div.row.row-end', {},
      el('button.btn.btn-ghost', {
        type: 'button',
        html: icon('download', 15, 2),
        onclick: () => downloadLocalCopy(projectId),
      }, ' 下载本地副本'),
      el('button.btn.btn-ghost', { type: 'button', onclick: reload }, '重新加载'),
      el('button.btn.btn-primary', { type: 'button', onclick: keepMine }, '保留我的版本')
    )
  );

  const modal = openModal({
    title: '检测到版本冲突',
    content,
    onClose: () => open.delete(projectId),
  });
  return modal;
}
