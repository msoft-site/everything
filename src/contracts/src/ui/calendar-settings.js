/**
 * Settings → Calendar: download the deadlines, or publish a feed a calendar
 * app can subscribe to.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { downloadBlob } from '../lib/util.js';
import { formatDate, dateToISO } from '../lib/dates.js';
import {
  bookCalendar, calendarFilename, feedSupported, publishFeed, regenerateFeed, revokeFeed,
} from '../lib/calendar.js';

/** Download every deadline in the book as one .ics file. */
export function downloadBookCalendar() {
  const { text, count } = bookCalendar();
  if (!count) {
    toast('暂无带日期的关键节点可导出', { icon: 'info' });
    return;
  }
  downloadBlob(new Blob([text], { type: 'text/calendar;charset=utf-8' }), calendarFilename('contract-deadlines'));
  toast(`已导出 ${count} 个关键节点`, { icon: 'calendar' });
}

/**
 * The feed block. Rebuilds itself from settings, so publishing or revoking
 * updates in place.
 */
export function calendarFeedSection() {
  const wrap = el('div');

  function render() {
    clear(wrap);
    const feed = store.settings.feed;

    if (!feedSupported()) {
      wrap.append(el('p.quiet-note', {},
        '日历订阅链接需要托管服务支持，当前本地环境暂不支持，您可直接使用上方的文件下载功能。'));
      return;
    }

    if (!feed) {
      const create = el('button.btn.btn-ghost', {
        html: icon('link', 15, 2),
        onclick: async () => {
          const ok = await confirmDialog({
            title: '创建日历订阅链接？',
            message: '该链接随机生成且难以猜测，但任何持有该链接的人无需登录即可查看您的合同标题、日期和金额。您随时可以停用该链接。',
            confirmLabel: '创建链接',
            danger: false,
          });
          if (!ok) return;
          create.disabled = true;
          try {
            await publishFeed();
            toast('日历订阅链接已就绪', { icon: 'link' });
          } catch (err) {
            console.error(err);
            create.disabled = false;
            toast('无法发布日历订阅，请检查网络连接', { icon: 'wifiOff' });
          }
        },
      }, ' 创建订阅链接');
      append(wrap, [
        el('p.about-text', { style: { marginBottom: '12px' } },
          '日历订阅会自动同步更新：您的日历应用会定期刷新，确保合同变动后的关键节点始终准确。'),
        create,
      ]);
      return;
    }

    const urlInput = el('input.input', {
      value: feed.url, readOnly: true, spellcheck: false,
      'aria-label': '日历订阅地址',
      onclick: (e) => e.target.select(),
    });

    append(wrap, [
      el('p.about-text', { style: { marginBottom: '10px' } },
        '将此链接粘贴到您的日历应用中订阅（如苹果日历：文件 → 新建日历订阅；或通过网址添加日历订阅）。'),
      el('div.feed-row', {}, urlInput,
        el('button.btn.btn-ghost.btn-compact', {
          html: icon('link', 14, 2),
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(feed.url);
              toast('已复制链接');
            } catch {
              urlInput.select();
              toast('请按 Ctrl+C 复制已选中的链接', { icon: 'info' });
            }
          },
        }, ' 复制')),
      el('p.field-hint', {},
        `创建于 ${formatDate(dateToISO(new Date(feed.createdAt)))}。任何拥有此链接的人均可读取其中的节点信息。`),
      el('div.row.wrap', { style: { marginTop: '12px' } },
        el('button.btn.btn-ghost.btn-compact', {
          html: icon('undo', 14, 2),
          onclick: async () => {
            const ok = await confirmDialog({
              title: '更换新的订阅链接？',
              message: '当前链接将立即失效，已订阅该链接的日历应用需要改用新地址。',
              confirmLabel: '更换链接',
            });
            if (!ok) return;
            try {
              await regenerateFeed();
              toast('新订阅链接已生成', { icon: 'link' });
            } catch (err) {
              console.error(err);
              toast('无法更换链接，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        }, ' 更换链接'),
        el('button.btn.btn-ghost.btn-compact.btn-danger-ghost', {
          onclick: async () => {
            const ok = await confirmDialog({
              title: '关闭日历订阅？',
              message: '订阅链接将立即失效并删除已发布的日历文件，您的合同数据不受影响。',
              confirmLabel: '关闭订阅',
            });
            if (!ok) return;
            try {
              await revokeFeed();
              toast('已关闭日历订阅', { icon: 'trash' });
            } catch (err) {
              console.error(err);
              toast('无法关闭订阅，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        }, '关闭订阅')
      ),
    ]);
  }

  render();
  store.addEventListener('change', render);
  wrap.destroy = () => store.removeEventListener('change', render);
  return wrap;
}
