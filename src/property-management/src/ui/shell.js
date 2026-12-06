/**
 * Application chrome: navigation rail with collapsible sections, top bar,
 * mobile tab bar, account menu, create menu, sync indicator, keyboard
 * shortcuts.
 */
import { h, isTypingTarget } from './dom.js';
import { icon } from './icons.js';
import { openMenu, openPopover } from './menu.js';
import { openDialog } from './dialog.js';
import { initToasts } from './toast.js';
import { navigate, onRoute, currentRoute } from './router.js';
import { segmented, avatar } from './components.js';
import { getThemeMode, setThemeMode } from './theme.js';
import { app, derived } from '../app.js';
import { openSearch } from './search.js';
import { createActions } from '../views/create.js';
import { canSignOut, signOut, clearProfilePicture } from '../platform.js';
import { clearAllCaches } from '../core/cache.js';
import { navCounts } from '../core/counts.js';

const REPO_URL = 'https://github.com/heyputer/everything';
const RAIL_KEY = 'propertymgmt.rail';
const GROUPS_KEY = 'propertymgmt.navGroups';

/**
 * Navigation. Top-level entries are links or sections of links. `key` is
 * the second key of a "G then key" shortcut. `badge` names a count from
 * core/counts.js.
 */
export const NAV = [
  { id: 'home', label: '仪表盘', icon: 'dashboard', href: '#/', key: 'h' },
  {
    group: 'rentals',
    label: '租赁管理',
    icon: 'building',
    items: [
      { id: 'properties', label: '房产项目', href: '#/properties', key: 'p' },
      { id: 'leases', label: '租金台账', href: '#/leases', key: 'r' },
      { id: 'tenants', label: '租户档案', href: '#/tenants', key: 't' },
      { id: 'owners', label: '房产业主', href: '#/owners', key: 'o' },
      { id: 'balances', label: '未结欠款', href: '#/balances', key: 'd', badge: 'balances', alert: true },
    ],
  },
  {
    group: 'leasing',
    label: '招租与续约',
    icon: 'key',
    items: [
      { id: 'listings', label: '招租房源', href: '#/listings', key: 'l' },
      { id: 'applicants', label: '租房申请人', href: '#/applicants', key: 'a', badge: 'applicants' },
      { id: 'renewals', label: '租约续签', href: '#/renewals', key: 'n', badge: 'renewals' },
    ],
  },
  {
    group: 'accounting',
    label: '财务管理',
    icon: 'landmark',
    items: [
      { id: 'financials', label: '财务概览', href: '#/financials', key: 'f' },
      { id: 'ledger', label: '总分类账', href: '#/ledger', key: 'g' },
      { id: 'banking', label: '银行账户', href: '#/banking', key: 'k' },
      { id: 'bills', label: '应付账单', href: '#/bills', key: 'b', badge: 'bills', alert: true },
      { id: 'accounts', label: '会计科目表', href: '#/accounts', key: 'y' },
      { id: 'budgets', label: '财务预算', href: '#/budgets', key: 'u' },
    ],
  },
  {
    group: 'maintenance',
    label: '维修保养',
    icon: 'wrench',
    items: [
      { id: 'work-orders', label: '报修工单', href: '#/work-orders', key: 'w', badge: 'workOrders' },
      { id: 'vendors', label: '供应商', href: '#/vendors', key: 'v' },
      { id: 'inspections', label: '房屋巡检', href: '#/inspections', key: 'i' },
    ],
  },
  { id: 'tasks', label: '任务待办', icon: 'list-checks', href: '#/tasks', key: 's', badge: 'tasks' },
  { id: 'communication', label: '消息沟通', icon: 'megaphone', href: '#/communication', key: 'm' },
  { id: 'calendar', label: '日程日历', icon: 'calendar-days', href: '#/calendar', key: 'c' },
  { id: 'reports', label: '统计报表', icon: 'chart', href: '#/reports', key: 'e' },
];

/** Every link, flattened, with its section. */
export const ALL_NAV = NAV.flatMap((n) => (n.items ? n.items.map((i) => ({ ...i, group: n.group, icon: i.icon || n.icon })) : [n]));

const TABBAR = ['home', 'leases', 'work-orders', 'tasks'];
const TAB_ICONS = { home: 'dashboard', leases: 'file-signature', 'work-orders': 'wrench', tasks: 'list-checks' };

