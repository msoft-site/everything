import { el, clear } from '../lib/dom.js';
import { icon } from '../ui/icons.js';
import { parseSharePayload, parseShareHash } from '../lib/share.js';
import { taskCard } from '../ui/taskrow.js';
import { fmtDay, todayISO } from '../lib/dates.js';
import { plural } from '../lib/util.js';

/**
 * Read-only viewer for a shared list. Works signed in or out: the data
 * comes from the owner's snapshot URL packed into the hash, not from the
 * viewer's own store.
 */
export function sharedView() {
  const root = el('div');
  const url = parseShareHash(location.hash);

  if (!url) {
    root.append(errorState('共享链接不完整', '请联系清单创建者重新发送链接。'));
    return root;
  }

  root.append(el('div.empty', { style: { paddingTop: '80px' } }, el('div.spinner', { style: { margin: '0 auto' }, role: 'status', 'aria-label': '正在加载共享清单' })));
  load();
  return root;

  async function load() {
    let data;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = parseSharePayload(await res.text());
    } catch (err) {
      console.error(err);
      clear(root);
      root.append(errorState('无法打开此共享清单',
        '链接可能已过期，或创建者已关闭共享。请向对方索取新链接。'));
      return;
    }
    try {
      render(data);
    } catch (err) {
      // render() clears the root before it appends, so an exception here
      // would otherwise leave a silently blank page.
      console.error(err);
      clear(root);
      root.append(errorState('无法显示此共享清单',
        '清单快照内容无法正常展示，请向创建者索取新链接。'));
    }
  }

  function render(data) {
    // The snapshot ships the owner's manual order; the sort is stable, so
    // legacy snapshots without one (order 0 throughout) keep their
    // as-published order.
    const open = data.tasks.filter((t) => !t.done).sort((a, b) => (a.order || 0) - (b.order || 0));
    const done = data.tasks.filter((t) => t.done);

    clear(root);
    root.append(
      el('header.shared-head', {},
        el('span.l-icon', {
          html: icon(data.icon, 20), 'aria-hidden': 'true',
          style: {
            width: '42px', height: '42px',
            background: `color-mix(in srgb, var(--slot-${data.slot}) 14%, transparent)`, color: `var(--slot-${data.slot})`,
          },
        }),
        el('div.grow', {},
          el('h1.view-title', {}, data.name),
          el('p.shared-byline', {},
            data.owner ? `由 ${data.owner} 共享` : '共享清单',
            data.updatedAt ? ` · 更新于 ${fmtDay(todayISO(new Date(data.updatedAt)))}` : '')
        )
      ),
      el('div.shared-banner', {},
        el('span', { html: icon('eye', 15, 2.2), style: { display: 'inline-flex', flexShrink: 0 } }),
        el('span.grow', {}, '您正在查看实时只读副本，刷新页面即可获取最新变更。')
      ),
      open.length
        ? el('div', { style: { marginTop: '16px' } }, taskCard(open, { readonly: true }))
        : el('div.card', { style: { marginTop: '16px' } }, el('div.empty', {},
          el('div.empty-icon', { html: icon('checkBig', 26) }),
          el('h3', {}, '全部完成'),
          el('p', {}, '该清单目前没有待办任务。')
        )),
      done.length ? el('div', {},
        el('div.section-label', {}, '已完成', el('span.count', {}, `${done.length} 项`)),
        taskCard(done, { readonly: true })
      ) : null,
      el('p.small.muted', { style: { margin: '26px 2px', textAlign: 'center' } },
        '由待办事项提供支持')
    );
  }

  function errorState(title, message) {
    return el('div.card', { style: { marginTop: '40px' } }, el('div.empty', {},
      el('div.empty-icon', { html: icon('link', 26) }),
      el('h3', {}, title),
      el('p', {}, message)
    ));
  }
}
