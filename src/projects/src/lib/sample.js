/**
 * Sample project for the onboarding "explore" path. Dates are computed
 * relative to today so the board, timeline, and milestones always look
 * alive — some tasks overdue, some due soon, milestones ahead.
 */

import { uid } from './util.js';
import { todayISO, addDays } from './dates.js';
import { ORDER_GAP } from './board.js';

const HOUR = 3600000;

export function sampleProjectDoc(ownerName = '我', today = todayISO()) {
  const d = (n) => addDays(today, n);

  const members = [
    { id: uid(), name: ownerName, color: '#8833eb' },
    { id: uid(), name: '林若汐', color: '#0d9488' },
    { id: uid(), name: '陈子墨', color: '#d97706' },
    { id: uid(), name: '苏晴', color: '#dc4b6a' },
  ];
  const [me, maya, leo, sofia] = members;

  const labels = [
    { id: uid(), name: '设计', color: '#7c53c9' },
    { id: uid(), name: '研发', color: '#2382c4' },
    { id: uid(), name: '内容', color: '#5f7d2f' },
    { id: uid(), name: '缺陷', color: '#dc4b6a' },
  ];
  const [design, eng, content, bug] = labels;

  const columns = [
    { id: uid(), name: '待规划', done: false },
    { id: uid(), name: '待办', done: false },
    { id: uid(), name: '进行中', done: false },
    { id: uid(), name: '已完成', done: true },
  ];
  const [backlog, todo, doing, done] = columns;

  const milestones = [
    {
      id: uid(), name: '设计定稿', date: d(9), done: false,
      description: '所有页面完成评审并定稿，后续不再新增界面设计需求。',
    },
    {
      id: uid(), name: '内测上线', date: d(23), done: false,
      description: '邀请首批 50 位种子用户参与内测并收集使用反馈。',
    },
    {
      id: uid(), name: '正式发布', date: d(44), done: false,
      description: '官网上线、双端应用商店审核通过、发布上线公告。',
    },
  ];
  const [freeze, beta, launch] = milestones;

  const now = Date.now();
  let slot = 0;
  const task = (patch) => ({
    id: uid(),
    title: '',
    description: '',
    columnId: backlog.id,
    order: (++slot) * ORDER_GAP,
    assigneeIds: [],
    labelIds: [],
    priority: null,
    startDate: null,
    dueDate: null,
    milestoneId: null,
    checklist: [],
    comments: [],
    attachments: [],
    createdAt: now - slot * 5 * HOUR,
    updatedAt: now - slot * 2 * HOUR,
    ...patch,
  });

  const checks = (...pairs) => pairs.map(([text, done = false]) => ({ id: uid(), text, done }));

  const tasks = [
    // Done
    task({
      title: '梳理当前新手引导漏斗',
      description: '用户在注册到创建第一个项目之间会在哪一步流失？拉取漏斗数据并总结流失率最高的三个环节。',
      columnId: done.id, assigneeIds: [maya.id], labelIds: [content.id],
      startDate: d(-12), dueDate: d(-8), milestoneId: freeze.id,
      comments: [
        { id: uid(), author: '林若汐', text: '分析报告已附在附件中。结论：第 3 步流失了约 40% 的新注册用户。', createdAt: now - 70 * HOUR },
      ],
    }),
    task({
      title: '搭建预发布测试环境',
      columnId: done.id, assigneeIds: [leo.id], labelIds: [eng.id],
      startDate: d(-10), dueDate: d(-6), milestoneId: beta.id,
      description: '与生产环境保持一致并预置演示数据，每次合并到主分支后自动部署。',
    }),
    task({
      title: '访谈五位已流失用户',
      columnId: done.id, assigneeIds: [sofia.id], labelIds: [content.id],
      startDate: d(-9), dueDate: d(-3), milestoneId: freeze.id,
    }),

    // In progress
    task({
      title: '重构项目概览仪表盘',
      description: '采用全新卡片布局，一眼掌握项目进度。严格遵循设计系统的间距规范，并优化空状态体验。',
      columnId: doing.id, assigneeIds: [maya.id, me.id], labelIds: [design.id],
      priority: 'high', startDate: d(-4), dueDate: d(3), milestoneId: freeze.id,
      checklist: checks(
        ['进度概览卡片布局', true],
        ['空状态插画设计', true],
        ['移动端双行统计栏适配'],
        ['深色模式视觉走查'],
      ),
      comments: [
        { id: uid(), author: '林若汐', text: '第一版已提交。移动端单行统计栏显得比较拥挤，我正在尝试双行布局方案。', createdAt: now - 20 * HOUR },
        { id: uid(), author: ownerName, text: '双行版本清晰很多，就按这个方案推进吧。', createdAt: now - 4 * HOUR },
      ],
    }),
    task({
      title: '修复触屏设备拖拽错位问题',
      // Descriptions render a small Markdown subset, so the sample shows it.
      description: `看板横向滚动后，拖拽卡片会落到**错误的分栏**。

复现步骤：

1. 在移动浏览器中打开包含 4 个以上分栏的看板
2. 向右横向滚动看板
3. 长按卡片并跨两栏拖放

最终落点会偏移一栏，怀疑是 \`autoScrollLoop\` 的滚动偏移量未计入落点计算。

> 仅在看板发生横向滚动后可复现。`,
      columnId: doing.id, assigneeIds: [leo.id], labelIds: [eng.id, bug.id],
      priority: 'urgent', dueDate: d(-1), milestoneId: beta.id,
      comments: [
        { id: uid(), author: '陈子墨', text: '原因已定位：自动滚动的偏移量未叠加到落点坐标上，修复代码正在评审中。', createdAt: now - 2 * HOUR },
      ],
    }),
    task({
      title: '撰写内测邀请邮件文案',
      columnId: doing.id, assigneeIds: [sofia.id], labelIds: [content.id],
      priority: 'medium', startDate: d(-2), dueDate: d(2), milestoneId: beta.id,
      checklist: checks(
        ['拟定邮件标题备选', true],
        ['撰写正文初稿'],
        ['法务合规审核'],
      ),
    }),

    // To do
    task({
      title: '设计看板与时间线空状态页',
      columnId: todo.id, assigneeIds: [maya.id], labelIds: [design.id],
      priority: 'medium', startDate: d(2), dueDate: d(7), milestoneId: freeze.id,
    }),
    task({
      title: '完善看板快捷键支持',
      description: '支持 N 新建任务、方向键切换卡片、Enter 打开详情，并整理到快捷键说明弹窗中。',
      columnId: todo.id, assigneeIds: [leo.id], labelIds: [eng.id],
      priority: 'low', startDate: d(5), dueDate: d(12), milestoneId: beta.id,
    }),
    task({
      title: '计费页面文案走查',
      columnId: todo.id, assigneeIds: [sofia.id, me.id], labelIds: [content.id],
      priority: 'high', dueDate: d(1),
    }),
    task({
      title: '每周发布进度例会',
      description: '15 分钟同步：本周已上线内容、延期事项及下周计划。',
      columnId: todo.id, assigneeIds: [me.id],
      dueDate: d(2),
      // Repeats when it reaches a done column — no scheduler involved.
      recurrence: { freq: 'weekly', interval: 1 },
    }),
    task({
      title: '单看板 2,000 任务压力测试',
      columnId: todo.id, assigneeIds: [leo.id], labelIds: [eng.id],
      startDate: d(10), dueDate: d(16), milestoneId: beta.id,
    }),

    // Backlog
    task({
      title: '截止日期日历订阅源',
      description: '提供可订阅的 `.ics` 日历链接，方便在第三方日历应用中查看任务截止日期。',
      labelIds: [eng.id], milestoneId: launch.id,
    }),
    task({
      title: '提及成员时发送消息通知',
      labelIds: [eng.id], milestoneId: launch.id, priority: 'low',
    }),
    task({
      title: '新建项目模板中心',
      labelIds: [design.id, content.id], milestoneId: launch.id,
      startDate: d(24), dueDate: d(40),
    }),
    task({
      title: '深色模式配套插画',
      labelIds: [design.id],
    }),
  ];

  return {
    v: 1,
    id: uid(),
    name: '应用上线',
    color: '#8833eb',
    // The brief is where a project says what it is for; the sample project
    // is the one place that is demonstrated rather than described.
    brief: '将移动应用 **1.0 版本** 正式发布至各大应用商店。\n\n'
      + '- 完成标准：双端商店正式上架、上线公告发布、帮助文档更新完毕\n'
      + '- 设计稿统一维护在设计协作平台，文案存放于共享云盘目录\n'
      + '- 本季度发布非必需的需求统一放入「待规划」分栏',
    members,
    labels,
    columns,
    tasks,
    milestones,
  };
}

/** Create the sample project through the store and flag it wipeable. */
export async function installSampleData(store) {
  const doc = sampleProjectDoc(store.user?.username || '我');
  await store.createProject({ name: doc.name, color: doc.color, sample: true, doc });
  await store.updateSettings({ sampleData: true, onboarded: true });

  // One small attachment so the feature is visible while exploring.
  try {
    const audited = doc.tasks.find((t) => t.title.startsWith('梳理'));
    const file = new File(
      ['# 新手引导梳理笔记\n\n第 3 步（工作区配置）流失了 40% 的注册用户。\n将其精简为单页表单是性价比最高的改进方案。\n'],
      'audit-notes.md',
      { type: 'text/markdown' },
    );
    if (audited) await store.addAttachment(doc.id, audited.id, file);
  } catch { /* the sample stays useful without it */ }
  return doc;
}
