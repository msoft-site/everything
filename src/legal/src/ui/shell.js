/**
 * Application chrome: navigation rail, top bar (search, timer, create,
 * alerts, account), mobile tab bar, and keyboard shortcuts.
 */
import { h, isTypingTarget, rafThrottle } from './dom.js';
import { icon } from './icons.js';
import { openMenu, openPopover } from './menu.js';
import { openDialog, confirmDialog } from './dialog.js';
import { navigate, onRoute, currentRoute } from './router.js';
import { segmented, avatar, textInput, field } from './components.js';
import { getThemeMode, setThemeMode } from './theme.js';
import { app, lookup, meId } from '../app.js';
import { openSearch } from './search.js';
import { createActions } from '../views/create.js';
import { canSignOut, signOut } from '../platform.js';
import { switchWorkspace } from '../team.js';
import { getTimer, onTimerChange, elapsedMs, toggleTimer, updateTimer, resetTimer } from './timer.js';
import { formatClock } from '../core/duration.js';
import { matterLabel } from '../core/format.js';
import { formatDate, diffDays, formatTime } from '../core/dates.js';
import { billStatus, trustBalance } from '../core/finance.js';
import { APP_NAME, allowUnload, hasUnsavedEdits } from './viewhost.js';

export const REPO_URL = 'https://github.com/heyputer/everything';
const RAIL_KEY = 'legal.rail';

export const NAV = [
  { id: 'dashboard', label: '仪表盘', icon: 'dashboard', href: '#/', key: 'd' },
  { id: 'calendar', label: '日程安排', icon: 'calendar', href: '#/calendar', key: 'c' },
  { id: 'tasks', label: '任务待办', icon: 'list-checks', href: '#/tasks', key: 't', badge: 'tasks' },
  { id: 'matters', label: '案件卷宗', icon: 'briefcase', href: '#/matters', key: 'm' },
  { id: 'contacts', label: '联系人', icon: 'contact', href: '#/contacts', key: 'o' },
  { id: 'activities', label: '工时与费用', icon: 'clock', href: '#/activities', key: 'a' },
  { id: 'billing', label: '账单与收费', icon: 'receipt-text', href: '#/billing', key: 'b', badge: 'billing' },
  { id: 'accounts', label: '账户', icon: 'landmark', href: '#/accounts', key: 'u' },
  { id: 'documents', label: '文档', icon: 'folder', href: '#/documents', key: 'f' },
  { id: 'communications', label: '沟通记录', icon: 'messages', href: '#/communications', key: 'e' },
  { id: 'reports', label: '报表', icon: 'chart', href: '#/reports', key: 'r' },
];

const TABBAR = ['dashboard', 'matters', 'calendar', 'activities'];

