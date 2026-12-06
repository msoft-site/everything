import { navigate } from '../ui/router.js';

/** Everything that can be added from the quick add menu and the palette. */
export function createActions() {
  // navigate() shows the page again even when the address is unchanged,
  // so a second quick add from the same page still opens its dialog.
  const go = (href) => () => navigate(href);
  return [
    { group: 'daily', coll: 'inspections', label: '开始点检', icon: 'clipboard-check', run: go('#/inspections/start') },
    { group: 'daily', coll: 'issues', label: '故障问题', icon: 'warning', run: go('#/issues/new') },
    { group: 'daily', coll: 'fuel', label: '油耗/充电记录', icon: 'fuel', run: go('#/fuel/new') },
    { group: 'daily', coll: 'meters', label: '里程读数', icon: 'gauge', run: go('#/meters?new=1') },
    { group: 'service', coll: 'workOrders', label: '维修工单', icon: 'clipboard', run: go('#/work-orders/new') },
    { group: 'service', coll: 'serviceEntries', label: '维保记录', icon: 'wrench', run: go('#/service/new') },
    { group: 'service', coll: 'reminders', label: '维保提醒', icon: 'bell', run: go('#/reminders/new') },
    { group: 'service', coll: 'renewals', label: '续期提醒', icon: 'calendar-clock', run: go('#/renewals?new=1') },
    { group: 'service', coll: 'expenses', label: '费用记录', icon: 'receipt', run: go('#/expenses?new=1') },
    { group: 'records', coll: 'vehicles', label: '车辆', icon: 'truck', run: go('#/vehicles/new') },
    { group: 'records', coll: 'contacts', label: '联系人', icon: 'user', run: go('#/contacts/new') },
    { group: 'records', coll: 'vendors', label: '供应商', icon: 'store', run: go('#/vendors/new') },
    { group: 'records', coll: 'parts', label: '配件', icon: 'package', run: go('#/parts/new') },
    { group: 'records', coll: 'purchaseOrders', label: '采购订单', icon: 'cart', run: go('#/purchase-orders/new') },
  ];
}
