/** Trash, settings, templates, move-to and keyboard shortcut dialogs. */
import { h, modLabel, isMac } from '../lib/dom.js';
import { icon, pageIcon } from '../lib/icons.js';
import { trashedPages, displayTitle, ancestors, childrenOf, getPage, isTrashed, wouldCycle, movePage, descendants } from '../data/tree.js';
import { TEMPLATES } from '../data/templates.js';
import { openDialog } from './dialog.js';
import { Popover } from './popover.js';
import { getTheme, setTheme } from './prefs.js';
import { avatar } from './avatar.js';

export function openTrash(app, anchor) {
  const ws = app.ws;
  const input = h('input.field.picker-search', { type: 'search', placeholder: '搜索废纸篓', 'aria-label': '搜索废纸篓' });
  const list = h('ul.trash-list', { 'aria-label': '废纸篓中的页面' });
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const items = [];
    for (const space of ws.allSpaces()) {
      if (!space.tree) continue;
      for (const p of trashedPages(space.tree)) {
        if (q && !displayTitle(p).toLowerCase().includes(q)) continue;
        items.push({ space, p });
      }
    }
    items.sort((a, b) => b.p.trashed - a.p.trashed);
    list.replaceChildren(
      ...items.map(({ space, p }) => {
        const where = ancestors(space.tree, p.id).slice(0, -1).map(displayTitle).join(' / ');
        return h(
          'li.trash-item',
          h('button.trash-open', { type: 'button', onclick: () => {
              pop.close({ focus: false });
              app.open(space, p.id);
            } }, pageIcon(p, 16), h('span.trash-text', h('span.trash-title', displayTitle(p)), h('span.trash-meta', [space.kind === 'shared' ? space.title || '共享' : '私人', where].filter(Boolean).join(' / ')))),
          space.canEdit ? h('button.icon-btn', { type: 'button', 'aria-label': `恢复「${displayTitle(p)}」`, 'data-tip': '恢复', onclick: () => {
              app.restorePage(space, p.id);
              render();
            } }, icon('rotateCcw', 15)) : null,
          space.canEdit ? h('button.icon-btn', { type: 'button', 'aria-label': `永久删除「${displayTitle(p)}」`, 'data-tip': '永久删除', onclick: async () => {
              await app.deleteForever(space, p.id);
              if (pop.open) render();
            } }, icon('trash', 15)) : null,
        );
      }),
    );
    if (!items.length) list.append(h('li.picker-empty', q ? '废纸篓中没有匹配的页面。' : '废纸篓为空。已删除的页面会保留在这里，直到您将其永久删除。'));
  };
  input.addEventListener('input', render);
  const pop = new Popover({ anchor, content: h('div.trash-pop', h('p.picker-label', '废纸篓'), input, list), className: 'picker-pop wide', label: '废纸篓', placement: 'right-end' });
  render();
  input.focus();
}

