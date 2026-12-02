/**
 * Sample dataset for "explore with sample data": a believable small-company
 * contract book with renewals landing at varied distances from today, shaped
 * exactly like an export so store.importAll() installs and wipes it through
 * the normal path.
 */

import { uid } from './util.js';
import { todayISO, addDays, addMonths } from './dates.js';
import { normalizeCurrency } from './money.js';
import { repeatAnchor } from './store.js';

export function sampleDataset(store) {
  const today = todayISO();
  const currency = normalizeCurrency(store.settings.currency);
  // One contract in a second currency, because most real books have one and
  // the dashboard must be seen to keep them apart rather than adding them up.
  const foreign = currency === 'EUR' ? 'USD' : 'EUR';

  const person = (name, company, role, email, phone, notes = '') => ({
    id: uid(), name, company, role, email, phone, notes, createdAt: Date.now(),
  });

  const contacts = [
    person('林知远', '北风云计算科技有限公司', '大客户经理', 'lin.zhiyuan@northwind.example', '138-0013-8142'),
    person('陈明哲', '明达律师事务所', '高级合伙人', 'chen.mz@brightpath.example', '139-0013-8177',
      '负责公司全部商业合同审核，习惯使用 Word 修订模式反馈意见。'),
    person('苏婉清', '宏城置业资产管理有限公司', '租赁主管', 'su.wq@castlemain.example', '136-0013-8114'),
    person('周启帆', '灯塔数科有限公司', '技术总监', 'zhou.qf@beacon.example', '137-0013-8198'),
    person('顾佳宁', '恒才人力资源服务有限公司', '业务总监', 'gu.jn@atlas.example', '135-0013-8155'),
  ];
  const by = (name) => contacts.find((c) => c.name === name).id;

  const ob = (text, owner, due = null, done = false) => ({
    id: uid(), text, owner, due, done, repeat: null, history: [], createdAt: Date.now(),
  });

  /**
   * A repeating duty: one live occurrence, the rest scheduled from the anchor.
   * The anchor sits `history.length` periods before the live due date, so the
   * next occurrence lands one period on rather than skipping ahead.
   */
  const repeating = (text, owner, due, every, history = []) => ({
    id: uid(), text, owner, due, done: false, createdAt: Date.now(),
    repeat: {
      every, anchor: repeatAnchor(due, every, history.length),
      until: null, count: null, contractEnd: true,
    },
    history: history.map((d) => ({ due: d, doneAt: Date.now() })),
  });

  const contracts = [
    {
      id: uid(),
      title: '云基础设施企业版订阅协议',
      contactId: by('林知远'),
      type: 'license', status: 'active',
      value: 2400, currency, billing: 'monthly',
      startDate: addMonths(today, -10), endDate: addDays(today, 18),
      autoRenew: true, termMonths: 12, noticeDays: 30,
      tags: ['基础设施', '核心系统'],
      notes: '企业版套餐，承诺 99.9% SLA 可用性。如未在提前通知期内重新议价，续约时价格将自动上调 5%。',
      obligations: [
        repeating('收到月度订阅账单后 15 日内完成付款', 'us',
          addDays(today, 9), 'monthly', [addMonths(addDays(today, 9), -2), addMonths(addDays(today, 9), -1)]),
        ob('如需在自动续约前终止协议，须提前 30 天书面通知', 'us', addDays(today, -12)),
        ob('保障 99.9% 服务可用性 SLA，未达标时按月折抵服务费', 'them'),
      ],
      documents: [],
    },
    {
      id: uid(),
      title: '福田商务中心 4 层办公场地租赁合同',
      contactId: by('苏婉清'),
      type: 'lease', status: 'active',
      value: 8500, currency, billing: 'monthly',
      startDate: addMonths(today, -22), endDate: addMonths(today, 14),
      autoRenew: false, termMonths: 36, noticeDays: 90,
      tags: ['行政办公'],
      notes: '享有按市场公允价续租 24 个月的优先权；中央空调及公共设施维保由出租方承担。',
      obligations: [
        repeating('每月 1 日前支付当月房屋租金', 'us', addDays(today, 26), 'monthly',
          [addMonths(addDays(today, 26), -2), addMonths(addDays(today, 26), -1)]),
        repeating('每年向物业提供有效的商业综合责任险保单凭证', 'us', addMonths(today, 2), 'annually'),
        ob('行使优先续租权须提前 90 天书面告知出租方', 'us'),
      ],
      documents: [],
    },
    {
      id: uid(),
      title: '企业数据平台技术服务协议',
      contactId: by('周启帆'),
      type: 'service', status: 'active',
      value: 18000, currency: foreign, billing: 'quarterly',
      startDate: addMonths(today, -4), endDate: addDays(today, 52),
      autoRenew: true, termMonths: 6, noticeDays: 45,
      tags: ['数据平台', '分析服务'],
      notes: '需每季度召开业务复盘会，合同包含每季度 40 小时的专属工程技术支持。',
      obligations: [
        repeating('提交季度平台使用情况与性能评估报告', 'them', addDays(today, 11), 'quarterly'),
        ob('组织并召开季度业务复盘会议', 'mutual', addDays(today, 21)),
        repeating('收到季度服务费发票后 30 日内完成结算', 'us', addDays(today, 38), 'quarterly'),
      ],
      documents: [],
    },
    {
      id: uid(),
      title: '与灯塔数科的双向保密协议',
      contactId: by('周启帆'),
      type: 'nda', status: 'active',
      value: null, currency, billing: 'one-time',
      startDate: addMonths(today, -4), endDate: addMonths(today, 20),
      autoRenew: false, termMonths: 24, noticeDays: 0,
      tags: ['法务合规'],
      notes: '涵盖数据平台评估与系统集成期间交换的全部技术资料，协议终止后保密义务继续有效 3 年。',
      obligations: [
        ob('对双方共享的技术架构文档与业务数据严格保密', 'mutual'),
        ob('应披露方书面要求及时归还或销毁保密资料', 'mutual'),
      ],
      documents: [],
    },
    {
      id: uid(),
      title: '研发外包与人才派遣框架协议',
      contactId: by('顾佳宁'),
      type: 'vendor', status: 'active',
      value: 5200, currency, billing: 'monthly',
      // Already through one auto-renewal, so the term history has something
      // real in it: the first term ended and rolled forward by itself.
      startDate: addMonths(today, -21), endDate: addMonths(today, -9),
      autoRenew: true, termMonths: 12, noticeDays: 60,
      tags: ['人力资源'],
      notes: '适用于外包研发人员驻场服务，人员连续服务满 6 个月后转为正式员工免收转正服务费。',
      obligations: [
        ob('每周五前确认并提交经审批的工时记录表', 'us'),
        ob('驻场人员提前离岗时须在 10 个工作日内提供替补人选', 'them'),
      ],
      documents: [],
    },
    {
      id: uid(),
      title: '常年法律顾问聘用协议',
      contactId: by('陈明哲'),
      type: 'service', status: 'active',
      value: 3000, currency, billing: 'monthly',
      startDate: addMonths(today, -13), endDate: null,
      autoRenew: false, termMonths: 12, noticeDays: 0,
      tags: ['法务合规'],
      notes: '长期有效顾问协议，每月包含 10 小时法律咨询服务，任一方提前 30 天书面通知即可解约。',
      obligations: [
        repeating('收到月度法律顾问账单后 15 日内付款', 'us', addDays(today, 6), 'monthly',
          [addMonths(addDays(today, 6), -1)]),
        ob('按月提供当月已消耗法律服务工时明细表', 'them'),
      ],
      documents: [],
    },
    {
      id: uid(),
      title: '官网改版设计与开发工作说明书',
      contactId: by('周启帆'),
      type: 'service', status: 'terminated',
      value: 42000, currency, billing: 'one-time',
      startDate: addMonths(today, -9), endDate: addMonths(today, -2),
      autoRenew: false, termMonths: 7, noticeDays: 0,
      tags: ['市场品牌'],
      notes: '项目已全部交付并结项，最终验收单已签署归档。',
      obligations: [
        ob('交付完整设计规范文档与前端源代码', 'them', addMonths(today, -2), true),
        ob('支付项目终验尾款', 'us', addMonths(today, -2), true),
      ],
      documents: [],
    },
    {
      id: uid(),
      title: '办公设备年度维保服务计划',
      contactId: null,
      type: 'vendor', status: 'active',
      value: 1800, currency, billing: 'annual',
      startDate: addMonths(today, -11), endDate: addDays(today, 34),
      autoRenew: true, termMonths: 12, noticeDays: 14,
      tags: ['行政办公'],
      notes: '覆盖办公区打印机与会议室音视频设备，暂未指定专属客户经理。',
      obligations: [
        ob('完成年度预防性上门巡检与设备保养', 'them', addDays(today, 30)),
      ],
      documents: [],
    },
  ];

  return {
    settings: { ...store.settings, sampleData: true, onboarded: true },
    contracts,
    contacts,
  };
}

/** One-tap exit from sample mode: everything gone, onboarding reopens. */
export async function wipeSampleData(store) {
  await store.importAll({
    settings: { ...store.settings, sampleData: false, onboarded: false },
    contracts: [],
    contacts: [],
  });
}
