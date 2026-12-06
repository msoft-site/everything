/** Fleet-wide settings, stored as one small KV item. */

export const STATUS_COLORS = ['green', 'orange', 'red', 'blue', 'gray', 'purple', 'teal'];

export function defaultSettings() {
  return {
    company: { name: '' },
    currency: 'USD',
    units: {
      distance: 'mi', // 'mi' | 'km'
      volume: 'gal', // 'gal' (US) | 'L'
    },
    weekStart: 0,
    vehicleStatuses: [
      { id: 'active', label: '在役', color: 'green' },
      { id: 'in_shop', label: '维修中', color: 'orange' },
      { id: 'out_of_service', label: '停运', color: 'red' },
      { id: 'inactive', label: '闲置', color: 'blue' },
      { id: 'sold', label: '已售', color: 'gray' },
    ],
    vehicleTypes: ['轿车', 'SUV', '皮卡', '面包车', '厢式货车', '半挂牵引车', '客车', '挂车', '叉车', '工程机械', '其他'],
    fuelTypes: ['汽油', '柴油', '纯电动', '油电混动', '插电混动', '压缩天然气', '液化石油气'],
    groups: [],
    expenseTypes: ['保险费', '年检注册费', '过路费', '停车费', '车贷月供', '折旧费', '牌照费', '洗车美容', '违章罚款', '其他'],
    vehicleRenewalTypes: ['行驶证年审', '商业保险', '尾气检测', '安全年检', '运营许可证', '租赁续期'],
    contactRenewalTypes: ['驾驶证', '体检证明', '危化品从业资格证', '职业资格认证', '安全培训'],
    serviceCategories: ['发动机', '制动系统', '轮胎与轮毂', '电气系统', '悬挂系统', '空调暖通', '变速箱', '车身外观', '油液更换', '例行检查', '其他'],
    partCategories: ['滤清器', '油液化学品', '制动配件', '轮胎', '电气配件', '皮带与软管', '照明灯具', '其他'],
    partLocations: ['主维修车间'],
    laborRate: null, // default shop labor rate, cents per hour
    dueSoon: { days: 14, meter: 500 },
    issues: { fromInspections: true },
    numbering: { issue: 1, workOrder: 1, purchaseOrder: 1 },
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

export const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'MXN', 'BRL', 'INR', 'ZAR', 'JPY', 'SEK', 'NOK', 'DKK', 'CHF', 'SGD', 'AED'];
