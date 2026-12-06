/**
 * Tasks: outstanding and completed work across the firm, filtered by due
 * date, assignee, and priority, with bulk complete, reassign, and delete.
 * Task list templates can be applied to a matter in one step.
 */
import '../styles/calendar-tasks.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, meId } from '../app.js';
import { pageHeader, segmented, searchBox, select, dataTable, emptyState, field, textInput } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { formDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { matterLink, userChip, dueLabel, priorityPill, matterPicker, rememberSort, saveSort } from './common.js';
import { openTaskDialog, toggleTask } from './dialogs.js';
import { matches, pluralize } from '../core/format.js';
import { addDays, namedRange, formatDate, today as dayOf } from '../core/dates.js';
import { tasksFromList } from '../core/matters.js';

const DUE_OPTIONS = [
  { value: 'all', label: '全部日期' },
  { value: 'overdue', label: '已逾期' },
  { value: 'due', label: '今天或已逾期' },
  { value: 'today', label: '今天' },
  { value: 'tomorrow', label: '明天' },
  { value: 'week', label: '本周' },
  { value: 'month', label: '本月' },
  { value: 'none', label: '无截止日期' },
];

const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };

export function render(ctx) {
  const store = app.store;
  const state = {
    status: ctx.query.status === 'completed' ? 'completed' : 'outstanding',
    due: DUE_OPTIONS.some((o) => o.value === ctx.query.due) ? ctx.query.due : 'all',
    who: ctx.query.who || (meId() ? 'me' : 'all'),
    priority: ctx.query.priority || '',
    q: ctx.query.q || '',
  };

  const header = pageHeader({
    title: '任务待办',
    actions: [
      h('button.btn', { type: 'button', onClick: () => applyTaskList() }, icon('list-todo', 16), h('span.hide-sm', '应用任务清单')),
      h(
        'button.btn.primary',
        { type: 'button', onClick: () => openTaskDialog({ assigneeId: state.who !== 'me' && state.who !== 'all' && state.who !== 'none' ? state.who : undefined }) },
        icon('plus', 16),
        '新建任务',
      ),
    ],
  });

  // ---- Filters ------------------------------------------------------------------

  const statusWrap = h('div');
  const dueSel = select({ name: 'due', value: state.due, 'aria-label': '截止日期', options: DUE_OPTIONS });
  dueSel.addEventListener('change', () => {
    state.due = dueSel.value;
    setQuery({ due: state.due === 'all' ? '' : state.due });
    refresh();
  });
  const whoSel = select({
    name: 'who',
    value: state.who,
    'aria-label': '负责人',
    options: [
      { value: 'me', label: '分配给我的' },
      { value: 'all', label: '全部人员' },
      { value: 'none', label: '未分配' },
      ...lookup.activeUsers().map((u) => ({ value: u.id, label: u.name })),
    ],
  });
  whoSel.addEventListener('change', () => {
    state.who = whoSel.value;
    setQuery({ who: state.who });
    refresh();
  });
  const prioSel = select({
    name: 'priority',
    value: state.priority,
    'aria-label': '优先级',
    options: [
      { value: '', label: '全部优先级' },
      { value: 'high', label: '高' },
      { value: 'normal', label: '普通' },
      { value: 'low', label: '低' },
    ],
  });
  prioSel.addEventListener('change', () => {
    state.priority = prioSel.value;
    setQuery({ priority: state.priority });
    refresh();
  });
  const search = searchBox({
    value: state.q,
    placeholder: '搜索任务',
    label: '搜索任务',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      setRows();
    },
  });

  function dueMatch(t, today) {
    const d = t.dueDate;
    switch (state.due) {
      case 'overdue':
        return !!d && d < today && !t.done;
      case 'due':
        return !!d && d <= today && !t.done;
      case 'today':
        return d === today;
      case 'tomorrow':
        return d === addDays(today, 1);
      case 'week':
      case 'month': {
        const [a, b] = namedRange(state.due, today, app.settings().weekStart);
        return !!d && d >= a && d <= b;
      }
      case 'none':
        return !d;
      default:
        return true;
    }
  }

  function rows() {
    const today = app.today();
    const me = meId();
    return store.all('tasks').filter((t) => {
      if (state.status === 'completed' ? !t.done : t.done) return false;
      if (state.who === 'me' && t.assigneeId !== me) return false;
      if (state.who === 'none' && t.assigneeId) return false;
      if (state.who !== 'me' && state.who !== 'all' && state.who !== 'none' && t.assigneeId !== state.who) return false;
      if (state.priority && (t.priority || 'normal') !== state.priority) return false;
      if (!dueMatch(t, today)) return false;
      if (state.q) {
        const m = t.matterId ? lookup.matter(t.matterId) : null;
        if (!matches(`${t.name} ${t.description || ''} ${m ? `${m.displayNumber} ${m.description}` : ''}`, state.q)) return false;
      }
      return true;
    });
  }

  // ---- Table -------------------------------------------------------------------------

  const checkBtn = (t) =>
    h(
      `button.task-check${t.done ? '.done' : ''}`,
      {
        type: 'button',
        'aria-pressed': String(!!t.done),
        'aria-label': `${t.done ? '标记为未完成' : '标记为已完成'}：${t.name}`,
        title: t.done ? '标记为未完成' : '标记为已完成',
        onClick: () => toggleTask(t),
      },
      icon('check', 14),
    );

  const nameCell = (t) =>
    h(
      'button.task-name',
      { type: 'button', onClick: () => openTaskDialog({ task: t }), title: t.description || t.name },
      h(`span.task-title${t.done ? '.done' : ''}`, t.name),
      t.description ? h('span.task-desc', t.description) : null,
    );

  const columns = [
    { id: 'done', label: '', srLabel: '完成状态', fixed: true, width: '48px', render: checkBtn },
    { id: 'name', label: '任务', fixed: true, width: '34%', render: nameCell, sort: (t) => t.name.toLowerCase() },
    { id: 'matter', label: '案件', render: (t) => (t.matterId ? matterLink(t.matterId) : h('span.subtle', '无')), sort: (t) => lookup.matter(t.matterId)?.displayNumber || '' },
    { id: 'assignee', label: '负责人', render: (t) => userChip(t.assigneeId), sort: (t) => lookup.userName(t.assigneeId) },
    { id: 'due', label: '截止日期', render: (t) => dueLabel(t, app.today()), sort: (t) => t.dueDate || '' },
    { id: 'priority', label: '优先级', render: (t) => priorityPill(t.priority) || h('span.subtle', '普通'), sort: (t) => PRIORITY_RANK[t.priority || 'normal'] },
    { id: 'completed', label: '完成时间', hidden: true, render: (t) => (t.completedAt ? formatDate(dayOf(new Date(t.completedAt))) : ''), sort: (t) => t.completedAt || '' },
  ];

  const bulk = h('div.bulk-bar', { hidden: true });
  const table = dataTable({
    caption: '任务待办',
    columns,
    columnsKey: 'tasks',
    sort: rememberSort('tasks', { id: 'due', dir: 'asc' }),
    onSort: (s) => saveSort('tasks', s),
    selectable: true,
    onSelectionChange: drawBulk,
    rowClass: (t) => (!t.done && t.dueDate && t.dueDate < app.today() ? 'overdue' : ''),
    mobile: (t) =>
      h(
        'div.task-row',
        checkBtn(t),
        h(
          'button.task-name.grow',
          { type: 'button', onClick: () => openTaskDialog({ task: t }) },
          h(`span.task-title${t.done ? '.done' : ''}`, t.name),
          h('span.task-desc', [t.matterId ? lookup.matter(t.matterId)?.displayNumber : '', lookup.userName(t.assigneeId)].filter(Boolean).join(' · ')),
        ),
        h('span.task-due', dueLabel(t, app.today())),
      ),
    empty: () =>
      store.all('tasks').length
        ? emptyState({
            compact: true,
            icon: state.status === 'completed' ? 'check-check' : 'circle-check',
            title: state.status === 'completed' ? '没有匹配的已完成任务' : '暂无待办任务',
            text: state.status === 'completed' ? '请尝试调整日期、负责人或搜索关键词。' : '当前筛选条件下没有未完成的任务。',
            headingLevel: 3,
          })
        : emptyState({
            icon: 'list-checks',
            title: '暂无任务',
            text: '追踪每个案件的截止期限和后续跟进事项。可通过“应用任务清单”一次性添加整套待办。',
            actions: [h('button.btn.primary', { type: 'button', onClick: () => openTaskDialog() }, icon('plus', 16), '新建任务')],
            headingLevel: 3,
          }),
    footer: (list) => {
      const today = app.today();
      const overdue = list.filter((t) => !t.done && t.dueDate && t.dueDate < today).length;
      return [h('span', '共 ', h('strong', String(list.length)), ' 项任务'), overdue ? h('span.text-danger', h('strong', String(overdue)), ' 项逾期') : null];
    },
  });

  function drawBulk(sel) {
    bulk.hidden = !sel.size;
    if (!sel.size) return;
    const chosen = () => [...sel].map((id) => store.get('tasks', id)).filter(Boolean);
    // Redrawn on every refresh, so keep keyboard focus on the same button.
    const focused = bulk.contains(document.activeElement) ? document.activeElement.textContent : null;
    bulk.replaceChildren(
      h('span', `已选择 ${sel.size} 项`),
      h('div.spacer'),
      state.status === 'outstanding'
        ? h('button.btn.sm', { type: 'button', onClick: () => bulkComplete(chosen(), true) }, icon('check', 15), '完成')
        : h('button.btn.sm', { type: 'button', onClick: () => bulkComplete(chosen(), false) }, icon('rotate-ccw', 15), '重新打开'),
      h(
        'button.btn.sm',
        {
          type: 'button',
          onClick: (e) =>
            openMenu(e.currentTarget, [
              { heading: '分配给' },
              ...lookup.activeUsers().map((u) => ({ label: u.name, run: () => bulkAssign(chosen(), u.id) })),
              { separator: true },
              { label: '未分配', run: () => bulkAssign(chosen(), null) },
            ]),
        },
        icon('user', 15),
        '重新分配',
        icon('chevron-down', 14),
      ),
      h('button.btn.sm.danger-text', { type: 'button', onClick: () => bulkDelete(chosen()) }, icon('trash', 15), '删除'),
      h('button.btn.sm.ghost', { type: 'button', onClick: () => table.clearSelection() }, '清除'),
    );
    if (focused !== null) ([...bulk.querySelectorAll('button')].find((x) => x.textContent === focused) || bulk.querySelector('button'))?.focus();
  }

  function bulkComplete(list, done) {
    const me = meId();
    const prev = list.map((t) => ({ id: t.id, done: t.done, completedAt: t.completedAt || null, completedBy: t.completedBy || null }));
    for (const t of list) store.patch('tasks', t.id, { done, completedAt: done ? new Date().toISOString() : null, completedBy: done ? me : null });
    table.clearSelection();
    toast(`已${done ? '完成' : '重新打开'} ${list.length} 项任务`, { action: { label: '撤销', run: () => prev.forEach((p) => store.patch('tasks', p.id, p)) } });
  }

  function bulkAssign(list, userId) {
    const prev = list.map((t) => ({ id: t.id, assigneeId: t.assigneeId || null }));
    for (const t of list) store.patch('tasks', t.id, { assigneeId: userId });
    table.clearSelection();
    toast(`已将 ${list.length} 项任务分配给 ${userId ? lookup.userName(userId) : '未分配'}`, { action: { label: '撤销', run: () => prev.forEach((p) => store.patch('tasks', p.id, p)) } });
  }

  function bulkDelete(list) {
    store.bulkRemove(
      'tasks',
      list.map((t) => t.id),
    );
    table.clearSelection();
    toast(`已删除 ${list.length} 项任务`, { action: { label: '撤销', run: () => list.forEach((t) => store.restore('tasks', t)) } });
  }

  function drawStatus() {
    const all = store.all('tasks');
    let open = 0;
    for (const t of all) if (!t.done) open++;
    const focused = statusWrap.contains(document.activeElement);
    statusWrap.replaceChildren(
      segmented({
        label: '任务状态',
        value: state.status,
        items: [
          { value: 'outstanding', label: '待办', count: open },
          { value: 'completed', label: '已完成', count: all.length - open },
        ],
        onChange: (v) => {
          state.status = v;
          setQuery({ status: v === 'outstanding' ? '' : v });
          table.clearSelection();
          refresh();
        },
      }),
    );
    // The switcher is rebuilt with fresh counts; keep keyboard focus on it.
    if (focused) statusWrap.querySelector('[aria-checked="true"]')?.focus();
  }

  /** The table drops selected rows that left the list, so the bulk bar redraws with it. */
  function setRows() {
    table.setRows(rows());
    drawBulk(table.selected);
  }

  function refresh() {
    drawStatus();
    setRows();
  }
  refresh();
  ctx.watch(['tasks', 'matters', 'users'], refresh);

  return {
    title: '任务待办',
    node: h(
      'div.page.fill',
      header,
      h('section.card.list-card', { 'aria-label': '任务列表' }, h('div.toolbar', statusWrap, search, h('div.spacer'), dueSel, whoSel, prioSel, table.columnsButton()), bulk, table.node),
    ),
  };
}

