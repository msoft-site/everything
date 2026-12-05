/**
 * Shift-swap request logic. A swap asks to move one shift from its current
 * assignee to another employee. Lifecycle: pending -> approved | declined |
 * cancelled. Approving a swap reassigns the shift.
 */
import {
  availabilityStatus,
  findConflicts,
  shiftNetMinutes,
  weeklyMinutes,
  AVAILABILITY,
} from './scheduling.js';
import { formatHours, startOfWeek } from '../lib/time.js';
import { ruleViolations } from './rules.js';

export const SWAP_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DECLINED: 'declined',
  CANCELLED: 'cancelled',
};

/**
 * Builds a swap request for `shift`, targeting `toEmployeeId`.
 * Throws when the request is structurally invalid. A snapshot of the shift
 * is embedded so history remains readable if the shift is later deleted.
 */
export function createSwapRequest({ shift, toEmployeeId, reason = '', id, now }) {
  if (!shift) throw new Error('请选择班次。');
  if (!shift.assigneeId) throw new Error('仅已分配的班次可以发起换班。');
  if (!toEmployeeId) throw new Error('请选择接班员工。');
  if (toEmployeeId === shift.assigneeId) {
    throw new Error('该班次已分配给该员工。');
  }
  return {
    id,
    shiftId: shift.id,
    fromEmployeeId: shift.assigneeId,
    toEmployeeId,
    reason: String(reason).trim(),
    status: SWAP_STATUS.PENDING,
    createdAt: now ?? null,
    resolvedAt: null,
    shiftSnapshot: { date: shift.date, start: shift.start, end: shift.end, role: shift.role },
  };
}

/**
 * Non-blocking checks for a proposed swap: schedule conflicts,
 * availability, the receiving employee's weekly hour limit (when
 * `employees` is provided), the optional working-time limits (when
 * `rules` is), and attendance already taken for the shift (when
 * `attendance` is). Returns { ok, warnings }.
 */
export function evaluateSwap({
  shift,
  toEmployeeId,
  shifts,
  availability,
  employees,
  attendance = null,
  rules = null,
}) {
  const warnings = [];
  const conflicts = findConflicts(shift, shifts, toEmployeeId);
  if (conflicts.length > 0) {
    warnings.push('接班员工在该时段已有重叠班次。');
  }
  const status = availabilityStatus(shift, availability?.[toEmployeeId]);
  if (status === AVAILABILITY.UNAVAILABLE) {
    warnings.push('接班员工在该时段标记为不可用。');
  } else if (status === AVAILABILITY.PARTIAL) {
    warnings.push('该班次仅部分符合接班员工的可用时间。');
  }
  const employee = employees?.find((e) => e.id === toEmployeeId);
  if (employee?.maxHours != null) {
    const others = shifts.filter((s) => s.id !== shift.id);
    const projected =
      weeklyMinutes(others, toEmployeeId, startOfWeek(shift.date)) + shiftNetMinutes(shift);
    if (projected > employee.maxHours * 60) {
      warnings.push(
        `接班后 ${employee.name} 该周工时将达 ${formatHours(projected)}，超过每周 ${employee.maxHours} 小时上限。`
      );
    }
  }
  if (rules) {
    const others = shifts.filter((s) => s.id !== shift.id);
    for (const violation of ruleViolations({ ...shift, assigneeId: toEmployeeId }, toEmployeeId, others, rules, {
      name: employee?.name ?? '接班员工',
    })) {
      warnings.push(violation.message);
    }
  }
  if (attendance?.[shift.id]) {
    warnings.push(
      `该班次已有的考勤记录将归属给 ${
        employee?.name ?? '接班员工'
      }。`
    );
  }
  return { ok: warnings.length === 0, warnings };
}

/** Returns a resolved copy of the swap. Only pending swaps can be resolved. */
export function resolveSwap(swap, status, now) {
  if (swap.status !== SWAP_STATUS.PENDING) {
    throw new Error('该换班申请已处理。');
  }
  if (![SWAP_STATUS.APPROVED, SWAP_STATUS.DECLINED, SWAP_STATUS.CANCELLED].includes(status)) {
    throw new Error(`无效的处理结果：${status}`);
  }
  return { ...swap, status, resolvedAt: now ?? null };
}

/**
 * Applies an approved swap to the shift list, returning a new list with the
 * shift reassigned. Throws when the shift no longer matches the request.
 */
export function applySwap(swap, shifts) {
  const shift = shifts.find((s) => s.id === swap.shiftId);
  if (!shift) throw new Error('该申请关联的班次已不存在。');
  if (shift.assigneeId !== swap.fromEmployeeId) {
    throw new Error('自提交申请以来，该班次已重新分配给其他人。');
  }
  return shifts.map((s) => (s.id === swap.shiftId ? { ...s, assigneeId: swap.toEmployeeId } : s));
}

export function pendingSwaps(swaps) {
  return swaps.filter((s) => s.status === SWAP_STATUS.PENDING);
}
