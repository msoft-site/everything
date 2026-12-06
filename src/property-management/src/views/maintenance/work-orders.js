/** Work orders: filterable list or board by status. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, chips, dataTable, emptyState, searchBox, statusPill, stat } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { setQuery } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { date, rememberSort, saveSort, exportCSV, displayName } from '../common.js';
import { matches } from '../../core/format.js';
import { statusLabel, isOverdue, WORK_ORDER_STATUSES, PRIORITIES } from '../../core/status.js';
import { viewToggle, filterSelect, propertyOptions, vendorOptions, memberOptions, isOpenWorkOrder } from './shared.js';

const VIEW_KEY = 'pm.workOrders.view';
const BOARD = ['new', 'assigned', 'in-progress', 'waiting', 'completed'];
const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };

const FILTERS = [
  { id: 'open', label: '未完结', match: (w) => isOpenWorkOrder(w) },
  { id: 'new', label: '新建', match: (w) => w.status === 'new' },
  { id: 'in-progress', label: '处理中', match: (w) => w.status === 'in-progress' || w.status === 'assigned' || w.status === 'waiting' },
  { id: 'completed', label: '已完成', match: (w) => w.status === 'completed' || w.status === 'closed' },
  { id: 'all', label: '全部', match: () => true },
];

/** Status menu items for a work order (used on cards and the detail page). */
export function statusMenuItems(w) {
  return WORK_ORDER_STATUSES.map((s) => ({
    label: statusLabel(s),
    checked: w.status === s,
    run: () => setStatus(w, s),
  }));
}

export function setStatus(w, status) {
  if (w.status === status) return;
  const before = { status: w.status, completedOn: w.completedOn || null };
  const changes = { status };
  if (status === 'completed' && !w.completedOn) changes.completedOn = app.today();
  if (!['completed', 'closed'].includes(status)) changes.completedOn = null;
  if (status === 'assigned' && !w.vendorId && !w.assigneeId) toast('提示：请为此工单选择供应商或负责人。');
  app.store.patch('workOrders', w.id, changes);
  toast(`工单 WO-${w.number} 已标记为${statusLabel(status)}`, { action: { label: '撤销', run: () => app.store.patch('workOrders', w.id, before) } });
}

export function priorityTag(p) {
  if (!p || p === 'normal') return null;
  return h(`span.prio.prio-${p}`, icon(p === 'urgent' ? 'flag' : p === 'high' ? 'arrow-up' : 'arrow-down', 12), statusLabel(p));
}