/** Pick a task list template and a matter, then create its tasks. */
export function applyTaskList({ matterId = '' } = {}) {
  const store = app.store;
  const lists = store.all('taskLists');
  if (!lists.length) {
    toast('暂无任务清单。请先在“设置 · 任务清单”中创建。', { type: 'info', duration: 6000 });
    return Promise.resolve(null);
  }
  const matter = matterPicker({ value: matterId, required: true, includeClosed: false });
  const listSel = select({ name: 'listId', value: lists[0].id, options: lists.map((l) => ({ value: l.id, label: `${l.name} (${(l.items || []).length} 项任务)` })) });
  const preview = h('ul.tasklist-preview');
  const drawPreview = () => {
    const l = store.get('taskLists', listSel.value);
    preview.replaceChildren(
      ...(l?.items || []).map((it) =>
        h(
          'li',
          icon('square', 14),
          h('span.grow', it.name),
          it.dueOffset === null || it.dueOffset === undefined || it.dueOffset === '' ? null : h('span.subtle.small', Number(it.dueOffset) === 0 ? '当天' : `第 ${it.dueOffset} 天`),
        ),
      ),
    );
  };
  listSel.addEventListener('change', drawPreview);
  drawPreview();
  return formDialog({
    title: '应用任务清单',
    subtitle: '将清单中的所有任务批量创建到指定案件，截止日期从开始日期起算。',
    body: h(
      'div.stack',
      field('任务清单', listSel, { required: true }),
      field('案件', matter, { required: true }),
      field('开始日期', textInput({ name: 'start', type: 'date', value: app.today() }), { required: true }),
      preview,
    ),
    submitLabel: '创建任务',
    onSubmit: (fd) => {
      const m = store.get('matters', matter.value);
      if (!m) {
        matter.input.setAttribute('aria-invalid', 'true');
        matter.input.focus();
        return false;
      }
      const list = store.get('taskLists', fd.get('listId'));
      const tasks = tasksFromList(list, m, fd.get('start') || app.today(), (id) => lookup.user(id)?.active !== false);
      store.bulkPut('tasks', tasks);
      toast(`已向 ${m.displayNumber || '该案件'} 添加 ${tasks.length} 项任务`);
      return tasks;
    },
  });
}
