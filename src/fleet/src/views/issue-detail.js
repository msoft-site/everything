import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit, canDelete } from '../app.js';
import { navigate } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { openFormDialog } from '../ui/form.js';
import { toast } from '../ui/toast.js';
import { vehicleName } from '../core/format.js';
import { formatDate, relativeDays, timeAgo } from '../core/dates.js';
import { issueOverdue } from '../core/status.js';
import { statusPill, pill } from '../ui/components.js';
import { detailHeader, kvList, sectionCard, vehicleCell, contactCell, attachmentsPanel, commentsPanel, emptyPage, moreMenuButton, deleteWithUndo, meterText, dash } from './common.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('issues', id)) return emptyPage('未找到该故障问题', '可能已被删除。');
  const get = () => store.get('issues', id);
  const editable = canEdit('issues');

  const header = ctx.live(() => {
    const i = get();
    if (!i) return null;
    const today = app.today();
    const late = issueOverdue(i, today, lookup.vehicle(i.vehicleId));
    return detailHeader({
      back: { label: '故障问题', href: '#/issues' },
      title: h('span', h('span.subtle', `#${i.number} `), i.summary),
      meta: [late ? pill('已逾期', 'red') : statusPill('issue', i.status), statusPill('priority', i.priority), vehicleCell(i.vehicleId, { sub: false }), h('span.subtle', `${relativeDays(i.reportedDate, today)}${i.reportedBy ? ` · ${i.reportedBy} 上报` : '上报'}`)],
      actions: editable
        ? [
            i.status === 'open'
              ? h('button.btn.primary', { type: 'button', onClick: (e) => resolveMenu(e.currentTarget, i) }, icon('circle-check', 16), '解决', icon('chevron-down', 15))
              : h('button.btn', { type: 'button', onClick: () => (store.patch('issues', id, { status: 'open', resolvedAt: null, resolution: null }), toast('故障已重新打开')) }, icon('rotate', 15), '重新打开'),
            h('a.btn', { href: `#/issues/${id}/edit` }, icon('pencil', 15), '编辑'),
            i.status === 'open' || canDelete('issues')
              ? moreMenuButton([
                  i.status === 'open' ? { label: '无需维修直接关闭', icon: 'circle-x', run: () => closeIssue(i) } : null,
                  canDelete('issues') ? { label: '删除故障', icon: 'trash', danger: true, run: () => deleteWithUndo('issues', i, { label: '故障问题', meterSource: 'issue', onDeleted: () => navigate('/issues') }) } : null,
                ])
              : null,
          ]
        : [],
    });
  }, ['issues', 'vehicles', 'contacts']);

  const body = ctx.live(() => {
    const i = get();
    if (!i) return null;
    const v = lookup.vehicle(i.vehicleId);
    const res = i.resolution;
    return h(
      'div.col',
      sectionCard(
        '详细信息',
        kvList([
          ['车辆', vehicleCell(i.vehicleId)],
          ['摘要', i.summary],
          ['详细描述', i.description ? h('span.pre-wrap', i.description) : null],
          ['优先级', statusPill('priority', i.priority)],
          ['上报信息', `${formatDate(i.reportedDate)}${i.reportedBy ? ` · ${i.reportedBy}` : ''}`],
          ['指派给', i.assigneeId ? contactCell(i.assigneeId) : null],
          ['截止条件', [i.dueDate ? formatDate(i.dueDate) : '', i.dueMeter ? meterText(i.dueMeter, v) : ''].filter(Boolean).join(' 或 ')],
          ['来源', i.source?.type === 'inspection' ? h('a', { href: `#/inspections/${i.source.id}` }, '点检不合格项') : '手动上报'],
          ['标签', (i.labels || []).length ? h('span.cell-labels', i.labels.map((l) => h('span.mini-tag', l))) : null],
        ]),
      ),
      i.status !== 'open'
        ? sectionCard(
            i.status === 'resolved' ? '解决情况' : '已关闭',
            kvList([
              ['日期', i.resolvedAt ? formatDate(i.resolvedAt) : null],
              ['解决方式', res?.type === 'service' ? (store.get('serviceEntries', res.id) ? h('a', { href: `#/service/${res.id}` }, '维保记录') : h('span.subtle', '已删除的维保记录')) : res?.type === 'workOrder' ? (store.get('workOrders', res.id) ? h('a', { href: `#/work-orders/${res.id}` }, '维修工单') : h('span.subtle', '已删除的维修工单')) : res?.type === 'note' ? '备注说明' : null],
              ['说明', res?.note || null],
            ]),
          )
        : null,
    );
  }, ['issues', 'vehicles', 'contacts', 'serviceEntries', 'workOrders']);

  function resolveMenu(anchor, i) {
    openMenu(
      anchor,
      [
        canEdit('serviceEntries') ? { label: '关联维保记录', description: '录入已完成维修的维保记录', icon: 'wrench', run: () => navigate(`/service/new?vehicle=${i.vehicleId}&issue=${i.id}`) } : null,
        canEdit('workOrders') ? { label: '创建维修工单', description: '在维修车间安排检修工单', icon: 'clipboard', run: () => navigate(`/work-orders/new?vehicle=${i.vehicleId}&issue=${i.id}`) } : null,
        { label: '填写解决说明', description: '标记为已解决并记录处理情况', icon: 'message', run: () => noteResolve(i) },
      ],
      { label: '解决故障', align: 'end' },
    );
  }

  function noteResolve(i) {
    openFormDialog({
      title: `解决故障 #${i.number}`,
      record: { date: app.today() },
      fields: [
        { id: 'date', label: '解决日期', type: 'date', required: true },
        { id: 'note', label: '处理说明', type: 'textarea', rows: 3, span: 2 },
      ],
      saveLabel: '标记已解决',
      onSave: (v) => {
        if (!get()) return toast('该故障已被删除。', { type: 'error' });
        store.put('issues', { ...get(), status: 'resolved', resolvedAt: v.date, resolution: { type: 'note', note: v.note, date: v.date } });
        toast('故障已解决');
      },
    });
  }

  function closeIssue(i) {
    openFormDialog({
      title: `关闭故障 #${i.number}`,
      intro: '关闭无需维修的问题，例如重复上报或误报。',
      record: {},
      fields: [{ id: 'note', label: '关闭原因', type: 'textarea', rows: 2, span: 2 }],
      saveLabel: '关闭故障',
      onSave: (v) => {
        if (!get()) return toast('该故障已被删除。', { type: 'error' });
        store.put('issues', { ...get(), status: 'closed', resolvedAt: app.today(), resolution: { type: 'note', note: v.note, date: app.today() } });
        toast('故障已关闭');
      },
    });
  }

  const i0 = get();
  return {
    node: h('div.page.detail-page', header, h('div.two-col', body, h('div.col', attachmentsPanel('issues', id, { title: '照片与文档' }), commentsPanel('issues', id)))),
    title: `故障 #${i0.number}`,
  };
}

export { vehicleName, timeAgo, dash };