export function render(ctx) {
  const store = app.store;
  const state = {
    view: (() => {
      try {
        return localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'list';
      } catch {
        return 'list';
      }
    })(),
    filter: FILTERS.some((f) => f.id === ctx.query.status) ? ctx.query.status : 'open',
    q: ctx.query.q || '',
    property: ctx.query.property || '',
    vendor: ctx.query.vendor || '',
    assignee: ctx.query.assignee || '',
    priority: ctx.query.priority || '',
    sort: rememberSort('workOrders', { id: 'due', dir: 'asc' }),
  };
  const search = searchBox({
    value: state.q,
    placeholder: '搜索工单号、标题或单元',
    label: '搜索维修工单',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      body.redraw();
    },
  });
  const set = (key) => (v) => {
    state[key] = v;
    setQuery({ [key]: v });
    body.redraw();
  };

  const body = ctx.live(() => {
    const today = app.today();
    const all = store.all('workOrders');
    const base = all.filter(
      (w) =>
        (!state.property || w.propertyId === state.property) &&
        (!state.vendor || w.vendorId === state.vendor) &&
        (!state.assignee || w.assigneeId === state.assignee) &&
        (!state.priority || w.priority === state.priority) &&
        (!state.q || matches(`wo-${w.number} ${w.number} ${w.title} ${lookup.unitLabel(w.unitId) || lookup.property(w.propertyId)?.name || ''}`, state.q)),
    );
    const open = all.filter(isOpenWorkOrder);
    const overdue = open.filter((w) => isOverdue(w, today));
    const urgent = open.filter((w) => w.priority === 'urgent');
    const toolbar = h(
      'div.toolbar',
      search,
      filterSelect({ label: '房产', value: state.property, options: propertyOptions(), onChange: set('property') }),
      filterSelect({ label: '供应商', value: state.vendor, options: vendorOptions(), onChange: set('vendor') }),
      filterSelect({ label: '负责人', value: state.assignee, options: memberOptions('不限负责人'), onChange: set('assignee') }),
      filterSelect({ label: '优先级', value: state.priority, options: [{ value: '', label: '不限优先级' }, ...PRIORITIES.map((p) => ({ value: p, label: statusLabel(p) }))], onChange: set('priority') }),
      h('div.grow'),
      viewToggle({
        label: '视图布局',
        value: state.view,
        items: [
          { value: 'list', label: '列表', icon: 'list' },
          { value: 'board', label: '看板', icon: 'grid' },
        ],
        onChange: (v) => {
          state.view = v;
          try {
            localStorage.setItem(VIEW_KEY, v);
          } catch {}
          body.redraw();
        },
      }),
    );
    const stats = h(
      'div.stats.list-stats',
      stat({ label: '未完结', value: String(open.length), sub: '尚未完成', onClick: () => setFilter('open') }),
      stat({ label: '新建', value: String(open.filter((w) => w.status === 'new').length), sub: '待指派供应商或负责人', onClick: () => setFilter('new') }),
      stat({ label: '已逾期', value: String(overdue.length), sub: '超过截止日期', tone: overdue.length ? 'danger' : null }),
      stat({ label: '紧急', value: String(urgent.length), sub: '未完结紧急工单', tone: urgent.length ? 'warning' : null }),
    );
    if (!all.length) {
      return h(
        'section.card',
        emptyState({ icon: 'wrench', title: '暂无维修工单', text: '从报修到完工全流程跟踪维修进度，记录供应商、费用与现场照片。', headingLevel: 2, actions: [h('a.btn.primary', { href: '#/work-orders/new' }, icon('plus', 16), '新建工单')] }),
      );
    }
    if (state.view === 'board') {
      return [stats, h('section.card.list-card', { 'aria-label': '筛选条件' }, toolbar), board(base.filter((w) => w.status !== 'cancelled' && w.status !== 'closed'), today)];
    }
    const f = FILTERS.find((x) => x.id === state.filter) || FILTERS[0];
    const rows = base.filter(f.match);
    return [
      stats,
      h(
        'section.card.list-card',
        { 'aria-label': '维修工单列表' },
        toolbar,
        h('div.toolbar.sub-toolbar', chips({ label: '状态', selected: f.id, onSelect: setFilter, items: FILTERS.map((x) => ({ id: x.id, label: x.label, count: base.filter(x.match).length })) })),
        h('div.sr-only', { role: 'status' }, `共 ${rows.length} 笔维修工单`),
        dataTable({
          caption: '维修工单',
          rows,
          sort: state.sort,
          onSort: (s) => {
            state.sort = s;
            saveSort('workOrders', s);
            body.redraw();
          },
          rowHref: (w) => `#/work-orders/${w.id}`,
          columns: [
            { id: 'number', label: '编号', sort: (w) => w.number || 0, render: (w) => h('span.nowrap.subtle', `WO-${w.number}`) },
            { id: 'title', label: '标题', cls: 'primary-cell', sort: (w) => (w.title || '').toLowerCase(), render: (w) => h('span', h('span', w.title || '未命名'), priorityTag(w.priority)) },
            { id: 'unit', label: '单元', sort: (w) => lookup.unitLabel(w.unitId) || lookup.property(w.propertyId)?.name || '', render: (w) => (w.unitId ? lookup.unitLabel(w.unitId) : lookup.property(w.propertyId)?.name || h('span.subtle', '无')) },
            { id: 'vendor', label: '供应商', sort: (w) => displayName(lookup.vendor(w.vendorId)) || '', render: (w) => (w.vendorId ? displayName(lookup.vendor(w.vendorId)) : h('span.subtle', '无')) },
            { id: 'assignee', label: '负责人', sort: (w) => lookup.member(w.assigneeId)?.name || '', render: (w) => lookup.member(w.assigneeId)?.name || h('span.subtle', '未指派') },
            { id: 'priority', label: '优先级', sort: (w) => PRIORITY_RANK[w.priority || 'normal'], render: (w) => statusPill(w.priority || 'normal') },
            { id: 'due', label: '截止日期', sort: (w) => w.dueDate || '9999', render: (w) => dueCell(w, today) },
            { id: 'status', label: '状态', sort: (w) => WORK_ORDER_STATUSES.indexOf(w.status), render: (w) => statusPill(w.status) },
          ],
          mobile: (w) =>
            h(
              'a.mobile-row',
              { href: `#/work-orders/${w.id}` },
              h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', `WO-${w.number} ${w.title || ''}`), h('div.m-sub', [w.unitId ? lookup.unitLabel(w.unitId) : lookup.property(w.propertyId)?.name, w.dueDate ? `截止 ${date(w.dueDate, { month: 'short', day: 'numeric' })}` : null].filter(Boolean).join(' · '))),
              h('div.m-end', statusPill(w.status), priorityTag(w.priority)),
            ),
          empty: emptyState({ compact: true, icon: 'search', title: '没有匹配的维修工单', text: '请尝试其他搜索或筛选条件。', headingLevel: 3 }),
        }),
      ),
    ];
  }, ['workOrders', 'vendors', 'team', 'units', 'properties']);

  function setFilter(id) {
    state.filter = id;
    if (state.view !== 'list') state.view = 'list';
    setQuery({ status: id === 'open' ? '' : id });
    body.redraw();
  }

  const exportBtn = h(
    'button.icon-btn.bordered',
    {
      type: 'button',
      'aria-label': '导出维修工单为 CSV',
      title: '导出 CSV',
      onClick: () =>
        exportCSV('work-orders', [
          { label: '编号', value: (w) => `WO-${w.number}` },
          { label: '标题', value: (w) => w.title },
          { label: '房产', value: (w) => lookup.property(w.propertyId)?.name || '' },
          { label: '单元', value: (w) => lookup.unit(w.unitId)?.name || '' },
          { label: '供应商', value: (w) => displayName(lookup.vendor(w.vendorId)) },
          { label: '负责人', value: (w) => lookup.member(w.assigneeId)?.name || '' },
          { label: '优先级', value: (w) => statusLabel(w.priority || 'normal') },
          { label: '截止日期', value: (w) => w.dueDate || '' },
          { label: '状态', value: (w) => statusLabel(w.status) },
          { label: '完成日期', value: (w) => w.completedOn || '' },
        ], store.all('workOrders').slice().sort((a, b) => a.number - b.number)),
    },
    icon('download'),
  );

  return {
    node: h('div.page', pageHeader({ title: '维修工单', actions: [exportBtn, h('a.btn.primary', { href: '#/work-orders/new' }, icon('plus', 16), '新建工单')] }), body),
    title: '维修工单',
  };
}

