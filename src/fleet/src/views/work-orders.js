import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate, setQuery } from '../ui/router.js';
import { vehicleName, contactName, matches } from '../core/format.js';
import { formatDate, relativeDays } from '../core/dates.js';
import { docTotals } from '../core/totals.js';
import { WORK_ORDER_STATUSES, REPAIR_CLASSES, statusMeta } from '../core/status.js';
import { statusPill, pill, avatar, segmented } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { vehicleCell, contactCell, money, options, dash, vehicleThumb } from './common.js';
import { completeDialog } from './service-form.js';
import { colorFor } from '../core/format.js';

function viewToggle(current) {
  return segmented({
    label: '视图',
    value: current,
    items: [
      { value: 'list', icon: 'layout-list', label: '列表' },
      { value: 'board', icon: 'kanban', label: '看板' },
    ],
    onChange: (id) => id !== current && navigate(`/work-orders${id === 'board' ? '?view=board' : ''}`),
  });
}

export function render(ctx) {
  const store = app.store;
  const today = app.today();
  const editable = canEdit('workOrders');
  const late = (w) => w.dueDate && w.dueDate < today && w.status !== 'completed' && w.status !== 'cancelled';
  const addBtn = editable ? h('a.btn.primary', { href: '#/work-orders/new' }, icon('plus', 16), '新建工单') : null;
  if (ctx.query.view === 'board') return board(ctx, addBtn);
  return renderList(ctx, {
    key: 'work-orders',
    title: '维修工单',
    coll: 'workOrders',
    watch: ['vehicles', 'contacts', 'vendors'],
    csvName: 'work-orders',
    actions: [viewToggle('list'), addBtn],
    tabs: [
      { id: 'active', label: '进行中', filter: (w) => w.status !== 'completed' && w.status !== 'cancelled' },
      { id: 'open', label: '待处理', dot: 'blue', filter: (w) => w.status === 'open' },
      { id: 'in_progress', label: '维修中', filter: (w) => w.status === 'in_progress' },
      { id: 'on_hold', label: '已挂起', dot: 'orange', filter: (w) => w.status === 'on_hold' },
      { id: 'completed', label: '已完成', filter: (w) => w.status === 'completed' },
      { id: 'all', label: '全部' },
    ],
    filters: [
      fieldFilter('vehicle', '车辆', 'vehicleId', options.vehicles({ includeArchived: true })),
      fieldFilter('assignee', '负责人', (w) => w.assigneeId || '', () => [{ value: '', label: '未指派' }, ...options.contacts()()]),
      fieldFilter('vendor', '供应商', (w) => w.vendorId || '', () => [{ value: '', label: '内部维修' }, ...options.vendors()()]),
      fieldFilter('class', '维修类别', 'repairClass', () => REPAIR_CLASSES.map((c) => ({ value: c.id, label: c.label }))),
    ],
    defaultSort: { id: 'number', dir: 'desc' },
    search: (w) => [`#${w.number}`, vehicleName(lookup.vehicle(w.vehicleId)), w.notes, contactName(lookup.contact(w.assigneeId)), ...(w.lineItems || []).map((li) => lookup.taskName(li.taskId) || li.description)].join(' '),
    rowHref: (w) => `#/work-orders/${w.id}`,
    columns: [
      { id: 'number', label: '编号', render: (w) => h('strong', `#${w.number}`), sort: (w) => Number(w.number) },
      { id: 'vehicle', label: '车辆', render: (w) => vehicleCell(w.vehicleId, { sub: false }), sort: (w) => vehicleName(lookup.vehicle(w.vehicleId)), csv: (w) => vehicleName(lookup.vehicle(w.vehicleId)) },
      { id: 'status', label: '状态', render: (w) => h('span.row.gap-4', statusPill('workOrder', w.status), late(w) ? pill('已逾期', 'red') : null), sort: (w) => WORK_ORDER_STATUSES.findIndex((s) => s.id === w.status), csv: (w) => statusMeta('workOrder', w.status).label },
      { id: 'class', label: '维修类别', render: (w) => statusPill('repair', w.repairClass), sort: (w) => w.repairClass, csv: (w) => statusMeta('repair', w.repairClass).label },
      { id: 'tasks', label: '维保项目', render: (w) => h('span.truncate', (w.lineItems || []).map((li) => lookup.taskName(li.taskId) || li.description).filter(Boolean).join('、') || '-') },
      { id: 'issued', label: '开单日期', render: (w) => formatDate(w.issueDate), sort: (w) => w.issueDate },
      { id: 'due', label: '预计完工', render: (w) => (w.dueDate ? h('span', formatDate(w.dueDate), w.status !== 'completed' ? h('span.cell-sub', relativeDays(w.dueDate, today)) : null) : dash()), sort: (w) => w.dueDate || '' },
      { id: 'assignee', label: '负责人', render: (w) => (w.assigneeId ? contactCell(w.assigneeId) : dash()), sort: (w) => contactName(lookup.contact(w.assigneeId)) },
      { id: 'vendor', label: '供应商', hidden: true, render: (w) => lookup.vendorName(w.vendorId) || '内部维修', sort: (w) => lookup.vendorName(w.vendorId) },
      { id: 'total', label: '总费用', align: 'r', render: (w) => h('span.money', money(docTotals(w).total)), sort: (w) => docTotals(w).total, csv: (w) => (docTotals(w).total / 100).toFixed(2) },
    ],
    mobile: (w) => h('div.grow', h('div.row', h('strong.grow.truncate', `#${w.number} ${vehicleName(lookup.vehicle(w.vehicleId))}`), statusPill('workOrder', w.status)), h('div.subtle.truncate', `${formatDate(w.issueDate)} · ${money(docTotals(w).total)}`)),
    empty: { icon: 'clipboard', title: '暂无维修工单', text: '安排维修与保养任务，指派维修技师并全程跟踪进度。', action: () => h('a.btn.primary', { href: '#/work-orders/new' }, icon('plus', 16), '新建工单') },
  });
}

