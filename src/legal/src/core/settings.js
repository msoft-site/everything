/**
 * Firm-wide settings, stored as one small KV item. Lists that grow with use
 * (firm users, task list templates, document templates, bank accounts) are
 * collections of their own so this item stays small.
 */

const PRACTICE_AREAS = [
  ['pa-corp', '公司法务'],
  ['pa-crim', '刑事辩护'],
  ['pa-emp', '劳动与雇佣'],
  ['pa-estate', '遗产规划'],
  ['pa-family', '婚姻家庭'],
  ['pa-imm', '移民法律'],
  ['pa-ip', '知识产权'],
  ['pa-lit', '争议与诉讼'],
  ['pa-pi', '人身损害'],
  ['pa-re', '房地产'],
];

const DEFAULT_STAGES = [
  ['st-intake', '接案'],
  ['st-investigation', '调查取证'],
  ['st-active', '办理中'],
  ['st-negotiation', '谈判协商'],
  ['st-closing', '结案归档'],
];

export function defaultSettings() {
  return {
    firm: {
      name: '',
      phone: '',
      email: '',
      website: '',
      street: '',
      city: '',
      region: '',
      postal: '',
      country: '',
      taxId: '',
    },
    currency: 'USD',
    weekStart: 0,
    workday: { start: '08:00', end: '18:00' },
    practiceAreas: PRACTICE_AREAS.map(([id, name]) => ({ id, name })),
    // Stages apply to every practice area unless one defines its own list.
    stages: DEFAULT_STAGES.map(([id, name]) => ({ id, name })),
    activityCategories: [
      { id: 'ac-research', name: '法律检索', kind: 'time' },
      { id: 'ac-draft', name: '文书起草', kind: 'time' },
      { id: 'ac-call', name: '电话沟通', kind: 'time' },
      { id: 'ac-meeting', name: '客户会谈', kind: 'time' },
      { id: 'ac-court', name: '出庭应诉', kind: 'time' },
      { id: 'ac-review', name: '文件审阅', kind: 'time' },
      { id: 'ac-corr', name: '函件往来', kind: 'time' },
      { id: 'ac-travel', name: '差旅时间', kind: 'time' },
      { id: 'ac-filing', name: '立案诉讼费', kind: 'expense' },
      { id: 'ac-courier', name: '快递邮寄费', kind: 'expense' },
      { id: 'ac-copies', name: '复印打印费', kind: 'expense' },
      { id: 'ac-mileage', name: '交通里程费', kind: 'expense' },
      { id: 'ac-expert', name: '专家证人费', kind: 'expense' },
    ],
    documentCategories: ['诉状文书', '往来函件', '合同协议', '证据材料', '法院裁定', '法律研究', '账单财务', '其他'],
    customFields: [], // [{ id, entity: 'matter' | 'contact', label, type, options }]
    relationships: ['对方当事人', '对方律师', '证人', '专家证人', '法官', '合作律师', '保险公司', '受益人', '其他'],
    billing: {
      increment: 6, // minutes; 6 = tenths of an hour
      defaultRateCents: 25000,
      termsDays: 30,
      taxRate: 0, // percent, applied to fees only
      taxName: '税费',
      taxExpenses: false,
      message: '感谢您选择我们的法律服务。请按上述付款期限内完成支付。',
      showTimekeeper: true,
    },
    numbering: { matter: 1, bill: 1, format: 'number-client' },
    trust: { requireMinimum: true },
    onboarded: false,
  };
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Deep merge for plain objects; arrays and scalars replace. */
export function mergeSettings(base, changes) {
  const out = { ...base };
  for (const [k, v] of Object.entries(changes || {})) {
    out[k] = isObj(v) && isObj(base?.[k]) ? mergeSettings(base[k], v) : v;
  }
  return out;
}

export const MATTER_STATUSES = [
  { id: 'open', label: '在办' },
  { id: 'pending', label: '待处理' },
  { id: 'closed', label: '已结案' },
];

export const BILLING_METHODS = [
  { id: 'hourly', label: '按小时计费' },
  { id: 'flat', label: '固定收费' },
  { id: 'contingency', label: '风险代理' },
];

export const PAYMENT_METHODS = [
  { id: 'check', label: '支票' },
  { id: 'card', label: '银行卡' },
  { id: 'bank', label: '银行转账' },
  { id: 'cash', label: '现金' },
  { id: 'trust', label: '托管账户扣款' },
  { id: 'other', label: '其他' },
];

export const NUMBER_FORMATS = [
  { id: 'number-client', label: '00012-客户' },
  { id: 'number', label: '00012' },
  { id: 'year-number', label: '2026-00012' },
];

export const USER_ROLES = [
  { id: 'lawyer', label: '执业律师' },
  { id: 'paralegal', label: '律师助理' },
  { id: 'assistant', label: '法务助理' },
  { id: 'admin', label: '管理员' },
];

export const PRIORITIES = [
  { id: 'high', label: '高' },
  { id: 'normal', label: '普通' },
  { id: 'low', label: '低' },
];

export function practiceAreaName(settings, id) {
  return settings.practiceAreas.find((p) => p.id === id)?.name || '';
}

/** Stages for a practice area: its own list when it has one, else the default list. */
export function stagesFor(settings, practiceAreaId) {
  const pa = settings.practiceAreas.find((p) => p.id === practiceAreaId);
  return pa?.stages?.length ? pa.stages : settings.stages;
}

export function stageName(settings, practiceAreaId, stageId) {
  if (!stageId) return '';
  return stagesFor(settings, practiceAreaId).find((s) => s.id === stageId)?.name || settings.stages.find((s) => s.id === stageId)?.name || '';
}

export function categoryName(settings, id) {
  return settings.activityCategories.find((c) => c.id === id)?.name || '';
}
