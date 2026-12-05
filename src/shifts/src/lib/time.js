/**
 * Date and time utilities.
 *
 * Dates are represented as local ISO strings ('YYYY-MM-DD') and times of day
 * as 'HH:MM' 24-hour strings. Shifts are same-day: start must be before end.
 */

const DAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DAY_SHORT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const MONTH_SHORT = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
const MONTH_NAMES = [
  '1月', '2月', '3月', '4月', '5月', '6月',
  '7月', '8月', '9月', '10月', '11月', '12月',
];

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidTime(hhmm) {
  return typeof hhmm === 'string' && TIME_RE.test(hhmm);
}

export function isValidDate(iso) {
  if (typeof iso !== 'string' || !DATE_RE.test(iso)) return false;
  const d = parseISO(iso);
  return isoDate(d) === iso;
}

/** '09:30' -> 570 (minutes since midnight). Returns null for invalid input. */
export function toMinutes(hhmm) {
  if (!isValidTime(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** 570 -> '09:30' */
export function toHHMM(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * Duration in minutes for a time range. A range whose end is earlier than
 * its start wraps past midnight into the next day (an overnight shift).
 * Returns null for invalid times or a zero-length range.
 */
export function durationMinutes(start, end) {
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === null || e === null || e === s) return null;
  return e > s ? e - s : e + 1440 - s;
}

/** True when a valid range wraps past midnight (ends the following day). */
export function isOvernight(start, end) {
  const s = toMinutes(start);
  const e = toMinutes(end);
  return s !== null && e !== null && e < s;
}

/** True when two same-day minute ranges overlap. */
export function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/** Local date -> 'YYYY-MM-DD'. */
export function isoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 'YYYY-MM-DD' -> local Date at midnight. */
export function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

/** 0 (Sunday) … 6 (Saturday) for a 'YYYY-MM-DD' string. */
export function dayOfWeek(iso) {
  return parseISO(iso).getDay();
}

/** Monday of the week containing `iso`. */
export function startOfWeek(iso) {
  const dow = dayOfWeek(iso);
  const diff = dow === 0 ? -6 : 1 - dow;
  return addDays(iso, diff);
}

/** Seven ISO dates starting at `weekStartISO`. */
export function weekDates(weekStartISO) {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStartISO, i));
}

/** First day of the month containing `iso`. */
export function startOfMonth(iso) {
  return `${iso.slice(0, 8)}01`;
}

/** How many days the month containing `iso` holds: 28 to 31. */
export function daysInMonth(iso) {
  const d = parseISO(iso);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

/** First day of the month `n` months away from the one containing `iso`. */
export function addMonths(iso, n) {
  const d = parseISO(iso);
  return isoDate(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

/** '2026-08-04' -> 'August 2026' */
export function formatMonth(iso) {
  const d = parseISO(iso);
  return `${d.getFullYear()}年${MONTH_NAMES[d.getMonth()]}`;
}

export function isoToday(now = new Date()) {
  return isoDate(now);
}

/** '09:30' -> '09:30' */
export function formatTime(hhmm) {
  const mins = toMinutes(hhmm);
  if (mins === null) return hhmm;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Formats a time range; overnight ranges are marked with "+1天" (next day). */
export function formatTimeRange(start, end) {
  return `${formatTime(start)} – ${formatTime(end)}${isOvernight(start, end) ? ' (次日)' : ''}`;
}

/** '2026-08-04' -> '8月4日 周二' */
export function formatDate(iso) {
  const d = parseISO(iso);
  return `${MONTH_SHORT[d.getMonth()]}${d.getDate()}日 ${DAY_SHORT[d.getDay()]}`;
}

/** '2026-08-04' -> '2026年8月4日 周二' */
export function formatDateLong(iso) {
  const d = parseISO(iso);
  return `${d.getFullYear()}年${MONTH_SHORT[d.getMonth()]}${d.getDate()}日 ${DAY_NAMES[d.getDay()]}`;
}

/** '今天' / '明天' / '昨天' / '8月4日 周二' */
export function relativeDayLabel(iso, todayISO) {
  const today = todayISO ?? isoToday();
  if (iso === today) return '今天';
  if (iso === addDays(today, 1)) return '明天';
  if (iso === addDays(today, -1)) return '昨天';
  return formatDate(iso);
}

export function dayName(dayIndex) {
  return DAY_NAMES[dayIndex];
}

export function dayShort(dayIndex) {
  return DAY_SHORT[dayIndex];
}

export function monthShort(monthIndex) {
  return MONTH_SHORT[monthIndex];
}

/** Wall-clock time of day right now, as 'HH:MM'. */
export function nowTime(now = new Date()) {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/**
 * 80 -> '1h 20m', 45 -> '45m', 0 -> 'just now'. For time that is still
 * running, where formatHours' '1.3h' reads like an accounting total
 * rather than how long somebody has been on shift.
 */
export function formatElapsed(minutes) {
  const total = Math.max(0, Math.round(minutes));
  if (total === 0) return '刚刚';
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}分钟`;
  return m === 0 ? `${h}小时` : `${h}小时${m}分钟`;
}

/** 90 -> '1.5小时', 480 -> '8小时' */
export function formatHours(minutes) {
  const h = minutes / 60;
  const rounded = Math.round(h * 10) / 10;
  return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded}小时`;
}