export function openSettings(app) {
  const theme = getTheme();
  const themeGroup = h(
    'div.segmented',
    { role: 'radiogroup', 'aria-label': '外观主题' },
    ...[
      ['system', '跟随系统', 'monitor'],
      ['light', '浅色模式', 'sun'],
      ['dark', '深色模式', 'moon'],
    ].map(([value, label, ic]) => {
      const b = h('button.segment', { type: 'button', role: 'radio', 'aria-checked': String(theme === value), tabindex: theme === value ? '0' : '-1' }, icon(ic, 16), label);
      b.addEventListener('click', () => {
        setTheme(value);
        for (const s of themeGroup.children) {
          s.setAttribute('aria-checked', String(s === b));
          s.tabIndex = s === b ? 0 : -1;
        }
      });
      return b;
    }),
  );
  themeGroup.addEventListener('keydown', (e) => {
    const btns = [...themeGroup.children];
    const i = btns.indexOf(document.activeElement);
    if (i < 0 || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    const next = btns[(i + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length];
    next.focus();
    next.click();
  });
  const user = app.user;
  const sandbox = !!user?.sandbox;
  const pages = app.ws.allSpaces().reduce((n, s) => n + (s.tree ? s.tree.getMap('pages').size : 0), 0);
  const body = h(
    'div.settings',
    h('section.settings-section', h('h3', '外观'), h('p.settings-hint', '跟随系统将自动适配您设备的浅色或深色模式。'), themeGroup),
    h(
      'section.settings-section',
      h('h3', '账户'),
      h('div.account-row', avatar(user?.username || '我', { picture: app.picture, size: 40 }), h('div', h('strong', sandbox || !user?.username ? '本地沙盒' : user.username), h('p.settings-hint', sandbox || !user?.username ? '页面仅保存在当前浏览器中。' : app.env === 'app' ? '已登录。' : '已登录。'))),
      app.env !== 'app' && app.onSignOut ? h('button.btn.small', { type: 'button', onclick: () => app.signOut() }, icon('logOut', 15), '退出登录') : null,
    ),
    h(
      'section.settings-section',
      h('h3', '您的数据'),
      h('p.settings-hint', `共有 ${pages} 个页面，分布在 ${app.ws.allSpaces().length} 个空间中。私人页面以文件形式保存在本地存储的 Wiki 文件夹中，共享空间则保存在共享者的账户中。`),
      h('button.btn.small', { type: 'button', onclick: () => {
          dlg.close();
          app.importMarkdown();
        } }, icon('fileUp', 15), '导入 Markdown 文件'),
    ),
    h('section.settings-section', h('h3', '关于'), h('p.settings-hint', '知识库是 Everything 项目的一部分，提供自由、开源的个人与团队文档体验。'), h('a.settings-link', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener' }, '', icon('externalLink', 13))),
  );
  const dlg = openDialog({ title: '设置', body, className: 'settings-dialog' });
}

export function openTemplates(app) {
  const grid = h(
    'div.template-grid',
    h('button.template', { type: 'button', onclick: () => {
        dlg.close();
        app.newPage();
      } }, icon('filePlus', 22), h('span.template-name', '空白页面'), h('span.template-desc', '从空白页面开始撰写')),
    ...TEMPLATES.map((t) =>
      h('button.template', { type: 'button', onclick: () => {
          dlg.close();
          app.newPage(app.ws.personal, null, { template: t.id });
        } }, h('span.page-icon', { 'data-color': t.icon.color }, icon(t.icon.name, 22)), h('span.template-name', t.name), h('span.template-desc', t.description)),
    ),
  );
  const dlg = openDialog({ title: '模板库', description: '从模板快速创建一个新的私人页面。', body: grid, wide: true });
}

/** Moves a page under another page, in the same space or another one. */
export function openMoveTo(app, space, pageId) {
  const ws = app.ws;
  const page = getPage(space.tree, pageId);
  const input = h('input.field', { type: 'search', placeholder: '搜索页面', 'aria-label': '搜索要移动到的目标页面' });
  const list = h('div.move-list', { role: 'listbox', 'aria-label': '目标位置' });
  let options = [];
  const render = () => {
    const q = input.value.trim().toLowerCase();
    options = [];
    const moving = new Set(descendants(space.tree, pageId));
    for (const s of ws.allSpaces()) {
      if (!s.tree || !s.canEdit) continue;
      if (s.kind === 'personal') options.push({ space: s, parent: null, label: '私人页面', sub: '顶层目录', icon: icon('lock', 16) });
      for (const p of [...s.tree.getMap('pages').keys()].map((id) => getPage(s.tree, id))) {
        if (!p || p.row || p.kind === 'database' || isTrashed(s.tree, p.id)) continue;
        if (s === space && (moving.has(p.id) || wouldCycle(s.tree, pageId, p.id))) continue;
        const path = ancestors(s.tree, p.id).map(displayTitle);
        if (q && !path.join(' ').toLowerCase().includes(q)) continue;
        options.push({ space: s, parent: p.id, label: displayTitle(p), sub: [s.kind === 'shared' ? '共享' : '私人', ...path.slice(0, -1)].join(' / '), icon: pageIcon(p, 16) });
      }
    }
    options = options.slice(0, 60);
    list.replaceChildren(
      ...options.map((o, i) =>
        h('button.move-option', { type: 'button', role: 'option', 'aria-selected': 'false', onclick: () => choose(i) }, o.icon, h('span.move-text', h('span', o.label), h('span.move-sub', o.sub))),
      ),
    );
    if (!options.length) list.append(h('p.picker-empty', '没有匹配的页面。'));
  };
  const choose = async (i) => {
    const o = options[i];
    if (!o) return;
    if (o.space === space) {
      if (space.kind === 'shared' && !page.parent && o.parent === null) return;
      movePage(space.tree, pageId, o.parent);
      dlg.close();
      app.toast(`已移动到「${o.label}」`);
      app.open(space, pageId);
      return;
    }
    dlg.busy(true);
    try {
      await ws.moveToSpace(space, pageId, o.space, o.parent);
      dlg.close();
      app.toast(`已移动到「${o.label}」`);
      app.open(o.space, pageId);
    } catch (err) {
      dlg.error(err.message || '无法移动此页面。');
      dlg.busy(false);
    }
  };
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      list.querySelector('.move-option')?.focus();
    }
  });
  list.addEventListener('keydown', (e) => {
    const opts = [...list.querySelectorAll('.move-option')];
    const i = opts.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = opts[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) next.focus();
      else if (e.key === 'ArrowUp') input.focus();
    }
  });
  const dlg = openDialog({ title: `移动「${displayTitle(page)}」`, description: '选择此页面及其子页面的目标位置。', body: h('div.move-box', input, list) });
  render();
}