function dueCell(w, today) {
  if (!w.dueDate) return h('span.subtle', '无');
  const late = isOverdue(w, today, ['completed', 'closed', 'cancelled']);
  return h(`span.nowrap${late ? '.overdue' : ''}`, late ? icon('alert', 13) : null, date(w.dueDate, { month: 'short', day: 'numeric', year: w.dueDate.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' }));
}

function board(list, today) {
  return h(
    'div.board.wo-board',
    { role: 'list', 'aria-label': '按状态分组的维修工单' },
    BOARD.map((status) => {
      const items = list.filter((w) => w.status === status).sort((a, b) => PRIORITY_RANK[a.priority || 'normal'] - PRIORITY_RANK[b.priority || 'normal'] || (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
      const shown = status === 'completed' ? items.sort((a, b) => ((a.completedOn || '') < (b.completedOn || '') ? 1 : -1)).slice(0, 8) : items;
      return h(
        'section.board-col',
        { role: 'listitem', 'aria-label': `${statusLabel(status)}，${items.length}` },
        h('header.board-head', statusPill(status), h('span.board-count', String(items.length))),
        shown.length ? h('ul.board-list', shown.map((w) => h('li', woCard(w, today)))) : h('p.board-empty', '无'),
        status === 'completed' && items.length > shown.length ? h('a.board-more', { href: '#/work-orders?status=completed' }, `查看全部 ${items.length} 笔`) : null,
      );
    }),
  );
}

function woCard(w, today) {
  return h(
    'article.board-card',
    h(
      'div.board-card-top',
      h('a.board-card-title', { href: `#/work-orders/${w.id}` }, h('span.subtle', `WO-${w.number} `), w.title || '未命名'),
      h('button.icon-btn.sm', { type: 'button', 'aria-label': `更改 WO-${w.number} 状态`, onClick: (e) => openMenu(e.currentTarget, statusMenuItems(w), { label: '状态' }) }, icon('more', 16)),
    ),
    h('div.board-card-sub', w.unitId ? lookup.unitLabel(w.unitId) : lookup.property(w.propertyId)?.name || ''),
    h(
      'div.board-card-meta',
      priorityTag(w.priority),
      w.dueDate ? dueCell(w, today) : null,
      w.vendorId ? h('span', { title: '供应商' }, icon('truck', 13), displayName(lookup.vendor(w.vendorId))) : null,
    ),
  );
}
