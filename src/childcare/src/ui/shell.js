/**
 * Application chrome: navigation rail, top bar, mobile tab bar, account
 * menu, create menu, sync indicator, keyboard shortcuts.
 */
import { h, isTypingTarget } from './dom.js';
import { icon } from './icons.js';
import { openMenu, openPopover } from './menu.js';
import { toast } from './toast.js';
import { openDialog, confirmDialog } from './dialog.js';
import { navigate, onRoute, currentRoute } from './router.js';
import { segmented, avatar } from './components.js';
import { getThemeMode, setThemeMode } from './theme.js';
import { app } from '../app.js';
import { openSearch } from './search.js';
import { createActions } from '../views/create.js';
import { canSignOut, signOut } from '../platform.js';
import { switchWorkspace } from '../team.js';
import { role, isFamily, isManager, myStudents, myName } from '../app.js';
import { unreadCount } from '../core/messages.js';
import { allAccounts } from '../core/billing.js';
import { personName } from '../core/format.js';

const REPO_URL = 'https://github.com/heyputer/everything';
const RAIL_KEY = 'childcare.rail';

const STAFF_NAV = [
  [
    { id: 'home', label: '首页', icon: 'home', href: '#/', key: 'h' },
    { id: 'attendance', label: '考勤签到', icon: 'user-check', href: '#/attendance', key: 'a' },
    { id: 'activities', label: '照护记录', icon: 'notebook-pen', href: '#/activities', key: 'l' },
    { id: 'messages', label: '家园消息', icon: 'messages', href: '#/messages', key: 'm', badge: 'messages' },
  ],
  [
    { id: 'children', label: '幼儿档案', icon: 'baby', href: '#/children', key: 'c' },
    { id: 'families', label: '家长通讯录', icon: 'users', href: '#/families', key: 'f' },
    { id: 'rooms', label: '班级教室', icon: 'door-open', href: '#/rooms', key: 'r' },
    { id: 'staff', label: '教职工', icon: 'id-card', href: '#/staff', key: 's' },
  ],
  [
    { id: 'calendar', label: '园所日历', icon: 'calendar-days', href: '#/calendar', key: 'e' },
    { id: 'menus', label: '每周食谱', icon: 'utensils', href: '#/menus', key: 'u' },
    { id: 'billing', label: '账单与收费', icon: 'wallet', href: '#/billing', key: 'b', badge: 'billing', manager: true },
    { id: 'reports', label: '统计报表', icon: 'chart', href: '#/reports', key: 'o' },
  ],
];

const FAMILY_NAV = [
  [
    { id: 'home', label: '今日动态', icon: 'home', href: '#/', key: 'h' },
    { id: 'messages', label: '家园消息', icon: 'messages', href: '#/messages', key: 'm', badge: 'messages' },
    { id: 'calendar', label: '园所日历', icon: 'calendar-days', href: '#/calendar', key: 'e' },
    { id: 'menus', label: '每周食谱', icon: 'utensils', href: '#/menus', key: 'u' },
    { id: 'billing', label: '账单与收费', icon: 'wallet', href: '#/billing', key: 'b', badge: 'billing' },
  ],
];

export function navGroups() {
  if (isFamily()) return FAMILY_NAV;
  return STAFF_NAV.map((g) => g.filter((n) => !n.manager || isManager()));
}

const allNav = () => navGroups().flat();
const tabbarIds = () => (isFamily() ? ['home', 'messages', 'calendar', 'billing'] : ['home', 'attendance', 'activities', 'messages']);

