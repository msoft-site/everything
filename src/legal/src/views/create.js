/** Everything the "Create new" menu and the command palette can create. */
import { navigate, currentRoute } from '../ui/router.js';

/** The matter in view, so new records default to it. */
function contextMatter() {
  const r = currentRoute();
  return r.name === 'matter' ? r.params.id : '';
}

export function createActions() {
  const matterId = contextMatter();
  return [
    { id: 'time', label: '工时记录', icon: 'clock', hint: 'T', run: () => import('./dialogs.js').then((m) => m.openActivityDialog({ kind: 'time', matterId })) },
    { id: 'expense', label: '费用记录', icon: 'receipt', run: () => import('./dialogs.js').then((m) => m.openActivityDialog({ kind: 'expense', matterId })) },
    { id: 'flat', label: '固定费用', icon: 'dollar', run: () => import('./dialogs.js').then((m) => m.openActivityDialog({ kind: 'flat', matterId })) },
    { separator: true },
    { id: 'matter', label: '案件', icon: 'briefcase', run: () => navigate('/matters/new') },
    { id: 'contact', label: '联系人', icon: 'contact', run: () => navigate('/contacts/new') },
    { id: 'task', label: '任务', icon: 'square-check', run: () => import('./dialogs.js').then((m) => m.openTaskDialog({ matterId })) },
    { id: 'event', label: '日程', icon: 'calendar-plus', run: () => import('./dialogs.js').then((m) => m.openEventDialog({ matterId })) },
    { separator: true },
    { id: 'payment', label: '收款', icon: 'hand-coins', run: () => import('./money-dialogs.js').then((m) => m.openPaymentDialog({ matterId: matterId || null })) },
    { id: 'trust', label: '托管存款', icon: 'vault', run: () => import('./money-dialogs.js').then((m) => m.openTrustDialog({ type: 'deposit', matterId })) },
    { id: 'bill', label: '账单', icon: 'receipt-text', run: () => navigate(matterId ? `/billing/new?matter=${matterId}` : '/billing/new') },
    { separator: true },
    { id: 'phone', label: '通话记录', icon: 'phone', run: () => import('./dialogs.js').then((m) => m.openLogDialog({ kind: 'phone', matterId })) },
    { id: 'email', label: '邮件记录', icon: 'mail', run: () => import('./dialogs.js').then((m) => m.openLogDialog({ kind: 'email', matterId })) },
    { id: 'message', label: '内部消息', icon: 'message', run: () => import('./dialogs.js').then((m) => m.openLogDialog({ kind: 'message', matterId })) },
    { id: 'note', label: '备注', icon: 'sticky-note', run: () => import('./dialogs.js').then((m) => m.openNoteDialog({ matterId })) },
    { id: 'document', label: '文档', icon: 'file-up', run: () => navigate(matterId ? `/matters/${matterId}?tab=documents&upload=1` : '/documents?upload=1') },
    { separator: true },
    { id: 'conflict', label: '利益冲突检索', icon: 'shield-check', run: () => import('./dialogs.js').then((m) => m.openConflictCheck()) },
  ];
}
