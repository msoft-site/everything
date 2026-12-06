/**
 * Chart of accounts. Every amount in the ledger posts to one of these.
 *
 * Accounts with a `role` are the ones the app posts to by itself (rent,
 * receivables, deposits held, payables, ...). They have fixed ids so two
 * devices that create the default chart at the same time write the same
 * records instead of duplicates. Users can rename them but not delete them.
 */

export const ACCOUNT_TYPES = [
  { id: 'asset', label: '资产', normal: 1 },
  { id: 'liability', label: '负债', normal: -1 },
  { id: 'equity', label: '所有者权益', normal: -1 },
  { id: 'income', label: '收入', normal: -1 },
  { id: 'expense', label: '支出', normal: 1 },
];

export const TYPE_ORDER = ['asset', 'liability', 'equity', 'income', 'expense'];

export function typeLabel(type) {
  return ACCOUNT_TYPES.find((t) => t.id === type)?.label || '';
}

/** +1 for debit-normal accounts (assets, expenses), -1 for credit-normal. */
export function normalSign(type) {
  return ACCOUNT_TYPES.find((t) => t.id === type)?.normal ?? 1;
}

/** Well-known account ids used by the posting logic. */
export const ACC = {
  operating: 'acc-operating',
  depositsBank: 'acc-deposits',
  ar: 'acc-ar',
  ap: 'acc-ap',
  depositsHeld: 'acc-deposits-held',
  prepaid: 'acc-prepaid',
  contributions: 'acc-contributions',
  distributions: 'acc-distributions',
  retained: 'acc-retained',
  rent: 'acc-rent',
  lateFees: 'acc-late-fees',
  applicationFees: 'acc-application-fees',
  repairs: 'acc-repairs',
  managementFees: 'acc-management-fees',
};

// [id, number, name, type, extra]
const DEFAULTS = [
  [ACC.operating, '1000', '运营银行账户', 'asset', { bank: true, role: 'bank', description: '租金及日常运营资金' }],
  [ACC.depositsBank, '1010', '押金专用银行账户', 'asset', { bank: true, role: 'bank', description: '租户履约保证金' }],
  [ACC.ar, '1200', '应收账款', 'asset', { role: 'ar', description: '租户待缴款项' }],
  ['acc-prepaid-expenses', '1300', '预付费用', 'asset', {}],
  ['acc-buildings', '1500', '房屋及装修资产', 'asset', {}],
  [ACC.ap, '2000', '应付账款', 'liability', { role: 'ap', description: '未付供应商账单' }],
  [ACC.depositsHeld, '2100', '代管押金', 'liability', { role: 'deposits', description: '应退还租户的押金' }],
  [ACC.prepaid, '2200', '预收租金', 'liability', { role: 'prepaid' }],
  ['acc-mortgage', '2500', '应付按揭贷款', 'liability', {}],
  [ACC.contributions, '3000', '业主注资', 'equity', { role: 'contributions' }],
  [ACC.distributions, '3100', '业主分红/提现', 'equity', { role: 'distributions' }],
  [ACC.retained, '3900', '留存收益', 'equity', { role: 'retained' }],
  [ACC.rent, '4000', '租金收入', 'income', { role: 'rent' }],
  [ACC.lateFees, '4100', '滞纳金收入', 'income', { role: 'late-fees' }],
  [ACC.applicationFees, '4200', '申请费收入', 'income', {}],
  ['acc-pet-fees', '4300', '宠物管理费收入', 'income', {}],
  ['acc-parking', '4400', '停车费收入', 'income', {}],
  ['acc-utility-income', '4500', '水电费代收收入', 'income', {}],
  ['acc-chargebacks', '4600', '维修与损坏赔偿收入', 'income', {}],
  ['acc-other-income', '4900', '其他收入', 'income', {}],
  [ACC.repairs, '5000', '维修与保养费', 'expense', {}],
  ['acc-utilities', '5100', '水电燃气费', 'expense', {}],
  ['acc-insurance', '5200', '保险费', 'expense', {}],
  ['acc-property-tax', '5300', '房产税费', 'expense', {}],
  ['acc-landscaping', '5400', '园林绿化与清雪费', 'expense', {}],
  ['acc-cleaning', '5500', '保洁与退房翻新费', 'expense', {}],
  ['acc-advertising', '5600', '招租推广费', 'expense', {}],
  ['acc-legal', '5700', '法务与专业服务费', 'expense', {}],
  [ACC.managementFees, '5800', '物业管理费', 'expense', {}],
  ['acc-supplies', '5900', '物料耗材费', 'expense', {}],
  ['acc-mortgage-interest', '6000', '按揭利息', 'expense', {}],
  ['acc-hoa', '6100', '业委会/社区会费', 'expense', {}],
  ['acc-bank-fees', '6200', '银行手续费', 'expense', {}],
  ['acc-other-expense', '6900', '其他支出', 'expense', {}],
];

export function defaultAccounts() {
  return DEFAULTS.map(([id, number, name, type, extra]) => ({
    id,
    number,
    name,
    type,
    active: true,
    system: !!extra.role,
    ...extra,
  }));
}

export function accountLabel(acc) {
  if (!acc) return '未知科目';
  return acc.number ? `${acc.number} · ${acc.name}` : acc.name;
}

/** Sort by type order, then number, then name. */
export function compareAccounts(a, b) {
  const t = TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type);
  if (t) return t;
  return String(a.number || '').localeCompare(String(b.number || ''), undefined, { numeric: true }) || a.name.localeCompare(b.name);
}

export function bankAccounts(accounts) {
  return accounts.filter((a) => a.bank && a.active !== false).sort(compareAccounts);
}

/** Accounts a lease charge can be for: income accounts plus deposits held. */
export function chargeableAccounts(accounts) {
  return accounts.filter((a) => a.active !== false && (a.type === 'income' || a.role === 'deposits' || a.role === 'prepaid')).sort(compareAccounts);
}

export function expenseAccounts(accounts) {
  return accounts.filter((a) => a.active !== false && (a.type === 'expense' || (a.type === 'asset' && !a.bank && !a.role))).sort(compareAccounts);
}

/** Group accounts for <select> option groups: [{ label, accounts }]. */
export function groupAccounts(accounts) {
  return TYPE_ORDER.map((t) => ({ label: `${typeLabel(t)}类科目`, type: t, accounts: accounts.filter((a) => a.type === t).sort(compareAccounts) })).filter((g) => g.accounts.length);
}
