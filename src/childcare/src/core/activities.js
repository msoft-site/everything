/**
 * Daily activity logs. One record per child per entry, in the day's
 * partition "activities:YYYY-MM-DD", so a family's view filters by child
 * and a classroom's view reads a single small partition. Logging the same
 * thing for several children at once creates one record each, sharing a
 * groupId (and the same photo files).
 *
 *   { id, type, studentId, roomId, day, at: 'HH:MM', details: {...},
 *     note, media: [attachment], staffOnly, by, byId, groupId }
 */
import { partition } from './keys.js';
import { newId } from './ids.js';
import { formatTime, timeToMinutes } from './dates.js';

export const activityName = (day) => partition('activities', day);

export const ACTIVITY_TYPES = [
  { id: 'photo', label: '照片', icon: 'camera', tone: 'violet', verb: '照片' },
  { id: 'meal', label: '膳食', icon: 'utensils', tone: 'green', verb: '膳食' },
  { id: 'nap', label: '午睡', icon: 'moon', tone: 'indigo', verb: '午睡' },
  { id: 'toilet', label: '尿布/如厕', short: '尿布', icon: 'baby', tone: 'sky', verb: '尿布' },
  { id: 'note', label: '随手记', icon: 'notebook-pen', tone: 'teal', verb: '随手记' },
  { id: 'mood', label: '情绪', icon: 'smile', tone: 'amber', verb: '情绪' },
  { id: 'kudos', label: '表扬', icon: 'award', tone: 'pink', verb: '表扬' },
  { id: 'observation', label: '学习观察', icon: 'sprout', tone: 'lime', verb: '学习观察' },
  { id: 'meds', label: '喂药', icon: 'pill', tone: 'orange', verb: '喂药' },
  { id: 'health', label: '晨检/健康', icon: 'stethoscope', tone: 'rose', verb: '健康检查' },
  { id: 'incident', label: '意外事件', icon: 'bandage', tone: 'red', verb: '意外事件' },
];

export const TYPE = Object.fromEntries(ACTIVITY_TYPES.map((t) => [t.id, t]));

export const MEAL_AMOUNTS = [
  { id: 'all', label: '全部吃完' },
  { id: 'most', label: '吃掉大部分' },
  { id: 'some', label: '吃了一些' },
  { id: 'none', label: '未进食' },
];

export const BOTTLE_CONTENTS = ['配方奶', '母乳', '纯牛奶', '温水', '其他'];
export const MOODS = [
  { id: 'happy', label: '开心' },
  { id: 'calm', label: '平静' },
  { id: 'energetic', label: '精力充沛' },
  { id: 'tired', label: '疲倦' },
  { id: 'fussy', label: '烦躁哭闹' },
  { id: 'sad', label: '难过' },
];
export const KUDOS = ['友善待人', '乐于分享', '热心助人', '认真倾听', '富有创意', '坚持不懈', '团队合作', '勇于尝试'];
export const DOMAINS = ['社交与情感', '语言与阅读', '认知发展', '数学思维', '科学探索', '体能运动', '艺术创造', '生活自理'];
export const MILESTONE_LEVELS = [
  { id: 'emerging', label: '萌芽期' },
  { id: 'developing', label: '发展中' },
  { id: 'proficient', label: '熟练掌握' },
];

/**
 * Create one record per child. Returns the records. `details` carries the
 * type's fields; empty strings are dropped.
 */
export function logActivity(store, { type, day, at, studentIds, roomOf = () => null, details = {}, note = '', media = [], staffOnly = false, by = '', byId = '' }) {
  if (!TYPE[type]) throw new Error(`Unknown activity type: ${type}`);
  const name = activityName(day);
  const groupId = studentIds.length > 1 ? newId() : undefined;
  const cleanDetails = compact(details);
  return studentIds.map((studentId) =>
    store.put(name, compact({ type, studentId, roomId: roomOf(studentId) || undefined, day, at, details: cleanDetails, note: note.trim(), media: media.length ? media : undefined, staffOnly: staffOnly || undefined, by, byId, groupId })),
  );
}

export function updateActivity(store, rec, changes) {
  return store.put(activityName(rec.day), compact({ ...rec, ...changes, details: compact({ ...(rec.details || {}), ...(changes.details || {}) }) }));
}

export function deleteActivity(store, rec) {
  return store.remove(activityName(rec.day), rec.id);
}

