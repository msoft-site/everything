/**
 * Sharing the interview calendar: a link a calendar app can subscribe to,
 * so interviews reach the day's real schedule without a file per event.
 *
 * The honest version of this feature is public-but-unlisted — Puter offers
 * no way to authenticate a calendar client — so the dialog says so, keeps
 * the payload minimal, and makes revocation a single button.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { copyText, field } from './components.js';
import { confirmDialog, ignoreChanges, openModal } from './modal.js';
import { toast } from './toast.js';
import {
  calendarFeedUrl,
  calendarFeedWebcalUrl,
  setCalendarFeedNames,
  shareCalendarFeed,
  stopCalendarFeed,
} from './publish.js';
import { feedInterviews, FEED_PAST_DAYS } from '../core/feed.js';
import { plural } from '../lib/format.js';
import { formatTimestamp } from '../lib/dates.js';

export function openCalendarShare(ctx) {
  const { store } = ctx;
  const body = el('div', { style: { display: 'contents' } });
  const modal = openModal({ title: '订阅面试日历', wide: true, content: body });

  const privacyNote = () =>
    el(
      'p',
      { class: 'muted small' },
      '该链接为公开但未列出的私密地址：由于日历客户端无法登录您的本地账号，任何持有链接的人都可以读取该日历。日历仅包含日期、时间、面试形式，以及候选人姓氏与职位（除非在下方开启“使用全名”）。不包含备注、面试官或会议链接。您随时可以停止共享，链接会立即失效；重新共享将生成全新地址。'
    );

  function renderOff() {
    const fullNames = el('input', { type: 'checkbox', class: 'task-check', id: 'feed-names' });
    const create = el('button', { class: 'btn btn-primary' }, icon('calendar', 15), '生成订阅链接');
    create.addEventListener('click', async () => {
      create.disabled = true;
      try {
        await shareCalendarFeed(ctx, { fullNames: fullNames.checked });
        renderOn();
        toast('日历订阅链接已生成');
      } catch (err) {
        create.disabled = false;
        toast(err.message ?? '无法生成订阅链接。', 'error');
      }
    });

    const count = feedInterviews(store.state).length;
    body.replaceChildren(
      el(
        'p',
        { class: 'confirm-message' },
        `在您常用的日历应用中实时同步面试日程——当前包含最近 ${FEED_PAST_DAYS} 天以来的 ${count} 场面试。如果您不希望托管订阅链接，仍可使用单场面试的 .ics 下载功能。`
      ),
      el(
        'label',
        { class: 'task-label', for: 'feed-names' },
        fullNames,
        el('span', {}, '在日历事件标题中显示候选人全名')
      ),
      privacyNote(),
      el('div', { class: 'modal-footer no-pad' }, el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), create)
    );
  }

  function renderOn() {
    const settings = store.state.settings;
    const url = calendarFeedUrl(settings);
    const webcal = calendarFeedWebcalUrl(settings);
    if (!url) {
      renderOff();
      return;
    }

    const link = el('input', { class: 'input', type: 'text', value: url, readonly: true, 'aria-label': '日历订阅链接' });
    link.addEventListener('focus', () => link.select());

    const fullNames = el('input', {
      type: 'checkbox',
      class: 'task-check',
      id: 'feed-names',
      checked: Boolean(settings.calendarFeed?.fullNames),
    });
    // This switch writes the feed and the setting the moment it is
    // flipped, so the dialog has nothing left to discard. Left in the
    // dirty tracker, closing the dialog afterwards asked "Discard
    // changes? What you entered here hasn't been saved" — about a change
    // whose own toast had just said it had taken effect.
    ignoreChanges(fullNames);
    fullNames.addEventListener('change', async () => {
      fullNames.disabled = true;
      try {
        await setCalendarFeedNames(ctx, fullNames.checked);
        toast(fullNames.checked ? '日程标题已切换为候选人全名' : '日程标题已切换为仅显示姓氏');
      } catch (err) {
        fullNames.checked = !fullNames.checked;
        toast(err.message ?? '无法更新日历。', 'error');
      } finally {
        fullNames.disabled = false;
      }
    });

    const stop = el('button', { class: 'btn btn-danger' }, icon('ban', 15), '停止共享');
    stop.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: '停止共享面试日历？',
        message: '日历文件将被删除，当前链接会立即失效（您自己的日历应用在取消订阅前仍会保留已缓存的事件）。重新开启共享将生成新的链接。',
        confirmLabel: '停止共享',
        danger: true,
      });
      if (!ok) return;
      stop.disabled = true;
      try {
        await stopCalendarFeed(ctx);
        renderOff();
        toast('日历订阅链接已撤销');
      } catch (err) {
        stop.disabled = false;
        toast(err.message ?? '无法移除日历共享。', 'error');
      }
    });

    body.replaceChildren(
      el(
        'p',
        { class: 'confirm-message' },
        '将此链接添加到您的日历应用（Apple 日历：文件 ▸ 新建日历订阅；Google 日历：其他日历 ▸ 通过网址添加；Outlook：添加日历 ▸ 从 Web 订阅）。日历将按客户端自身的频率自动刷新。'
      ),
      field('订阅链接', link, 'feed-url'),
      el(
        'div',
        { class: 'input-row' },
        el('button', { class: 'btn btn-sm', onClick: () => copyText(url, '订阅链接已复制') }, icon('copy', 14), '复制链接'),
        // webcal:// hands the URL straight to the calendar app instead of
        // downloading a one-off file, which is the whole difference
        // between subscribing and importing.
        el('a', { class: 'btn btn-sm', href: webcal }, icon('calendar-plus', 14), '在日历应用中打开'),
        el('span', { class: 'muted small' }, `共享于 ${formatTimestamp(settings.calendarFeed?.createdAt) || '刚刚'}`)
      ),
      el(
        'label',
        { class: 'task-label', for: 'feed-names' },
        fullNames,
        el('span', {}, '在日历事件标题中显示候选人全名')
      ),
      privacyNote(),
      el('div', { class: 'modal-footer no-pad' }, stop, el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '完成'))
    );
  }

  if (calendarFeedUrl(store.state.settings)) renderOn();
  else renderOff();
}
