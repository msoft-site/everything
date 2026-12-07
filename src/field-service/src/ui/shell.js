/**
 * Application chrome: navigation rail, top bar, mobile tab bar, account
 * menu, create menu, sync indicator, keyboard shortcuts.
 */
import { h, isTypingTarget } from './dom.js';
import { icon } from './icons.js';
import { openMenu, openPopover } from './menu.js';
import { openDialog } from './dialog.js';
import { navigate, onRoute, currentRoute } from './router.js';
import { segmented, avatar } from './components.js';
import { getThemeMode, setThemeMode } from './theme.js';
import { app } from '../app.js';
import { openSearch } from './search.js';
import { createActions } from '../views/create.js';
import { canSignOut, signOut } from '../platform.js';
import { jobStatus, invoiceStatus, requestStatus } from '../core/status.js';

const REPO_URL = 'https://github.com/heyputer/everything';
const RAIL_KEY = 'fieldservice.rail';

export const NAV = [
  [
    { id: 'home', label: '首页', icon: 'home', href: '#/', key: 'h' },
    { id: 'schedule', label: '日程排班', icon: 'calendar-days', href: '#/schedule', key: 's' },
  ],
  [
    { id: 'clients', label: '客户', icon: 'users', href: '#/clients', key: 'c' },
    { id: 'requests', label: '服务请求', icon: 'inbox', href: '#/requests', key: 'r', badge: 'requests' },
    { id: 'quotes', label: '报价单', icon: 'file-pen', href: '#/quotes', key: 'q' },
    { id: 'jobs', label: '工单', icon: 'hammer', href: '#/jobs', key: 'j', badge: 'jobs' },
    { id: 'invoices', label: '发票', icon: 'receipt-text', href: '#/invoices', key: 'i', badge: 'invoices' },
    { id: 'payments', label: '收款', icon: 'wallet', href: '#/payments', key: 'p' },
  ],
  [
    { id: 'timesheets', label: '工时表', icon: 'clock', href: '#/timesheets', key: 't' },
    { id: 'expenses', label: '费用', icon: 'receipt', href: '#/expenses', key: 'e' },
    { id: 'reports', label: '报表', icon: 'chart', href: '#/reports', key: 'o' },
  ],
];

const ALL_NAV = NAV.flat();
const TABBAR = ['home', 'schedule', 'clients', 'jobs'];

/** Which nav item a route belongs to. */
function sectionFor(route) {
  const first = route.path.split('/')[1] || 'home';
  return ALL_NAV.find((n) => n.id === first)?.id || (first === 'settings' ? 'settings' : 'home');
}

