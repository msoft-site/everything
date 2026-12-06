/**
 * Application chrome: navigation sidebar with collapsible groups, top bar
 * (search, alerts, quick add, account), phone tab bar, keyboard shortcuts.
 */
import { h, isTypingTarget } from './dom.js';
import { icon } from './icons.js';
import { openMenu, openPopover } from './menu.js';
import { openDialog, confirmDialog } from './dialog.js';
import { switchWorkspace } from '../team.js';
import { navigate, onRoute, currentRoute } from './router.js';
import { segmented, avatar } from './components.js';
import { getThemeMode, setThemeMode } from './theme.js';
import { app, canEdit, role, reloadApp } from '../app.js';
import { openSearch } from './search.js';
import { createActions } from '../views/create.js';
import { canSignOut, signOut, clearProfilePicture } from '../platform.js';
import { clearUserCaches } from '../core/cache.js';
import { computeAlerts } from '../views/alerts.js';

export const REPO_URL = 'https://github.com/heyputer/everything';
const RAIL_KEY = 'fleet.rail';
const OPEN_KEY = 'fleet.navOpen';

/**
 * Navigation. Items with children are groups that expand in place; `match`
 * lists the route sections (first path segment) that belong to an item.
 */
export const NAV = [
  { id: 'dashboard', label: '仪表盘', icon: 'dashboard', href: '#/', key: 'd', match: [''] },
  {
    id: 'vehicles-group',
    label: '车辆资产',
    icon: 'truck',
    key: 'v',
    children: [
      { id: 'vehicles', label: '车辆列表', href: '#/vehicles', match: ['vehicles'] },
      { id: 'assignments', label: '车辆分配', href: '#/assignments', match: ['assignments'] },
      { id: 'meters', label: '里程记录', href: '#/meters', match: ['meters'] },
      { id: 'expenses', label: '费用记录', href: '#/expenses', match: ['expenses'] },
    ],
  },
  {
    id: 'inspections-group',
    label: '车辆巡检',
    icon: 'clipboard-check',
    key: 'i',
    children: [
      { id: 'inspections', label: '巡检记录', href: '#/inspections', match: ['inspections'] },
      { id: 'failures', label: '不合格项', href: '#/failures', match: ['failures'] },
      { id: 'inspection-forms', label: '点检表单', href: '#/inspection-forms', match: ['inspection-forms'] },
    ],
  },
  { id: 'issues', label: '故障问题', icon: 'warning', href: '#/issues', key: 'u', badge: 'issues', match: ['issues'] },
  {
    id: 'reminders-group',
    label: '到期提醒',
    icon: 'bell',
    key: 'r',
    badge: 'reminders',
    children: [
      { id: 'reminders', label: '维保提醒', href: '#/reminders', match: ['reminders'] },
      { id: 'renewals', label: '车辆证件续期', href: '#/renewals', match: ['renewals'] },
      { id: 'contact-renewals', label: '人员证件续期', href: '#/contact-renewals', match: ['contact-renewals'] },
    ],
  },
  {
    id: 'service-group',
    label: '维修保养',
    icon: 'wrench',
    key: 's',
    children: [
      { id: 'service', label: '维保记录', href: '#/service', match: ['service'] },
      { id: 'work-orders', label: '维修工单', href: '#/work-orders', match: ['work-orders'] },
      { id: 'service-tasks', label: '维保项目', href: '#/service-tasks', match: ['service-tasks'] },
      { id: 'service-programs', label: '维保方案', href: '#/service-programs', match: ['service-programs'] },
    ],
  },
  { id: 'contacts', label: '联系人', icon: 'users', href: '#/contacts', key: 'c', match: ['contacts'] },
  { id: 'vendors', label: '供应商', icon: 'store', href: '#/vendors', key: 'e', match: ['vendors'] },
  {
    id: 'parts-group',
    label: '配件与库存',
    icon: 'package',
    key: 'p',
    children: [
      { id: 'parts', label: '配件列表', href: '#/parts', match: ['parts'] },
      { id: 'purchase-orders', label: '采购订单', href: '#/purchase-orders', match: ['purchase-orders'] },
    ],
  },
  { id: 'fuel', label: '油耗与能耗', icon: 'fuel', href: '#/fuel', key: 'f', match: ['fuel'] },
  { id: 'documents', label: '文档', icon: 'folder', href: '#/documents', key: 'o', match: ['documents'] },
  { id: 'reports', label: '报表', icon: 'chart', href: '#/reports', key: 't', match: ['reports'] },
];

