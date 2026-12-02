/**
 * The trash: what was deleted, when, and the two ways out — restore it, or
 * remove it for good. Deleting anything in this app is a legal-document
 * decision, so nothing is erased at the moment of the tap; it lands here and
 * leaves by itself after TRASH_DAYS.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store, TRASH_DAYS } from '../lib/store.js';
import { todayISO, dateToISO, daysBetween, relativeDays } from '../lib/dates.js';
import { emptyState } from './bits.js';
import { DOT, joinDot } from '../lib/util.js';

const KINDS = {
  contract: { label: '合同', icon: 'file-text' },
  contact: { label: '联系人', icon: 'user' },
  document: { label: '附件', icon: 'paperclip' },
};

/** "昨天删除 · 剩余 29 天" — both halves matter before restoring. */
function timing(deletedAt) {
  const days = Math.max(0, daysBetween(dateToISO(new Date(deletedAt)), todayISO()));
  const when = days === 0 ? '今天删除' : `${relativeDays(-days)}删除`;
  const left = Math.max(0, TRASH_DAYS - days);
  return `${when}${DOT}${left === 0 ? '今日彻底清除' : `剩余 ${left} 天`}`;
}

export function openTrash() {
  const body = el('div');

  function render() {
    clear(body);
    const entries = store.trashEntries();

    if (!entries.length) {
      body.append(emptyState({
        icon: 'trashBin',
        title: '回收站为空',
        sub: `已删除的合同、联系人和附件将在此保留 ${TRASH_DAYS} 天，之后将被彻底清除。`,
      }));
      return;
    }

    body.append(el('p.modal-note', {},
      `您可随时恢复此处的项目，或立即彻底删除。未处理的项目将在移入 ${TRASH_DAYS} 天后自动永久清除。`));

    body.append(el('div.list', {}, entries.map((entry) => {
      const kind = KINDS[entry.kind];
      return el('div.trash-row', {},
        el('span.doc-ic', { html: icon(kind.icon, 17, 1.8) }),
        el('div.grow.min0', {},
          el('div.row-title', {}, entry.title),
          // What it was, what it belonged to, and how long is left: the whole
          // line is what decides whether to restore it, and a contact with a
          // company on it was still long enough to lose the days at the end.
          el('div.row-sub.wrap', {},
            joinDot([kind.label, entry.detail, timing(entry.deletedAt)]))
        ),
        el('button.btn.btn-ghost.btn-compact', {
          html: icon('undo', 14, 2),
          // The button is held on to before the await: currentTarget is only
          // valid while the event is dispatching, so reading it again after the
          // write threw gave null — the row stayed disabled for good and the
          // failure was never reported.
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await store.restoreTrashEntry(entry);
              toast(`已恢复${kind.label}`, { icon: 'undo' });
            } catch (err) {
              console.error(err);
              btn.disabled = false;
              toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        }, ' 恢复'),
        el('button.icon-btn.subtle.danger', {
          html: icon('trash', 16, 2),
          'aria-label': `永久删除 ${entry.title}`,
          title: '永久删除',
          onclick: async () => {
            const ok = await confirmDialog({
              title: '永久删除该项目？',
              message: entry.kind === 'contract'
                ? `“${entry.title}”及其全部关联附件将被彻底抹除，此操作不可撤销。`
                : `“${entry.title}”将被彻底抹除，此操作不可撤销。`,
              confirmLabel: '永久删除',
            });
            if (!ok) return;
            try {
              await store.purgeTrashEntry(entry);
              toast('已永久删除', { icon: 'trash' });
            } catch (err) {
              console.error(err);
              toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        })
      );
    })));

    body.append(el('button.btn.btn-ghost.btn-block.btn-danger-ghost', {
      style: { marginTop: '16px' },
      onclick: async () => {
        const n = entries.length;
        const ok = await confirmDialog({
          title: '清空回收站？',
          message: `回收站中的 ${n} 个项目及其全部关联附件将被彻底抹除，此操作不可撤销。`,
          confirmLabel: '清空回收站',
        });
        if (!ok) return;
        try {
          await store.emptyTrash();
          toast('回收站已清空', { icon: 'trash' });
        } catch (err) {
          console.error(err);
          toast('清空失败，请检查网络连接', { icon: 'wifiOff' });
        }
      },
    }, '立即清空回收站'));
  }

  render();
  // The list follows the store: restoring the last item leaves the empty
  // state on screen rather than a stale row.
  store.addEventListener('change', render);
  return openModal({
    title: '回收站',
    content: body,
    onClose: () => store.removeEventListener('change', render),
  });
}