/** Which nav item a route belongs to. */
function sectionFor(route) {
  const first = route.path.split('/')[1] || 'dashboard';
  if (first === 'bills') return 'billing';
  return NAV.find((n) => n.id === first)?.id || (first === 'settings' ? 'settings' : 'dashboard');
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
    NAV.map((item) => {
      const badge = item.badge ? h('span.nav-badge', { hidden: true }) : null;
      if (badge) badges.set(item.badge, badge);
      const link = h('a.nav-link', { href: item.href, 'data-tip': item.label }, icon(item.icon, 18), h('span.label', item.label), badge);
      navLinks.set(item.id, link);
      return link;
    }),
  );

  const railToggle = h('button.nav-link.rail-toggle', { type: 'button', onClick: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded') });
  const firmName = h('span.brand-name.truncate');
  const firmSub = h('span.brand-sub.truncate');
  const settingsLink = h('a.nav-link', { href: '#/settings', 'data-tip': '设置' }, icon('settings', 18), h('span.label', '设置'));
  navLinks.set('settings', settingsLink);

  const rail = h(
    'aside.rail',
    h('a.rail-brand', { href: '#/', 'aria-label': `${APP_NAME} 仪表盘` }, h('img.brand-mark', { src: './icons/icon.svg', alt: '' }), h('span.brand-text', firmName, firmSub)),
    nav,
    h(
      'div.rail-foot',
      settingsLink,
      h(
        'a.nav-link',
        { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', 'data-tip': 'GitHub 源码', 'aria-label': 'GitHub 源码（在新标签页中打开）' },
        icon('github', 18),
        h('span.label', 'GitHub 源码'),
      ),
      railToggle,
    ),
  );

  // ---- Top bar ----------------------------------------------------------------

  const syncEl = h('span.sync-status', { role: 'status', 'aria-live': 'polite' });
  const accountBtn = h('button.account-btn', { type: 'button', 'aria-label': '账户与外观', title: '账户' });
  const bellBadge = h('span.bell-badge', { hidden: true });
  const bellBtn = h('button.icon-btn.top-icon', { type: 'button', 'aria-label': '提醒', title: '提醒', onClick: () => openAlerts(bellBtn) }, icon('bell', 19), bellBadge);
  const timer = timerWidget();

  const createBtn = h(
    'button.btn.primary.create-btn',
    { type: 'button', title: '新建 (N)', 'aria-keyshortcuts': 'N', onClick: (e) => openCreateMenu(e.currentTarget) },
    h('span.label', '新建'),
    icon('plus', 17),
  );

  const topbar = h(
    'header.topbar',
    h('a.mobile-brand', { href: '#/', 'aria-label': `${APP_NAME} 仪表盘` }, h('img', { src: './icons/icon.svg', alt: '' })),
    h(
      'button.search-trigger',
      { type: 'button', onClick: () => openSearch(), 'aria-label': '搜索', 'aria-keyshortcuts': '/ Control+K' },
      icon('search', 17),
      h('span.label', '搜索案件、联系人、账单...'),
      h('kbd', '/'),
    ),
    h('div.spacer'),
    syncEl,
    timer.node,
    createBtn,
    bellBtn,
    accountBtn,
  );
  accountBtn.addEventListener('click', () => openAccountMenu(accountBtn, onSignIn));

  const banner = app.demo
    ? h(
        'section.demo-banner',
        { 'aria-label': '演示模式' },
        icon('info', 16),
        h('span.grow', h('span.long', '您正在体验示例律所。更改仅保留在当前标签页中，离开后将不会保存。'), h('span.short', '示例律所，更改不会保存。')),
        h('button.btn.sm.primary', { type: 'button', onClick: () => onSignIn?.() }, h('span.long', '登录以创建您自己的律所'), h('span.short', '登录')),
      )
    : null;

  const tabbar = h(
    'nav.tabbar',
    { 'aria-label': '主导航' },
    TABBAR.map((id) => {
      const item = NAV.find((n) => n.id === id);
      const a = h('a', { href: item.href }, icon(item.icon, 21), h('span', item.label));
      tabLinks.set(id, a);
      return a;
    }),
    h('button', { type: 'button', onClick: () => openMoreSheet(), 'aria-haspopup': 'dialog' }, icon('menu', 21), h('span', '更多')),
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
    railToggle.replaceChildren(icon(mode === 'expanded' ? 'panel-close' : 'panel-open', 18), h('span.label', '收起'));
    railToggle.setAttribute('aria-label', mode === 'expanded' ? '收起导航栏' : '展开导航栏');
    railToggle.dataset.tip = mode === 'expanded' ? '收起' : '展开';
    railToggle.setAttribute('aria-keyshortcuts', '[');
    try {
      localStorage.setItem(RAIL_KEY, mode);
    } catch {}
  }
  setRail(railMode);

  // ---- Live bits ------------------------------------------------------------------

  function updateActive(route) {
    const section = sectionFor(route);
    for (const [id, a] of [...navLinks, ...tabLinks]) {
      if (id === section) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
  }

  function updateBrand() {
    const s = store.state.settings;
    firmName.textContent = s.firm.name || APP_NAME;
    firmSub.textContent = app.demo ? '示例律所' : app.team && app.team.role !== 'owner' ? '律所成员' : app.me()?.name || app.user?.username || '律所管理';
  }

  const updateBadges = rafThrottle(() => {
    const a = computeAlerts();
    setBadge('tasks', a.overdueTasks.length, `${a.overdueTasks.length} 项已逾期`);
    setBadge('billing', a.overdueBills.length, `${a.overdueBills.length} 份账单已逾期`);
    const urgent = a.overdueTasks.length + a.sol.length + a.lowTrust.length + a.overdueBills.length;
    bellBadge.hidden = !urgent;
    bellBadge.textContent = urgent > 99 ? '99+' : String(urgent);
    bellBtn.setAttribute('aria-label', urgent ? `提醒，有 ${urgent} 项需要关注` : '提醒');
  });

  function setBadge(key, n, label) {
    const b = badges.get(key);
    if (!b) return;
    b.hidden = !n;
    b.textContent = n > 99 ? '99+' : String(n);
    b.title = label;
    const link = b.closest('a');
    const base = link.querySelector('.label').textContent;
    link.setAttribute('aria-label', n ? `${base}, ${label}` : base);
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
      text = pending ? `离线，${pending} 项未保存` : '离线';
    } else if (pending || st.syncing) {
      ic = 'refresh';
      text = pending ? '正在保存' : '正在同步';
    } else if (st.error) {
      // The server refused some changes; they were dropped, not saved.
      cls = 'error';
      ic = 'alert';
      text = '部分更改未保存';
    }
    syncEl.title = st.error && !st.online ? `更改已保存在本设备上，恢复连接后将自动同步。(${st.error})` : cls === 'error' ? st.error : text;
    // A live region: rewriting it unchanged would re-announce it on every edit.
    if (syncEl.dataset.state === `${cls}|${text}`) return;
    syncEl.dataset.state = `${cls}|${text}`;
    syncEl.className = `sync-status ${cls}`;
    syncEl.replaceChildren(icon(ic, 15), h('span.label', text));
  }

  function updateAccount() {
    const name = app.me()?.name || app.user?.username || '访客';
    accountBtn.replaceChildren(avatar(name, { color: '#4b5563', img: app.avatarUrl }));
  }

  onRoute(updateActive);
  updateActive(currentRoute());
  updateBrand();
  updateBadges();
  updateSync();
  updateAccount();
  store.subscribe((changed) => {
    if (changed.has('settings') || changed.has('users')) {
      updateBrand();
      updateAccount();
    }
    if (changed.has('sync') || changed.size) updateSync();
    if (['tasks', 'matters', 'bills', 'payments', 'transactions', 'events'].some((c) => changed.has(c))) updateBadges();
  });
  // Date-based alerts change as the day goes on.
  setInterval(updateBadges, 5 * 60 * 1000);

  installShortcuts({ toggleRail: () => setRail(railMode === 'expanded' ? 'collapsed' : 'expanded'), createBtn });

  return { root, main, updateAccount };
}

// ---- Timer -------------------------------------------------------------------------

function timerWidget() {
  const clock = h('span.timer-clock', '00:00:00');
  const playIcon = h('span.timer-icon');
  const toggle = h('button.timer-toggle', { type: 'button', onClick: () => toggleTimer(), 'aria-keyshortcuts': 'Shift+T' }, playIcon, clock);
  const details = h('button.timer-more', { type: 'button', 'aria-label': '计时器详情', title: '计时器详情', onClick: () => openTimerPanel(details) }, icon('chevron-down', 15));
  const node = h('div.timer', { role: 'group', 'aria-label': '计时器' }, toggle, details);
  let tick = null;
  function draw() {
    const s = getTimer();
    const ms = elapsedMs(s);
    clock.textContent = formatClock(ms);
    node.classList.toggle('running', s.running);
    node.classList.toggle('has-time', ms > 0);
    playIcon.replaceChildren(icon(s.running ? 'pause' : 'play', 14));
    const m = s.matterId ? lookup.matter(s.matterId) : null;
    toggle.setAttribute('aria-label', `${s.running ? '暂停' : '开始'}计时器，${formatClock(ms)}${m ? `，${matterLabel(m)}` : ''}`);
    toggle.title = `${s.running ? '暂停' : '开始'}计时器 (Shift+T)${m ? `\n${matterLabel(m)}` : ''}`;
    clearInterval(tick);
    if (s.running) tick = setInterval(() => (clock.textContent = formatClock(elapsedMs(getTimer()))), 1000);
  }
  onTimerChange(draw);
  draw();
  return { node };
}

async function openTimerPanel(anchor) {
  const { matterPicker } = await import('../views/common.js');
  let t = null;
  let off = null;
  openPopover(
    anchor,
    ({ close }) => {
      const s = getTimer();
      const clock = h('div.timer-big', formatClock(elapsedMs(s)));
      t = setInterval(() => (clock.textContent = formatClock(elapsedMs(getTimer()))), 1000);
      const picker = matterPicker({ value: s.matterId, onChange: (id) => updateTimer({ matterId: id }) });
      const desc = textInput({ name: 'timerDesc', value: s.description, placeholder: '您正在处理什么工作？' });
      desc.addEventListener('input', () => updateTimer({ description: desc.value }));
      const startBtn = h('button.btn', { type: 'button', onClick: () => (toggleTimer(), draw()) });
      const draw = () => startBtn.replaceChildren(icon(getTimer().running ? 'pause' : 'play', 15), getTimer().running ? '暂停' : '开始');
      draw();
      off = onTimerChange(draw); // Shift+T, or another tab
      const panel = h(
        'div.timer-panel',
        clock,
        field('案件', picker),
        field('描述', desc),
        h(
          'div.row',
          startBtn,
          h(
            'button.btn.ghost',
            {
              type: 'button',
              onClick: async () => {
                if (elapsedMs(getTimer()) > 60000 && !(await confirmDialog({ title: '重置计时器？', message: '已记录的时间将被丢弃。', confirmLabel: '重置', danger: true }))) return;
                resetTimer();
                close();
              },
            },
            '重置',
          ),
          h('div.spacer'),
          h(
            'button.btn.primary',
            {
              type: 'button',
              onClick: async () => {
                const cur = getTimer();
                const minutes = Math.max(1, Math.round(elapsedMs(cur) / 60000));
                close();
                const { openActivityDialog } = await import('../views/dialogs.js');
                const saved = await openActivityDialog({ kind: 'time', minutes, matterId: cur.matterId, description: cur.description });
                if (saved) resetTimer();
              },
            },
            '保存记录',
          ),
        ),
      );
      return panel;
    },
    { align: 'end', label: '计时器', width: 340, onClose: () => (clearInterval(t), off?.()) },
  );
}

// ---- Alerts ------------------------------------------------------------------------

function computeAlerts() {
  const store = app.store;
  const today = app.today();
  const me = meId();
  const tasks = store.all('tasks').filter((t) => !t.done && (!me || !t.assigneeId || t.assigneeId === me));
  const overdueTasks = tasks.filter((t) => t.dueDate && t.dueDate < today);
  const dueToday = tasks.filter((t) => t.dueDate === today);
  const openMatters = store.all('matters').filter((m) => m.status !== 'closed');
  const sol = openMatters.filter((m) => m.solDate && !m.solSatisfied && diffDays(today, m.solDate) <= 30);
  const tx = store.all('transactions');
  const accounts = store.all('accounts');
  const lowTrust = openMatters.filter((m) => Number(m.trustMinimumCents) > 0 && trustBalance(m.id, tx, accounts) < Number(m.trustMinimumCents));
  const payments = store.all('payments');
  const overdueBills = store.all('bills').filter((b) => billStatus(b, payments, today) === 'overdue');
  const events = store
    .all('events')
    .filter((e) => e.date === today)
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return { overdueTasks, dueToday, sol, lowTrust, overdueBills, events };
}

function openAlerts(anchor) {
  openPopover(
    anchor,
    ({ close }) => {
      const a = computeAlerts();
      const today = app.today();
      const item = (ic, tone, title, sub, href) =>
        h('a.alert-item', { href, onClick: () => close() }, h(`span.alert-icon.${tone}`, icon(ic, 16)), h('span.grow', h('span.alert-title', title), sub ? h('span.alert-sub', sub) : null));
      const items = [
        ...a.sol.map((m) => {
          const d = diffDays(today, m.solDate);
          return item('flag', 'danger', `诉讼时效${d < 0 ? '已过期' : d === 0 ? '就在今天' : `还剩 ${d} 天`}`, matterLabel(m), `#/matters/${m.id}`);
        }),
        ...a.overdueTasks.slice(0, 6).map((t) => item('alarm', 'danger', t.name, `自 ${formatDate(t.dueDate)} 起逾期`, t.matterId ? `#/matters/${t.matterId}?tab=tasks` : '#/tasks')),
        ...a.overdueBills.slice(0, 5).map((b) => item('receipt-text', 'warning', `账单 #${b.number} 已逾期`, lookup.contactName(b.clientId), `#/bills/${b.id}`)),
        ...a.lowTrust.slice(0, 5).map((m) => item('vault', 'warning', '托管余额低于最低要求', matterLabel(m), `#/matters/${m.id}?tab=transactions`)),
        ...a.dueToday.slice(0, 5).map((t) => item('square-check', 'info', t.name, '今天到期', t.matterId ? `#/matters/${t.matterId}?tab=tasks` : '#/tasks')),
        ...a.events.slice(0, 5).map((e) => item('calendar', 'info', e.title, e.allDay ? '今天，全天' : `今天 ${formatTime(e.start)}`, `#/calendar?date=${e.date}`)),
      ];
      const more = a.overdueTasks.length > 6 ? h('a.alert-more', { href: '#/tasks?due=overdue', onClick: () => close() }, `查看全部 ${a.overdueTasks.length} 项逾期任务`) : null;
      return h(
        'div.alerts-pop',
        h('div.menu-label', '需要关注'),
        items.length ? h('div.alert-list', items) : h('div.alerts-empty', icon('circle-check', 22), h('p', '所有事项均已处理完毕。')),
        more,
      );
    },
    { align: 'end', label: '提醒', width: 360 },
  );
}

// ---- Menus ----------------------------------------------------------------------------

export function openCreateMenu(anchor) {
  openMenu(
    anchor,
    createActions().map((a) => (a.separator ? a : { label: a.label, icon: a.icon, run: a.run })),
    { label: '新建', align: 'end' },
  );
}

function openAccountMenu(anchor, onSignIn) {
  // A small dialog rather than role=menu: it mixes a theme control with links.
  openPopover(
    anchor,
    ({ close }) => {
      const link = (label, ic, attrs) => h(attrs.href ? 'a.menu-item' : 'button.menu-item', { type: attrs.href ? null : 'button', ...attrs }, icon(ic, 16), h('span.grow', label));
      const me = app.me();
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
            const unsent = app.store.pendingCount();
            if (unsent || hasUnsavedEdits()) {
              const ok = await confirmDialog({
                title: '有未保存的更改，确定退出登录？',
                message: unsent ? '部分更改尚未同步到云端，现在退出登录将会丢失这些更改。' : '当前页面有尚未保存的更改，现在退出登录将会丢失这些更改。',
                confirmLabel: '仍然退出',
                danger: true,
              });
              if (!ok) return;
            }
            // Client data must not stay on a shared computer after signing out.
            await app.store.clearCache().catch(() => {});
            // Already confirmed above; the reload must not ask again.
            allowUnload();
            signOut();
            location.hash = '';
            location.reload();
          },
        });
      return h(
        'div.account-pop',
        h(
          'div.account-head',
          avatar(me?.name || app.user?.username || '访客', { color: '#4b5563', img: app.avatarUrl, size: 'lg' }),
          h(
            'div.grow',
            h('div.account-name', app.demo ? '示例律所' : me?.name || app.user?.username || ''),
            h('div.subtle.small', app.demo ? '不会保存任何数据' : app.user ? `已登录：${app.user.username}` : ''),
          ),
        ),
        h('div.menu-sep'),
        h(
          'div.account-theme',
          h('div.menu-label', '外观'),
          segmented({
            label: '主题',
            value: getThemeMode(),
            items: [
              { value: 'system', label: '系统', icon: 'monitor' },
              { value: 'light', label: '浅色', icon: 'sun' },
              { value: 'dark', label: '深色', icon: 'moon' },
            ],
            onChange: (v) => setThemeMode(v),
          }),
        ),
        firmSwitcher(close),
        h('div.menu-sep'),
        h('nav', { 'aria-label': '账户' }, items),
        footer ? [h('div.menu-sep'), footer] : null,
      );
    },
    { align: 'end', label: '账户与外观', role: 'dialog', width: 300 },
  );
}

