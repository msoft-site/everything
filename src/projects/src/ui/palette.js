import { el, clear } from '../lib/dom.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { debounce } from '../lib/util.js';
import { searchTasks } from '../lib/tasksearch.js';
import { parseRoute, projectHash } from '../lib/routes.js';
import { orderedProjects } from '../lib/projects.js';
import { scopeViews, applySavedView, announceView } from './savedviews.js';
import { undoProject, redoProject, undoLabelFor, redoLabelFor } from './history.js';
import { doneColumnIds } from '../lib/board.js';
import { applyTheme } from './theme.js';
import { openModal } from './modal.js';
import { openTaskSheet } from './tasksheet.js';
import { openTaskSearch } from './search.js';
import { openQuickAdd } from './quickadd.js';
import { openProjectForm } from './projectform.js';
import { openMembersLabels } from './memberslabels.js';
import { exportBackup } from './backupactions.js';
import { openShortcuts, MOD_KEY } from './shortcuts.js';
import { dueBadge, priorityBadge } from './bits.js';

/**
 * Command palette: one input over the four things that would otherwise be
 * four separate affordances — jump to a project, switch view, run an action,
 * find a task. Task results come from the same matcher the search dialog
 * uses, so "found" means the same thing in both.
 */

const MAX_TASKS = 8;
const MAX_ROWS = 40;

const GROUPS = ['操作', '前往', '项目', '任务'];

const THEMES = ['light', 'dark', 'system'];

