import { el } from '../lib/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/modal.js';
import { applyTheme } from '../ui/theme.js';
import { store, clearDeviceCache } from '../lib/store.js';
import { remindersSupported, requestReminderPermission } from '../lib/reminders.js';
import { todayISO } from '../lib/dates.js';
import { uid } from '../lib/util.js';

export function settingsView() {
  const root = el('div', {},
    el('header.view-head', {},
      el('div', {},
        el('h1.view-title', {}, '设置'),
        el('p.view-sub', {}, store.user ? `当前登录：${store.user.username}` : '偏好设置与数据管理')
      )
    )
  );

  /* ---------- appearance ---------- */

  const themeSeg = el('div.segment', { role: 'group', 'aria-label': '外观主题' },
    ...[['system', '跟随系统', 'monitor'], ['light', '浅色', 'sun'], ['dark', '深色', 'moon']].map(([value, label, ic]) =>
      el('button', {
        'aria-pressed': String((store.settings.theme || 'system') === value),
        html: icon(ic, 14, 2.2),
        onclick: async (e) => {
          applyTheme(value);
          for (const b of themeSeg.children) b.setAttribute('aria-pressed', 'false');
          e.currentTarget.setAttribute('aria-pressed', 'true');
          await store.updateSettings({ theme: value });
        },
      }, ` ${label}`))
  );

  root.append(
    el('div.section-label', {}, '外观'),
    el('div.card', {},
      el('div.setting-row', {},
        el('span.s-icon', { html: icon('monitor', 19) }),
        el('div.grow', {},
          el('div.s-label', {}, '主题模式'),
          el('div.s-sub', {}, '“跟随系统”会自动适配您的设备外观')
        )
      ),
      el('div', { style: { padding: '0 16px 14px' } }, themeSeg),
      settingSwitch({
        icon: 'calendar', label: '每周从周一开始',
        sub: '将应用于日历视图、重复星期选择器与快速添加解析',
        checked: store.settings.startMonday !== false,
        onChange: (on) => store.updateSettings({ startMonday: on }),
      })
    )
  );

  /* ---------- reminders ---------- */

  root.append(
    el('div.section-label', {}, '提醒'),
    el('div.card', {},
      settingSwitch({
        icon: 'bell', label: '到期提醒通知',
        sub: remindersSupported()
          ? '打开应用时推送每日汇总，并在应用开启期间按时提醒单个任务'
          : '当前浏览器不支持系统通知',
        checked: !!store.settings.reminders,
        disabled: !remindersSupported(),
        onChange: async (on) => {
          if (on) {
            const ok = await requestReminderPermission();
            if (!ok) {
              toast('浏览器已拦截通知权限', { icon: 'bell' });
              return false;
            }
          }
          await store.updateSettings({ reminders: on });
          return true;
        },
      })
    )
  );

  /* ---------- calendar integration ---------- */

  const feed = store.settings.calFeed;
  root.append(
    el('div.section-label', {}, '日历集成'),
    el('div.card', {},
      el('button.setting-row', {
        onclick: async (e) => {
          const rowBtn = e.currentTarget;
          rowBtn.disabled = true;
          try {
            if (feed) {
              await store.disableCalendarFeed();
              toast('已关闭日历订阅');
            } else {
              await store.enableCalendarFeed();
              toast('已生成日历订阅地址', { icon: 'calendarFeed' });
            }
          } catch (err) {
            console.error(err);
            // A full cloud has already applied the change locally (and
            // queued it): say so instead of blaming the connection.
            if (err.quota) toast(err.message, { icon: 'cloud', duration: 5000 });
            else toast('无法更新日历订阅，请检查网络连接', { icon: 'wifiOff' });
            rowBtn.disabled = false;
          }
        },
      },
        el('span.s-icon', { html: icon('calendarFeed', 19) }),
        el('div.grow', {},
          el('div.s-label', {}, '日历订阅源'),
          el('div.s-sub', {}, feed
            ? '已开启，您的日历应用会通过此链接自动同步更新'
            : '生成实时更新的 .ics 链接，供日历应用订阅')
        ),
        el('span.s-end', {}, feed ? '已开启' : '已关闭')
      ),
      feed && el('div', { style: { padding: '0 16px 14px' } },
        el('div.row', {},
          el('input.input', {
            value: feed.url, readonly: true, 'aria-label': '日历订阅链接',
            onclick: (ev) => ev.target.select(),
          }),
          el('button.icon-btn', {
            html: icon('copy', 17), 'aria-label': '复制订阅链接',
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(feed.url);
                toast('订阅链接已复制');
              } catch {
                toast('请选中链接后手动复制', { icon: 'copy' });
              }
            },
          })
        ),
        el('p.small.muted', { style: { margin: '8px 2px 0' } },
          '在日历应用中选择“通过 URL 订阅”并粘贴此地址即可。')
      )
    )
  );

  /* ---------- data ---------- */

  root.append(
    el('div.section-label', {}, '数据管理'),
    el('div.card', {},
      el('button.setting-row', { onclick: exportJSON },
        el('span.s-icon', { html: icon('fileDown', 19) }),
        el('div.grow', {},
          el('div.s-label', {}, '导出数据'),
          el('div.s-sub', {}, '将所有清单与任务下载为 JSON 备份文件')
        ),
        el('span.s-end', { html: icon('chevR', 17) })
      ),
      el('button.setting-row', { onclick: importJSON },
        el('span.s-icon', { html: icon('fileUp', 19) }),
        el('div.grow', {},
          el('div.s-label', {}, '导入数据'),
          el('div.s-sub', {}, '从待办事项备份文件恢复（将覆盖当前数据）')
        ),
        el('span.s-end', { html: icon('chevR', 17) })
      )
    )
  );

  /* ---------- account ---------- */

  // Inside the Puter desktop the platform owns the session; the app must
  // not offer its own sign-out there.
  const showLogout = typeof puter !== 'undefined' && puter.env !== 'app';
  if (showLogout) {
    root.append(
      el('div.section-label', {}, '账号'),
      el('div.card', {},
        el('button.setting-row', {
          onclick: async () => {
            const ok = await confirmDialog({
              title: '退出登录？',
              message: '您的数据会安全保留在本地账号中，重新登录后即可恢复显示。',
              confirmLabel: '退出登录',
              danger: false,
            });
            if (!ok) return;
            clearDeviceCache();
            puter.auth.signOut();
            location.reload();
          },
        },
          el('span.s-icon', { html: icon('logout', 19) }),
          el('div.grow', {},
            el('div.s-label', {}, '退出登录'),
            el('div.s-sub', {}, store.user ? store.user.username : '')
          )
        )
      )
    );
  }

  root.append(el('p.small.muted', { style: { margin: '22px 2px', textAlign: 'center' } },
    '待办事项会将所有数据安全保存在您的本地存储中，免费且无广告。'));

  return root;

  /* ---------- helpers ---------- */

  /**
   * A settings row that toggles. The row itself is the switch and the pill
   * is decoration — the same shape .subtask-line uses, and the same one the
   * Calendar feed / Export / Import rows in these very cards already have.
   * Before, only the 44x26 pill responded: the label read like a control
   * and did nothing, and a thumb had a 26px-tall target to find.
   */
  function settingSwitch({ icon: ic, label, sub, checked, disabled = false, onChange }) {
    let busy = false;
    // Name the row from the label alone (what the pill used to be labelled
    // with) and hang the explanation off it as a description — the two divs
    // together would otherwise be read as one run-on string.
    const subId = `sw-sub-${uid()}`;
    const row = el('button.setting-row', {
      role: 'switch', 'aria-checked': String(checked), disabled,
      'aria-label': label, 'aria-describedby': subId,
      onclick: async () => {
        // onChange can await a permission prompt; one toggle per press.
        if (busy) return;
        busy = true;
        const next = row.getAttribute('aria-checked') !== 'true';
        try {
          const res = await onChange(next);
          if (res !== false) row.setAttribute('aria-checked', String(next));
        } finally {
          busy = false;
        }
      },
    },
      el('span.s-icon', { html: icon(ic, 19) }),
      el('div.grow', {},
        el('div.s-label', {}, label),
        el('div.s-sub', { id: subId }, sub)
      ),
      el('span.s-end', {}, el('span.switch', { 'aria-hidden': 'true' }))
    );
    return row;
  }

  function exportJSON() {
    const data = JSON.stringify(store.exportAll(), null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `tasks-export-${todayISO()}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('备份文件已下载', { icon: 'fileDown' });
  }

  function importJSON() {
    const input = el('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        toast('该文件不是有效的 JSON 格式', { icon: 'x' });
        return;
      }
      const ok = await confirmDialog({
        title: '导入并覆盖当前数据？',
        message: '此文件中的内容将完全替换您当前的全部清单与任务。',
        confirmLabel: '确认导入',
      });
      if (!ok) return;
      try {
        await store.importAll(data);
        toast('导入完成');
      } catch (err) {
        console.error(err);
        // A full cloud is not a failed import: the data is already in place
        // locally, with the writes queued. Say that, don't cry "failed".
        toast(err.message || '导入失败', { icon: err.quota ? 'cloud' : 'x' });
      }
    });
    document.body.append(input);
    input.click();
    input.remove();
  }
}
