import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { app, lookup, canEdit } from '../app.js';
import { vehicleName, contactName } from '../core/format.js';
import { formatDate, relativeDays } from '../core/dates.js';
import { ISSUE_PRIORITIES, issueOverdue, priorityRank, statusMeta } from '../core/status.js';
import { statusPill, pill } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { vehicleCell, contactCell, options, dash } from './common.js';

export function render(ctx) {
  const store = app.store;
  const today = app.today();
  const editable = canEdit('issues');
  const late = (i) => issueOverdue(i, today, lookup.vehicle(i.vehicleId));
  return renderList(ctx, {
    key: 'issues',
    title: '故障问题',
    coll: 'issues',
    watch: ['vehicles', 'contacts'],
    csvName: 'issues',
    actions: editable ? [h('a.btn.primary', { href: '#/issues/new' }, icon('plus', 16), '上报故障')] : [],
    tabs: [
      { id: 'open', label: '未解决', filter: (i) => i.status === 'open' },
      { id: 'overdue', label: '已逾期', dot: 'red', filter: (i) => late(i) },
      { id: 'resolved', label: '已解决', filter: (i) => i.status === 'resolved' },
      { id: 'closed', label: '已关闭', filter: (i) => i.status === 'closed' },
      { id: 'all', label: '全部' },
    ],
    filters: [
      fieldFilter('vehicle', '车辆', 'vehicleId', options.vehicles({ includeArchived: true })),
      fieldFilter('priority', '优先级', 'priority', () => ISSUE_PRIORITIES.map((p) => ({ value: p.id, label: p.label, dot: p.tone }))),
      fieldFilter('assignee', '指派给', (i) => i.assigneeId || '', () => [{ value: '', label: '未指派' }, ...options.contacts()()]),
      fieldFilter('group', '车辆分组', (i) => lookup.vehicle(i.vehicleId)?.groupId || '', () => (app.settings().groups || []).map((g) => ({ value: g.id, label: g.name }))),
      fieldFilter('source', '来源', (i) => i.source?.type || 'manual', () => [
        { value: 'manual', label: '手动上报' },
        { value: 'inspection', label: '点检生成' },
      ]),
    ],
    defaultSort: { id: 'priority', dir: 'desc' },
    search: (i) => [`#${i.number}`, i.summary, i.description, vehicleName(lookup.vehicle(i.vehicleId)), i.reportedBy, ...(i.labels || [])].join(' '),
    rowHref: (i) => `#/issues/${i.id}`,
    columns: [
      { id: 'priority', label: '优先级', render: (i) => statusPill('priority', i.priority), sort: (i) => priorityRank(i.priority) * 1e8 + (1e8 - Number(i.number || 0)), csv: (i) => statusMeta('priority', i.priority).label },
      { id: 'issue', label: '故障描述', fixed: true, render: (i) => h('span.cell-text', h('span.cell-title', h('span.subtle', `#${i.number} `), i.summary), i.description ? h('span.cell-sub.max-40', i.description) : null), sort: (i) => Number(i.number), csv: (i) => `#${i.number} ${i.summary}` },
      { id: 'vehicle', label: '车辆', render: (i) => vehicleCell(i.vehicleId, { sub: false }), sort: (i) => vehicleName(lookup.vehicle(i.vehicleId)), csv: (i) => vehicleName(lookup.vehicle(i.vehicleId)) },
      { id: 'status', label: '状态', render: (i) => (late(i) ? pill('已逾期', 'red') : statusPill('issue', i.status)), sort: (i) => (late(i) ? 'a' : i.status), csv: (i) => i.status },
      { id: 'reported', label: '上报日期', render: (i) => h('span', formatDate(i.reportedDate), h('span.cell-sub', i.reportedBy || '')), sort: (i) => i.reportedDate },
      { id: 'assignee', label: '指派给', render: (i) => (i.assigneeId ? contactCell(i.assigneeId) : dash()), sort: (i) => contactName(lookup.contact(i.assigneeId)) },
      { id: 'due', label: '截止日期', render: (i) => (i.dueDate ? h('span', formatDate(i.dueDate), i.status === 'open' ? h('span.cell-sub', relativeDays(i.dueDate, today)) : null) : dash()), sort: (i) => i.dueDate || '' },
      { id: 'source', label: '来源', render: (i) => (i.source?.type === 'inspection' ? h('a', { href: `#/inspections/${i.source.id}` }, '点检生成') : h('span.subtle', '手动上报')), sort: (i) => i.source?.type || '' },
      { id: 'labels', label: '标签', hidden: true, render: (i) => h('span.cell-labels', (i.labels || []).map((l) => h('span.mini-tag', l))), sort: (i) => (i.labels || []).join(',') },
    ],
    mobile: (i) => h('div.grow', h('div.row', h('strong.grow.truncate', `#${i.number} ${i.summary}`), statusPill('priority', i.priority)), h('div.subtle.truncate', `${vehicleName(lookup.vehicle(i.vehicleId))} · ${relativeDays(i.reportedDate, today)}`)),
    bulk: editable
      ? [
          { label: '标记已解决', icon: 'circle-check', run: (rows) => setStatus(rows, 'resolved') },
          { label: '关闭故障', icon: 'circle-x', run: (rows) => setStatus(rows, 'closed') },
          {
            label: '指派',
            icon: 'user-check',
            run: (rows, btn) =>
              new Promise((resolve) => {
                openMenu(btn, [{ label: '未指派', run: () => apply(null) }, ...options.contacts()().map((c) => ({ label: c.label, run: () => apply(c.value) }))], { label: '指派给' });
                function apply(cid) {
                  for (const i of rows) store.patch('issues', i.id, { assigneeId: cid });
                  toast(`已指派 ${rows.length} 个故障`);
                  resolve(true);
                }
              }),
          },
        ]
      : null,
    empty: { icon: 'warning', title: '暂无故障问题', text: '记录驾驶员和点检发现的车辆异常，确保每个问题都能跟踪闭环。', action: () => h('a.btn.primary', { href: '#/issues/new' }, icon('plus', 16), '上报故障') },
  });

  function setStatus(rows, status) {
    const date = app.today();
    // Issues already resolved or closed keep how and when that happened.
    const open = rows.filter((i) => store.get('issues', i.id)?.status === 'open');
    for (const i of open) store.patch('issues', i.id, { status, resolvedAt: date, resolution: status === 'resolved' ? { type: 'note', note: '', date } : null });
    toast(`已将 ${open.length} 个故障设为${status === 'resolved' ? '已解决' : '已关闭'}`);
  }
}
