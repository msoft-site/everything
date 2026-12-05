/**
 * Account types and the default chart of accounts.
 *
 * `cls` is the statement class, `sign` the normal balance (+1 debit, -1
 * credit). Balances are kept as debit-positive sums of postings; a report
 * multiplies by `sign` so an income account with credits shows positive.
 */
export const ACCOUNT_TYPES = {
  bank: { label: '银行存款', cls: 'asset', group: 'currentAssets', sign: 1, order: 10, register: true },
  ar: { label: '应收账款 (A/R)', cls: 'asset', group: 'currentAssets', sign: 1, order: 20 },
  otherCurrentAsset: { label: '其他流动资产', cls: 'asset', group: 'currentAssets', sign: 1, order: 30, register: true },
  fixedAsset: { label: '固定资产', cls: 'asset', group: 'fixedAssets', sign: 1, order: 40, register: true },
  otherAsset: { label: '其他资产', cls: 'asset', group: 'otherAssets', sign: 1, order: 50, register: true },
  ap: { label: '应付账款 (A/P)', cls: 'liability', group: 'currentLiabilities', sign: -1, order: 60 },
  creditCard: { label: '信用卡', cls: 'liability', group: 'currentLiabilities', sign: -1, order: 70, register: true },
  otherCurrentLiability: { label: '其他流动负债', cls: 'liability', group: 'currentLiabilities', sign: -1, order: 80, register: true },
  longTermLiability: { label: '长期负债', cls: 'liability', group: 'longTermLiabilities', sign: -1, order: 90, register: true },
  equity: { label: '所有者权益', cls: 'equity', group: 'equity', sign: -1, order: 100, register: true },
  income: { label: '主营业务收入', cls: 'income', group: 'income', sign: -1, order: 110 },
  otherIncome: { label: '其他收入', cls: 'income', group: 'otherIncome', sign: -1, order: 120 },
  cogs: { label: '主营业务成本', cls: 'expense', group: 'cogs', sign: 1, order: 130 },
  expense: { label: '费用支出', cls: 'expense', group: 'expenses', sign: 1, order: 140 },
  otherExpense: { label: '其他支出', cls: 'expense', group: 'otherExpenses', sign: 1, order: 150 },
};

export const TYPE_KEYS = Object.keys(ACCOUNT_TYPES);

export function typeInfo(type) {
  return ACCOUNT_TYPES[type] || ACCOUNT_TYPES.expense;
}

export function isBalanceSheet(type) {
  const c = typeInfo(type).cls;
  return c === 'asset' || c === 'liability' || c === 'equity';
}

export function isProfitAndLoss(type) {
  return !isBalanceSheet(type);
}

/** Accounts money can be paid from: bank and credit card (plus cash-like assets). */
export function isPaymentAccount(type) {
  return type === 'bank' || type === 'creditCard' || type === 'otherCurrentAsset';
}

export function isBankLike(type) {
  return type === 'bank' || type === 'creditCard';
}

/**
 * Roles mark the accounts the bookkeeping engine itself depends on. There is
 * exactly one of each; the user can rename them but not delete them.
 */
export const ROLES = {
  ar: '应收账款',
  ap: '应付账款',
  undeposited: '未存入款项',
  salesTax: '应交税费',
  openingBalance: '期初余额',
  retainedEarnings: '留存收益',
  inventory: '库存商品',
  cogs: '主营业务成本',
  sales: '销售收入',
  uncategorizedIncome: '未分类收入',
  uncategorizedExpense: '未分类费用',
  uncategorizedAsset: '未分类资产',
  reconDiscrepancy: '对账差异调整',
  discounts: '销售折扣',
};