export function buildShell({ onSignIn } = {}) {
  const store = app.store;
  let railMode = 'expanded';
  try {
    railMode = localStorage.getItem(RAIL_KEY) === 'collapsed' ? 'collapsed' : 'expanded';
  } catch {}

  const main = h('main.content#main', { tabindex: '-1' });
  const navLinks = new Map();
  const tabLinks = new Map();
  const badges = new Map();

  const nav = h(
    'nav.rail-nav',
    { 'aria-label': '主导航' },
    NAV.map((group) =>
      h(
        'div.nav-group',
        group.map((item) => {
          const badge = item.badge ? h('span.nav-badge', { hidden: true }) : null;
          const dot = item.badge ? h('span.nav-dot', { hidden: true, 'aria-hidden': 'true' }) : null;
          if (badge) badges.set(item.badge, { badge, dot });
          const link = h(
            'a.nav-link',
            { href: item.href, title: item.label, 'data-nav': item.id },
            icon(item.icon, 19),
            h('span.label', item.label),
            badge,
            dot,
          );
          navLinks.set(item.id, link);
          return link;
        }),
      ),
    ),
  );

  const createBtn = h(
    'button.btn.primary',
    { type: 'button', title: '新建 (N)', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onClick: (e) => openCreateMenu(e.currentTarget) },
    icon('plus', 18),
    h('span.label', '新建'),
  );

  const railToggle = h('button.icon-btn.rail-toggle', {
    type: 'button',
    onClick: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'),
  });

  const businessName = h('span.brand-name.truncate');
  const businessSub = h('span.brand-sub.truncate');

  const rail = h(
    'aside.rail',
    h(
      'div.rail-brand',
      h('img.brand-mark', { src: './icons/icon-192.png', alt: '' }),
      h('div.brand-text', businessName, businessSub),
    ),
    h('div.rail-create', createBtn),
    nav,
    h(
      'div.rail-foot',
      h(
        'a.icon-btn',
        { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', 'aria-label': '查看 GitHub 源码（新标签页打开）', title: 'GitHub 源码' },
        icon('github', 18),
      ),
      h('span.powered.grow', '技术支持：', h('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener noreferrer' }, 'Puter')),
      railToggle,
    ),
  );

  // ---- Top bar ------------------------------------------------------------

  const syncEl = h('span.sync-status', { role: 'status', 'aria-live': 'polite' });
  const accountBtn = h('button.account-btn', { type: 'button', 'aria-label': '账户与外观', title: '账户', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });

  const topbar = h(
    'header.topbar',
    h('a.mobile-brand', { href: '#/', 'aria-label': '首页' }, h('img', { src: './icons/icon-192.png', alt: '' }), h('span.truncate.mobile-business')),
    h(
      'button.search-trigger',
      { type: 'button', onClick: () => openSearch(), 'aria-label': '搜索', 'aria-keyshortcuts': '/' },
      icon('search', 17),
      h('span.label', '搜索客户、工单、报价单...'),
      h('span.kbd', '/'),
    ),
    h('div.spacer'),
    syncEl,
    h('button.icon-btn.show-mobile', { type: 'button', 'aria-label': '新建', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onClick: (e) => openCreateMenu(e.currentTarget) }, icon('plus', 20)),
    h(
      'button.icon-btn.desktop-only',
      { type: 'button', 'aria-label': '快捷键', title: '快捷键 (?)', onClick: () => showShortcuts() },
      icon('keyboard'),
    ),
    h('a.icon-btn.desktop-only', { href: '#/settings', 'aria-label': '设置', title: '设置' }, icon('settings')),
    accountBtn,
  );

  accountBtn.addEventListener('click', () => openAccountMenu(accountBtn, onSignIn));

  // ---- Demo banner ----------------------------------------------------------

  const banner = app.demo
    ? h(
        'section.demo-banner',
        { 'aria-label': '演示模式' },
        icon('info', 16),
        h('span.grow', h('span.long', '您正在浏览演示企业。更改仅保留在当前标签页，离开后将不会保存。'), h('span.short', '演示企业，更改不会被保存。')),
        h('button.btn.sm.primary', { type: 'button', onClick: () => onSignIn?.() }, h('span.long', '登录以开始使用'), h('span.short', '登录')),
      )
    : null;

  // ---- Mobile tab bar -------------------------------------------------------

  const tabbar = h(
    'nav.tabbar',
    { 'aria-label': '主导航' },
    TABBAR.map((id) => {
      const item = ALL_NAV.find((n) => n.id === id);
      const a = h('a', { href: item.href }, icon(item.icon, 22), h('span', item.label));
      tabLinks.set(id, a);
      return a;
    }),
    h('button', { type: 'button', onClick: () => openMoreSheet(), 'aria-haspopup': 'dialog' }, icon('menu', 22), h('span', '更多')),
  );

  const root = h(
    'div.app',
    { dataset: { rail: railMode } },
    h('a.skip-link', { href: '#main', onClick: (e) => (e.preventDefault(), main.focus()) }, '跳至正文'),
    rail,
    h('div.main-col', topbar, banner, main),
    tabbar,
  );

  function setRail(mode) {
    railMode = mode;
    root.dataset.rail = mode;
    railToggle.replaceChildren(icon(mode === 'expanded' ? 'panel-close' : 'panel-open', 18));
    railToggle.setAttribute('aria-label', mode === 'expanded' ? '收起导航栏' : '展开导航栏');
    railToggle.title = `${mode === 'expanded' ? '收起' : '展开'}导航栏 ([)`;
    try {
      localStorage.setItem(RAIL_KEY, mode);
    } catch {}
  }
  setRail(railMode);

  // ---- Live bits --------------------------------------------------------------

  function updateActive(route) {
    const section = sectionFor(route);
    for (const [id, a] of [...navLinks, ...tabLinks]) {
      if (id === section) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
  }

  function updateBrand() {
    const s = store.state.settings;
    businessName.textContent = s.company.name || '现场服务';
    businessSub.textContent = app.demo ? '演示企业' : app.team && app.team.role !== 'owner' ? `团队成员${app.user ? ' · ' + app.user.username : ''}` : app.user?.username || '';
    const mb = topbar.querySelector('.mobile-business');
    if (mb) mb.textContent = s.company.name || '现场服务';
  }

  function updateBadges() {
    const today = app.today();
    const reqs = store.all('requests').filter((r) => requestStatus(r, today) === 'new').length;
    const invoices = store.all('invoices');
    const payments = store.all('payments');
    const pastDue = invoices.filter((i) => invoiceStatus(i, today, payments) === 'past_due').length;
    const toInvoice = store.all('jobs').filter((j) => jobStatus(j, today, invoices) === 'requires_invoicing').length;
    setBadge('requests', reqs, `${reqs} 条新请求`);
    setBadge('jobs', toInvoice, `${toInvoice} 个待开票`);
    setBadge('invoices', pastDue, `${pastDue} 张已逾期`, true);
  }

  function setBadge(key, n, label, alert = false) {
    const b = badges.get(key);
    if (!b) return;
    b.badge.hidden = !n;
    b.dot.hidden = !n;
    b.badge.textContent = n > 99 ? '99+' : String(n);
    b.badge.title = label;
    b.badge.classList.toggle('alert', alert);
    const link = b.badge.closest('a');
    const base = link.querySelector('.label').textContent;
    link.setAttribute('aria-label', n ? `${base}，${label}` : base);
  }

  let lastSync = '';
  function updateSync() {
    const st = store.state;
    const pending = store.pendingCount();
    let cls = '';
    let ic = 'cloud-check';
    let text = '已保存';
    if (app.demo) {
      cls = 'demo';
      ic = 'eye';
      text = '演示版';
    } else if (!st.online) {
      cls = 'offline';
      ic = 'cloud-off';
      text = pending ? `离线，${pending} 项未保存` : '离线';
    } else if (pending || st.syncing) {
      ic = 'refresh';
      text = pending ? '保存中' : '同步中';
    } else if (st.error) {
      // Online with an error: the server refused a change for good.
      cls = 'error';
      ic = 'alert';
      text = '部分更改未保存';
    }
    const title = st.error ? (st.online ? st.error : `更改已暂存至本机，网络恢复后将自动同步。（${st.error}）`) : text;
    // Only touch the DOM when something changed, so it is not re-announced.
    const key = `${cls}|${ic}|${text}|${title}`;
    if (key === lastSync) return;
    lastSync = key;
    syncEl.className = `sync-status ${cls}`;
    syncEl.replaceChildren(icon(ic, 15), h('span.label', text));
    syncEl.title = title;
  }

  function updateAccount() {
    const name = app.user?.username || '访客';
    accountBtn.replaceChildren(avatar(name, { color: '#55606e', img: app.avatarUrl }));
  }

  onRoute(updateActive);
  updateActive(currentRoute());
  updateBrand();
  updateBadges();
  updateSync();
  updateAccount();
  store.subscribe((changed) => {
    if (changed.has('settings')) updateBrand();
    // Any change can start a save, so the indicator always takes a look.
    if (changed.size) updateSync();
    if (changed.has('requests') || changed.has('jobs') || changed.has('invoices') || changed.has('payments')) updateBadges();
  });
  // Re-derive date-based badges when the day rolls over.
  setInterval(updateBadges, 5 * 60 * 1000);

  installShortcuts({ toggleRail: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'), createBtn });
  // A field flagged as invalid stops being flagged once it is edited.
  const clearInvalid = (e) => e.target?.getAttribute?.('aria-invalid') === 'true' && e.target.removeAttribute('aria-invalid');
  document.addEventListener('input', clearInvalid, true);
  document.addEventListener('change', clearInvalid, true);

  return { root, main, updateAccount };
}

// ---- Menus ----------------------------------------------------------------

export function openCreateMenu(anchor) {
  const items = createActions().map((a) => ({ label: a.label, icon: a.icon, run: a.run, hint: a.hint }));
  openMenu(anchor, [{ heading: '新建项目' }, ...items], { label: '新建项目' });
}

function openAccountMenu(anchor, onSignIn) {
  // A small dialog rather than a role=menu: it mixes a theme control with
  // links, which a menu may not contain.
  openPopover(
    anchor,
    ({ close }) => {
      const link = (label, ic, attrs) => h(attrs.href ? 'a.menu-item' : 'button.menu-item', { type: attrs.href ? null : 'button', ...attrs }, icon(ic, 16), h('span.grow', label));
      const items = [
        link('设置', 'settings', { href: '#/settings', onClick: () => close() }),
        link('快捷键', 'keyboard', { onClick: () => (close(), showShortcuts()) }),
        link('GitHub 源码', 'github', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', onClick: () => close() }),
      ];
      let footer = null;
      if (app.demo) footer = link('登录', 'log-in', { onClick: () => (close(), onSignIn?.()) });
      else if (canSignOut())
        footer = link('退出登录', 'log-out', {
          onClick: async () => {
            close();
            if (app.store.pendingCount()) {
              const { confirmDialog } = await import('./dialog.js');
              const ok = await confirmDialog({
                title: '存在未保存的更改，确定退出登录？',
                message: '部分更改尚未同步至云端，立即退出登录将丢弃这些更改。',
                confirmLabel: '仍然退出',
                danger: true,
              });
              if (!ok) return;
            }
            // A shared crew tablet must not keep the business's clients and
            // invoices around for the next person.
            const uuid = app.user?.uuid;
            try {
              await app.store.close();
              await Promise.all([import('../core/cache.js').then((c) => c.clearUserCaches(uuid)), import('../platform.js').then((p) => p.clearProfilePicture())]);
              localStorage.removeItem(`fieldservice.workspaces:${uuid}`);
            } catch {}
            signOut();
            location.hash = '';
            location.reload();
          },
        });
      return h(
        'div.account-pop',
        h(
          'div.row',
          { style: { padding: '10px 10px 12px' } },
          avatar(app.user?.username || '访客', { color: '#55606e', img: app.avatarUrl, size: 'lg' }),
          h(
            'div.grow',
            h('div', { style: { fontWeight: '700' } }, app.demo ? '演示模式' : app.user?.username || ''),
            h('div.subtle', { style: { fontSize: '12px' } }, app.demo ? '更改不会被保存' : '已登录'),
          ),
        ),
        h('div.menu-sep'),
        h(
          'div',
          { style: { padding: '6px 10px 10px' } },
          h('div.menu-label#theme-label', { style: { padding: '0 0 8px' } }, '外观'),
          segmented({
            label: '主题',
            value: getThemeMode(),
            items: [
              { value: 'system', label: '跟随系统', icon: 'monitor' },
              { value: 'light', label: '浅色', icon: 'sun' },
              { value: 'dark', label: '深色', icon: 'moon' },
            ],
            onChange: (v) => setThemeMode(v),
          }),
        ),
        businessSwitcher(close),
        h('div.menu-sep'),
        h('nav', { 'aria-label': '账户' }, items),
        footer ? [h('div.menu-sep'), footer] : null,
      );
    },
    { align: 'end', label: '账户与外观', role: 'dialog' },
  );
}

/** Lists the person's own business and those they joined, when there is a choice. */
function businessSwitcher(close) {
  const ws = app.workspaces;
  if (app.demo || !ws || !ws.joined?.length) return null;
  const current = app.team && app.team.role !== 'owner' ? app.team.url : 'own';
  const options = [{ id: 'own', label: '我的企业', sub: app.team?.role === 'owner' || current === 'own' ? app.store.state.settings.company.name || '' : '' }, ...ws.joined.map((j) => ({ id: j.url, label: j.business || '团队企业', sub: j.role === 'admin' ? '管理员' : '团队成员' }))];
  return [
    h('div.menu-sep'),
    h('div.menu-label', '企业'),
    h(
      'div',
      { role: 'group', 'aria-label': '切换企业' },
      options.map((o) =>
        h(
          'button.menu-item',
          {
            type: 'button',
            'aria-current': o.id === current ? 'true' : null,
            onClick: () => {
              close();
              if (o.id !== current) import('../team.js').then((m) => m.switchWorkspace(o.id));
            },
          },
          icon(o.id === 'own' ? 'home' : 'building', 16),
          h('span.grow', o.label, o.sub ? h('span.menu-desc', o.sub) : null),
          o.id === current ? icon('check', 16) : null,
        ),
      ),
    ),
  ];
}

function openMoreSheet() {
  const more = ALL_NAV.filter((n) => !TABBAR.includes(n.id));
  openDialog({
    title: '更多',
    body: ({ close }) =>
      h(
        'nav',
        { 'aria-label': '更多功能' },
        h(
          'ul.list',
          [...more, { id: 'settings', label: '设置', icon: 'settings', href: '#/settings' }].map((n) =>
            h('li', h('a.list-item', { href: n.href, onClick: () => close() }, icon(n.icon, 20), h('span.title', n.label))),
          ),
          h(
            'li',
            h(
              'a.list-item',
              { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' },
              icon('github', 20),
              h('span.title.grow', 'GitHub 源码'),
              icon('external', 16),
            ),
          ),
        ),
      ),
  });
}

// ---- Keyboard shortcuts ---------------------------------------------------

export const SHORTCUTS = [
  { keys: ['/'], label: '搜索' },
  { keys: ['N'], label: '新建项目' },
  { keys: ['?'], label: '显示快捷键' },
  { keys: ['['], label: '收起或展开导航栏' },
  ...ALL_NAV.map((n) => ({ keys: ['G', n.key.toUpperCase()], label: `前往${n.label}` })),
  { keys: ['G', ','], label: '前往设置' },
  { keys: ['Esc'], label: '关闭弹窗或菜单' },
];

export function showShortcuts() {
  openDialog({
    title: '快捷键',
    body: h(
      'dl.kv',
      { style: { gridTemplateColumns: 'max-content 1fr', alignItems: 'center' } },
      SHORTCUTS.map((s) => [
        h(
          'dt',
          h(
            'span.row',
            { style: { gap: '4px' } },
            s.keys.map((k, i) => [i ? h('span.subtle', '然后') : null, h('kbd', k)]),
          ),
        ),
        h('dd', s.label),
      ]),
    ),
  });
}

function installShortcuts({ toggleRail, createBtn }) {
  let gPending = false;
  let gTimer;
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        // Not on top of another dialog, whose work would be left behind it.
        if (!document.querySelector('dialog[open]:not(.palette)')) openSearch();
      }
      return;
    }
    // Menus use letters to jump to items.
    if (isTypingTarget(e.target) || document.querySelector('dialog[open]') || e.target.closest?.('.popover')) return;
    if (gPending) {
      gPending = false;
      clearTimeout(gTimer);
      const k = e.key.toLowerCase();
      if (k === ',') return navigate('/settings');
      const item = ALL_NAV.find((n) => n.key === k);
      if (item) {
        e.preventDefault();
        navigate(item.href.slice(1));
      }
      return;
    }
    if (e.key === '/') {
      e.preventDefault();
      openSearch();
    } else if (e.key === '?') {
      e.preventDefault();
      showShortcuts();
    } else if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      const visible = createBtn.offsetParent ? createBtn : document.querySelector('.topbar .show-mobile');
      openCreateMenu(visible || createBtn);
    } else if (e.key === '[') {
      toggleRail();
    } else if (e.key === 'g') {
      gPending = true;
      gTimer = setTimeout(() => (gPending = false), 1200);
    }
  });
}

export { openPopover };
