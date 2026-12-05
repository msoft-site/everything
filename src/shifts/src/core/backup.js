/**
 * Full-dataset backup: serializes every collection plus settings into a
 * single JSON document, and validates such documents before an import
 * replaces the live data.
 */

export const BACKUP_SCHEMA_VERSION = 1;

const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The complete dataset as a plain object ready for JSON.stringify. */
export function buildBackup(state, { exportedAt = new Date().toISOString() } = {}) {
  // shareSite points at a hosting resource owned by the exporting account;
  // after an import into another account it would be wrong or dangling.
  const { shareSite, ...settings } = state.settings ?? {};
  return {
    app: 'shifts',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    employees: state.employees,
    shifts: state.shifts,
    availability: state.availability,
    swaps: state.swaps,
    attendance: state.attendance,
    settings,
  };
}

/**
 * Checks that `data` is a backup this app can restore. Returns a list of
 * human-readable problems; empty means the file is usable.
 */
export function validateBackup(data) {
  if (!isPlainObject(data) || data.app !== 'shifts') {
    return ['此文件不是排班管理的备份文件。'];
  }
  if (!Number.isInteger(data.schemaVersion) || data.schemaVersion < 1) {
    return ['备份文件缺少有效的版本号。'];
  }
  if (data.schemaVersion > BACKUP_SCHEMA_VERSION) {
    return ['此备份来自更新版本的排班管理，请更新应用后再试。'];
  }

  const errors = [];
  const keyLabels = { employees: '员工', shifts: '班次', swaps: '换班', availability: '可用时间', attendance: '考勤' };
  for (const key of ['employees', 'shifts', 'swaps']) {
    if (!Array.isArray(data[key])) errors.push(`“${keyLabels[key]}”数据缺失或格式无效。`);
  }
  for (const key of ['availability', 'attendance']) {
    if (!isPlainObject(data[key])) errors.push(`“${keyLabels[key]}”数据缺失或格式无效。`);
  }
  if (data.settings !== undefined && !isPlainObject(data.settings)) {
    errors.push('设置数据格式无效。');
  }
  if (errors.length > 0) return errors;

  // Spot-check record shape so a truncated or hand-edited file fails here
  // instead of leaving the app with half-usable data.
  if (data.employees.some((e) => !isPlainObject(e) || typeof e.id !== 'string' || typeof e.name !== 'string')) {
    errors.push('员工记录格式有误。');
  }
  if (
    data.shifts.some(
      (s) =>
        !isPlainObject(s) ||
        typeof s.id !== 'string' ||
        typeof s.date !== 'string' ||
        typeof s.start !== 'string' ||
        typeof s.end !== 'string'
    )
  ) {
    errors.push('班次记录格式有误。');
  }
  if (data.swaps.some((s) => !isPlainObject(s) || typeof s.id !== 'string')) {
    errors.push('换班记录格式有误。');
  }
  return errors;
}

/** Content counts for previews, e.g. before confirming an import. */
export function backupCounts(data) {
  return {
    employees: data.employees.length,
    shifts: data.shifts.length,
    swaps: data.swaps.length,
    attendance: Object.keys(data.attendance).length,
    timeOff: Object.values(data.availability).reduce(
      (n, a) => n + (Array.isArray(a?.exceptions) ? a.exceptions.length : 0),
      0
    ),
  };
}

/**
 * "5 employees, 812 shifts, 214 attendance records" from counts alone,
 * so a restore point can describe itself from its index entry without
 * reading the file back.
 */
export function describeCounts(c) {
  const parts = [`${c.employees ?? 0} 名员工`, `${c.shifts ?? 0} 个班次`];
  if (c.attendance > 0) parts.push(`${c.attendance} 条考勤记录`);
  if (c.swaps > 0) parts.push(`${c.swaps} 条换班申请`);
  if (c.timeOff > 0) parts.push(`${c.timeOff} 条请假记录`);
  return parts.join('、');
}

/** The same line for a whole backup document. */
export function describeBackup(data) {
  return describeCounts(backupCounts(data));
}
