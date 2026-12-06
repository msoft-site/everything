/** Company-wide settings, stored as one small KV item. */

export function defaultSettings() {
  return {
    company: {
      name: '',
      phone: '',
      email: '',
      website: '',
      address: '',
    },
    currency: 'USD',
    weekStart: 0,
    numbering: { lease: 1, workOrder: 1, task: 1 },
    accounting: {
      // Bank account that receives payments when a property has none set.
      defaultBankId: 'acc-operating',
      depositBankId: 'acc-deposits',
      fiscalYearStart: 1, // month, 1-12
      autoPost: true, // post recurring charges and late fees when the app opens
      postDaysAhead: 0, // post recurring charges this many days before they are due
    },
    leases: {
      type: 'fixed-rollover',
      termMonths: 12,
      rentDay: 1,
      noticeDays: 60, // leases ending within this many days count as expiring
    },
    lateFee: {
      enabled: true,
      graceDays: 5,
      kind: 'flat', // flat | percent
      amount: 5000,
      percent: 5,
      minBalance: 100, // only charge when at least this much rent is late
    },
    lists: {
      vendorCategories: ['水暖管道', '电气维修', '暖通空调', '家电维修', '综合工程', '园林绿化', '保洁服务', '油漆粉刷', '屋顶修缮', '虫害防治', '开锁换锁', '保险服务', '法律咨询', '水电燃气', '物料耗材', '其他'],
      taskCategories: ['常规事项', '维修保养', '投诉建议', '租约咨询', '付款咨询', '入住办理', '退房办理', '房屋巡检', '其他'],
      leadSources: ['官网', '房源平台', '熟人推荐', '直接到访', '招租招牌', '社交媒体', '其他'],
    },
    receipts: {
      footer: '感谢您的付款。',
    },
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

export const PAYMENT_METHODS = [
  { id: 'check', label: '支票' },
  { id: 'cash', label: '现金' },
  { id: 'money-order', label: '汇票' },
  { id: 'cashiers-check', label: '银行本票' },
  { id: 'ach', label: '银行转账 (ACH)' },
  { id: 'card', label: '银行卡/信用卡' },
  { id: 'online', label: '在线支付' },
  { id: 'other', label: '其他' },
];

export function methodLabel(id) {
  return PAYMENT_METHODS.find((m) => m.id === id)?.label || '';
}

export const PROPERTY_TYPES = [
  { id: 'single-family', label: '独栋住宅', group: 'Residential' },
  { id: 'multi-family', label: '多户公寓', group: 'Residential' },
  { id: 'condo', label: '产权公寓', group: 'Residential' },
  { id: 'townhome', label: '联排别墅', group: 'Residential' },
  { id: 'office', label: '写字楼/办公', group: 'Commercial' },
  { id: 'retail', label: '商铺/零售', group: 'Commercial' },
  { id: 'industrial', label: '工业厂房', group: 'Commercial' },
  { id: 'mixed-use', label: '商住综合体', group: 'Commercial' },
  { id: 'storage', label: '仓储物业', group: 'Commercial' },
  { id: 'parking', label: '停车场', group: 'Commercial' },
];

export function propertyTypeLabel(id) {
  return PROPERTY_TYPES.find((t) => t.id === id)?.label || '房产';
}

export function propertyGroup(id) {
  return PROPERTY_TYPES.find((t) => t.id === id)?.group || 'Residential';
}

export const LEASE_TYPES = [
  { id: 'fixed', label: '固定租期' },
  { id: 'fixed-rollover', label: '固定期满后转按月续租' },
  { id: 'at-will', label: '不定期/按月租约' },
];

export function leaseTypeLabel(id) {
  return LEASE_TYPES.find((t) => t.id === id)?.label || '';
}
