/**
 * Being honest about where the data is.
 *
 * The outbox keeps a write nobody could deliver (lib/outbox.js); this is
 * the part that says so out loud: an indicator in the shell, one plain
 * message when a save lands locally instead of remotely, and - when a
 * queued write can't be replayed because another device wrote first - a
 * choice, rather than a quiet overwrite either way.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { timeAgo } from '../lib/util.js';

/** The collections, in the words the user knows them by. */
const KV_LABELS = {
  'crm:settings:v1': '系统设置',
  'crm:companies:v1': '企业客户',
  'crm:contacts:v1': '线索潜客',
  'crm:deals:v1': '商机',
  'crm:activities:v1': '动态记录',
  'crm:tasks:v1': '跟进待办',
  'crm:templates:v1': '邮件模板',
  'crm:attachments:v1': '附件文件',
  'crm:trash:v1': '最近删除',
  'crm:backup:v1': '安全快照',
};

export const kvLabel = (key) => KV_LABELS[key] || key;

/** Is the browser telling us there is no network? */
const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * The shell pill: offline, or the queue that is still owed. Nothing at all
 * when everything is where it should be - this is a status line, not a
 * badge to be worn.
 */
export function offlineIndicator() {
  const node = el('div.offline-slot');

  function render() {
    clear(node);
    const { offline, queued, conflicts } = store.offline;
    const off = offline || browserOffline();
    if (!off && !queued) return;
    const label = conflicts
      ? `${conflicts} 项待处理`
      : queued
        ? `${queued} 项待同步`
        : '离线';
    node.append(el('button.offline-pill', {
      type: 'button',
      className: `offline-pill${conflicts ? ' conflict' : off ? ' off' : ''}`,
      'aria-haspopup': 'dialog',
      title: off ? '离线工作模式 — 更改已保存在本地设备' : '有更改正在等待同步至云端',
      onclick: openOfflineSheet,
    },
      el('span', { html: icon(conflicts ? 'alert' : 'wifiOff', 14, 2.2), 'aria-hidden': 'true' }),
      el('span.offline-label', {}, label)
    ));
  }

  store.addEventListener('offline', render);
  window.addEventListener('online', render);
  window.addEventListener('offline', render);
  render();
  return node;
}

/** What the pill opens: what is waiting, and what to do about it. */
export async function openOfflineSheet() {
  const pending = await store.pendingWrites().catch(() => []);
  const body = el('div');

  const syncBtn = el('button.btn.btn-primary', { type: 'button' }, '立即重试');
  syncBtn.addEventListener('click', async () => {
    syncBtn.disabled = true;
    const result = await store.syncNow();
    modal.close();
    reportSync(result);
  });

  /* A conflicted write is not on its way anywhere: it is held back until
     the user says which version stands. Promising it would go "as soon as
     the cloud answers" contradicted the row right underneath it, which
     says the cloud has already answered and a decision is what's missing. */
  const blocked = pending.filter((row) => row.conflict).length;
  const note = () => {
    if (!pending.length) {
      return '所有数据均已保存在本地存储中。离线期间所做的任何更改都会先暂存，并在恢复连接后自动同步。';
    }
    if (!blocked) {
      return '这些更改已保存在当前设备上，将在连接恢复后自动同步至存储。';
    }
    if (blocked === pending.length) {
      return pending.length === 1
        ? '此更改已保存在当前设备上，但需要您做出选择：在您离线期间云端数据已更新，只能保留其中一版。'
        : '这些更改已保存在当前设备上，但均需要您做出选择：在您离线期间云端数据已更新，每项只能保留其中一版。';
    }
    return '这些更改已保存在当前设备上。大部分将在连接恢复后自动同步，下方标记冲突的项目需要您先确认保留哪个版本。';
  };

  body.append(
    el('p.settings-note.sheet-note', {}, note()),
    pending.length > 0 && el('div.settings-list', {}, pending.map((row) => el('div.settings-row.static', {},
      el('span.row-ic', { html: icon(row.conflict ? 'alert' : 'wifiOff', 20, 1.8) }),
      el('div.grow.min0', {},
        el('div.title', {}, kvLabel(row.key)),
        el('div.sub', {}, row.conflict
          ? '另一台设备也修改了此项 — 需要您确认'
          : `于 ${timeAgo(row.at)} 保存在本地`)
      ),
      row.conflict && el('button.btn.btn-ghost.btn-sm', {
        type: 'button',
        onclick: () => { modal.close(); setTimeout(() => openConflictDialog(row.key), 120); },
      }, ' 查看')
    ))),
    el('div.form-actions', {},
      el('div.grow'),
      el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '关闭'),
      pending.length > 0 && syncBtn
    )
  );

  const modal = openModal({
    title: pending.length ? '待同步更改' : '所有数据已同步',
    content: body,
  });
  return modal;
}