/** Which nav item a route belongs to. */
function sectionFor(route) {
  const first = route.path.split('/')[1] || 'home';
  const alias = { statements: 'billing', kiosk: 'attendance' };
  const id = alias[first] || first;
  return allNav().find((n) => n.id === id)?.id || (first === 'settings' ? 'settings' : 'home');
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

  const NAV = navGroups();
  const ALL_NAV = NAV.flat();
  const TABBAR = tabbarIds();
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

  const createBtn = isFamily()
    ? h('a.btn.primary', { href: '#/messages', title: '给园所发消息' }, icon('send', 18), h('span.label', '联系园所'))
    : h('button.btn.primary', { type: 'button', title: '记录或新增 (N)', onClick: (e) => openCreateMenu(e.currentTarget) }, icon('plus', 18), h('span.label', '记录或新增'));

  const railToggle = h('button.icon-btn.rail-toggle', {
    type: 'button',
    onClick: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'),
  });

  const schoolName = h('span.brand-name.truncate');
  const schoolSub = h('span.brand-sub.truncate');

  const rail = h(
    'aside.rail',
    h(
      'div.rail-brand',
      h('img.brand-mark', { src: './icons/icon-192.png', alt: '' }),
      h('div.brand-text', schoolName, schoolSub),
    ),
    h('div.rail-create', createBtn),
    nav,
    h(
      'div.rail-foot',
      h(
        'a.icon-btn',
        { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'GitHub 开源代码（在新标签页打开）', title: 'GitHub 开源代码' },
        icon('github', 18),
      ),
      h('span.powered.grow', '技术支持 ', h('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener noreferrer' }, 'Puter')),
      railToggle,
    ),
  );

  // ---- Top bar ------------------------------------------------------------

  const syncEl = h('span.sync-status', { role: 'status', 'aria-live': 'polite' });
  const accountBtn = h('button.account-btn', { type: 'button', 'aria-label': '账号与外观', title: '账号' });

  const topbar = h(
    'header.topbar',
    h('a.mobile-brand', { href: '#/', 'aria-label': '首页' }, h('img', { src: './icons/icon-192.png', alt: '' }), h('span.truncate.mobile-school')),
    h(
      'button.search-trigger',
      { type: 'button', onClick: () => openSearch(), 'aria-label': '搜索', 'aria-keyshortcuts': '/' },
      icon('search', 17),
      h('span.label', isFamily() ? '搜索' : '搜索幼儿、家长、教职工...'),
      h('span.kbd', '/'),
    ),
    h('div.spacer'),
    syncEl,
    isFamily() ? null : h('button.icon-btn.show-mobile', { type: 'button', 'aria-label': '记录或新增', onClick: (e) => openCreateMenu(e.currentTarget) }, icon('plus', 20)),
    h(
      'button.icon-btn.desktop-only',
      { type: 'button', 'aria-label': '键盘快捷键', title: '键盘快捷键 (?)', onClick: () => showShortcuts() },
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
        h(
          'span.grow',
          h('span.long', app.demoRole === 'family' ? '您正在预览示例园所的家长端，所有更改仅保留在当前标签页。' : '您正在体验示例园所，所有更改仅保留在当前标签页，离开后不会保存。'),
          h('span.short', app.demoRole === 'family' ? '家长端预览 · 不保存更改' : '示例园所 · 不保存更改'),
        ),
        h(
          'a.btn.sm.ghost.hide-mobile',
          { href: app.demoRole === 'family' ? '?demo=1' : '?demo=family' },
          app.demoRole === 'family' ? '切换至园长视角' : '预览家长端',
        ),
        h('button.btn.sm.primary', { type: 'button', onClick: () => onSignIn?.() }, h('span.long', '登录并创建自己的园所'), h('span.short', '登录')),
      )
    : null;

  // ---- Mobile tab bar -------------------------------------------------------

  const tabbar = h(
    'nav.tabbar',
    { 'aria-label': '底部导航' },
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
    h('a.skip-link', { href: '#main', onClick: (e) => (e.preventDefault(), main.focus()) }, '跳转到主要内容'),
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
    const name = s.school.name || app.team?.school || '幼托管理';
    schoolName.textContent = name;
    schoolSub.textContent = roleLabel();
    const mb = topbar.querySelector('.mobile-school');
    if (mb) mb.textContent = name;
  }

  function updateBadges() {
    const who = { role: isFamily() ? 'family' : 'staff', uuid: app.user?.uuid || 'family' };
    const threads = isFamily() ? store.all('threads').filter((t) => (app.me.studentIds || []).includes(t.id)) : store.all('threads');
    const unread = unreadCount(threads, who);
    setBadge('messages', unread, `${unread} 条未读`, true);
    if (isManager() || isFamily()) {
      const ids = new Set(myStudents().map((s) => s.id));
      const accounts = allAccounts(store.all('invoices'), store.all('payments'), app.today());
      let overdue = 0;
      for (const [sid, acc] of accounts) if (ids.has(sid) && acc.overdue > 0) overdue++;
      setBadge('billing', overdue, isFamily() ? '有逾期账单' : `${overdue} 笔逾期`, true);
    }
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

  function updateSync() {
    const st = store.state;
    const pending = store.pendingCount();
    let cls = '';
    let ic = 'cloud-check';
    let text = '已保存';
    if (app.demo) {
      cls = 'demo';
      ic = 'eye';
      text = '演示模式';
    } else if (!st.online) {
      cls = 'offline';
      ic = 'cloud-off';
      text = pending ? `离线 · ${pending} 项未保存` : '已离线';
    } else if (pending || st.syncing) {
      ic = 'refresh';
      text = pending ? '正在保存' : '正在同步';
    }
    syncEl.className = `sync-status ${cls}`;
    syncEl.replaceChildren(icon(ic, 15), h('span.label', text));
    syncEl.title = st.error && !st.online ? `更改已保存在本设备，网络恢复后将自动同步。（${st.error}）` : text;
  }

  function updateAccount() {
    const name = app.demo ? myName() : app.user?.username || '访客';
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
    if (changed.has('sync')) updateSync();
    if (changed.has('rejected')) toast(store.state.error || '更改未能保存。', { type: 'error', duration: 8000 });
    if (changed.has('threads') || changed.has('invoices') || changed.has('payments') || changed.has('students')) updateBadges();
    else if (changed.size && !changed.has('sync')) updateSync();
  });
  // Re-derive date-based badges when the day rolls over.
  setInterval(updateBadges, 5 * 60 * 1000);

  installShortcuts({ toggleRail: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'), createBtn, allNav: ALL_NAV });

  return { root, main, updateAccount };
}

// ---- Menus ----------------------------------------------------------------

export function openCreateMenu(anchor) {
  const items = createActions().map((a) => (a.separator ? a : { label: a.label, icon: a.icon, run: a.run, hint: a.hint }));
  openMenu(anchor, items, { label: '记录或新增' });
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
        link('键盘快捷键', 'keyboard', { onClick: () => (close(), showShortcuts()) }),
        link('GitHub 开源代码', 'github', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', onClick: () => close() }),
      ];
      let footer = null;
      if (app.demo) footer = link('登录', 'log-in', { onClick: () => (close(), onSignIn?.()) });
      else if (canSignOut())
        footer = link('退出登录', 'log-out', {
          onClick: async () => {
            close();
            if (app.store.pendingCount()) {
              const ok = await confirmDialog({
                title: '存在未保存的更改，确定退出？',
                message: '部分更改尚未同步至云端，立即退出将会丢失这些更改。',
                confirmLabel: '仍要退出',
                danger: true,
              });
              if (!ok) return;
            }
            await signOut(app.user?.uuid);
            location.hash = '';
            location.reload();
          },
        });
      return h(
        'div.account-pop',
        h(
          'div.row',
          { style: { padding: '10px 10px 12px' } },
          avatar(app.demo ? myName() : app.user?.username || '访客', { color: '#55606e', img: app.avatarUrl, size: 'lg' }),
          h(
            'div.grow',
            h('div', { style: { fontWeight: '700' } }, app.demo ? (app.demoRole === 'family' ? '家长端预览' : '演示模式') : app.user?.username || ''),
            h('div.subtle', { style: { fontSize: '12px' } }, app.demo ? '不保存任何更改' : `${roleLabel()} · 已登录`),
          ),
        ),
        h('div.menu-sep'),
        h(
          'div',
          { style: { padding: '6px 10px 10px' } },
          h('div.menu-label#theme-label', { style: { padding: '0 0 8px' } }, '外观主题'),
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
        schoolSwitcher(close),
        h('div.menu-sep'),
        h('nav', { 'aria-label': '账号菜单' }, items),
        footer ? [h('div.menu-sep'), footer] : null,
      );
    },
    { align: 'end', label: '账号与外观', role: 'dialog' },
  );
}

function roleLabel() {
  const r = role();
  if (app.demo) return app.demoRole === 'family' ? '家长端预览' : '示例园所';
  if (r === 'parent') {
    const g = app.store.get('guardians', app.me.guardianId);
    return g ? `家长 · ${personName(g)}` : '家长';
  }
  return r === 'owner' ? '园长' : r === 'admin' ? '管理员' : '教职工';
}

/** Lists the person's own school and those they joined, when there is a choice. */
function schoolSwitcher(close) {
  const ws = app.workspaces;
  if (app.demo || !ws || !ws.joined?.length) return null;
  const current = app.team && app.team.role !== 'owner' ? app.team.url : 'own';
  const label = (r) => (r === 'parent' ? '家长' : r === 'admin' ? '管理员' : '教职工');
  const options = [{ id: 'own', label: '我的园所', sub: app.team?.role === 'owner' || current === 'own' ? app.store.state.settings.school.name || '' : '' }, ...ws.joined.map((j) => ({ id: j.url, label: j.school || '园所', sub: label(j.role) }))];
  return [
    h('div.menu-sep'),
    h('div.menu-label', '园所'),
    h(
      'div',
      { role: 'group', 'aria-label': '切换园所' },
      options.map((o) =>
        h(
          'button.menu-item',
          {
            type: 'button',
            'aria-current': o.id === current ? 'true' : null,
            onClick: () => {
              close();
              if (o.id !== current) switchWorkspace(o.id);
            },
          },
          icon(o.id === 'own' ? 'home' : 'school', 16),
          h('span.grow', o.label, o.sub ? h('span.menu-desc', o.sub) : null),
          o.id === current ? icon('check', 16) : null,
        ),
      ),
    ),
  ];
}

function openMoreSheet() {
  const tabs = tabbarIds();
  const more = [...allNav().filter((n) => !tabs.includes(n.id)), ...(isFamily() ? [] : [{ id: 'kiosk', label: '签到终端', icon: 'tablet', href: '#/kiosk' }])];
  openDialog({
    title: '更多',
    body: ({ close }) =>
      h(
        'nav',
        { 'aria-label': '更多栏目' },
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
              h('span.title.grow', 'GitHub 开源代码'),
              icon('external', 16),
            ),
          ),
        ),
      ),
  });
}

