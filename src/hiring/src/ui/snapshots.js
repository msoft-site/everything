/**
 * The snapshot list: what the app has quietly kept in the user's own drive,
 * with a way back to any of it. This is the screen nobody looks at until
 * the day they need it, so it says plainly what each copy holds.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { downloadFile } from './components.js';
import { confirmDialog, openModal } from './modal.js';
import { toast } from './toast.js';
import { countsText, SNAPSHOT_DIR, SNAPSHOT_REASONS } from '../core/snapshots.js';
import { validateBackup } from '../core/transfer.js';
import { formatBytes, plural } from '../lib/format.js';
import { formatDateTime, relativeDays } from '../lib/dates.js';
import { reconcilePublishedPages } from './publish.js';

export function openSnapshots(ctx) {
  const { store } = ctx;
  const body = el('div', { style: { display: 'contents' } });
  const modal = openModal({ title: '数据快照', wide: true, content: body });

  async function render() {
    let list = [];
    let failed = null;
    try {
      list = await store.listSnapshots();
    } catch (err) {
      failed = err;
    }

    const takeNow = el('button', { class: 'btn btn-sm' }, icon('cloud', 14), '立即创建快照');
    takeNow.addEventListener('click', async () => {
      takeNow.disabled = true;
      try {
        await store.snapshot('manual');
        toast('快照已保存至您的网盘');
        await render();
      } catch (err) {
        takeNow.disabled = false;
        toast(err.message ?? '无法写入快照文件。', 'error');
      }
    });

    const intro = el(
      'p',
      { class: 'confirm-message' },
      `应用会在本地存储的 ${SNAPSHOT_DIR}/ 目录下自动保留所有数据的完整副本——每天最多一次，且在清空数据、恢复备份或清理记录前立即备份。所有数据归您所有，不会发送至任何外部服务器。`
    );

    if (failed) {
      body.replaceChildren(
        intro,
        el('div', { class: 'form-error' }, icon('circle-alert', 15), '暂时无法读取您的网盘，应用仍可正常使用，请稍后再试。'),
        el('div', { class: 'modal-footer no-pad' }, takeNow, el('span', { class: 'grow' }), el('button', { class: 'btn btn-primary', onClick: () => modal.close() }, '完成'))
      );
      return;
    }

    body.replaceChildren(
      intro,
      list.length === 0
        ? el('p', { class: 'card-empty' }, '暂无快照。下次加载应用时会自动创建首份快照，您也可以立即手动创建。')
        : el('div', { class: 'row-list snapshot-list' }, list.map((snapshot) => snapshotRow(snapshot))),
      el(
        'div',
        { class: 'modal-footer no-pad' },
        takeNow,
        el('span', { class: 'grow' }),
        el('button', { class: 'btn btn-primary', onClick: () => modal.close() }, '完成')
      )
    );

    function snapshotRow(snapshot) {
      const download = async () => {
        try {
          const payload = await store.readSnapshot(snapshot.name);
          downloadFile(snapshot.name, JSON.stringify(payload, null, 2), 'application/json');
          toast('快照已下载');
        } catch (err) {
          toast(err.message ?? '无法读取该快照。', 'error');
        }
      };

      const restore = async (e) => {
        const button = e.currentTarget;
        button.disabled = true;
        let payload;
        try {
          payload = await store.readSnapshot(snapshot.name);
        } catch (err) {
          button.disabled = false;
          toast(err.message ?? '无法读取该快照。', 'error');
          return;
        }
        // The same validation a hand-picked file goes through: a snapshot
        // is a file in a folder the user can edit like any other.
        const problems = validateBackup(payload);
        if (problems.length > 0) {
          button.disabled = false;
          toast(problems.join(' '), 'error');
          return;
        }
        const ok = await confirmDialog({
          title: '恢复此快照？',
          message: `应用中的全部数据将替换为 ${formatDateTime(snapshot.at)} 的副本（${countsText(
            snapshot.counts
          )}）。恢复前会自动为当前数据创建一份快照，可随时撤销。`,
          confirmLabel: '全部替换',
          danger: true,
        });
        if (!ok) {
          button.disabled = false;
          return;
        }
        try {
          await store.restoreBackup(payload);
        } catch (err) {
          button.disabled = false;
          toast(err.message, 'error');
          return;
        }
        modal.close();
        toast('快照已恢复');
        // The hosted pages must match the restored data, exactly as after
        // restoring a downloaded backup.
        try {
          await reconcilePublishedPages(ctx);
        } catch (err) {
          console.error(err);
          toast('未能同步公开职位页，请在“职位”视图中手动检查。', 'error');
        }
      };

      return el(
        'div',
        { class: 'item-row' },
        el('span', { class: 'attachment-icon' }, icon('cloud', 16)),
        el(
          'div',
          { class: 'item-main' },
          el('div', { class: 'item-title' }, `${formatDateTime(snapshot.at)} · ${relativeDays(snapshot.at)}`),
          el(
            'div',
            { class: 'item-sub' },
            [
              SNAPSHOT_REASONS[snapshot.reason] ?? '每日自动备份',
              snapshot.counts ? countsText(snapshot.counts) : null,
              snapshot.bytes ? formatBytes(snapshot.bytes) : null,
            ]
              .filter(Boolean)
              .join(' · ')
          )
        ),
        el('div', { class: 'item-actions' },
          el('button', { class: 'btn btn-sm', onClick: download }, icon('download', 14), '下载'),
          el('button', { class: 'btn btn-sm', onClick: restore }, icon('restore', 14), '恢复'),
          el(
            'button',
            {
              class: 'btn btn-ghost btn-icon btn-sm btn-icon-danger',
              'aria-label': `删除 ${formatDateTime(snapshot.at)} 的快照`,
              title: '删除此快照',
              onClick: async (e) => {
                const button = e.currentTarget;
                button.disabled = true;
                const ok = await confirmDialog({
                  title: '删除此快照？',
                  message: '该文件将从您的网盘中移除，其他快照不受影响。',
                  confirmLabel: '删除',
                  danger: true,
                });
                if (!ok) {
                  button.disabled = false;
                  return;
                }
                try {
                  await store.deleteSnapshot(snapshot.name);
                  toast('快照已删除');
                  await render();
                } catch (err) {
                  button.disabled = false;
                  toast(err.message ?? '无法删除该快照。', 'error');
                }
              },
            },
            icon('trash', 14)
          )
        )
      );
    }
  }

  render();
}

/** The Settings row: how many copies there are, and the way into them. */
export async function snapshotSummary(store) {
  try {
    const list = await store.listSnapshots();
    if (list.length === 0) return '暂无';
    return `${list.length} 份快照 · 最新：${relativeDays(list[0].at)}`;
  } catch {
    return '';
  }
}