export function openCommandPalette() {
  const route = parseRoute(location.hash);
  const projectId = route.name === 'project' ? route.id : null;

  let docs = [];
  let loading = true;
  let rows = [];
  let active = 0;

  const input = el('input.input.palette-input', {
    type: 'text',
    placeholder: '搜索项目、视图、操作或任务…',
    'aria-label': '命令面板',
    autocomplete: 'off',
    role: 'combobox',
    'aria-expanded': 'true',
    'aria-controls': 'palette-list',
    'aria-autocomplete': 'list',
    oninput: debounce(() => render(), 80),
    onkeydown: onKey,
  });

  const list = el('div.palette-list', { id: 'palette-list', role: 'listbox', 'aria-label': '搜索结果' });
  const hint = el('p.form-hint.palette-hint');

  const content = el('div.palette', {},
    el('div.filter-search.palette-field', {},
      el('span.filter-search-ic', { html: icon('search', 16, 2), 'aria-hidden': 'true' }),
      input
    ),
    list,
    hint
  );

  // ---- the things the palette can do ---------------------------------------

  function actions() {
    const items = [
      {
        label: '快速添加任务', icon: 'circlePlus', keywords: '新建 任务 添加 new task create',
        run: () => openQuickAdd({ projectId }),
      },
      {
        label: '新建项目', icon: 'plus', keywords: '创建 项目 create project',
        run: () => openProjectForm({}),
      },
      {
        label: '查找任务', icon: 'search', keywords: '搜索 查找 search find',
        run: () => openTaskSearch(),
      },
    ];
    if (projectId) {
      items.push({
        label: '成员与标签', icon: 'users', keywords: '成员 负责人 标签 assignee label',
        run: () => openMembersLabels(projectId),
      });
      /* Undo is a keyboard binding people have to be told about; naming what
         it will undo is what makes it safe to press. */
      const undoable = undoLabelFor(projectId);
      const redoable = redoLabelFor(projectId);
      items.push({
        label: undoable ? `撤销${undoable}` : '撤销 — 暂无可撤销操作',
        icon: 'undo',
        keywords: '撤销 回退 undo revert',
        sub: undoable ? `${MOD_KEY}Z` : null,
        run: () => undoProject(projectId),
      });
      if (redoable) {
        items.push({
          label: `重做${redoable}`,
          icon: 'repeat',
          keywords: '重做 恢复 redo',
          sub: `Shift ${MOD_KEY}Z`,
          run: () => redoProject(projectId),
        });
      }
    }
    const theme = store.settings.theme || 'system';
    const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    const themeNames = { light: '浅色模式', dark: '深色模式', system: '跟随系统' };
    items.push(
      {
        label: `切换主题为${themeNames[next]}`,
        icon: next === 'dark' ? 'moon' : next === 'light' ? 'sun' : 'monitor',
        keywords: '主题 深色 浅色 外观 dark light appearance theme',
        run: () => {
          applyTheme(next);
          store.updateSettings({ theme: next }).catch(() => {});
        },
      },
      {
        label: '导出全部备份', icon: 'download', keywords: '备份 导出 压缩包 backup zip save',
        run: () => exportBackup(null, { withAttachments: true }),
      },
      {
        label: '导出日历文件', icon: 'calendarClock', keywords: '日历 ics 导出 截止日期 export',
        run: () => import('./calendarexport.js').then((m) => m.openCalendarExport({ projectId })),
      },
      { label: '设置', icon: 'gear', keywords: '设置 偏好 settings preferences', run: () => { location.hash = '#/settings'; } },
      { label: '键盘快捷键', icon: 'help', keywords: '快捷键 帮助 keys help', run: () => openShortcuts() },
    );
    return items.map((a) => ({ ...a, group: '操作' }));
  }

  function views() {
    if (!projectId) {
      return [
        { group: '前往', label: '全部项目', icon: 'grid', run: () => { location.hash = '#/'; } },
        { group: '前往', label: '今天', icon: 'calendarClock', run: () => { location.hash = '#/today'; } },
        { group: '前往', label: '全部任务', icon: 'listTodo', run: () => { location.hash = '#/all'; } },
      ];
    }
    const tabs = [
      { tab: 'board', label: '看板', icon: 'board' },
      { tab: 'list', label: '列表', icon: 'listTodo' },
      { tab: 'timeline', label: '时间线', icon: 'timeline' },
      { tab: 'milestones', label: '里程碑', icon: 'flag' },
    ];
    return [
      ...tabs.map((t) => ({
        group: '前往',
        label: t.label,
        icon: t.icon,
        sub: t.tab === route.tab ? '当前视图' : null,
        run: () => { location.hash = projectHash(projectId, t.tab); },
      })),
      { group: '前往', label: '全部项目', icon: 'grid', run: () => { location.hash = '#/'; } },
      { group: '前往', label: '今天', icon: 'calendarClock', run: () => { location.hash = '#/today'; } },
      { group: '前往', label: '全部任务', icon: 'listTodo', run: () => { location.hash = '#/all'; } },
    ];
  }

  /**
   * Saved views under "Go to", for the scope the palette was opened in: the
   * shortcut-free way to reach the question you ask every morning. Applying
   * writes the same session state the chips do, so the view is already on when
   * the board renders.
   */
  function savedViews() {
    const scope = projectId ?? (route.name === 'all' ? 'all' : null);
    if (!scope) return [];
    return scopeViews(scope).map((view) => ({
      group: '前往',
      label: view.name,
      icon: view.builtIn ? 'sparkle' : 'search',
      sub: '视图',
      keywords: '视图 筛选 已保存 view filter saved',
      run: () => {
        const doc = scope === 'all' ? null : store.getDoc(scope);
        applySavedView(scope, view, doc
          ? { labelIds: doc.labels.map((l) => l.id), assigneeIds: doc.members.map((m) => m.id) }
          : null);
        // The view is already on screen, so it is told rather than rebuilt:
        // navigating to the route it is already on would do nothing at all.
        announceView(scope);
      },
    }));
  }

  function projects() {
    // The same arrangement the sidebar and the home grid show.
    return orderedProjects(store.projects).map((p) => ({
      group: '项目',
      label: p.name,
      dot: p.color,
      sub: p.archived ? '已归档' : p.pinned ? '已置顶' : null,
      run: () => { location.hash = projectHash(p.id); },
    }));
  }

  function tasks(query) {
    if (query.length < 2) return [];
    // Titles only: the palette is a jump-to, not a research tool. The search
    // dialog is where descriptions and comments are searched.
    return searchTasks(docs, query, { scope: 'titles' })
      .slice(0, MAX_TASKS).map(({ entry, doc, task }) => ({
      group: '任务',
      label: task.title || '未命名任务',
      sub: entry.name,
      dot: entry.color,
      badges: [priorityBadge(task.priority), dueBadge(task, doneColumnIds(doc).has(task.columnId))],
      run: () => openTaskSheet(entry.id, task.id),
    }));
  }

  const norm = (s) => String(s ?? '').toLowerCase();

  function build(query) {
    const q = norm(query).trim();
    const commands = [...actions(), ...views(), ...savedViews(), ...projects()];
    const matched = !q ? commands : commands
      .map((c) => {
        const hay = `${norm(c.label)} ${norm(c.sub)} ${norm(c.keywords)}`;
        const at = hay.indexOf(q);
        return at < 0 ? null : { ...c, score: norm(c.label).startsWith(q) ? 0 : at === 0 ? 1 : 2 };
      })
      .filter(Boolean)
      .sort((a, b) => a.score - b.score);
    return [...matched, ...tasks(q)].slice(0, MAX_ROWS);
  }

  // ---- rendering -----------------------------------------------------------

  function rowEl(item, index) {
    return el('div.palette-row', {
      id: `palette-row-${index}`,
      role: 'option',
      'aria-selected': index === active ? 'true' : 'false',
      className: `palette-row${index === active ? ' active' : ''}`,
      onclick: () => run(index),
      // Hovering marks the row, but must not move the list: scrolling a
      // half-visible row into view slides everything under a pointer that
      // never asked for it.
      onpointermove: () => {
        if (active === index) return;
        active = index;
        syncActive({ scroll: false });
      },
    },
      item.dot
        ? el('span.dot', { style: { background: item.dot }, 'aria-hidden': 'true' })
        : el('span.palette-ic', { html: icon(item.icon || 'circleDashed', 16, 2), 'aria-hidden': 'true' }),
      el('span.palette-label', {}, item.label),
      item.sub && el('span.palette-sub', {}, item.sub),
      item.badges && el('span.palette-badges', {}, item.badges.filter(Boolean))
    );
  }

  function syncActive({ scroll = true } = {}) {
    const nodes = [...list.querySelectorAll('.palette-row')];
    nodes.forEach((node, i) => {
      node.classList.toggle('active', i === active);
      node.setAttribute('aria-selected', i === active ? 'true' : 'false');
    });
    const current = nodes[active];
    input.setAttribute('aria-activedescendant', current?.id ?? '');
    if (scroll) current?.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    rows = build(input.value);
    active = 0;
    clear(list);
    if (!rows.length) {
      hint.textContent = loading
        ? '正在加载项目…'
        : `未找到与“${input.value.trim()}”匹配的结果。`;
      return;
    }
    hint.textContent = loading && input.value.trim().length >= 2
      ? '仍在加载任务…'
      : 'Enter 执行 · ↑ ↓ 选择';
    let group = null;
    rows.forEach((item, i) => {
      if (item.group !== group) {
        group = item.group;
        list.append(el('div.palette-group', { role: 'presentation' }, group));
      }
      list.append(rowEl(item, i));
    });
    syncActive();
  }

  function run(index) {
    const item = rows[index];
    if (!item) return;
    // Navigate (or open a dialog) before closing, so this dialog's history
    // entry is consumed rather than popped back over the destination.
    item.run();
    modal.close();
  }

  function onKey(e) {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      active = rows.length ? (active + 1) % rows.length : 0;
      syncActive();
    } else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      active = rows.length ? (active - 1 + rows.length) % rows.length : 0;
      syncActive();
    } else if (e.key === 'Home') {
      e.preventDefault(); active = 0; syncActive();
    } else if (e.key === 'End') {
      e.preventDefault(); active = Math.max(0, rows.length - 1); syncActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(active);
    }
  }

  render();
  const modal = openModal({ title: '命令面板', content, dismissOnBack: true });

  store.loadAllProjects().then((loaded) => {
    docs = loaded.docs;
    loading = false;
    if (input.isConnected) render();
  });

  setTimeout(() => input.focus(), 30);
  return modal;
}
