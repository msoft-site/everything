import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { vehicleName } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { deleteServiceEntry } from '../core/actions.js';
import { statusPill } from '../ui/components.js';
import { detailHeader, kvList, sectionCard, vehicleCell, vendorCell, attachmentsPanel, commentsPanel, emptyPage, moreMenuButton, meterText } from './common.js';
import { lineItemsView, linkedView } from './service-doc.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('serviceEntries', id)) return emptyPage('未找到该维保记录', '可能已被删除。');
  const get = () => store.get('serviceEntries', id);
  const editable = canEdit('serviceEntries');
  const header = ctx.live(() => {
    const e = get();
    if (!e) return null;
    return detailHeader({
      back: { label: '维保记录', href: '#/service' },
      title: `${formatDate(e.date)} 维保记录`,
      meta: [vehicleCell(e.vehicleId, { sub: false }), e.meter != null ? h('span', meterText(e.meter, lookup.vehicle(e.vehicleId))) : null, statusPill('repair', e.repairClass), store.get('workOrders', e.workOrderId) ? h('a', { href: `#/work-orders/${e.workOrderId}` }, `来自工单 #${store.get('workOrders', e.workOrderId).number}`) : null],
      actions: [
        h('button.btn', { type: 'button', onClick: () => print() }, icon('printer', 15), '打印'),
        editable ? h('a.btn', { href: `#/service/${id}/edit` }, icon('pencil', 15), '编辑') : null,
        editable
          ? moreMenuButton([
              {
                label: '删除维保记录',
                icon: 'trash',
                danger: true,
                run: async () => {
                  if (!(await confirmDialog({ title: '删除维保记录？', message: '关联的里程读数将被移除，且由此完成的维保提醒记录也将撤销。', confirmLabel: '删除', danger: true }))) return;
                  deleteServiceEntry(store, id);
                  toast('维保记录已删除');
                  navigate('/service');
                },
              },
            ])
          : null,
      ],
    });
  }, ['serviceEntries', 'vehicles', 'workOrders']);
  const body = ctx.live(() => {
    const e = get();
    if (!e) return null;
    return h(
      'div.col',
      sectionCard('详细信息', kvList([
        ['车辆', vehicleCell(e.vehicleId)],
        ['开始日期', e.startDate ? formatDate(e.startDate) : null],
        ['完成日期', formatDate(e.date)],
        ['里程', e.meter != null ? meterText(e.meter, lookup.vehicle(e.vehicleId)) : null],
        ['供应商', e.vendorId ? vendorCell(e.vendorId) : '内部车间'],
        ['单据号/参考号', e.reference],
        ['备注', e.notes ? h('span.pre-wrap', e.notes) : null],
      ])),
      lineItemsView(e),
      linkedView(e),
    );
  }, ['serviceEntries', 'issues', 'reminders', 'serviceTasks', 'parts']);
  return { node: h('div.page.detail-page', header, h('div.two-col', body, h('div.col', attachmentsPanel('serviceEntries', id, { title: '单据与照片' }), commentsPanel('serviceEntries', id)))), title: `维保记录：${vehicleName(lookup.vehicle(get().vehicleId))}` };
}