function compact(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length && k !== 'media')) continue;
    out[k] = v;
  }
  return out;
}

export function sortActivities(list, dir = -1) {
  return [...list].sort((a, b) => dir * (timeToMinutes(a.at) - timeToMinutes(b.at)) || dir * String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

const amountLabel = (id) => MEAL_AMOUNTS.find((m) => m.id === id)?.label || '';

/** A one-line, human description of an entry, used in feeds and reports. */
export function describe(a) {
  const d = a.details || {};
  switch (a.type) {
    case 'meal': {
      if (d.kind === 'bottle') {
        const amount = d.amount ? `${d.amount} ${d.unit === 'oz' ? '盎司' : d.unit === 'ml' ? '毫升' : d.unit || '毫升'}` : '';
        return join([d.meal, ['奶瓶', d.contents || '', amount].filter(Boolean).join(' ')]);
      }
      return join([d.meal, d.amount ? amountLabel(d.amount) : '', d.items]);
    }
    case 'nap': {
      if (d.start && d.end) return `午睡 ${formatTime(d.start)} 至 ${formatTime(d.end)}（${durationLabel(timeToMinutes(d.end) - timeToMinutes(d.start))}）`;
      if (d.start) return `${formatTime(d.start)} 入睡`;
      return '午睡';
    }
    case 'toilet': {
      const kind = d.kind === 'potty' ? '如厕' : d.kind === 'accident' ? '尿湿/弄脏衣物' : '尿布';
      const what = [d.wet && '小便', d.bm && '大便', d.dry && '干爽'].filter(Boolean).join('、');
      return join([what ? `${kind}：${what}` : kind, d.cream ? '已涂护臀膏' : '']);
    }
    case 'mood':
      return MOODS.find((m) => m.id === d.mood)?.label || '情绪';
    case 'kudos':
      return d.category ? `表扬：${d.category}` : '表扬';
    case 'observation':
      return join([d.domain, d.level ? MILESTONE_LEVELS.find((l) => l.id === d.level)?.label : '', d.skill]);
    case 'meds':
      return join([d.medication, d.dose]) || '已喂药';
    case 'health': {
      const temp = d.temperature ? `体温 ${d.temperature}${d.tempUnit === 'F' ? '°F' : '°C'}` : '';
      return join([d.result === 'concern' ? '需要关注' : '健康正常', temp, d.symptoms]);
    }
    case 'incident':
      return join([d.kind, d.location ? `地点：${d.location}` : '']) || '意外事件';
    case 'photo':
      return a.media?.length > 1 ? `${a.media.length} 张照片` : '照片';
    default:
      return TYPE[a.type]?.label || '随手记';
  }
}

function join(parts) {
  return parts.filter((p) => p && String(p).trim()).join(' · ');
}

export function durationLabel(min) {
  const m = Math.max(0, Math.round(min || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} 分钟`;
  return r ? `${h} 小时 ${r} 分钟` : `${h} 小时`;
}

/** Counts by type for a list of entries: [{ type, count }], in type order. */
export function countByType(list) {
  const counts = new Map();
  for (const a of list) counts.set(a.type, (counts.get(a.type) || 0) + 1);
  return ACTIVITY_TYPES.filter((t) => counts.has(t.id)).map((t) => ({ type: t, count: counts.get(t.id) }));
}

/**
 * The day at a glance for one child, grouped the way a family reads it:
 * meals, naps (with total sleep), diapers, and the rest in time order.
 */
export function dailyReport(list) {
  const sorted = sortActivities(list, 1);
  const naps = sorted.filter((a) => a.type === 'nap');
  const sleep = naps.reduce((sum, a) => (a.details?.start && a.details?.end ? sum + Math.max(0, timeToMinutes(a.details.end) - timeToMinutes(a.details.start)) : sum), 0);
  return {
    meals: sorted.filter((a) => a.type === 'meal'),
    naps,
    sleepMinutes: sleep,
    toilet: sorted.filter((a) => a.type === 'toilet'),
    photos: sorted.filter((a) => a.media?.length),
    other: sorted.filter((a) => !['meal', 'nap', 'toilet'].includes(a.type)),
    total: sorted.length,
  };
}

/** Naps that have started but not ended. */
export function openNaps(list) {
  return list.filter((a) => a.type === 'nap' && a.details?.start && !a.details?.end);
}
