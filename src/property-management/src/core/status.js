/**
 * Every status shown as a pill, with its label and tone. Tones map to CSS
 * classes: neutral, info, success, warning, danger, accent.
 */
export const STATUS_META = {
  // Leases
  draft: { label: '草稿', tone: 'neutral' },
  future: { label: '待生效', tone: 'info' },
  active: { label: '履约中', tone: 'success' },
  past: { label: '已结束', tone: 'neutral' },
  eviction: { label: '清退处理中', tone: 'danger' },
  // Renewals
  'not-started': { label: '未开始', tone: 'neutral' },
  offered: { label: '已发续租邀约', tone: 'info' },
  accepted: { label: '续租中', tone: 'success' },
  declined: { label: '即将搬离', tone: 'warning' },
  // Units
  occupied: { label: '已出租', tone: 'success' },
  vacant: { label: '空置', tone: 'warning' },
  listed: { label: '招租中', tone: 'info' },
  // Work orders and tasks
  new: { label: '新建', tone: 'info' },
  assigned: { label: '已派单', tone: 'accent' },
  'in-progress': { label: '处理中', tone: 'accent' },
  waiting: { label: '等待中', tone: 'warning' },
  completed: { label: '已完成', tone: 'success' },
  closed: { label: '已关闭', tone: 'neutral' },
  cancelled: { label: '已取消', tone: 'neutral' },
  deferred: { label: '已延后', tone: 'neutral' },
  // Bills
  due: { label: '待支付', tone: 'info' },
  partial: { label: '部分已付', tone: 'warning' },
  overdue: { label: '已逾期', tone: 'danger' },
  paid: { label: '已付清', tone: 'success' },
  void: { label: '已作废', tone: 'neutral' },
  // Applicants
  screening: { label: '背景审核中', tone: 'accent' },
  approved: { label: '已通过', tone: 'success' },
  rejected: { label: '已拒绝', tone: 'danger' },
  withdrawn: { label: '已撤回', tone: 'neutral' },
  converted: { label: '已签约', tone: 'success' },
  // Inspections
  scheduled: { label: '已预约', tone: 'info' },
  // Reconciliations
  open: { label: '对账中', tone: 'warning' },
  reconciled: { label: '已平账', tone: 'success' },
  // Messages
  sent: { label: '已发送', tone: 'success' },
  failed: { label: '发送失败', tone: 'danger' },
  logged: { label: '已记录', tone: 'neutral' },
  // Priority
  low: { label: '低', tone: 'neutral' },
  normal: { label: '普通', tone: 'info' },
  high: { label: '高', tone: 'warning' },
  urgent: { label: '紧急', tone: 'danger' },
};

export function statusLabel(status) {
  return STATUS_META[status]?.label || String(status || '');
}

export function statusTone(status) {
  return STATUS_META[status]?.tone || 'neutral';
}

export const WORK_ORDER_STATUSES = ['new', 'assigned', 'in-progress', 'waiting', 'completed', 'closed', 'cancelled'];
export const TASK_STATUSES = ['new', 'in-progress', 'waiting', 'completed', 'deferred', 'closed'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const APPLICANT_STATUSES = ['new', 'screening', 'approved', 'rejected', 'withdrawn', 'converted'];

export const TASK_KINDS = [
  { id: 'todo', label: '待办事项' },
  { id: 'resident', label: '住户请求' },
  { id: 'owner', label: '业主请求' },
  { id: 'contact', label: '联系请求' },
];

export function taskKindLabel(id) {
  return TASK_KINDS.find((k) => k.id === id)?.label || '待办事项';
}

/** Overdue: has a due date in the past and is not finished. */
export function isOverdue(record, today, done = ['completed', 'closed', 'cancelled', 'deferred']) {
  return !!record.dueDate && record.dueDate < today && !done.includes(record.status);
}