// ---- Keyboard shortcuts ---------------------------------------------------

export function shortcuts() {
  return [
    { keys: ['/'], label: '搜索' },
    ...(isFamily() ? [] : [{ keys: ['N'], label: '记录照护活动或新增条目' }]),
    { keys: ['?'], label: '显示键盘快捷键' },
    { keys: ['['], label: '收起或展开侧边导航栏' },
    ...allNav().map((n) => ({ keys: ['G', n.key.toUpperCase()], label: `前往${n.label}` })),
    { keys: ['G', ','], label: '前往设置' },
    { keys: ['Esc'], label: '关闭弹窗或菜单' },
  ];
}

export function showShortcuts() {
  openDialog({
    title: '键盘快捷键',
    body: h(
      'dl.kv',
      { style: { gridTemplateColumns: 'max-content 1fr', alignItems: 'center' } },
      shortcuts().map((s) => [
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

function installShortcuts({ toggleRail, createBtn, allNav: ALL_NAV }) {
  let gPending = false;
  let gTimer;
  document.addEventListener('keydown', (e) => {
    if (app.kioskLock) return;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSearch();
      }
      return;
    }
    if (isTypingTarget(e.target) || document.querySelector('dialog[open]')) return;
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
    } else if ((e.key === 'n' || e.key === 'N') && !isFamily()) {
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
