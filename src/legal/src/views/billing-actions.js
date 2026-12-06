/** Bill workflow actions shared by the bills list and the bill page. */
import { app } from '../app.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { billPaid } from '../core/finance.js';
import { billActivityIds, nextApprovalStatus } from '../core/billing-ops.js';
import { addDays, diffDays } from '../core/dates.js';

const store = () => app.store;

/** Make a bill's activities unbilled again (when it is voided or deleted). */
export function releaseActivities(bill, lineFilter = () => true) {
  const s = store();
  const lines = (bill.lines || []).filter(lineFilter);
  for (const id of billActivityIds({ lines })) {
    const a = s.get('activities', id);
    if (a && a.billId === bill.id) s.patch('activities', id, { billId: null });
  }
  const m = s.get('matters', bill.matterId);
  if (m?.billing?.flatFeeBilled && lines.some((l) => l.kind === 'flat' && !l.activityId)) s.patch('matters', m.id, (cur) => ({ ...cur, billing: { ...cur.billing, flatFeeBilled: false } }));
}

/**
 * Fields for a bill being issued. A generated draft whose dates were never
 * set by hand is issued as of today, keeping its payment terms, so a draft
 * held for review isn't overdue the moment it goes out.
 */
function issuedFields(b, now) {
  const fields = { status: 'issued', approvedAt: b.approvedAt || now };
  const today = app.today();
  if (b.autoDates && b.issueDate < today) Object.assign(fields, { issueDate: today, dueDate: addDays(today, diffDays(b.issueDate, b.dueDate)) });
  if (b.autoDates) fields.autoDates = false;
  return fields;
}

export function approveBills(list) {
  const now = new Date().toISOString();
  let issued = 0;
  for (const b of list) {
    const next = nextApprovalStatus(b.status);
    if (next === 'issued') issued++;
    store().patch('bills', b.id, next === 'issued' ? { ...issuedFields(b, now), approvedAt: now } : { status: next, approvedAt: now });
  }
  // Drafts move to pending approval; pending bills are approved and issued.
  const submitted = list.length - issued;
  toast(
    list.length === 1
      ? `账单 #${list[0].number} ${issued ? '已审批并开具' : '已提交审批'}`
      : [issued ? `已审批并开具 ${issued} 份账单` : '', submitted ? `已提交审批 ${submitted} 份账单` : ''].filter(Boolean).join('，'),
  );
}

export function issueBills(list) {
  const now = new Date().toISOString();
  for (const b of list) store().patch('bills', b.id, issuedFields(b, now));
  toast(list.length === 1 ? `已开具账单 #${list[0].number}` : `已开具 ${list.length} 份账单`);
}

/** Void bills without payments; their work becomes unbilled again. Resolves true when done. */
export async function voidBills(list) {
  list = list.filter((b) => b.status !== 'void');
  if (!list.length) return false;
  const blockedByPayments = () => {
    const pays = store().all('payments');
    const paid = list.find((b) => billPaid(b, pays) > 0);
    if (paid) toast(`账单 #${paid.number} 已有收款记录，请先删除其收款记录后再作废。`, { type: 'error', duration: 6000 });
    return !!paid;
  };
  if (blockedByPayments()) return false;
  const ok = await confirmDialog({
    title: list.length === 1 ? `作废账单 #${list[0].number}？` : `作废这 ${list.length} 份账单？`,
    message: '作废的账单将保留记录且余额清零，其中包含的工时与费用将恢复为未开票状态，以便后续重新开票。',
    confirmLabel: '作废',
    danger: true,
  });
  if (!ok) return false;
  // A payment, a void, or a delete may have arrived while the question was open.
  list = list.map((b) => store().get('bills', b.id)).filter((b) => b && b.status !== 'void');
  if (!list.length || blockedByPayments()) return false;
  const now = new Date().toISOString();
  for (const b of list) {
    releaseActivities(b);
    store().patch('bills', b.id, { status: 'void', voidedAt: now });
  }
  toast(list.length === 1 ? `已作废账单 #${list[0].number}` : `已作废 ${list.length} 份账单`);
  return true;
}

/** Delete draft or pending bills; their work becomes unbilled again. */
export async function deleteDrafts(list) {
  list = list.filter((b) => b.status === 'draft' || b.status === 'pending');
  if (!list.length) return false;
  const ok = await confirmDialog({
    title: list.length === 1 ? `删除草稿账单 #${list[0].number}？` : `删除这 ${list.length} 份草稿账单？`,
    message: '其中包含的工时与费用将恢复为未开票状态。',
    confirmLabel: '删除',
    danger: true,
  });
  if (!ok) return false;
  // Only bills that are still drafts (one may have been issued meanwhile).
  list = list.map((b) => store().get('bills', b.id)).filter((b) => b && (b.status === 'draft' || b.status === 'pending'));
  if (!list.length) return false;
  for (const b of list) releaseActivities(b);
  store().bulkRemove(
    'bills',
    list.map((b) => b.id),
  );
  toast(list.length === 1 ? '已删除草稿账单' : `已删除 ${list.length} 份草稿账单`);
  return true;
}
