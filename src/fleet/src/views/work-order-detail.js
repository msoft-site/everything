import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { openMenu } from '../ui/menu.js';
import { formatDate, relativeDays } from '../core/dates.js';
import { reopenWorkOrder } from '../core/actions.js';
import { WORK_ORDER_STATUSES, statusMeta } from '../core/status.js';
import { statusPill, pill } from '../ui/components.js';
import { detailHeader, kvList, sectionCard, vehicleCell, vendorCell, contactCell, attachmentsPanel, commentsPanel, emptyPage, moreMenuButton, meterText, deleteWithUndo } from './common.js';
import { lineItemsView, linkedView } from './service-doc.js';
import { completeDialog } from './service-form.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('workOrders', id)) return emptyPage('未找到维修工单', '该工单可能已被删除。');
  const get = () => store.get('workOrders', id);
  const editable = canEdit('workOrders');

  const header = ctx.live(() => {
    const w = get();
    if (!w) return null;
    const today = app.today();
    const done = w.status === 'completed';
    const late = w.dueDate && w.dueDate < today && !done && w.status !== 'cancelled';
    return detailHeader({
      back: { label: '维修工单', href: '#/work-orders' },
      title: `工单 #${w.number}`,
      meta: [statusPill('workOrder', w.status), late ? pill('已逾期', 'red') : null, statusPill('repair', w.repairClass), vehicleCell(w.vehicleId, { sub: false }), w.assigneeId ? h('span.row.gap-4', icon('user', 14), contactCell(w.assigneeId)) : null],
      actions: editable
        ? [
            done
              ? h('button.btn', { type: 'button', onClick: () => (reopenWorkOrder(store, w), toast('工单已重新打开')) }, icon('rotate', 15), '重新打开')
              : h('button.btn.primary', { type: 'button', onClick: () => completeDialog(w) }, icon('circle-check', 16), '完成工单'),
            !done
              ? h('button.btn', { type: 'button', onClick: (e) => openMenu(e.currentTarget, WORK_ORDER_STATUSES.filter((s) => s.id !== 'completed').map((s) => ({ label: s.label, checked: s.id === w.status, run: () => s.id !== w.status && (store.patch('workOrders', id, { status: s.id }), toast(`状态已设为“${s.label}”`)) })), { label: '状态' }) }, '状态', icon('chevron-down', 15))
              : null,
            h('a.btn', { href: `#/work-orders/${id}/edit` }, icon('pencil', 15), '编辑'),
            moreMenuButton([
              { label: '打印', icon: 'printer', run: () => print() },
              store.get('serviceEntries', w.serviceEntryId) ? { label: '查看维保记录', icon: 'wrench', run: () => navigate(`/service/${w.serviceEntryId}`) } : null,
              { label: '删除工单', icon: 'trash', danger: true, run: () => deleteWithUndo('workOrders', w, { label: '工单', message: store.get('serviceEntries', w.serviceEntryId) ? '此工单将被删除，其关联的维保记录将保留在历史中。' : null, onDeleted: () => navigate('/work-orders') }) },
            ]),
          ]
        : [h('button.btn', { type: 'button', onClick: () => print() }, icon('printer', 15), '打印')],
    });
  }, ['workOrders', 'vehicles', 'contacts', 'serviceEntries']);

  const body = ctx.live(() => {
    const w = get();
    if (!w) return null;
    const v = lookup.vehicle(w.vehicleId);
    const today = app.today();
    return h(
      'div.col',
      sectionCard('详细信息', kvList([
        ['车辆', vehicleCell(w.vehicleId)],
        ['状态', `${statusMeta('workOrder', w.status).label}${w.completedDate ? `（${formatDate(w.completedDate)}）` : ''}`],
        ['开单日期', formatDate(w.issueDate)],
        ['计划开始', w.startDate ? formatDate(w.startDate) : null],
        ['预计完工', w.dueDate ? `${formatDate(w.dueDate)}${w.status !== 'completed' ? `（${relativeDays(w.dueDate, today)}）` : ''}` : null],
        ['里程读数', w.meter != null ? meterText(w.meter, v) : null],
        ['负责人', w.assigneeId ? contactCell(w.assigneeId) : null],
        ['供应商', w.vendorId ? vendorCell(w.vendorId) : '内部维修'],
        ['发票/采购单号', w.invoiceNumber],
        ['维修说明', w.notes ? h('span.pre-wrap', w.notes) : null],
        ['维保记录', w.serviceEntryId ? (store.get('serviceEntries', w.serviceEntryId) ? h('a', { href: `#/service/${w.serviceEntryId}` }, '在维保历史中查看') : h('span.subtle', '已从维保历史中删除')) : null],
      ])),
      lineItemsView(w),
      linkedView(w),
    );
  }, ['workOrders', 'issues', 'reminders', 'serviceTasks', 'parts', 'serviceEntries']);

  return { node: h('div.page.detail-page', header, h('div.two-col', body, h('div.col', attachmentsPanel('workOrders', id), commentsPanel('workOrders', id)))), title: `工单 #${get().number}` };
}
