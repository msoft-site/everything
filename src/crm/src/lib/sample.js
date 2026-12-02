/**
 * Sample dataset for "explore with sample data": a believable founder-led
 * pipeline - companies, contacts, deals across every stage, meeting history,
 * and follow-ups - shaped exactly like an export so store.importAll()
 * installs it and wipes it through the normal, already-hardened path.
 *
 * Dates are generated relative to today so the board, follow-ups, and
 * forecast always look alive no matter when the sample is loaded.
 */

import { uid, todayISO, addDays } from './util.js';

export function sampleDataset(store) {
  const now = Date.now();
  const today = todayISO();
  const day = 86400000;
  const ago = (d) => now - d * day;

  const co = {
    northwind: uid(), lumen: uid(), atlas: uid(),
    ferrous: uid(), quill: uid(), harbor: uid(),
  };
  const companies = [
    { id: co.northwind, name: '北风智能机器人', industry: '智能制造', website: 'northwindrobotics.example', size: '200-500人', notes: '试点效果很好；采购审批流程较长。', createdAt: ago(85) },
    { id: co.lumen, name: '流明健康科技', industry: '医疗健康', website: 'lumenhealth.example', size: '50-200人', notes: '正式上线前需先完成合规与安全审查。', createdAt: ago(70) },
    { id: co.atlas, name: '阿特拉斯货运', industry: '物流运输', website: 'atlasfreight.example', size: '500人以上', notes: '', createdAt: ago(60) },
    { id: co.ferrous, name: '铁信金融咨询', industry: '金融服务', website: 'ferrous.example', size: '10-50人', notes: '由阿特拉斯货运的周丹娜引荐。', createdAt: ago(38) },
    { id: co.quill, name: '羽墨数据分析', industry: '企业软件', website: 'quillanalytics.example', size: '10-50人', notes: '', createdAt: ago(24) },
    { id: co.harbor, name: '港湾供应链', industry: '零售贸易', website: 'harborsupply.example', size: '50-200人', notes: '季节性预算周期，第四季度敲定采购决策。', createdAt: ago(12) },
  ];

  const ct = {
    mei: uid(), tomas: uid(), dana: uid(), priya: uid(),
    jordan: uid(), sam: uid(), alex: uid(), noor: uid(), lena: uid(),
  };
  const contacts = [
    { id: ct.mei, name: '田中美', title: '运营副总裁', email: 'mei@northwindrobotics.example', phone: '138-0013-8142', companyId: co.northwind, source: '展会活动', status: 'active', tags: ['决策人'], notes: '核心决策人，更倾向于简短电话沟通而非邮件。', createdAt: ago(85) },
    { id: ct.tomas, name: '陈托马斯', title: '工厂厂长', email: 'tomas@northwindrobotics.example', phone: '138-0013-8178', companyId: co.northwind, source: '朋友推荐', status: 'active', tags: ['内部推动者'], notes: '产线内部推动者，会帮忙对接田中美。', createdAt: ago(80) },
    { id: ct.dana, name: '周丹娜', title: '采购总监', email: 'dana@atlasfreight.example', phone: '138-0013-8117', companyId: co.atlas, source: '主动开发', status: 'customer', tags: ['内部推动者', '增购潜力'], notes: '已签署车队试点合同，明年一季度洽谈续约扩采。', createdAt: ago(60) },
    { id: ct.priya, name: '林普丽雅', title: '首席技术官', email: 'priya@lumenhealth.example', phone: '138-0013-8163', companyId: co.lumen, source: '官网咨询', status: 'active', notes: '技术把关人，希望先完成安全评估。', createdAt: ago(70) },
    { id: ct.jordan, name: '赵乔丹', title: '首席财务官', email: 'jordan@ferrous.example', phone: '138-0013-8186', companyId: co.ferrous, source: '朋友推荐', status: 'active', notes: '', createdAt: ago(38) },
    { id: ct.sam, name: '孙山姆', title: '创始人', email: 'sam@quillanalytics.example', phone: '138-0013-8129', companyId: co.quill, source: '社交媒体', status: 'lead', notes: '在产品发布帖下留言，对定价方案很感兴趣。', createdAt: ago(24) },
    { id: ct.alex, name: '吴亚历克斯', title: '运营负责人', email: 'alex@harborsupply.example', phone: '138-0013-8195', companyId: co.harbor, source: '自然获客', status: 'lead', notes: '已提交演示申请表单，尚未电话沟通。', createdAt: ago(12) },
    { id: ct.noor, name: '马诺尔', title: 'IT 总监', email: 'noor@lumenhealth.example', phone: '138-0013-8151', companyId: co.lumen, source: '官网咨询', status: 'active', notes: '负责安全合规核查清单。', createdAt: ago(55) },
    { id: ct.lena, name: '冯莉娜', title: '首席运营官', email: 'lena.fischer@example.com', phone: '138-0013-8109', companyId: null, source: '展会活动', status: 'lead', tags: ['展会结识'], notes: '在 SaaS 峰会结识，对方公司正在合并，新主体待定。', createdAt: ago(6) },
  ];

  // Deals across every stage: two closed months back (one won, one lost),
  // one won this month, and open deals spread over the coming months.
  // Each carries the journey that got it there, so time-in-stage, the
  // stalled markers, and per-stage velocity all have something to show.
  // Two of them are subscriptions - one won, one in play - so recurring
  // revenue, the MRR tile, and the spread forecast are visible too. Two
  // carry a buying committee, so roles and the missing-decision-maker
  // nudge have something to show as well.
  const hist = (...pairs) => pairs.map(([stage, d]) => ({ stage, at: ago(d) }));
  const deals = [
    { id: uid(), name: '阿特拉斯货运 - 车队试点项目', value: 3000, billing: 'monthly', term: 6, stage: 'won', contactId: ct.dana, companyId: co.atlas, expectedClose: addDays(today, -40), notes: '已签署 6 个月试点协议。', closeReason: '产品契合度高', closeReasonNote: '试用期间的油耗节省数据非常有说服力。', createdAt: ago(58), updatedAt: ago(40), closedAt: ago(40), stageHistory: hist(['new', 58], ['qualified', 53], ['proposal', 48], ['negotiation', 44], ['won', 40]) },
    { id: uid(), name: '羽墨数据分析 - 基础版套餐', value: 4800, stage: 'lost', contactId: ct.sam, companyId: co.quill, expectedClose: addDays(today, -25), notes: '对方决定自研，6 个月后再回访。', closeReason: '暂无预算', closeReasonNote: '对方内部研发人力充裕，暂不考虑外采。', createdAt: ago(24), updatedAt: ago(20), closedAt: ago(20), stageHistory: hist(['new', 24], ['qualified', 22], ['lost', 20]) },
    { id: uid(), name: '铁信金融咨询 - 报表扩展模块', value: 7500, stage: 'won', contactId: ct.jordan, companyId: co.ferrous, expectedClose: addDays(today, -2), notes: '', closeReason: '老客户引荐', closeReasonNote: '阿特拉斯货运的周丹娜主动帮忙背书。', createdAt: ago(30), updatedAt: ago(2), closedAt: ago(2), stageHistory: hist(['new', 30], ['qualified', 26], ['proposal', 15], ['negotiation', 7], ['won', 2]) },
    { id: uid(), name: '北风智能机器人 - 产线全面部署', value: 42000, stage: 'negotiation', contactId: ct.mei, contacts: [{ contactId: ct.mei, role: 'decision-maker' }, { contactId: ct.tomas, role: 'champion' }], companyId: co.northwind, expectedClose: addDays(today, 18), notes: '法务正在审阅主服务协议，目标本月底签约。', createdAt: ago(75), updatedAt: ago(3), closedAt: null, stageHistory: hist(['new', 75], ['qualified', 62], ['proposal', 40], ['negotiation', 11]) },
    { id: uid(), name: '流明健康科技 - 平台年度授权', value: 3000, billing: 'monthly', term: 12, stage: 'proposal', contactId: ct.priya, contacts: [{ contactId: ct.priya, role: 'influencer' }, { contactId: ct.noor, role: 'blocker' }], companyId: co.lumen, expectedClose: addDays(today, 35), notes: '已发送方案报价，安全审查是关键门槛。', createdAt: ago(50), updatedAt: ago(5), closedAt: null, stageHistory: hist(['new', 50], ['qualified', 44], ['proposal', 33]) },
    { id: uid(), name: '阿特拉斯货运 - 全车队扩容项目', value: 65000, stage: 'qualified', contactId: ct.dana, companyId: co.atlas, expectedClose: addDays(today, 60), notes: '需先交付试点效果数据，周丹娜非常支持。', tags: ['增购潜力'], createdAt: ago(20), updatedAt: ago(4), closedAt: null, stageHistory: hist(['new', 20], ['qualified', 13]) },
    { id: uid(), name: '港湾供应链 - 入门版方案', value: 9600, stage: 'new', contactId: ct.alex, companyId: co.harbor, expectedClose: addDays(today, 45), notes: '', createdAt: ago(10), updatedAt: ago(10), closedAt: null, stageHistory: hist(['new', 10]) },
    { id: uid(), name: '流明健康科技 - 实施交付服务', value: 8000, stage: 'qualified', contactId: ct.noor, companyId: co.lumen, expectedClose: addDays(today, 40), notes: '随平台主合同同步推进。', tags: ['增购潜力'], createdAt: ago(28), updatedAt: ago(6), closedAt: null, stageHistory: hist(['new', 28], ['qualified', 21]) },
    { id: uid(), name: '冯莉娜 - 并购后统一平台', value: 25000, stage: 'new', contactId: ct.lena, companyId: null, expectedClose: addDays(today, 75), notes: '等待对方并购整合完成。', createdAt: ago(5), updatedAt: ago(5), closedAt: null, stageHistory: hist(['new', 5]) },
  ];
  const deal = (name) => deals.find((d) => d.name.startsWith(name))?.id ?? null;

  const activities = [
    { id: uid(), type: 'meeting', date: addDays(today, -75), summary: '与田中美、陈托马斯进行初步产品演示', notes: '非常契合装配线场景，陈托马斯将在内部积极推动。', contactId: ct.mei, companyId: co.northwind, dealId: deal('北风智能机器人'), createdAt: ago(75) },
    { id: uid(), type: 'call', date: addDays(today, -46), summary: '与周丹娜沟通试点范围', notes: '10 辆货车，试点 6 个月，核心验收指标为降低 8% 油耗。', contactId: ct.dana, companyId: co.atlas, dealId: deal('阿特拉斯货运 - 车队试点'), createdAt: ago(46) },
    { id: uid(), type: 'email', date: addDays(today, -33), summary: '向林普丽雅发送报价方案', notes: '随附 SOC 2 审计报告及安全问卷回复。', contactId: ct.priya, companyId: co.lumen, dealId: deal('流明健康科技 - 平台'), createdAt: ago(33) },
    { id: uid(), type: 'meeting', date: addDays(today, -14), summary: '北风智能机器人现场调研', notes: '2 号产线集成方案可行，田中美希望在旺季前上线。', contactId: ct.tomas, companyId: co.northwind, dealId: deal('北风智能机器人'), createdAt: ago(14) },
    { id: uid(), type: 'call', date: addDays(today, -7), summary: '与马诺尔启动安全合规评审', notes: '共 40 项核查清单，大部分已满足，有两项需研发配合补充说明。', contactId: ct.noor, companyId: co.lumen, dealId: deal('流明健康科技 - 平台'), createdAt: ago(7) },
    { id: uid(), type: 'email', date: addDays(today, -6), summary: '回复孙山姆关于定价的咨询', notes: '对方询问年付折扣，已邮件回复，暂未收到反馈。', contactId: ct.sam, companyId: co.quill, dealId: null, createdAt: ago(6) },
    { id: uid(), type: 'meeting', date: addDays(today, -3), summary: '商务谈判：北风主服务协议条款', notes: '剩余两处修订：责任上限与付款周期，法务正在复核。', contactId: ct.mei, companyId: co.northwind, dealId: deal('北风智能机器人'), createdAt: ago(3) },
    { id: uid(), type: 'note', date: addDays(today, -2), summary: '铁信金融扩展模块顺利赢单', notes: '赵乔丹已完成签约，已安排与对方分析师对接启动会。', contactId: ct.jordan, companyId: co.ferrous, dealId: deal('铁信金融咨询'), createdAt: ago(2) },
    { id: uid(), type: 'call', date: addDays(today, -1), summary: '与吴亚历克斯进行需求确认电话', notes: '本季度有明确预算，需由对方 COO 最终签字批准。', contactId: ct.alex, companyId: co.harbor, dealId: deal('港湾供应链'), createdAt: ago(1) },
  ];

  const tasks = [
    { id: uid(), title: '跟进北风智能机器人法务对主协议修订的反馈', due: addDays(today, -1), done: false, doneAt: null, contactId: ct.mei, dealId: deal('北风智能机器人'), createdAt: ago(3) },
    { id: uid(), title: '发送流明健康安全核查清单的研发补充说明', due: today, done: false, doneAt: null, contactId: ct.noor, dealId: deal('流明健康科技 - 平台'), createdAt: ago(7) },
    { id: uid(), title: '与吴亚历克斯及其 COO 预约产品演示', due: addDays(today, 2), done: false, doneAt: null, contactId: ct.alex, dealId: deal('港湾供应链'), createdAt: ago(1) },
    { id: uid(), title: '跟进孙山姆的报价邮件进展', due: addDays(today, 3), done: false, doneAt: null, contactId: ct.sam, dealId: null, createdAt: ago(6) },
    { id: uid(), title: '准备阿特拉斯货运扩容项目的试点数据汇报', due: addDays(today, 9), done: false, doneAt: null, contactId: ct.dana, dealId: deal('阿特拉斯货运 - 全车队'), createdAt: ago(4) },
    { id: uid(), title: '跟进冯莉娜并购后的最新动态', due: addDays(today, 21), done: false, doneAt: null, contactId: ct.lena, dealId: null, repeat: { every: 1, unit: 'month' }, createdAt: ago(5) },
    { id: uid(), title: '向林普丽雅发送 SOC 2 安全审计报告', due: addDays(today, -33), done: true, doneAt: ago(33), contactId: ct.priya, dealId: deal('流明健康科技 - 平台'), createdAt: ago(35) },
    { id: uid(), title: '预约铁信金融项目启动会', due: addDays(today, -1), done: true, doneAt: ago(1), contactId: ct.jordan, dealId: deal('铁信金融咨询'), createdAt: ago(2) },
  ];

  const templates = [
    { id: uid(), name: '沉睡线索回访', subject: '关于 {{company}} 近期推进的跟进', body: '{{firstName}} 您好：\n\n距离我们上次沟通已经过去一段时间，想了解一下贵司目前对相关方案的推进计划是否有更新？\n\n如果您方便，随时可以约个简短通话继续探讨。\n', createdAt: ago(30) },
    { id: uid(), name: '会后纪要与下一步', subject: '{{dealName}} 沟通纪要与后续安排', body: '{{firstName}} 您好：\n\n感谢您今天抽出时间交流。以下是本次沟通的简要纪要与后续推进事项：\n\n- \n- \n\n如有遗漏或需要补充的地方，请随时回复本邮件。\n', createdAt: ago(30) },
  ];

  return {
    app: 'crm',
    version: 1,
    // The demo deals reference the default funnel, so the sample ships it -
    // a custom stage list would leave every deal in the first column.
    settings: { ...store.settings, sampleData: true, onboarded: true, stages: null },
    companies,
    contacts,
    deals,
    activities,
    tasks,
    templates,
  };
}

/** One-tap exit from sample mode: everything gone, defaults back, wizard reopens. */
export async function wipeSampleData(store) {
  await store.importAll({
    app: 'crm',
    version: 1,
    settings: { ...store.settings, sampleData: false, onboarded: false },
    companies: [],
    contacts: [],
    deals: [],
    activities: [],
    tasks: [],
  }, { reason: 'wipe' });
}