// Routes whose first path segment differs from the nav item they belong to.
const ALIASES = { units: 'properties', transactions: 'ledger', join: 'home' };

/** Which nav item a route belongs to. */
export function sectionFor(route) {
  const first = route.path.split('/')[1] || 'home';
  const id = ALIASES[first] || first;
  return ALL_NAV.find((n) => n.id === id)?.id || (first === 'settings' ? 'settings' : 'home');
}

function loadOpenGroups() {
  try {
    const v = JSON.parse(localStorage.getItem(GROUPS_KEY) || 'null');
    if (Array.isArray(v)) return new Set(v);
  } catch {}
  return new Set(['rentals']);
}

// A field flagged as invalid stops being flagged once it is edited, in
// every form at once (each one only sets the flag on a failed save).
let clearsInvalid = false;
function clearInvalidOnEdit() {
  if (clearsInvalid) return;
  clearsInvalid = true;
  const clear = (e) => e.target?.getAttribute?.('aria-invalid') === 'true' && e.target.removeAttribute('aria-invalid');
  document.addEventListener('input', clear, true);
  document.addEventListener('change', clear, true);
}

export function buildShell({ onSignIn } = {}) {
  clearInvalidOnEdit();
  initToasts();
  const store = app.store;
  let railMode = 'expanded';
  try {
    railMode = localStorage.getItem(RAIL_KEY) === 'collapsed' ? 'collapsed' : 'expanded';
  } catch {}
  const openGroups = loadOpenGroups();

  const main = h('main.content#main', { tabindex: '-1' });
  const navLinks = new Map(); // item id -> link
  const tabLinks = new Map();
  const groupBtns = new Map(); // group -> { btn, sub, dot }
  const badges = new Map(); // badge key -> [{ badge, link, base }]

  function badgeEl(item) {
    if (!item.badge) return null;
    const b = h('span.nav-badge', { hidden: true });
    if (!badges.has(item.badge)) badges.set(item.badge, []);
    badges.get(item.badge).push({ badge: b, item });
    return b;
  }

  function link(item, { sub = false } = {}) {
    const a = h(
      `a.nav-link${sub ? '.sub' : ''}`,
      { href: item.href, 'data-nav': item.id, title: sub ? null : item.label },
      sub ? null : icon(item.icon, 19),
      h('span.label', item.label),
      badgeEl(item),
      sub ? null : item.badge ? h('span.nav-dot', { hidden: true, 'aria-hidden': 'true' }) : null,
    );
    navLinks.set(item.id, a);
    return a;
  }

  function section(entry) {
    const subId = `nav-${entry.group}`;
    const dot = h('span.nav-dot', { hidden: true, 'aria-hidden': 'true' });
    const btn = h(
      'button.nav-link.nav-group-btn',
      {
        type: 'button',
        'aria-controls': subId,
        title: entry.label,
        onClick: (e) => {
          if (root.dataset.rail === 'collapsed' || matchMedia('(max-width: 1023px)').matches) {
            openFlyout(e.currentTarget, entry);
          } else toggleGroup(entry.group);
        },
      },
      icon(entry.icon, 19),
      h('span.label', entry.label),
      icon('chevron-down', 16, 'chev'),
      dot,
    );
    const sub = h('div.nav-sub', { id: subId, role: 'group', 'aria-label': entry.label }, entry.items.map((i) => link(i, { sub: true })));
    groupBtns.set(entry.group, { btn, sub, dot, entry });
    return h('div.nav-section', btn, sub);
  }

  function toggleGroup(group, force) {
    const open = force ?? !openGroups.has(group);
    if (open) openGroups.add(group);
    else openGroups.delete(group);
    paintGroups();
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify([...openGroups]));
    } catch {}
  }

  function paintGroups() {
    for (const [group, g] of groupBtns) {
      const open = openGroups.has(group);
      g.btn.setAttribute('aria-expanded', String(open));
      g.sub.hidden = !open;
    }
  }

  function openFlyout(anchor, entry) {
    const section = sectionFor(currentRoute());
    openMenu(
      anchor,
      [{ heading: entry.label }, ...entry.items.map((i) => ({ label: i.label, href: i.href, checked: i.id === section ? true : undefined, hint: countText(i) }))],
      { label: entry.label, side: 'right' },
    );
  }

  const nav = h(
    'nav.rail-nav',
    { 'aria-label': '主导航' },
    NAV.map((entry) => (entry.items ? section(entry) : link(entry))),
  );

  const createBtn = h(
    'button.btn.primary.create-btn',
    { type: 'button', title: '新建 (N)', onClick: (e) => openCreateMenu(e.currentTarget) },
    icon('plus', 18),
    h('span.label', '新建'),
  );

  const railToggle = h('button.icon-btn.rail-toggle', {
    type: 'button',
    onClick: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'),
  });

  const companyName = h('span.brand-name.truncate');
  const companySub = h('span.brand-sub.truncate');

  const rail = h(
    'aside.rail',
    h('a.rail-brand', { href: '#/', 'aria-label': '仪表盘' }, h('img.brand-mark', { src: './icons/icon-192.png', alt: '' }), h('div.brand-text', companyName, companySub)),
    h('div.rail-create', createBtn),
    nav,
    h(
      'div.rail-foot',
      h('a.nav-link.foot-link', { href: '#/settings', 'data-nav': 'settings', title: '设置' }, icon('settings', 19), h('span.label', '设置')),
      h(
        'div.rail-foot-row',
        h(
          'a.icon-btn',
          { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'GitHub 开源代码（在新标签页打开）', title: 'GitHub 开源代码' },
          icon('github', 18),
        ),
        h('span.powered.grow', '技术支持：', h('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener noreferrer' }, 'Puter')),
        railToggle,
      ),
    ),
  );
  navLinks.set('settings', rail.querySelector('.foot-link'));

  // ---- Top bar ------------------------------------------------------------

  const syncEl = h('span.sync-status', { role: 'status', 'aria-live': 'polite' });
  const accountBtn = h('button.account-btn', { type: 'button', 'aria-label': '账户与外观设置', title: '账户' });

  const topbar = h(
    'header.topbar',
    h('a.mobile-brand', { href: '#/', 'aria-label': '仪表盘' }, h('img', { src: './icons/icon-192.png', alt: '' }), h('span.truncate.mobile-company')),
    h(
      'button.search-trigger',
      { type: 'button', onClick: () => openSearch(), 'aria-label': '搜索', 'aria-keyshortcuts': '/' },
      icon('search', 17),
      h('span.label', '搜索房产、租户、租约...'),
      h('span.kbd', '/'),
    ),
    h('div.spacer'),
    syncEl,
    h('button.icon-btn.show-mobile', { type: 'button', 'aria-label': '新建', onClick: (e) => openCreateMenu(e.currentTarget) }, icon('plus', 20)),
    h(
      'a.icon-btn.desktop-only',
      { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'GitHub 开源代码（在新标签页打开）', title: 'GitHub 开源代码' },
      icon('github'),
    ),
    h(
      'button.icon-btn.desktop-only',
      { type: 'button', 'aria-label': '键盘快捷键', title: '键盘快捷键 (?)', onClick: () => showShortcuts() },
      icon('keyboard'),
    ),
    accountBtn,
  );

  accountBtn.addEventListener('click', () => openAccountMenu(accountBtn, onSignIn));

  // ---- Demo banner ----------------------------------------------------------

  const banner = app.demo
    ? h(
        'section.demo-banner',
        { 'aria-label': '演示模式' },
        icon('info', 16),
        h('span.grow', h('span.long', '您正在浏览示例物业组合。所做更改仅保留在当前标签页中，离开后不会保存。'), h('span.short', '示例数据模式，更改不会保存。')),
        h('button.btn.sm.primary', { type: 'button', onClick: () => onSignIn?.() }, h('span.long', '登录并开始使用'), h('span.short', '登录')),
      )
    : null;

  // ---- Mobile tab bar -------------------------------------------------------

  const tabbar = h(
    'nav.tabbar',
    { 'aria-label': '主导航' },
    TABBAR.map((id) => {
      const item = ALL_NAV.find((n) => n.id === id);
      const a = h('a', { href: item.href }, icon(TAB_ICONS[id] || item.icon, 22), h('span', id === 'home' ? '首页' : item.label));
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
  paintGroups();

  // ---- Live bits --------------------------------------------------------------

  function updateActive(route) {
    const section = sectionFor(route);
    const item = ALL_NAV.find((n) => n.id === section);
    for (const [id, a] of [...navLinks, ...tabLinks]) {
      if (id === section) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    for (const [group, g] of groupBtns) g.btn.classList.toggle('has-current', item?.group === group);
    // Reveal the section that holds the current page.
    if (item?.group && !openGroups.has(item.group)) toggleGroup(item.group, true);
  }

  function updateBrand() {
    const s = store.state.settings;
    companyName.textContent = s.company.name || '物业房产管理';
    companySub.textContent = app.demo ? '示例物业组合' : app.team && app.team.role !== 'owner' ? `团队成员${app.user ? ' · ' + app.user.username : ''}` : app.user?.username || '';
    const mb = topbar.querySelector('.mobile-company');
    if (mb) mb.textContent = s.company.name || '物业房产管理';
  }

  let counts = {};
  function countText(item) {
    const n = item.badge ? counts[item.badge]?.n : 0;
    return n ? String(n > 99 ? '99+' : n) : null;
  }

  function updateBadges() {
    counts = derived('navCounts', ['leases', 'transactions', 'applicants', 'workOrders', 'tasks', 'settings'], () => navCounts(store, app.today(), app.ledger()), { daily: true });
    for (const [key, list] of badges) {
      const c = counts[key] || { n: 0, label: '' };
      for (const { badge, item } of list) {
        badge.hidden = !c.n;
        badge.textContent = c.n > 99 ? '99+' : String(c.n);
        badge.title = c.label;
        badge.classList.toggle('alert', !!item.alert);
        const a = navLinks.get(item.id);
        a?.setAttribute('aria-label', c.n ? `${item.label}, ${c.label}` : item.label);
        a?.parentElement && a.querySelector('.nav-dot') && (a.querySelector('.nav-dot').hidden = !c.n);
      }
    }
    for (const g of groupBtns.values()) g.dot.hidden = !g.entry.items.some((i) => i.alert && counts[i.badge]?.n);
    for (const id of ['tasks']) {
      const a = navLinks.get(id);
      const dot = a?.querySelector('.nav-dot');
      if (dot) dot.hidden = !counts.tasks?.n;
    }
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
      text = pending ? `离线（${pending} 项未同步）` : '离线';
    } else if (pending || st.syncing) {
      ic = 'refresh';
      text = pending ? '保存中' : '同步中';
    }
    syncEl.className = `sync-status ${cls}`;
    syncEl.replaceChildren(icon(ic, 15), h('span.label', text));
    syncEl.title = st.error && !st.online ? `更改已保存在本地设备，恢复网络连接后将自动同步。（${st.error}）` : text;
  }

  function updateAccount() {
    const name = app.user?.username || '访客';
    accountBtn.replaceChildren(avatar(name, { color: '#4c5a63', img: app.avatarUrl }));
  }

  onRoute(updateActive);
  updateActive(currentRoute());
  updateBrand();
  updateBadges();
  updateSync();
  updateAccount();
  const watched = new Set(['leases', 'transactions', 'applicants', 'workOrders', 'tasks', 'settings']);
  store.subscribe((changed) => {
    if (changed.has('settings')) updateBrand();
    if (changed.has('sync')) updateSync();
    if ([...changed].some((c) => watched.has(c))) updateBadges();
    if (changed.size && !changed.has('sync')) updateSync();
  });
  // Re-derive date-based badges when the day rolls over.
  setInterval(updateBadges, 5 * 60 * 1000);

  installShortcuts({ toggleRail: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'), createBtn });

  return { root, main, updateAccount };
}

// ---- Menus ----------------------------------------------------------------

export function openCreateMenu(anchor) {
  const groups = createActions();
  const items = [];
  for (const g of groups) {
    items.push({ heading: g.heading });
    for (const a of g.items) items.push({ label: a.label, icon: a.icon, run: a.run });
  }
  openMenu(anchor, items, { label: '快捷新建' });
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
              const { confirmDialog } = await import('./dialog.js');
              const ok = await confirmDialog({
                title: '有未同步的更改，确定要退出登录吗？',
                message: '部分更改尚未同步到云端，现在退出登录将会丢失这些更改。',
                confirmLabel: '仍然退出',
                danger: true,
              });
              if (!ok) return;
            }
            signOut();
            // Nothing of this account stays on the device: the offline copy
            // (records and unsent changes) and the cached profile picture.
            app.store.detachCache();
            await clearAllCaches().catch(() => {});
            clearProfilePicture();
            location.hash = '';
            location.reload();
          },
        });
      return h(
        'div.account-pop',
        h(
          'div.row',
          { style: { padding: '10px 10px 12px' } },
          avatar(app.user?.username || '访客', { color: '#4c5a63', img: app.avatarUrl, size: 'lg' }),
          h(
            'div.grow',
            h('div', { style: { fontWeight: '700' } }, app.demo ? '演示模式' : app.user?.username || ''),
            h('div.subtle', { style: { fontSize: '12px' } }, app.demo ? '更改不会保存' : '已登录'),
          ),
        ),
        h('div.menu-sep'),
        h(
          'div',
          { style: { padding: '6px 10px 10px' } },
          h('div.menu-label', { style: { padding: '0 0 8px' } }, '外观主题'),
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
        companySwitcher(close),
        h('div.menu-sep'),
        h('nav', { 'aria-label': '账户' }, items),
        footer ? [h('div.menu-sep'), footer] : null,
      );
    },
    { align: 'end', label: '账户与外观设置', role: 'dialog' },
  );
}

