/**
 * Time zones: the browser's own, validation, and the wall-clock ↔ instant
 * maths interviews need. No zone database ships with the app — every
 * answer comes from `Intl`, which carries a current one.
 *
 * A stored zone is an IANA id ('Europe/Berlin'); '' means "the reader's
 * own clock", which is what every interview meant before zones existed.
 * Every function here tolerates a zone `Intl` rejects (a hand-edited
 * backup): a bad zone must never throw mid-render.
 */

import { toMinutes } from './dates.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/* Formatters are cached per zone: constructing an Intl.DateTimeFormat is
   an order of magnitude slower than formatting with one, and the reminder
   tick and the schedule both format per interview. */
const partsFormatters = new Map();
const nameFormatters = new Map();
const timeFormatters = new Map();

function cached(store, timeZone, build) {
  if (store.has(timeZone)) return store.get(timeZone);
  let formatter = null;
  try {
    formatter = build(timeZone);
  } catch {
    formatter = null; // Not a zone this browser knows.
  }
  store.set(timeZone, formatter);
  return formatter;
}

const partsFormatter = (timeZone) =>
  cached(partsFormatters, timeZone, (tz) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  );

/** The zone this browser is set to, or '' if it will not say. */
export function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    return '';
  }
}

export function isValidTimeZone(timeZone) {
  const id = String(timeZone ?? '').trim();
  return id !== '' && partsFormatter(id) !== null;
}

/** A storable zone id, or '' for "the reader's own clock". */
export function normalizeTimeZone(timeZone) {
  const id = String(timeZone ?? '').trim();
  return isValidTimeZone(id) ? id : '';
}

const ZONE_LABELS_ZH = {
  UTC: '协调世界时 (UTC)',
  'Asia/Shanghai': '北京 / 上海 · 中国标准时间',
  'Asia/Hong_Kong': '香港 · 中国香港时间',
  'Asia/Taipei': '台北 · 中国台北时间',
  'Asia/Tokyo': '东京 · 日本标准时间',
  'Asia/Seoul': '首尔 · 韩国标准时间',
  'Asia/Singapore': '新加坡 · 新加坡标准时间',
  'Asia/Bangkok': '曼谷 · 中南半岛时间',
  'Asia/Kolkata': '加尔各答 / 新德里 · 印度标准时间',
  'Asia/Dubai': '迪拜 · 海湾标准时间',
  'Europe/London': '伦敦 · 英国时间',
  'Europe/Berlin': '柏林 · 中欧时间',
  'Europe/Paris': '巴黎 · 中欧时间',
  'Europe/Amsterdam': '阿姆斯特丹 · 中欧时间',
  'Europe/Zurich': '苏黎世 · 中欧时间',
  'Europe/Athens': '雅典 · 东欧时间',
  'Europe/Moscow': '莫斯科 · 莫斯科标准时间',
  'America/Los_Angeles': '洛杉矶 · 北美太平洋时间',
  'America/Denver': '丹佛 · 北美山区时间',
  'America/Chicago': '芝加哥 · 北美中部时间',
  'America/New_York': '纽约 · 北美东部时间',
  'America/Toronto': '多伦多 · 北美东部时间',
  'America/Vancouver': '温哥华 · 北美太平洋时间',
  'America/Sao_Paulo': '圣保罗 · 巴西利亚时间',
  'Africa/Johannesburg': '约翰内斯堡 · 南非标准时间',
  'Africa/Lagos': '拉各斯 · 西非标准时间',
  'Australia/Sydney': '悉尼 · 澳大利亚东部时间',
  'Australia/Melbourne': '墨尔本 · 澳大利亚东部时间',
  'Pacific/Auckland': '奥克兰 · 新西兰时间',
};

