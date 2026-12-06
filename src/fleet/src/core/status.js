/**
 * Labels and color tones for every status the app shows. Tones map to the
 * pill styles: green, orange, red, blue, gray, purple, teal.
 */

export const ISSUE_STATUSES = [
  { id: 'open', label: '待处理', tone: 'orange' },
  { id: 'resolved', label: '已解决', tone: 'green' },
  { id: 'closed', label: '已关闭', tone: 'gray' },
];

export const ISSUE_PRIORITIES = [
  { id: 'none', label: '无优先级', tone: 'gray', rank: 0 },
  { id: 'low', label: '低', tone: 'blue', rank: 1 },
  { id: 'medium', label: '中', tone: 'orange', rank: 2 },
  { id: 'high', label: '高', tone: 'red', rank: 3 },
  { id: 'critical', label: '紧急', tone: 'red', rank: 4 },
];

export const WORK_ORDER_STATUSES = [
  { id: 'open', label: '待处理', tone: 'blue' },
  { id: 'in_progress', label: '进行中', tone: 'purple' },
  { id: 'on_hold', label: '已暂停', tone: 'orange' },
  { id: 'completed', label: '已完成', tone: 'green' },
  { id: 'cancelled', label: '已取消', tone: 'gray' },
];

/** Repair priority class: why the work was done. */
export const REPAIR_CLASSES = [
  { id: 'scheduled', label: '计划内', tone: 'green' },
  { id: 'non_scheduled', label: '计划外', tone: 'orange' },
  { id: 'emergency', label: '紧急抢修', tone: 'red' },
];

export const REMINDER_STATUSES = [
  { id: 'overdue', label: '已逾期', tone: 'red' },
  { id: 'due_soon', label: '即将到期', tone: 'orange' },
  { id: 'upcoming', label: '未到期', tone: 'gray' },
  { id: 'snoozed', label: '已延后', tone: 'blue' },
];

export const PO_STATUSES = [
  { id: 'draft', label: '草稿', tone: 'gray' },
  { id: 'ordered', label: '已下单', tone: 'blue' },
  { id: 'partial', label: '部分收货', tone: 'orange' },
  { id: 'received', label: '已收货', tone: 'green' },
  { id: 'cancelled', label: '已取消', tone: 'gray' },
];

export const OWNERSHIP = [
  { id: 'owned', label: '自有' },
  { id: 'leased', label: '融资租赁' },
  { id: 'rented', label: '短期租用' },
  { id: 'customer', label: '客户托管' },
];

export const CONTACT_ROLES = [
  { id: 'operator', label: '驾驶员' },
  { id: 'technician', label: '维修技师' },
  { id: 'manager', label: '车队主管' },
  { id: 'employee', label: '普通员工' },
];

export const VENDOR_KINDS = [
  { id: 'fuel', label: '加油站' },
  { id: 'service', label: '维修厂' },
  { id: 'parts', label: '配件商' },
  { id: 'charging', label: '充电站' },
  { id: 'tires', label: '轮胎服务' },
  { id: 'towing', label: '道路救援' },
  { id: 'other', label: '其他' },
];

const BY_KIND = {
  issue: ISSUE_STATUSES,
  priority: ISSUE_PRIORITIES,
  workOrder: WORK_ORDER_STATUSES,
  repair: REPAIR_CLASSES,
  reminder: REMINDER_STATUSES,
  po: PO_STATUSES,
};

export function statusMeta(kind, id) {
  return BY_KIND[kind]?.find((s) => s.id === id) || { id, label: id ? String(id).replace(/_/g, ' ') : '未知', tone: 'gray' };
}

/** Vehicle status from the fleet's configurable list. */
export function vehicleStatusMeta(settings, id) {
  const s = settings?.vehicleStatuses?.find((x) => x.id === id);
  return s ? { id: s.id, label: s.label, tone: s.color || 'gray' } : { id, label: id ? String(id).replace(/_/g, ' ') : '无状态', tone: 'gray' };
}

export function priorityRank(id) {
  return ISSUE_PRIORITIES.find((p) => p.id === id)?.rank ?? 0;
}

/** Open issues past their due date (or due meter). */
export function issueOverdue(issue, today, vehicle = null) {
  if (issue.status !== 'open') return false;
  if (issue.dueDate && issue.dueDate < today) return true;
  if (issue.dueMeter && vehicle && Number(vehicle.meter) >= Number(issue.dueMeter)) return true;
  return false;
}