const LEAVES = NAV.flatMap((n) => (n.children ? n.children.map((c) => ({ ...c, parent: n })) : [n]));
const TABBAR = [
  { id: 'dashboard', label: '首页', icon: 'dashboard', href: '#/' },
  { id: 'vehicles', label: '车辆资产', icon: 'truck', href: '#/vehicles' },
  { id: 'inspect', label: '点检', icon: 'clipboard-check', href: '#/inspections/start' },
  { id: 'issues', label: '故障', icon: 'warning', href: '#/issues' },
];

/** The nav leaf a route belongs to. */
export function leafFor(route) {
  const first = route.path.split('/')[1] || '';
  if (first === 'inspections' && route.path.startsWith('/inspections/start')) return LEAVES.find((l) => l.id === 'inspections');
  return LEAVES.find((l) => l.match.includes(first)) || null;
}

function loadOpen() {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN_KEY) || 'null');
    return new Set(Array.isArray(v) ? v : []);
  } catch {
    return new Set();
  }
}

export function buildShell({ onSignIn } = {}) {
  const store = app.store;
  let railMode = 'expanded';
  try {
    railMode = localStorage.getItem(RAIL_KEY) === 'collapsed' ? 'collapsed' : 'expanded';
  } catch {}
  const openGroups = loadOpen();

  const main = h('main.content#main', { tabindex: '-1' });
  const leafLinks = new Map(); // leaf id -> <a>
  const groupBtns = new Map(); // group id -> { btn, list }
  const badges = new Map();
  const tabLinks = new Map();

  function badgeNode(key) {
    if (!key) return [null, null];
    const badge = h('span.nav-badge', { hidden: true });
    const dot = h('span.nav-dot', { hidden: true, 'aria-hidden': 'true' });
    badges.set(key, { badge, dot });
    return [badge, dot];
  }

  const nav = h(
    'nav.rail-nav',
    { 'aria-label': '主导航' },
    h(
      'ul.nav-list',
      NAV.map((item) => {
        const [badge, dot] = badgeNode(item.badge);
        if (!item.children) {
          const a = h('a.nav-link', { href: item.href, title: item.label, 'data-nav': item.id }, icon(item.icon, 18), h('span.label', item.label), badge, dot);
          leafLinks.set(item.id, a);
          return h('li', a);
        }
        const listId = `nav-${item.id}`;
        const sub = h(
          'ul.nav-sub',
          { id: listId },
          item.children.map((c) => {
            const a = h('a.nav-sublink', { href: c.href, 'data-nav': c.id }, h('span.label', c.label));
            leafLinks.set(c.id, a);
            return h('li', a);
          }),
        );
        const btn = h(
          'button.nav-link.nav-group-btn',
          {
            type: 'button',
            title: item.label,
            'aria-expanded': 'false',
            'aria-controls': listId,
            onClick: (e) => {
              if (root.dataset.rail === 'collapsed' || matchMedia('(max-width: 1023px) and (min-width: 768px)').matches) {
                openMenu(e.currentTarget, [{ heading: item.label }, ...item.children.map((c) => ({ label: c.label, href: c.href }))], { label: item.label });
                return;
              }
              toggleGroup(item.id);
            },
          },
          icon(item.icon, 18),
          h('span.label', item.label),
          badge,
          dot,
          h('span.nav-caret', icon('chevron-down', 15)),
        );
        groupBtns.set(item.id, { btn, sub });
        return h('li.nav-group', btn, sub);
      }),
    ),
  );

  function toggleGroup(id, force) {
    const open = force ?? !openGroups.has(id);
    if (open) openGroups.add(id);
    else openGroups.delete(id);
    const g = groupBtns.get(id);
    g.btn.setAttribute('aria-expanded', String(open));
    g.sub.hidden = !open;
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...openGroups]));
    } catch {}
  }
  for (const id of groupBtns.keys()) toggleGroup(id, openGroups.has(id));

  const railToggle = h('button.icon-btn.rail-toggle', {
    type: 'button',
    onClick: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'),
  });

  const fleetName = h('span.brand-name.truncate');
  const fleetSub = h('span.brand-sub.truncate');

  const rail = h(
    'aside.rail',
    { 'aria-label': '侧边栏' },
    h('a.rail-brand', { href: '#/', 'aria-label': '仪表盘' }, h('img.brand-mark', { src: './icons/icon-192.png', alt: '' }), h('span.brand-text', fleetName, fleetSub)),
    nav,
    h(
      'div.rail-foot',
      h('a.nav-link.foot-link', { href: '#/settings', title: '设置', 'data-nav': 'settings' }, icon('settings', 18), h('span.label', '设置')),
      h(
        'div.rail-foot-row',
        h(
          'a.icon-btn.nav-icon-btn',
          { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'GitHub 源码（在新标签页中打开）', title: 'GitHub 源码' },
          icon('github', 17),
        ),
        h('span.powered.grow', '基于 ', h('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener noreferrer' }, 'Puter'), ' 构建'),
        railToggle,
      ),
    ),
  );
  leafLinks.set('settings', rail.querySelector('[data-nav="settings"]'));

  // ---- Top bar ------------------------------------------------------------

  const syncEl = h('span.sync-status', { role: 'status', 'aria-live': 'polite' });
  const accountBtn = h('button.account-btn', { type: 'button', 'aria-label': '账户与外观', title: '账户' });
  const alertCount = h('span.alert-count', { hidden: true });
  const alertBtn = h('button.icon-btn.alert-btn', { type: 'button', 'aria-label': '待办提醒', title: '待办提醒', onClick: (e) => openAlerts(e.currentTarget) }, icon('bell', 19), alertCount);
  const addBtn = h('button.btn.primary.add-btn', { type: 'button', title: '新增 (N)', 'aria-label': '新增', onClick: (e) => openCreateMenu(e.currentTarget) }, icon('plus', 18), h('span.label', '新增'));
  const pageTitle = h('span.mobile-title.truncate');

  const topbar = h(
    'header.topbar',
    h('a.mobile-brand', { href: '#/', 'aria-label': '仪表盘' }, h('img', { src: './icons/icon-192.png', alt: '' })),
    pageTitle,
    h(
      'button.search-trigger',
      { type: 'button', onClick: () => openSearch(), 'aria-label': '搜索', 'aria-keyshortcuts': '/' },
      icon('search', 17),
      h('span.label', '搜索车辆、故障、配件...'),
      h('span.kbd', '/'),
    ),
    h('div.spacer'),
    syncEl,
    h('button.icon-btn.desktop-only', { type: 'button', 'aria-label': '快捷键', title: '快捷键 (?)', onClick: () => showShortcuts() }, icon('keyboard', 19)),
    alertBtn,
    addBtn,
    accountBtn,
  );
  accountBtn.addEventListener('click', () => openAccountMenu(accountBtn, onSignIn));

  const banner = app.demo
    ? h(
        'section.demo-banner',
        { 'aria-label': '演示模式' },
        icon('info', 16),
        h('span.grow', h('span.long', '您正在浏览示例车队。所有更改仅保留在当前标签页，离开后不会保存。'), h('span.short', '示例车队，更改不会保存。')),
        h('button.btn.sm.primary', { type: 'button', onClick: () => onSignIn?.() }, h('span.long', '登录并创建您的车队'), h('span.short', '登录')),
      )
    : null;

  const tabbar = h(
    'nav.tabbar',
    { 'aria-label': '主导航' },
    TABBAR.map((t) => {
      const a = h('a', { href: t.href }, icon(t.icon, 22), h('span', t.label));
      tabLinks.set(t.id, a);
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
    railToggle.replaceChildren(icon(mode === 'expanded' ? 'panel-close' : 'panel-open', 17));
    railToggle.setAttribute('aria-label', mode === 'expanded' ? '收起侧边栏' : '展开侧边栏');
    railToggle.title = `${mode === 'expanded' ? '收起' : '展开'}侧边栏 ([)`;
    try {
      localStorage.setItem(RAIL_KEY, mode);
    } catch {}
  }
  setRail(railMode);

  // ---- Live bits --------------------------------------------------------------

  function updateActive(route) {
    const leaf = route.path.startsWith('/settings') ? { id: 'settings' } : leafFor(route);
    for (const [id, a] of leafLinks) {
      if (leaf && id === leaf.id) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    for (const [gid, g] of groupBtns) {
      const has = leaf?.parent?.id === gid;
      g.btn.classList.toggle('has-current', has);
      if (has && !openGroups.has(gid)) toggleGroup(gid, true);
    }
    const tabId = route.path.startsWith('/inspections/start') ? 'inspect' : leaf?.id === 'dashboard' ? 'dashboard' : leaf?.id;
    for (const [id, a] of tabLinks) {
      if (id === tabId) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    pageTitle.textContent = route.path.startsWith('/inspections/start') ? '点检' : leaf?.label || (route.path.startsWith('/settings') ? '设置' : '车队管理');
  }

  function updateBrand() {
    const s = store.state.settings;
    fleetName.textContent = s.company.name || '我的车队';
    const r = role();
    const roleMap = { admin: '管理员', member: '成员', driver: '驾驶员' };
    fleetSub.textContent = app.demo ? '示例车队' : r !== 'owner' ? `${roleMap[r] || r}${app.user ? ' · ' + app.user.username : ''}` : app.user?.username || '';
  }

  function setBadge(key, n, label, alert = false) {
    const b = badges.get(key);
    if (!b) return;
    b.badge.hidden = !n;
    b.dot.hidden = !n;
    b.badge.textContent = n > 99 ? '99+' : String(n);
    b.badge.title = label;
    b.badge.classList.toggle('alert', alert);
    const link = b.badge.closest('.nav-link');
    const base = link.querySelector('.label').textContent;
    link.setAttribute('aria-label', n ? `${base}, ${label}` : base);
  }

  function updateBadges() {
    const a = computeAlerts();
    setBadge('issues', a.openIssues, `${a.openIssues} 个未解决`, a.overdueIssues > 0);
    const rem = a.overdueReminders + a.overdueRenewals;
    setBadge('reminders', rem, `${rem} 项已逾期`, true);
    const n = a.items.length;
    alertCount.hidden = !n;
    alertCount.textContent = n > 99 ? '99+' : String(n);
    alertBtn.setAttribute('aria-label', n ? `待办提醒，${n} 项` : '待办提醒');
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
      text = '演示';
    } else if (!st.online) {
      cls = 'offline';
      ic = 'cloud-off';
      text = pending ? `离线，${pending} 项未保存` : '离线';
    } else if (st.error && !pending) {
      cls = 'offline';
      ic = 'alert';
      text = '未保存';
    } else if (pending || st.syncing) {
      ic = 'refresh';
      text = pending ? '正在保存' : '正在同步';
    }
    // It is a live region: rewriting the same status re-announces it.
    const shown = `${cls}|${ic}|${text}`;
    if (syncEl.dataset.shown !== shown) {
      syncEl.dataset.shown = shown;
      syncEl.className = `sync-status ${cls}`;
      syncEl.replaceChildren(icon(ic, 15), h('span.label', text));
    }
    syncEl.title = st.error ? (st.online ? st.error : `更改已保存在本地设备，恢复网络后将自动同步。（${st.error}）`) : text;
  }

  function updateAccount() {
    const name = app.user?.username || '访客';
    accountBtn.replaceChildren(avatar(name, { color: '#55606e', img: app.avatarUrl }));
  }

  let badgeTimer = null;
  const badgesSoon = () => {
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(updateBadges, 150);
  };
  onRoute(updateActive);
  updateActive(currentRoute());
  updateBrand();
  updateBadges();
  updateSync();
  updateAccount();
  store.subscribe((changed) => {
    if (changed.has('settings')) updateBrand();
    if (changed.has('sync')) updateSync();
    if ([...changed].some((c) => c !== 'sync')) {
      updateSync();
      badgesSoon();
    }
  });
  // Date-based alerts change as the day rolls over.
  setInterval(updateBadges, 5 * 60 * 1000);

  installShortcuts({ toggleRail: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'), addBtn });

  return { root, main, updateAccount };
}

// ---- Menus ----------------------------------------------------------------

export function openCreateMenu(anchor) {
  const items = createActions().filter((a) => canEdit(a.coll));
  const groups = [];
  let last = null;
  for (const a of items) {
    if (a.group !== last) {
      if (last !== null) groups.push({ separator: true });
      last = a.group;
    }
    groups.push({ label: a.label, icon: a.icon, run: a.run, href: a.href });
  }
  openMenu(anchor, groups, { label: '新增', align: 'end' });
}

function openAlerts(anchor) {
  openPopover(
    anchor,
    ({ close }) => {
      const a = computeAlerts();
      const body = a.items.length
        ? h(
            'ul.alert-list',
            a.items.slice(0, 40).map((it) =>
              h(
                'li',
                h(
                  'a.alert-item',
                  { href: it.href, onClick: () => close() },
                  h(`span.alert-icon.${it.tone}`, icon(it.icon, 16)),
                  h('span.grow', h('span.alert-title', it.title), h('span.alert-sub', it.sub)),
                ),
              ),
            ),
          )
        : h('div.alert-empty', icon('circle-check', 22), h('p', '当前暂无待处理事项。'));
      return h('div.alerts-pop', h('div.alerts-head', h('h2', '待办提醒'), a.items.length ? h('span.subtle', String(a.items.length)) : null), body);
    },
    { align: 'end', label: '待办提醒', width: 380 },
  );
}

function openAccountMenu(anchor, onSignIn) {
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
              const ok = await confirmDialog({
                title: '仍有未保存的更改，确认退出登录？',
                message: '部分更改尚未同步到云端，现在退出登录将会丢失这些更改。',
                confirmLabel: '仍要退出',
                danger: true,
              });
              if (!ok) return;
            }
            // A shared driver phone or shop tablet must not keep the fleet's
            // records around for the next person.
            const uuid = app.user?.uuid;
            app.store.detachCache();
            clearProfilePicture();
            try {
              localStorage.removeItem(`fleet.workspaces:${uuid}`);
              localStorage.removeItem('fleet.user');
              await clearUserCaches(uuid);
            } catch {}
            signOut();
            location.hash = '';
            reloadApp();
          },
        });
      return h(
        'div.account-pop',
        h(
          'div.row.account-head',
          avatar(app.user?.username || '访客', { color: '#55606e', img: app.avatarUrl, size: 'lg' }),
          h('div.grow', h('div.account-name', app.demo ? '演示模式' : app.user?.username || ''), h('div.subtle.account-sub', app.demo ? '数据不会保存' : '已登录')),
        ),
        h('div.menu-sep'),
        h(
          'div.account-theme',
          h('div.menu-label', '外观'),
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
        fleetSwitcher(close),
        h('div.menu-sep'),
        h('nav', { 'aria-label': '账户' }, items),
        footer ? [h('div.menu-sep'), footer] : null,
      );
    },
    { align: 'end', label: '账户与外观', role: 'dialog' },
  );
}

