/** "Log or add" actions, shared by the create menu, search, and shortcuts. */
import { navigate } from '../ui/router.js';
import { isFamily, isManager } from '../app.js';
import { ACTIVITY_TYPES } from '../core/activities.js';

export function createActions() {
  if (isFamily()) return [];
  const log = (type) => () => import('./log.js').then((m) => m.openLogActivity({ type }));
  const quick = ['photo', 'meal', 'nap', 'toilet', 'note'].map((id) => {
    const t = ACTIVITY_TYPES.find((x) => x.id === id);
    return { label: `记录${t.short || t.label}`, icon: t.icon, run: log(id) };
  });
  return [
    { label: '记录照护动态', icon: 'notebook-pen', run: () => import('./log.js').then((m) => m.openLogActivity()), hint: 'N' },
    ...quick,
    { separator: true },
    { label: '签到/签退', icon: 'user-check', run: () => navigate('/attendance') },
    { label: '添加幼儿', icon: 'baby', run: () => navigate('/children/new') },
    { label: '添加家长/接送人', icon: 'user-plus', run: () => import('./families.js').then((m) => m.openGuardianForm()) },
    isManager() ? { label: '添加教职工', icon: 'id-card', run: () => import('./staff.js').then((m) => m.openStaffForm()) } : null,
    { label: '添加日程活动', icon: 'calendar-plus', run: () => import('./calendar.js').then((m) => m.openEventForm()) },
    { label: '发布园所公告', icon: 'megaphone', run: () => import('./messages.js').then((m) => m.openAnnouncementForm()) },
    isManager() ? { label: '新建账单', icon: 'receipt', run: () => import('./billing.js').then((m) => m.openInvoiceForm()) } : null,
    isManager() ? { label: '登记收款', icon: 'wallet', run: () => import('./billing.js').then((m) => m.openPaymentForm()) } : null,
  ].filter(Boolean);
}
