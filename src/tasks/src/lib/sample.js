/**
 * Sample dataset for "explore with sample data": a believable week of
 * personal + work tasks, shaped exactly like an export so store.importAll()
 * installs it — and wipeAll() removes it — through the normal path.
 */

import { uid } from './util.js';
import { todayISO, addDays } from './dates.js';
import { nextDue } from './recur.js';

export function sampleDataset({ now = new Date() } = {}) {
  const today = todayISO(now);
  const day = (n) => addDays(today, n);
  const ids = { personal: uid(), work: uid(), household: uid(), trip: uid() };
  const ts = now.getTime();
  const sub = (title, done = false) => ({ id: uid(), title, done });

  const lists = [
    { id: ids.personal, name: '个人', icon: 'user', slot: 1, order: 0 },
    { id: ids.work, name: '工作', icon: 'briefcase', slot: 5, order: 1 },
    { id: ids.household, name: '家务', icon: 'house', slot: 3, order: 2 },
    { id: ids.trip, name: '京都之行', icon: 'plane', slot: 7, order: 3 },
  ];

  let n = 0;
  const task = (listId, title, extra = {}) => ({
    id: uid(),
    listId,
    title,
    order: n++,
    createdAt: ts - (20 - n) * 3600000,
    updatedAt: ts,
    ...extra,
  });

  const tasks = [
    // Today and overdue — what the Today view opens on.
    task(ids.personal, '换发护照', {
      due: day(-2), priority: 3,
      notes: '带上旧护照和一张纸质证件照。',
      subtasks: [sub('预约办理时间', true), sub('冲印证件照'), sub('填写申请表')],
    }),
    task(ids.work, '将 Q3 规划文档发给林婉', { due: today, priority: 2, tags: ['待跟进'] }),
    task(ids.personal, '去干洗店取衣服', { due: today, dueTime: '17:30', tags: ['跑腿'] }),
    task(ids.household, '给绿植浇水', {
      due: today, repeat: { freq: 'daily', interval: 3, mode: 'due' },
    }),

    // Coming up.
    task(ids.work, '准备设计评审演示', {
      due: day(1), dueTime: '10:00', priority: 3,
      subtasks: [sub('更新测试环境数据'), sub('演练演示流程'), sub('给备用笔记本充电')],
    }),
    task(ids.personal, '给奶奶打电话', { due: day(2), priority: 1 }),
    task(ids.work, '每周复盘', {
      // Due on the rule's own weekday (the next Friday, or today if Friday).
      due: nextDue({ freq: 'weekly', interval: 1, weekdays: [5], mode: 'due' }, day(-1), today),
      priority: 2,
      repeat: { freq: 'weekly', interval: 1, weekdays: [5], mode: 'due' },
      notes: '清空收件箱，规划下周重点，更新团队看板。',
    }),
    task(ids.household, '交房租', {
      due: day(6), priority: 3,
      repeat: { freq: 'monthly', interval: 1, mode: 'due' },
    }),
    task(ids.household, '深度清洁厨房', {
      due: day(5),
      subtasks: [sub('清洁烤箱'), sub('擦拭冰箱隔板'), sub('水壶除垢')],
    }),

    // Someday / undated.
    task(ids.trip, '预订飞往大阪的机票', {
      priority: 2, notes: '优先选择十月第二周，先查看里程兑换舱位。',
    }),
    // Tags cut across lists — the same label shows up under Personal too,
    // so the tag view has something to demonstrate.
    task(ids.trip, '调研京都住宿街区', { priority: 1, tags: ['15分钟'] }),
    task(ids.trip, '列出行李清单', {
      subtasks: [sub('交通周游券凭证'), sub('电源转换插头'), sub('舒适步行鞋')],
    }),
    task(ids.personal, '阅读《设计心理学》', { priority: 1, tags: ['15分钟'] }),

    // A little history so Logbook and completed sections feel real.
    task(ids.work, '提交差旅报销单', {
      done: true, completedAt: ts - 86400000, due: day(-1), priority: 2,
    }),
    task(ids.personal, '预约牙科检查', {
      done: true, completedAt: ts - 2 * 86400000,
    }),
    task(ids.household, '更换走廊灯泡', {
      done: true, completedAt: ts - 3 * 86400000,
    }),
  ];

  return {
    kind: 'tasks.export',
    v: 1,
    settings: { sampleData: true, onboarded: true, defaultListId: ids.personal },
    lists,
    items: { tasks, logMonths: [] },
  };
}