/** The person's own firm and those they joined, when there is a choice. */
function firmSwitcher(close) {
  const ws = app.workspaces;
  if (app.demo || !ws || !ws.joined?.length) return null;
  const current = app.team && app.team.role !== 'owner' ? app.team.url : 'own';
  const options = [
    { id: 'own', label: '我的律所', sub: current === 'own' ? app.settings().firm.name || '' : '' },
    ...ws.joined.map((j) => ({ id: j.url, label: j.business || '共享律所', sub: j.role === 'admin' ? '管理员' : '成员' })),
  ];
  return [
    h('div.menu-sep'),
    h('div.menu-label', '律所'),
    h(
      'div',
      { role: 'group', 'aria-label': '切换律所' },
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
          icon(o.id === 'own' ? 'home' : 'building', 16),
          h('span.grow', o.label, o.sub ? h('span.menu-desc', o.sub) : null),
          o.id === current ? icon('check', 16) : null,
        ),
      ),
    ),
  ];
}

function openMoreSheet() {
  const more = NAV.filter((n) => !TABBAR.includes(n.id));
  openDialog({
    title: '更多',
    cls: 'sheet',
    body: ({ close }) =>
      h(
        'nav',
        { 'aria-label': '更多栏目' },
        h(
          'ul.list.more-list',
          [...more, { id: 'settings', label: '设置', icon: 'settings', href: '#/settings' }].map((n) =>
            h('li', h('a.list-item', { href: n.href, onClick: () => close() }, icon(n.icon, 20), h('span.grow', n.label), icon('chevron-right', 16))),
          ),
          h('li', h('a.list-item', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, icon('github', 20), h('span.grow', 'GitHub 源码'), icon('external', 16))),
        ),
      ),
  });
}

