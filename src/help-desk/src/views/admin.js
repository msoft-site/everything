/**
 * Admin: settings for the whole help desk. A grouped section list on the
 * left (a section picker on phones) and the chosen section on the right.
 * Workflow sections (macros, views, triggers, fields, service levels) live
 * in admin-rules.js and load on demand.
 */
import './admin.css';
import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openMenu } from '../ui/popover.js';
import { emptyState, spinner } from '../ui/components.js';
import { go } from '../ui/router.js';
import { app } from '../app.js';

export const SECTIONS = [
  { group: '基础设置', items: [
    { id: 'general', label: '常规', icon: 'sliders-horizontal', load: () => import('./admin-settings.js'), fn: 'renderGeneral' },
    { id: 'team', label: '团队', icon: 'users', load: () => import('./admin-team.js'), fn: 'renderTeam' },
    { id: 'groups', label: '分组', icon: 'users-round', load: () => import('./admin-team.js'), fn: 'renderGroups' },
    { id: 'help-center', label: '帮助中心', icon: 'globe', load: () => import('./admin-settings.js'), fn: 'renderHelpCenter' },
    { id: 'email', label: '邮件', icon: 'mail', load: () => import('./admin-settings.js'), fn: 'renderEmail' },
  ] },
  { group: '工作流', items: [
    { id: 'macros', label: '快捷宏', icon: 'zap', rules: true },
    { id: 'views', label: '视图', icon: 'layout-list', rules: true },
    { id: 'triggers', label: '触发器', icon: 'workflow', rules: true },
    { id: 'fields', label: '工单字段', icon: 'text-cursor-input', rules: true },
    { id: 'sla', label: '服务级别', icon: 'timer', rules: true },
  ] },
  { group: '账户', items: [
    { id: 'data', label: '数据管理', icon: 'archive', load: () => import('./admin-data.js'), fn: 'renderData' },
  ] },
];

const ALL = SECTIONS.flatMap((g) => g.items);

// Resolved at build time: an empty object until admin-rules.js exists.
const RULES = import.meta.glob('./admin-rules.js');

export function sectionById(id) {
  return ALL.find((s) => s.id === id) || null;
}

export function mount(main, ctx) {
  if (!app.isAdmin) {
    main.append(h('div.page', h('div.page-inner', emptyState({
      glyph: 'shield',
      title: '仅管理员可修改设置',
      text: '如需调整服务台配置，请联系管理员。',
      action: h('button.btn', { type: 'button', onclick: () => go('/home') }, '返回首页'),
    }))));
    return null;
  }
  const current = sectionById(ctx.sub) || ALL[0];
  if (!ctx.sub) history.replaceState(null, '', `#/admin/${current.id}`);

  const nav = h('nav.side-nav.admin-nav', { 'aria-label': '管理分区' },
    h('div.side-nav-head', h('h2', '管理')),
    SECTIONS.map((g) => [
      h('div.side-group', g.group),
      h('div', g.items.map((s) => h('a.side-link', { href: `#/admin/${s.id}`, 'aria-current': s.id === current.id ? 'page' : undefined }, icon(s.icon, { size: 16 }), h('span.ellipsis', s.label)))),
    ]));

  const picker = h('button.select-btn.admin-picker', {
    type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `管理分区：${current.label}`,
    onclick: () => openMenu(picker, SECTIONS.flatMap((g) => [
      { heading: g.group },
      ...g.items.map((s) => ({ label: s.label, icon: s.icon, checked: s.id === current.id, run: () => go(`/admin/${s.id}`) })),
    ]), { label: '管理分区' }),
  }, icon(current.icon, { size: 16 }), h('span.value', current.label), icon('chevron-down', { size: 16 }));

  const body = h('div.admin-body', { 'aria-labelledby': 'admin-title' });
  const scroller = h('section.admin-main', h('div.admin-mobile-bar', picker), body);
  main.append(h('div.split-page.admin', nav, scroller));
  document.title = `${current.label} - 管理 - 客服工单系统`;

  let cleanup = null;
  let gone = false;
  body.append(h('div.admin-loading', spinner('加载中')));
  (async () => {
    let render = null;
    let failed = false;
    try {
      if (current.rules) {
        const loader = RULES['./admin-rules.js'];
        if (loader) {
          const mod = await loader();
          render = (el) => mod.renderSection(el, { section: current.id, route: ctx.route });
        }
      } else {
        const mod = await current.load();
        render = (el) => mod[current.fn](el, { route: ctx.route, section: current.id });
      }
    } catch (e) {
      console.error(e);
      failed = true;
    }
    if (gone) return;
    clear(body);
    if (failed) {
      // Offline, or the app was updated and its old files are gone.
      body.append(emptyState({
        glyph: 'triangle-alert', title: `无法加载“${current.label}”`,
        text: '请检查网络连接后刷新页面。',
        action: h('button.btn', { type: 'button', onclick: () => location.reload() }, icon('rotate-ccw', { size: 14 }), '重新加载'),
      }));
      return;
    }
    if (!render) {
      body.append(emptyState({ glyph: current.icon, title: `“${current.label}”暂不可用`, text: '该管理模块正在建设中，敬请期待。' }));
      return;
    }
    cleanup = render(body) || null;
  })();

  return () => {
    gone = true;
    document.title = '客服工单系统';
    if (typeof cleanup === 'function') cleanup();
  };
}
