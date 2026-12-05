/**
 * Publishing a read-only weekly schedule to a public link, backed by
 * Puter static hosting: the snapshot HTML is written to the app's cloud
 * storage and served from a per-user subdomain that is reused on update.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { uid } from '../lib/id.js';
import { addDays, formatDate } from '../lib/time.js';
import { buildWeekSnapshot } from '../core/share.js';
import { isFiltered } from '../core/filters.js';
import { filterForSnapshot } from './schedule-filter.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';

const SHARE_DIR = 'schedule-share';

function shareUrl(subdomain) {
  return `https://${subdomain}.puter.site`;
}

async function writeSnapshot(store, weekStart, filter) {
  const html = buildWeekSnapshot(store.state, weekStart, { filter });
  await puter.fs.write(`${SHARE_DIR}/index.html`, html, { createMissingParents: true });
}

/** Publishes (or refreshes) the share site and returns its subdomain. */
async function publish(store, weekStart, filter) {
  await writeSnapshot(store, weekStart, filter);
  const existing = store.state.settings.shareSite;
  if (existing?.subdomain) return existing.subdomain;

  // Two attempts: the random suffix can, in principle, collide. The
  // suffix doubles as the link's only access control, so it comes from
  // uid() (crypto-backed) rather than the guessable Math.random().
  // Only the create is retried. Retrying the whole publish would answer
  // a failure to record the first site by standing up a second one, and
  // the first would stay live with nothing left pointing at it.
  let subdomain = null;
  for (let attempt = 0; subdomain === null; attempt += 1) {
    const candidate = `shifts-${uid()}`;
    try {
      const site = await puter.hosting.create(candidate, SHARE_DIR);
      subdomain = site?.subdomain ?? candidate;
    } catch (err) {
      if (attempt >= 1) throw err;
    }
  }

  try {
    await store.updateSettings({ shareSite: { subdomain } });
  } catch (err) {
    // The page is already public but unrecorded, so nothing in the app
    // could ever revoke it. Take it back down before reporting failure.
    await puter.hosting.delete(subdomain).catch(() => {});
    throw err;
  }
  return subdomain;
}

export function openShareDialog(ctx, weekStart) {
  const { store } = ctx;
  const body = el('div', { style: { display: 'contents' } });
  const weekLabel = `${formatDate(weekStart)} – ${formatDate(addDays(weekStart, 6))}`;
  // What is on screen is what gets published: the schedule's filter
  // travels with the snapshot, and the page it produces says so.
  const filter = filterForSnapshot(ctx.ui);
  const filterNote = isFiltered(filter)
    ? el(
        'div',
        { class: 'form-note' },
        icon('filter', 15),
        '排班表当前已启用筛选，因此发布的页面将仅显示筛选后的内容并在顶部注明。如需发布全员排班，请先清除筛选。'
      )
    : null;

  function render() {
    const site = store.state.settings.shareSite;
    const puterAvailable = typeof globalThis.puter !== 'undefined' && globalThis.puter.hosting;

    if (!puterAvailable) {
      body.replaceChildren(
        el('div', { class: 'form-error' }, icon('circle-alert', 15), '分享功能需要已登录的本地会话。')
      );
      return;
    }

    if (!site?.subdomain) {
      body.replaceChildren(
        ...[
          el(
            'p',
            { class: 'share-copy' },
            `发布后将生成一个包含 ${weekLabel} 排班表的只读页面。任何拥有该链接的人均可查看；页面仅包含姓名与岗位，不包含考勤数据。`
          ),
          filterNote,
          el(
            'button',
            {
              class: 'btn btn-primary btn-block',
              onClick: async (e) => {
                const button = e.currentTarget;
                button.disabled = true;
                button.textContent = '正在发布…';
                try {
                  await publish(store, weekStart, filter);
                  toast('排班表已发布');
                  render();
                } catch (err) {
                  console.error(err);
                  button.disabled = false;
                  button.textContent = '发布公开链接';
                  toast('发布失败，请检查网络连接。', 'error');
                }
              },
            },
            '发布公开链接'
          ),
        ].filter(Boolean)
      );
      return;
    }

    const url = shareUrl(site.subdomain);
    const linkInput = el('input', {
      class: 'input',
      type: 'text',
      readonly: true,
      'aria-label': '已发布排班表的公开链接',
      value: url,
    });
    body.replaceChildren(
      ...[
        el('p', { class: 'share-copy' }, '任何拥有此链接的人都可查看最近一次发布的周排班表。'),
        filterNote,
        el(
          'div',
          { class: 'share-link-row' },
          linkInput,
          el(
            'button',
            {
              class: 'btn',
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  toast('链接已复制');
                  return;
                } catch {
                  /* no clipboard permission, or an insecure context */
                }
                linkInput.focus();
                linkInput.select();
                let copied = false;
                try {
                  copied = document.execCommand('copy');
                } catch {
                  copied = false;
                }
                toast(
                  copied ? '链接已复制' : '无法自动复制，已为您选中链接，请手动复制。',
                  copied ? 'success' : 'error'
                );
              },
            },
            icon('copy', 15),
            '复制'
          )
        ),
        el(
          'button',
          {
            class: 'btn btn-primary btn-block',
            onClick: async (e) => {
              const button = e.currentTarget;
              const label = button.textContent;
              button.disabled = true;
              button.textContent = '正在更新…';
              try {
                await publish(store, weekStart, filter);
                toast(`已发布 ${formatDate(weekStart)} 所在周的排班表`);
              } catch (err) {
                console.error(err);
                toast('更新失败，请检查网络连接。', 'error');
              }
              button.textContent = label;
              button.disabled = false;
            },
          },
          `更新为本周排班（${weekLabel}）`
        ),
        el(
          'button',
          {
            class: 'btn btn-danger btn-block',
            onClick: async () => {
              const ok = await confirmDialog({
                title: '停止分享？',
                message: '公开链接将立即失效。您随时可以重新发布新链接。',
                confirmLabel: '停止分享',
                danger: true,
              });
              if (!ok) return;
              try {
                await puter.hosting.delete(site.subdomain);
                await store.updateSettings({ shareSite: null });
                toast('已停止分享');
                render();
              } catch (err) {
                console.error(err);
                toast('停止分享失败，请检查网络连接。', 'error');
              }
            },
          },
          '停止分享'
        ),
      ].filter(Boolean)
    );
  }

  render();
  openModal({ title: '分享排班表', content: body });
}
