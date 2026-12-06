/** School-wide settings, stored as one small KV item. */

export function defaultSettings() {
  return {
    school: {
      name: '',
      phone: '',
      email: '',
      website: '',
      address: '',
      licenseNumber: '',
    },
    currency: 'CNY',
    weekStart: 1,
    hours: { open: '07:00', close: '18:00' },
    numbering: { invoice: 1001 },
    access: {
      staffOnlyByDefault: false, // new activities hidden from families until shared
      parentsCanEditInfo: true, // allergies, medications, doctor, address
      parentsCanReportAbsence: true,
      parentsCanMessage: true,
    },
    billing: {
      dueDays: 7,
      lateFeeCents: 0,
      message: '感谢您的支持！如对本账单有任何疑问，请随时联系园所。',
    },
    mealTypes: ['早餐', '上午加餐', '午餐', '下午加餐', '晚餐'],
    absenceReasons: ['生病', '休假/出行', '就医/预约', '家庭事务', '其他'],
    incidentTypes: ['磕碰/淤青', '擦伤/划伤', '咬伤', '跌倒', '过敏反应', '行为情绪', '其他'],
    kioskPinHash: '',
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
  { id: 'cash', label: '现金' },
  { id: 'check', label: '支票' },
  { id: 'card', label: '银行卡/信用卡' },
  { id: 'bank', label: '银行转账' },
  { id: 'subsidy', label: '补贴/减免' },
  { id: 'other', label: '其他方式' },
];

export const BILLING_FREQUENCIES = [
  { id: 'weekly', label: '按周' },
  { id: 'monthly', label: '按月' },
];
