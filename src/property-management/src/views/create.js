/** The "New" menu, shared by the rail button, the palette and the N key. */
import { navigate } from '../ui/router.js';

const tx = () => import('./transactions/dialogs.js');

export function createActions() {
  return [
    {
      heading: '租赁业务',
      items: [
        { label: '房产项目', icon: 'building', run: () => navigate('/properties/new') },
        { label: '租约', icon: 'file-signature', run: () => navigate('/leases/new') },
        { label: '租户', icon: 'user-plus', run: () => navigate('/tenants/new') },
        { label: '租房申请人', icon: 'contact', run: () => navigate('/applicants/new') },
      ],
    },
    {
      heading: '资金财务',
      items: [
        { label: '记录收款', icon: 'hand-coins', run: () => tx().then((m) => m.receivePaymentDialog()) },
        { label: '向租户记账收费', icon: 'receipt-text', run: () => tx().then((m) => m.chargeDialog()) },
        { label: '应付账单', icon: 'receipt', run: () => tx().then((m) => m.billDialog()) },
        { label: '费用支出', icon: 'wallet', run: () => tx().then((m) => m.expenseDialog()) },
        { label: '记账凭证', icon: 'book', run: () => tx().then((m) => m.journalDialog()) },
      ],
    },
    {
      heading: '日常运营',
      items: [
        { label: '报修工单', icon: 'wrench', run: () => navigate('/work-orders/new') },
        { label: '待办任务', icon: 'list-checks', run: () => navigate('/tasks/new') },
        { label: '供应商', icon: 'truck', run: () => navigate('/vendors/new') },
        { label: '房产业主', icon: 'briefcase', run: () => navigate('/owners/new') },
      ],
    },
  ];
}

/** Flat list for the command palette. */
export function createActionList() {
  return createActions().flatMap((g) => g.items);
}