/**
 * The one decision this feature can't make for the user: a queued write
 * whose collection was also changed somewhere else. Whole-collection
 * writes mean one of the two versions wins, so it says which is which and
 * asks - never silently.
 */
export function openConflictDialog(key) {
  const modal = openModal({
    title: `${kvLabel(key)}在两处发生了变更`,
    content: el('div', {},
      el('p.confirm-message', {},
        `当此设备处于离线状态时，${kvLabel(key)}也在其他地方（另一个标签页或设备）被修改了。只能保留其中一个版本。`),
      el('div.settings-list', {},
        el('button.settings-row', {
          type: 'button',
          onclick: () => decide(key, 'mine', modal),
        },
          el('span.row-ic', { html: icon('upload', 20, 1.8) }),
          el('div.grow.min0', {},
            el('div.title', {}, '保留此设备上的版本'),
            el('div.sub', {}, '上传您的离线更改，覆盖另一版本')
          ),
          el('span.row-chev', { html: icon('chevR', 18) })
        ),
        el('button.settings-row', {
          type: 'button',
          onclick: () => decide(key, 'theirs', modal),
        },
          el('span.row-ic', { html: icon('download', 20, 1.8) }),
          el('div.grow.min0', {},
            el('div.title', {}, '采用云端版本'),
            el('div.sub', {}, '放弃此设备上未同步的离线更改')
          ),
          el('span.row-chev', { html: icon('chevR', 18) })
        )
      )
    ),
  });
  return modal;
}

async function decide(key, choice, modal) {
  modal.close();
  const done = await store.resolveConflict(key, choice);
  if (!done) {
    toast('无法连接云端，更改仍在等待同步', { icon: 'wifiOff' });
    return;
  }
  toast(choice === 'mine'
    ? `已将此设备上的${kvLabel(key)}同步至云端`
    : `已从云端拉取最新${kvLabel(key)}`, { icon: 'check' });
}

/** After a replay attempt: say what happened, once. */
export function reportSync(result) {
  if (result.conflicts.length) {
    const key = result.conflicts[0];
    toast(`离线期间${kvLabel(key)}在两处发生了变更`, {
      icon: 'alert',
      duration: 10000,
      action: { label: '查看', onClick: () => openConflictDialog(key) },
    });
    return;
  }
  if (result.failed.length) {
    toast('仍无网络连接，您的更改已安全保存在此设备上', { icon: 'wifiOff' });
    return;
  }
  if (result.synced.length) toast('所有数据已同步', { icon: 'check' });
}

/**
 * Watch the connection for the whole session: replay when the browser says
 * it is back, and say the honest thing the first time a save lands locally
 * instead of remotely.
 */
export function startOfflineSync() {
  let told = false;

  store.addEventListener('offline', () => {
    const { queued, conflicts } = store.offline;
    if (!queued) { told = false; return; }
    if (told || conflicts) return;
    told = true;
    toast('已保存在本地设备 · 恢复连接后将自动同步', {
      icon: 'wifiOff',
      duration: 8000,
      action: { label: '详情', onClick: openOfflineSheet },
    });
  });

  const trySync = async () => {
    if (!store.offline.queued) return;
    const result = await store.syncNow().catch(() => null);
    if (!result) return;
    if (result.synced.length || result.conflicts.length) reportSync(result);
  };

  window.addEventListener('online', trySync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) trySync(); });
  // A session that starts with something already queued (the tab was
  // closed offline) tries once, quietly.
  store.syncNow().then((result) => {
    if (result.conflicts.length) reportSync(result);
  }).catch(() => {});
}