/** Lists the person's own company and those they joined, when there is a choice. */
function companySwitcher(close) {
  const ws = app.workspaces;
  if (app.demo || !ws || !ws.joined?.length) return null;
  const current = app.team && app.team.role !== 'owner' ? app.team.url : 'own';
  const options = [{ id: 'own', label: '我的公司', sub: app.team?.role === 'owner' || current === 'own' ? app.store.state.settings.company.name || '' : '' }, ...ws.joined.map((j) => ({ id: j.url, label: j.business || '团队公司', sub: j.role === 'admin' ? '管理员' : '团队成员' }))];
  return [
    h('div.menu-sep'),
    h('div.menu-label', '公司切换'),
    h(
      'div',
      { role: 'group', 'aria-label': '切换公司' },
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
  openDialog({
    title: '全部功能',
    sheet: true,
    body: ({ close }) =>
      h(
        'nav.more-sheet',
        { 'aria-label': '所有模块' },
        NAV.filter((n) => !n.items && !TABBAR.includes(n.id)).length
          ? h(
              'ul.list',
              NAV.filter((n) => !n.items && !TABBAR.includes(n.id)).map((n) => h('li', h('a.list-item', { href: n.href, onClick: () => close() }, icon(n.icon, 20), h('span.title', n.label)))),
            )
          : null,
        NAV.filter((n) => n.items).map((g) =>
          h(
            'section',
            { 'aria-label': g.label },
            h('h3.more-heading', icon(g.icon, 16), g.label),
            h(
              'ul.list',
              g.items.map((i) => h('li', h('a.list-item', { href: i.href, onClick: () => close() }, h('span.title.grow', i.label), icon('chevron-right', 16)))),
            ),
          ),
        ),
        h(
          'ul.list',
          h('li', h('a.list-item', { href: '#/settings', onClick: () => close() }, icon('settings', 20), h('span.title', '设置'))),
          h(
            'li',
            h('a.list-item', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, icon('github', 20), h('span.title.grow', 'GitHub 开源代码'), icon('external', 16)),
          ),
        ),
      ),
  });
}

// ---- Keyboard shortcuts ---------------------------------------------------

export const SHORTCUTS = [
  { keys: ['/'], label: '全局搜索' },
  { keys: ['N'], label: '快捷新建' },
  { keys: ['?'], label: '显示键盘快捷键' },
  { keys: ['['], label: '收起或展开导航栏' },
  ...ALL_NAV.map((n) => ({ keys: ['G', n.key.toUpperCase()], label: `前往 ${n.label}` })),
  { keys: ['G', ','], label: '前往系统设置' },
  { keys: ['Esc'], label: '关闭弹窗或菜单' },
];

export function showShortcuts() {
  openDialog({
    title: '键盘快捷键',
    body: h(
      'dl.kv.shortcuts',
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
      // Not over another dialog: picking a result would leave it open on
      // top of the new page.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        openSearch();
      }
      return;
    }
    if (isTypingTarget(e.target) || document.querySelector('dialog[open]') || e.target?.closest?.('.popover')) return;
    if (gPending) {
      gPending = false;
      clearTimeout(gTimer);
      const k = e.key.toLowerCase();
      if (k === ',') return navigate('/settings');
      const item = ALL_NAV.find((n) => n.key === k);
      if (item) {
        e.preventDefault();
        navigate(item.href.slice(1) || '/');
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
