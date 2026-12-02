import { el } from './dom.js';
import { icon } from './icons.js';
import { toast } from './toast.js';
import { syncEvents, pendingWrites, lastSyncError, flushQueue } from '../lib/cloud.js';

export function setupOfflineBanner() {
  /* Registered once, before it has anything to say, and only ever
     hidden — the same rule the toast root follows: a live region
     inserted together with its first message is routinely not
     announced at all. role="status" reads the offline/syncing state
     to screen readers, which changes what saving actually means. */
  const message = el('span');
  const banner = el('div.offline-banner', { role: 'status', hidden: true, html: icon('wifiOff', 15, 2) }, message);
  const retry = el('button', { type: 'button', onclick: () => flushQueue().catch(() => {}) }, '重试同步');
  banner.append(retry);
  document.body.append(banner);

  const bannerText = () => {
    const pending = pendingWrites();
    if (!navigator.onLine) {
      return pending
        ? ` 当前处于离线状态，已有 ${pending} 项变更暂存本地，恢复联网后将自动同步`
        : ' 当前处于离线状态，变更将暂存本设备并在恢复联网后自动同步';
    }
    if (pending && lastSyncError()) return ` 有 ${pending} 项变更未能同步，数据已保留在本设备；请点击重试或前往“设置”导出备份。`;
    return pending ? ` 正在同步 ${pending} 项变更…` : null;
  };

  const update = () => {
    const text = bannerText();
    banner.hidden = !text;
    message.textContent = text || '';
    retry.hidden = !navigator.onLine || !pendingWrites();
  };

  const online = () => { update(); flushQueue().catch(() => {}); };
  window.addEventListener('online', online);
  window.addEventListener('offline', update);
  syncEvents.addEventListener('change', update);
  syncEvents.addEventListener('error', update);
  const flushed = () => {
    update();
    toast('全部变更已同步', { icon: 'cloud' });
  };
  syncEvents.addEventListener('flushed', flushed);
  update();
  return () => {
    window.removeEventListener('online', online);
    window.removeEventListener('offline', update);
    syncEvents.removeEventListener('change', update);
    syncEvents.removeEventListener('error', update);
    syncEvents.removeEventListener('flushed', flushed);
    banner.remove();
  };
}