// ---- Keyboard shortcuts ------------------------------------------------------------------

export const SHORTCUTS = [
  { keys: ['/'], label: '搜索' },
  { keys: ['Ctrl', 'K'], label: '搜索', combo: true },
  { keys: ['N'], label: '新建' },
  { keys: ['Shift', 'T'], label: '开始或暂停计时器', combo: true },
  { keys: ['?'], label: '显示快捷键' },
  { keys: ['['], label: '收起或展开导航栏' },
  ...NAV.map((n) => ({ keys: ['G', n.key.toUpperCase()], label: `前往${n.label}` })),
  { keys: ['G', ','], label: '前往设置' },
  { keys: ['Esc'], label: '关闭弹窗或菜单' },
];

export function showShortcuts() {
  openDialog({
    title: '快捷键',
    body: h(
      'dl.shortcuts',
      SHORTCUTS.map((s) => [
        h(
          'dt',
          s.keys.map((k, i) => [i ? h('span.subtle', s.combo ? ' + ' : ' 然后 ') : null, h('kbd', k)]),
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
    if (e.defaultPrevented) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      // Not over a dialog: a result would navigate away underneath it.
      if (!document.querySelector('dialog[open]')) openSearch();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTypingTarget(e.target) || document.querySelector('dialog[open]')) return;
    if (gPending) {
      gPending = false;
      clearTimeout(gTimer);
      const k = e.key.toLowerCase();
      if (k === ',') return navigate('/settings');
      const item = NAV.find((n) => n.key === k);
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
    } else if (e.key === 'T' && e.shiftKey) {
      e.preventDefault();
      toggleTimer();
    } else if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      openCreateMenu(createBtn);
    } else if (e.key === '[') {
      toggleRail();
    } else if (e.key === 'g') {
      gPending = true;
      gTimer = setTimeout(() => (gPending = false), 1200);
    }
  });
}