const REGION_ZH = {
  Asia: '亚洲',
  Europe: '欧洲',
  America: '美洲',
  Africa: '非洲',
  Australia: '大洋洲',
  Pacific: '太平洋',
  Atlantic: '大西洋',
  Indian: '印度洋',
  Antarctica: '南极洲',
  Arctic: '北极',
  Etc: '标准时区',
};

const longZoneFormatters = new Map();

/** Curated global time zones for the picker (always includes the browser's own zone if valid). */
export function knownTimeZones() {
  const list = Object.keys(ZONE_LABELS_ZH);
  const local = browserTimeZone();
  if (local && isValidTimeZone(local) && !list.includes(local)) {
    return [local, ...list];
  }
  return list;
}

/** Minutes `timeZone` is ahead of UTC at that instant (DST included). */
export function zoneOffsetAt(timeZone, instant = new Date()) {
  const formatter = partsFormatter(String(timeZone ?? '').trim());
  if (!formatter) return -instant.getTimezoneOffset();
  const parts = {};
  for (const part of formatter.formatToParts(instant)) parts[part.type] = part.value;
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second)
  );
  return Math.round((asUTC - instant.getTime()) / 60000);
}

/**
 * The absolute instant of a wall-clock date and time in a zone, or null
 * when either is malformed. No zone means the reader's own clock.
 */
export function zonedInstant(isoDate, time, timeZone) {
  if (!ISO_DATE.test(String(isoDate ?? ''))) return null;
  const minutes = toMinutes(time);
  if (minutes === null) return null;
  const [y, m, d] = String(isoDate).split('-').map(Number);
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const zone = normalizeTimeZone(timeZone);
  if (!zone) return new Date(y, m - 1, d, hours, mins);
  // Two passes: the offset depends on the instant, and the instant on the
  // offset. The first guess lands within an hour, which is enough for the
  // second to read the offset actually in force (DST boundaries included).
  const naive = Date.UTC(y, m - 1, d, hours, mins);
  const first = naive - zoneOffsetAt(zone, new Date(naive)) * 60000;
  return new Date(naive - zoneOffsetAt(zone, new Date(first)) * 60000);
}

/** 'GMT+8', 'PDT', 'IST' — how the zone names itself right then. */
export function zoneAbbreviation(timeZone, instant = new Date()) {
  const zone = normalizeTimeZone(timeZone);
  if (!zone) return '';
  const formatter = cached(nameFormatters, zone, (tz) =>
    new Intl.DateTimeFormat('zh-CN', { timeZone: tz, timeZoneName: 'short' })
  );
  if (!formatter) return '';
  return formatter.formatToParts(instant).find((p) => p.type === 'timeZoneName')?.value ?? '';
}

/** The clock time an instant shows in a zone: '14:30' in zh-CN locale. */
export function formatTimeInZone(instant, timeZone) {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) return '';
  const zone = normalizeTimeZone(timeZone);
  const formatter = cached(timeFormatters, zone, (tz) =>
    new Intl.DateTimeFormat('zh-CN', { ...(tz ? { timeZone: tz } : {}), hour: 'numeric', minute: '2-digit', hour12: false })
  );
  return formatter ? formatter.format(instant) : '';
}

/** Human-readable Chinese label for a time zone id. */
export function zoneLabel(timeZone) {
  const id = String(timeZone ?? '').trim();
  if (!id) return '';
  if (ZONE_LABELS_ZH[id]) return ZONE_LABELS_ZH[id];
  const formatter = cached(longZoneFormatters, id, (tz) =>
    new Intl.DateTimeFormat('zh-CN', { timeZone: tz, timeZoneName: 'longGeneric' })
  );
  const zhName = formatter?.formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value;
  if (zhName && /[\u4e00-\u9fff]/.test(zhName)) return zhName;
  const parts = id.split('/');
  const region = REGION_ZH[parts[0]] ?? parts[0];
  const city = parts.at(-1).replaceAll('_', ' ');
  return parts.length > 1 ? `${region} · ${city}` : region;
}