/** Lists the person's own fleet and those they joined, when there is a choice. */
function fleetSwitcher(close) {
  const ws = app.workspaces;
  if (app.demo || !ws || !ws.joined?.length) return null;
  const current = app.team && app.team.role !== 'owner' ? app.team.url : 'own';
  const options = [
    { id: 'own', label: '我的车队', sub: current === 'own' ? app.store.state.settings.company.name || '' : '' },
    ...ws.joined.map((j) => ({ id: j.url, label: j.business || '共享车队', sub: j.role === 'admin' ? '管理员' : j.role === 'driver' ? '驾驶员' : '成员' })),
  ];
  return [
    h('div.menu-sep'),
    h('div.menu-label', '车队'),
    h(
      'div',
      { role: 'group', 'aria-label': '切换车队' },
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
          icon(o.id === 'own' ? 'truck' : 'building', 16),
          h('span.grow', o.label, o.sub ? h('span.menu-desc', o.sub) : null),
          o.id === current ? icon('check', 16) : null,
        ),
      ),
    ),
  ];
}

function openMoreSheet() {
  openDialog({
    title: '菜单',
    body: ({ close }) =>
      h(
        'nav.more-nav',
        { 'aria-label': '所有功能分区' },
        NAV.map((n) =>
          n.children
            ? h('section', h('h3.more-head', icon(n.icon, 16), n.label), h('ul.list', n.children.map((c) => h('li', h('a.list-item', { href: c.href, onClick: () => close() }, h('span.title.grow', c.label), icon('chevron-right', 16))))))
            : h('a.list-item.more-top', { href: n.href, onClick: () => close() }, icon(n.icon, 18), h('span.title.grow', n.label), icon('chevron-right', 16)),
        ),
        h('a.list-item.more-top', { href: '#/settings', onClick: () => close() }, icon('settings', 18), h('span.title.grow', '设置'), icon('chevron-right', 16)),
        h('a.list-item.more-top', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, icon('github', 18), h('span.title.grow', 'GitHub 源码'), icon('external', 16)),
      ),
  });
}