/** Kanban board by status. Drag a card, or use its menu, to change status. */
function board(ctx, addBtn) {
  const store = app.store;
  const editable = canEdit('workOrders');
  const COLS = ['open', 'in_progress', 'on_hold', 'completed'];
  let q = ctx.query.q || '';
  const search = h('input.input.sm', { type: 'search', value: q, placeholder: '搜索工单', 'aria-label': '搜索工单' });
  search.addEventListener('input', () => {
    q = search.value;
    setQuery({ q });
    boardNode.redraw();
  });

  function move(w, status) {
    if (w.status === status) return;
    if (status === 'completed') {
      completeDialog(w);
      return;
    }
    store.patch('workOrders', w.id, { status, completedDate: null });
    toast(`工单 #${w.number} 已移至“${statusMeta('workOrder', status).label}”`);
  }

  const boardNode = ctx.live(() => {
    const today = app.today();
    const all = store.all('workOrders').filter((w) => !q || matches(`#${w.number} ${vehicleName(lookup.vehicle(w.vehicleId))} ${w.notes || ''}`, q));
    return h(
      'div.board',
      COLS.map((st) => {
        let cards = all.filter((w) => w.status === st);
        if (st === 'completed') cards = cards.sort((a, b) => String(b.completedDate).localeCompare(String(a.completedDate))).slice(0, 15);
        else cards = cards.sort((a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')));
        const meta = statusMeta('workOrder', st);
        const col = h(
          'section.board-col',
          { 'aria-label': meta.label, dataset: { status: st } },
          h('header.board-head', h(`span.dot-status.${meta.tone}`, meta.label), h('span.tab-count', String(all.filter((w) => w.status === st).length))),
          h(
            'ul.board-cards',
            cards.map((w) => {
              const late = w.dueDate && w.dueDate < today && st !== 'completed';
              const card = h(
                'li.board-card',
                { draggable: editable ? 'true' : null, dataset: { id: w.id } },
                h('div.row', vehicleThumb(lookup.vehicle(w.vehicleId), 'sm'), h('a.grow.truncate.board-title', { href: `#/work-orders/${w.id}` }, `#${w.number} ${vehicleName(lookup.vehicle(w.vehicleId))}`)),
                h('div.board-tasks.truncate', (w.lineItems || []).map((li) => lookup.taskName(li.taskId) || li.description).filter(Boolean).join('、') || '暂无项目'),
                h(
                  'div.row.board-foot',
                  statusPill('repair', w.repairClass),
                  st === 'completed' ? (w.completedDate ? h('span.small.subtle', formatDate(w.completedDate)) : null) : w.dueDate ? h(`span.small${late ? '.danger-text' : '.subtle'}`, `截止 ${relativeDays(w.dueDate, today)}`) : null,
                  h('span.grow'),
                  w.assigneeId ? avatar(contactName(lookup.contact(w.assigneeId)), { color: colorFor(w.assigneeId), size: 'sm', title: contactName(lookup.contact(w.assigneeId)) }) : null,
                  editable
                    ? h('button.icon-btn.sm', { type: 'button', 'aria-label': `移动工单 ${w.number}`, onClick: (e) => openMenu(e.currentTarget, COLS.filter((c) => c !== st).map((c) => ({ label: `移至${statusMeta('workOrder', c).label}`, run: () => move(w, c) })), { align: 'end' }) }, icon('more', 15))
                    : null,
                ),
              );
              card.addEventListener('dragstart', (e) => {
                e.dataTransfer.setData('text/plain', w.id);
                e.dataTransfer.effectAllowed = 'move';
                card.classList.add('dragging');
              });
              card.addEventListener('dragend', () => card.classList.remove('dragging'));
              return card;
            }),
            cards.length ? null : h('li.board-empty', '暂无工单'),
          ),
        );
        if (editable) {
          col.addEventListener('dragover', (e) => {
            e.preventDefault();
            col.classList.add('drop');
          });
          col.addEventListener('dragleave', (e) => !col.contains(e.relatedTarget) && col.classList.remove('drop'));
          col.addEventListener('drop', (e) => {
            e.preventDefault();
            col.classList.remove('drop');
            const w = store.get('workOrders', e.dataTransfer.getData('text/plain'));
            if (w) move(w, st);
          });
        }
        return col;
      }),
    );
  }, ['workOrders', 'vehicles', 'contacts']);

  return {
    node: h('div.page.board-page', h('header.page-header', h('div.titles', h('h1', '维修工单')), h('div.actions', viewToggle('board'), addBtn)), h('div.board-toolbar', h('div.input-affix.search.grid-search', icon('search', 15), search)), boardNode),
    title: '维修工单',
  };
}
