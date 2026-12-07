/** The "Create" menu, shared by the rail button, the palette and the N key. */
import { navigate } from '../ui/router.js';

export function createActions() {
  return [
    { label: '客户', icon: 'user-plus', run: () => navigate('/clients/new') },
    { label: '服务请求', icon: 'inbox', run: () => navigate('/requests/new') },
    { label: '报价单', icon: 'file-pen', run: () => navigate('/quotes/new') },
    { label: '工单', icon: 'hammer', run: () => navigate('/jobs/new') },
    { label: '发票', icon: 'receipt-text', run: () => navigate('/invoices/new') },
    { label: '收款记录', icon: 'wallet', run: () => import('./payments.js').then((m) => m.recordPaymentDialog()) },
    { label: '费用记录', icon: 'receipt', run: () => import('./expenses.js').then((m) => m.expenseDialog()) },
    { label: '任务或日程', icon: 'calendar-plus', run: () => import('./schedule.js').then((m) => m.eventDialog()) },
  ];
}