// ---- Keyboard shortcuts ---------------------------------------------------

export const SHORTCUTS = [
  { keys: ['/'], label: '全局搜索' },
  { keys: ['N'], label: '快速新建' },
  { keys: ['?'], label: '显示快捷键列表' },
  { keys: ['['], label: '收起或展开侧边栏' },
  ...NAV.map((n) => ({ keys: ['G', n.key.toUpperCase()], label: `前往${n.label}` })),
  { keys: ['G', ','], label: '前往设置' },
  { keys: ['J', 'K'], label: '在列表行间移动', joiner: '或' },
  { keys: ['Esc'], label: '关闭弹窗或菜单' },
];

export function showShortcuts() {
  openDialog({
    title: '快捷键',
    body: h(
      'dl.kv.shortcuts',
      SHORTCUTS.map((s) => [
        h(
          'dt',
          h(
            'span.row',
            { style: { gap: '4px' } },
            s.keys.map((k, i) => [i ? h('span.subtle', s.joiner || '然后按') : null, h('kbd', k)]),
          ),
        ),
        h('dd', s.label),
      ]),
    ),
  });
}

function installShortcuts({ toggleRail, addBtn }) {
  let gPending = false;
  let gTimer;
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        // Not over another dialog: jumping to a page would leave it open on top.
        if (document.querySelector('dialog[open]:not(.palette)')) return;
        e.preventDefault();
        openSearch();
      }
      return;
    }
    // Letters typed in an open menu or popover are its type-ahead, not shortcuts.
    if (isTypingTarget(e.target) || e.target.closest?.('.popover') || document.querySelector('dialog[open]')) return;
    if (gPending) {
      gPending = false;
      clearTimeout(gTimer);
      const k = e.key.toLowerCase();
      if (k === ',') return navigate('/settings');
      const item = NAV.find((n) => n.key === k);
      if (item) {
        e.preventDefault();
        navigate((item.href || item.children[0].href).slice(1));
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
      openCreateMenu(addBtn);
    } else if (e.key === '[') {
      toggleRail();
    } else if (e.key === 'g') {
      gPending = true;
      gTimer = setTimeout(() => (gPending = false), 1200);
    }
  });
}

export { openPopover };