/** [number, name, type, role?, description?] */
export const DEFAULT_CHART = [
  ['1000', '基本户存款', 'bank', null, '企业日常结算主账户'],
  ['1010', '储蓄账户', 'bank'],
  ['1100', '应收账款', 'ar', 'ar', '客户尚未支付的款项'],
  ['1200', '未存入款项', 'otherCurrentAsset', 'undeposited', '已收款但尚未存入银行的资金'],
  ['1300', '库存商品', 'otherCurrentAsset', 'inventory'],
  ['1400', '预付账款', 'otherCurrentAsset'],
  ['1499', '未分类资产', 'otherCurrentAsset', 'uncategorizedAsset'],
  ['1500', '办公家具与设备', 'fixedAsset'],
  ['1590', '累计折旧', 'fixedAsset'],
  ['2000', '应付账款', 'ap', 'ap', '应付给供应商的款项'],
  ['2100', '企业信用卡', 'creditCard'],
  ['2200', '应交税费', 'otherCurrentLiability', 'salesTax', '代收并应缴纳给税务机关的税款'],
  ['2300', '应付职工薪酬', 'otherCurrentLiability'],
  ['2700', '长期借款', 'longTermLiability'],
  ['3000', '期初余额', 'equity', 'openingBalance'],
  ['3100', '实收资本', 'equity'],
  ['3200', '利润分配/股东提款', 'equity'],
  ['3900', '留存收益', 'equity', 'retainedEarnings'],
  ['4000', '销售收入', 'income', 'sales', '销售商品和提供服务的收入'],
  ['4100', '服务收入', 'income'],
  ['4200', '销售折扣', 'income', 'discounts'],
  ['4900', '未分类收入', 'income', 'uncategorizedIncome'],
  ['5000', '主营业务成本', 'cogs', 'cogs'],
  ['6000', '广告与市场推广费', 'expense'],
  ['6010', '银行手续费', 'expense'],
  ['6020', '车辆交通费', 'expense'],
  ['6030', '外包服务费', 'expense'],
  ['6040', '折旧费用', 'expense'],
  ['6050', '保险费', 'expense'],
  ['6060', '利息支出', 'expense'],
  ['6070', '法律与专业服务费', 'expense'],
  ['6080', '业务招待与餐饮费', 'expense'],
  ['6090', '办公用品与软件费', 'expense'],
  ['6100', '工资薪酬费用', 'expense'],
  ['6110', '房租与租赁费', 'expense'],
  ['6120', '维修与保养费', 'expense'],
  ['6130', '税金及附加', 'expense'],
  ['6140', '差旅费', 'expense'],
  ['6150', '水电通讯费', 'expense'],
  ['6999', '未分类费用', 'expense', 'uncategorizedExpense'],
  ['7000', '利息收入', 'otherIncome'],
  ['7100', '其他收入', 'otherIncome'],
  ['8000', '对账差异调整', 'otherExpense', 'reconDiscrepancy'],
];

/** Build account records for a new company. `makeId` supplies ids. */
export function defaultAccounts(makeId, now = Date.now()) {
  return DEFAULT_CHART.map(([number, name, type, role, description]) => ({
    id: makeId(),
    number,
    name,
    type,
    role: role || null,
    description: description || '',
    parentId: null,
    active: true,
    createdAt: now,
  }));
}

/** "1000 Checking" or "Checking", with the parent path: "Utilities:Electric". */
export function accountLabel(account, byId, { withNumber = true } = {}) {
  if (!account) return '';
  const names = [account.name];
  let p = account.parentId && byId ? byId.get(account.parentId) : null;
  let guard = 0;
  while (p && guard++ < 10) {
    names.unshift(p.name);
    p = p.parentId ? byId.get(p.parentId) : null;
  }
  const full = names.join(':');
  return withNumber && account.number ? `${account.number} ${full}` : full;
}

/**
 * Accounts in chart order: by type order, then number, then name, with each
 * sub-account directly under its parent. Returns [{ account, depth }].
 */
export function sortChart(accounts) {
  const byParent = new Map();
  const ids = new Set(accounts.map((a) => a.id));
  for (const a of accounts) {
    const parent = a.parentId && ids.has(a.parentId) ? a.parentId : null;
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(a);
  }
  const cmp = (a, b) =>
    typeInfo(a.type).order - typeInfo(b.type).order ||
    (a.number || '').localeCompare(b.number || '', undefined, { numeric: true }) ||
    a.name.localeCompare(b.name);
  for (const list of byParent.values()) list.sort(cmp);
  const out = [];
  const walk = (parent, depth) => {
    for (const a of byParent.get(parent) || []) {
      out.push({ account: a, depth });
      if (depth < 8) walk(a.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** Ids of an account and all its descendants. */
export function descendantIds(accountId, accounts) {
  const out = new Set([accountId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of accounts) {
      if (a.parentId && out.has(a.parentId) && !out.has(a.id)) {
        out.add(a.id);
        grew = true;
      }
    }
  }
  return out;
}