export function openShortcuts() {
  const k = (...keys) => h('span.keys', ...keys.map((x) => h('kbd', x)));
  const mod = isMac ? '⌘' : 'Ctrl';
  const alt = isMac ? '⌥' : 'Alt';
  const rows = [
    ['常规', [
      ['搜索', k(mod, 'K')],
      ['新建页面', k(mod, alt, 'N')],
      ['显示或隐藏侧边栏', k(mod, '\\')],
      ['切换外观主题', k(mod, 'Shift', 'L')],
      ['键盘快捷键', k(mod, '/')],
    ]],
    ['写作', [
      ['插入内容块', k('/')],
      ['链接到页面', k('@')],
      ['粗体、斜体、下划线', k(mod, 'B'), k(mod, 'I'), k(mod, 'U')],
      ['删除线', k(mod, 'Shift', 'S')],
      ['行内代码', k(mod, 'E')],
      ['添加链接', k(mod, 'K')],
      ['高亮文本', k(mod, 'Shift', 'H')],
      ['块内换行', k('Shift', 'Enter')],
      ['格式工具栏', k(alt, 'F10')],
    ]],
    ['内容块', [
      ['选中当前块', k('Esc')],
      ['块操作菜单', k(mod, '/')],
      ['增加缩进、减少缩进', k('Tab'), k('Shift', 'Tab')],
      ['上移或下移', k(mod, 'Shift', '↑'), k(mod, 'Shift', '↓')],
      ['创建副本', k(mod, 'D')],
      ['勾选/取消待办', k(mod, 'Enter')],
      ['转换为正文、一级至三级标题', k(mod, alt, '0'), k(mod, alt, '1..3')],
      ['撤销、重做', k(mod, 'Z'), k(mod, 'Shift', 'Z')],
    ]],
    ['Markdown 快捷语法', [
      ['标题', k('#'), k('##'), k('###')],
      ['无序列表与有序列表', k('-'), k('1.')],
      ['待办、折叠块、引用', k('[]'), k('>'), k('"')],
      ['代码块、分隔线', k('```'), k('---')],
      ['粗体、斜体、代码、删除线', k('**文本**'), k('*文本*'), k('`文本`'), k('~~文本~~')],
    ]],
  ];
  const body = h(
    'div.shortcuts',
    ...rows.map(([title, items]) => h('section', h('h3', title), h('dl', ...items.flatMap(([label, ...keys]) => [h('dt', label), h('dd', ...keys)])))),
  );
  openDialog({ title: '键盘快捷键', body, wide: true, className: 'shortcuts-dialog' });
}

export { modLabel, childrenOf };
