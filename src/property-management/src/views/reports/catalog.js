/**
 * Every report: where it is listed, its parameters, and how to build its
 * sections (see table.js for the section shape).
 *
 * run(p, env) -> { summary?: [{ label, value, sub?, tone? }], sections }
 * env: { store, today, ledger, financials() } where financials() lazily
 * imports core/financials.js.
 */
import { h } from '../../ui/dom.js';
import { lookup } from '../../app.js';
import { statusPill } from '../../ui/components.js';
import { money, date, recordLink, tenantLink } from '../common.js';
import { pluralize, displayName } from '../../core/format.js';
import { kindLabel } from '../../core/ledger.js';
import { leaseTypeLabel } from '../../core/settings.js';
import { typeLabel } from '../../core/accounts.js';
import { statusLabel, taskKindLabel, WORK_ORDER_STATUSES, APPLICANT_STATUSES } from '../../core/status.js';
import * as R from '../../core/reports.js';

export const CATEGORIES = [
  { id: 'financial', label: '财务', icon: 'landmark' },
  { id: 'rentals', label: '租赁资产', icon: 'building' },
  { id: 'leasing', label: '招租与续约', icon: 'key' },
  { id: 'maintenance', label: '维修与运维', icon: 'wrench' },
  { id: 'owners', label: '业主', icon: 'briefcase' },
];

// ---- Column helpers ---------------------------------------------------------------

const col = (id, label, value, extra = {}) => ({ id, label, value: typeof value === 'function' ? value : (r) => r[value], ...extra });
const moneyCol = (id, label, key = id, extra = {}) => col(id, label, key, { money: true, ...extra });
const dateCol = (id, label, key = id) => col(id, label, key, { render: (r) => (r[key] ? date(r[key]) : ''), csv: (r) => r[key] || '' });
const pct = (n) => `${Math.round((Number(n) || 0) * 100)}%`;

const leaseCol = (label = '租约') =>
  col('label', label, 'label', { render: (r) => (r.leaseId ? recordLink(`#/leases/${r.leaseId}`, r.label, { sub: r.tenants || null }) : r.label) });

const unitCol = (label = '单元') => col('label', label, 'label', { render: (r) => (r.unitId ? h('a', { href: `#/units/${r.unitId}` }, r.label) : r.label) });

const statusCol = (id = 'status', label = '状态', key = id) => col(id, label, (r) => statusLabel(r[key]), { render: (r) => statusPill(r[key]) });

/** Rows for a statement block: group heading, account lines, subtotal. */
function block(title, rows, totalLabel, totalValue, { key = 'amount' } = {}) {
  return [{ _type: 'group', label: title }, ...rows.map((r) => ({ ...r, account: [r.number, r.name].filter(Boolean).join(' · ') })), { _type: 'subtotal', account: totalLabel, [key]: totalValue }];
}

const accountCol = col('account', '科目', 'account', { render: (r) => (r.accountId ? h('a', { href: `#/accounts/${r.accountId}` }, r.account) : r.account) });

// ---- Reports --------------------------------------------------------------------------

export const REPORTS = [
  // Financial
  {
    id: 'income-statement',
    category: 'financial',
    title: '损益表（利润表）',
    description: '按科目汇总统计周期内的收入、支出与净收益。',
    params: ['range', 'properties'],
    defaults: { preset: 'this-year' },
    async run(p, env) {
      const f = await env.financials();
      const s = f.incomeStatement(env.store, { from: p.from, to: p.to, propertyIds: p.propertyIds });
      return {
        summary: [
          { label: '总收入', value: money(s.totalIncome) },
          { label: '总支出', value: money(s.totalExpense) },
          { label: '净收益', value: money(s.net), tone: s.net >= 0 ? 'success' : 'danger' },
        ],
        sections: [
          {
            caption: '损益表',
            columns: [accountCol, moneyCol('amount', '金额')],
            rows: [...block('收入', s.income, '收入合计', s.totalIncome), ...block('支出', s.expense, '支出合计', s.totalExpense)],
            totals: { label: '净收益', amount: s.net },
          },
        ],
      };
    },
  },
  {
    id: 'balance-sheet',
    category: 'financial',
    title: '资产负债表',
    description: '截至指定日期的资产、负债与所有者权益状况。',
    params: ['asOf', 'properties'],
    async run(p, env) {
      const f = await env.financials();
      const s = f.balanceSheet(env.store, { asOf: p.asOf, propertyIds: p.propertyIds });
      const le = s.totalLiabilities + s.totalEquity;
      return {
        summary: [
          { label: '资产总计', value: money(s.totalAssets) },
          { label: '负债总计', value: money(s.totalLiabilities) },
          { label: '权益总计', value: money(s.totalEquity) },
        ],
        sections: [
          {
            caption: '资产负债表',
            columns: [accountCol, moneyCol('amount', '金额')],
            rows: [...block('资产', s.assets, '资产合计', s.totalAssets), ...block('负债', s.liabilities, '负债合计', s.totalLiabilities), ...block('所有者权益', s.equity, '权益合计', s.totalEquity)],
            totals: { label: '负债及权益总计', amount: le },
            note: le === s.totalAssets ? null : '资产总额与负债及权益总额不相等，请检查是否存在借贷不平的会计分录。',
          },
        ],
      };
    },
  },
  {
    id: 'cash-flow',
    category: 'financial',
    title: '现金流量表',
    description: '银行账户从期初余额到期末余额的资金流入与流出明细。',
    params: ['range', 'properties'],
    defaults: { preset: 'this-month' },
    async run(p, env) {
      const f = await env.financials();
      const s = f.cashFlow(env.store, { from: p.from, to: p.to, propertyIds: p.propertyIds });
      const sumOf = (l) => l.reduce((t, r) => t + r.amount, 0);
      return {
        summary: [
          { label: '期初现金', value: money(s.opening) },
          { label: '净变动额', value: money(s.net), tone: s.net >= 0 ? 'success' : 'danger' },
          { label: '期末现金', value: money(s.closing) },
        ],
        sections: [
          {
            caption: '现金流量表',
            columns: [col('label', '项目', 'label'), moneyCol('amount', '金额')],
            rows: [
              { _type: 'subtotal', label: '期初余额', amount: s.opening },
              { _type: 'group', label: '现金流入' },
              ...s.inflows,
              { _type: 'subtotal', label: '现金流入合计', amount: sumOf(s.inflows) },
              { _type: 'group', label: '现金流出' },
              ...s.outflows.map((r) => ({ ...r, amount: -r.amount })),
              { _type: 'subtotal', label: '现金流出合计', amount: -sumOf(s.outflows) },
            ],
            totals: { label: '期末余额', amount: s.closing },
          },
        ],
      };
    },
  },
  {
    id: 'trial-balance',
    category: 'financial',
    title: '试算平衡表',
    description: '期末各科目余额及本期收支汇总，借方合计应等于贷方合计。',
    params: ['range', 'properties'],
    defaults: { preset: 'this-year' },
    async run(p, env) {
      const f = await env.financials();
      const s = f.trialBalance(env.store, { from: p.from, to: p.to, propertyIds: p.propertyIds });
      return {
        sections: [
          {
            caption: '试算平衡表',
            columns: [col('number', '科目编号', 'number'), col('name', '科目名称', 'name', { render: (r) => h('a', { href: `#/accounts/${r.accountId}` }, r.name) }), col('type', '类别', (r) => typeLabel(r.type)), moneyCol('debit', '借方'), moneyCol('credit', '贷方')],
            rows: s.rows,
            totals: { label: '合计', debit: s.totalDebit, credit: s.totalCredit },
            note: s.totalDebit === s.totalCredit ? null : '借方合计与贷方合计不相等。',
          },
        ],
      };
    },
  },
  {
    id: 'general-ledger',
    category: 'financial',
    title: '总分类账',
    description: '按科目列示每笔交易明细，包含期初余额与实时累计余额。',
    params: ['range', 'account', 'properties'],
    defaults: { preset: 'this-month' },
    async run(p, env) {
      const f = await env.financials();
      const groups = f.generalLedger(env.store, { from: p.from, to: p.to, accountIds: p.account ? [p.account] : null, propertyIds: p.propertyIds });
      const columns = [
        dateCol('date', '日期'),
        col('kind', '类型', (r) => (r.tx ? kindLabel(r.tx.kind) : ''), { render: (r) => (r.tx ? h('a', { href: `#/transactions/${r.tx.id}` }, kindLabel(r.tx.kind)) : '') }),
        col('memo', '摘要', 'memo'),
        col('ref', '参考号', (r) => r.tx?.ref || ''),
        col('property', '房产', (r) => (r.line?.propertyId ? lookup.property(r.line.propertyId)?.name || '' : '')),
        moneyCol('amount', '金额'),
        moneyCol('balance', '余额'),
      ];
      return {
        summary: [{ label: '涉及科目', value: String(groups.length) }, { label: '分录笔数', value: String(groups.reduce((s, g) => s + g.rows.length, 0)) }],
        sections: groups.map((g) => ({
          title: [g.account.number, g.account.name].filter(Boolean).join(' · '),
          caption: `${g.account.name} 明细账`,
          columns,
          rows: [{ _type: 'muted', date: '', memo: '期初余额', balance: g.opening }, ...g.rows],
          totals: { label: '期末余额', balance: g.closing, amount: g.closing - g.opening },
        })),
        empty: '当前条件下暂无分类账记录。',
      };
    },
  },
  {
    id: 'budget-vs-actual',
    category: 'financial',
    title: '预算与实际对比',
    description: '对比房产预算计划与实际收入及支出情况。',
    params: ['budget', 'range'],
    defaults: { preset: 'this-year' },
    async run(p, env) {
      if (!p.budget) return { sections: [], empty: '请先在“财务”中创建预算，再查看预算与实际对比。' };
      const f = await env.financials();
      const s = f.budgetVsActual(env.store, { budgetId: p.budget, from: p.from, to: p.to });
      const rows = (type) => s.rows.filter((r) => r.type === type).map((r) => ({ ...r, account: [r.number, r.name].filter(Boolean).join(' · ') }));
      const columns = [accountCol, moneyCol('budget', '预算'), moneyCol('actual', '实际'), moneyCol('variance', '差异'), col('pct', '预算执行率', (r) => (r.pct === null || r.pct === undefined ? '' : pct(r.pct)), { align: 'r' })];
      const t = s.totals;
      return {
        summary: [
          { label: '净预算', value: money(t.net.budget) },
          { label: '实际净额', value: money(t.net.actual) },
          { label: '差异', value: money(t.net.actual - t.net.budget), tone: t.net.actual >= t.net.budget ? 'success' : 'danger' },
        ],
        sections: [
          {
            caption: '预算与实际对比',
            columns,
            rows: [
              { _type: 'group', label: '收入' },
              ...rows('income'),
              { _type: 'subtotal', account: '收入合计', budget: t.income.budget, actual: t.income.actual, variance: t.income.actual - t.income.budget },
              { _type: 'group', label: '支出' },
              ...rows('expense'),
              { _type: 'subtotal', account: '支出合计', budget: t.expense.budget, actual: t.expense.actual, variance: t.expense.budget - t.expense.actual },
            ],
            totals: { label: '净额', budget: t.net.budget, actual: t.net.actual, variance: t.net.actual - t.net.budget },
            note: '正差异表示有利偏差（收入高于预算或支出低于预算）。',
          },
        ],
      };
    },
  },
  {
    id: 'unpaid-bills',
    category: 'financial',
    title: '未付账单账龄表',
    description: '按供应商分组汇总未付账单，并按到期日计算逾期账龄。',
    params: ['asOf', 'vendor', 'properties'],
    async run(p, env) {
      const r = R.unpaidBills(env.store, { asOf: p.asOf, propertyIds: p.propertyIds, vendorId: p.vendor }, env);
      const rows = [];
      let current = null;
      let sub = 0;
      for (const b of r.rows) {
        if (b.vendorId !== current) {
          if (current !== null) rows.push({ _type: 'subtotal', ref: '供应商小计', balance: sub });
          rows.push({ _type: 'group', label: b.vendor });
          current = b.vendorId;
          sub = 0;
        }
        rows.push(b);
        sub += b.balance;
      }
      if (current !== null) rows.push({ _type: 'subtotal', ref: '供应商小计', balance: sub });
      return {
        summary: R.BILL_AGING.map((b) => ({ label: b.label, value: money(r.totals[b.id]), tone: b.id === 'current' || !r.totals[b.id] ? null : 'danger' })),
        sections: [
          {
            caption: '未付账单',
            columns: [
              col('ref', '账单', (x) => x.ref || x.memo || '账单', { render: (x) => recordLink(`#/bills/${x.billId}`, x.ref ? `单号 ${x.ref}` : '账单', { sub: x.memo || null }) }),
              dateCol('date', '账单日期'),
              dateCol('dueDate', '到期日'),
              col('daysLate', '逾期天数', (x) => (x.daysLate ? x.daysLate : ''), { align: 'r' }),
              moneyCol('total', '金额'),
              moneyCol('paid', '已付'),
              moneyCol('balance', '未付余额'),
            ],
            rows,
            totals: r.rows.length ? { label: `合计（${pluralize(r.totals.bills, '笔账单')}）`, total: r.totals.total, balance: r.totals.balance, paid: r.totals.total - r.totals.balance } : null,
            empty: '暂无未付账单，所有账单均已结清。',
          },
        ],
      };
    },
  },
  {
    id: 'deposits-held',
    category: 'financial',
    title: '在押押金明细',
    description: '截至指定日期各租约实际持有的押金余额。',
    params: ['asOf', 'properties'],
    run(p, env) {
      const r = R.depositsHeld(env.store, { asOf: p.asOf, propertyIds: p.propertyIds }, env);
      return {
        summary: [{ label: '在押押金总额', value: money(r.totals.amount) }, { label: '涉及租约', value: String(r.totals.leases) }],
        sections: [
          {
            caption: '在押押金明细',
            columns: [leaseCol(), statusCol(), dateCol('start', '起租日'), dateCol('end', '到期日'), moneyCol('expected', '约定押金'), moneyCol('amount', '实收在押')],
            rows: r.rows,
            totals: { label: '合计', expected: r.totals.expected, amount: r.totals.amount },
          },
        ],
      };
    },
  },

  // Rentals
  {
    id: 'rent-roll',
    category: 'rentals',
    title: '租金花名册',
    description: '汇总每个单元的租户、租期、月租金、押金与欠款余额。',
    params: ['asOf', 'properties'],
    run(p, env) {
      const r = R.rentRoll(env.store, { asOf: p.asOf, propertyIds: p.propertyIds }, env);
      const t = r.totals;
      return {
        summary: [
          { label: '出租率', value: pct(t.occupancy), sub: `已租 ${t.occupied} / ${pluralize(t.units, '个单元')}` },
          { label: '月租金合计', value: money(t.rent), sub: `市场价 ${money(t.marketRent)}` },
          { label: '在押押金', value: money(t.deposit) },
          { label: '应收余额', value: money(t.balance), tone: t.balance > 0 ? 'danger' : null },
        ],
        sections: [
          {
            caption: '租金花名册',
            columns: [
              unitCol(),
              statusCol('status', '状态'),
              col('tenants', '租户', 'tenants', { render: (x) => (x.leaseId ? h('a', { href: `#/leases/${x.leaseId}` }, x.tenants || '租约') : '') }),
              dateCol('start', '起租日'),
              dateCol('end', '到期日'),
              moneyCol('marketRent', '市场租金'),
              moneyCol('rent', '合同租金'),
              moneyCol('deposit', '在押押金'),
              moneyCol('balance', '欠款余额'),
            ],
            rows: r.rows,
            totals: { label: `合计（${pluralize(t.units, '个单元')}）`, marketRent: t.marketRent, rent: t.rent, deposit: t.deposit, balance: t.balance },
          },
        ],
      };
    },
  },
  {
    id: 'delinquency',
    category: 'rentals',
    title: '租户欠费账龄表',
    description: '按 0–30 天、31–60 天、61–90 天及 90 天以上统计欠费租户。',
    params: ['asOf', 'properties'],
    run(p, env) {
      const r = R.delinquency(env.store, { asOf: p.asOf, propertyIds: p.propertyIds }, env);
      const t = r.totals;
      return {
        summary: [
          { label: '欠费总额', value: money(t.total), tone: t.total ? 'danger' : null, sub: pluralize(t.leases, '份租约') },
          ...R.AGING_BUCKETS.map((b) => ({ label: b.label, value: money(t[b.id]) })),
        ],
        sections: [
          {
            caption: '欠费租约',
            columns: [
              leaseCol(),
              ...R.AGING_BUCKETS.map((b) => moneyCol(b.id, b.label.replace(' 天', '').replace(' days', ''))),
              moneyCol('total', '合计'),
              dateCol('lastPaymentDate', '最近付款日'),
            ],
            rows: r.rows,
            totals: r.rows.length ? { label: '合计', ...t } : null,
            empty: '目前没有租户欠缴租金。',
          },
        ],
      };
    },
  },
  {
    id: 'tenant-ledger',
    category: 'rentals',
    title: '租户对账单',
    description: '单份租约的费用计收、付款记录与实时累计余额。',
    params: ['lease', 'range'],
    defaults: { preset: 'this-year' },
    run(p, env) {
      if (!p.lease) return { sections: [], empty: '请选择一份租约以查看对账单。' };
      const r = R.tenantLedger(env.store, { leaseId: p.lease, from: p.from, to: p.to });
      if (!r.lease) return { sections: [], empty: '该租约已不存在。' };
      return {
        summary: [
          { label: '期初余额', value: money(r.opening) },
          { label: '应收费用', value: money(r.totals.charges) },
          { label: '付款与抵扣', value: money(r.totals.credits) },
          { label: '期末余额', value: money(r.closing), tone: r.closing > 0 ? 'danger' : null },
        ],
        sections: [
          {
            title: `${r.label}${r.tenants ? ' · ' + r.tenants : ''}`,
            caption: '租户对账单',
            columns: [dateCol('date', '日期'), col('kind', '类型', (x) => (x.kind ? kindLabel(x.kind) : ''), { render: (x) => h('a', { href: `#/transactions/${x.txId}` }, kindLabel(x.kind)) }), col('memo', '摘要', 'memo'), col('ref', '参考号', 'ref'), moneyCol('charge', '应收费用'), moneyCol('credit', '付款与抵扣'), moneyCol('balance', '余额')],
            rows: [{ _type: 'muted', memo: '期初余额', balance: r.opening }, ...r.rows],
            totals: { label: '期末余额', charge: r.totals.charges, credit: r.totals.credits, balance: r.closing },
          },
        ],
      };
    },
  },
  {
    id: 'vacancy',
    category: 'rentals',
    title: '空置单元报表',
    description: '列出当前空置单元、空置天数及迄今为止的租金损失。',
    params: ['asOf', 'properties'],
    run(p, env) {
      const r = R.vacancy(env.store, { asOf: p.asOf, propertyIds: p.propertyIds }, env);
      return {
        summary: [
          { label: '空置单元', value: String(r.totals.units), sub: `已挂牌 ${r.totals.listed} 套` },
          { label: '市场月租合计', value: money(r.totals.marketRent), sub: '每月' },
          { label: '累计空置损失', value: money(r.totals.lostRent), tone: r.totals.lostRent ? 'danger' : null },
        ],
        sections: [
          {
            caption: '空置单元',
            columns: [
              unitCol(),
              dateCol('vacantSince', '空置起始日'),
              col('days', '空置天数', 'days', { align: 'r' }),
              moneyCol('marketRent', '市场租金'),
              moneyCol('lostRent', '租金损失'),
              col('listed', '是否挂牌', (x) => (x._type ? '' : x.listed ? '是' : '否')),
              col('nextMoveIn', '下次入住日', (x) => x.nextMoveIn || '', { render: (x) => (x.nextMoveIn ? h('a', { href: `#/leases/${x.nextLeaseId}` }, date(x.nextMoveIn)) : '') }),
            ],
            rows: r.rows,
            totals: r.rows.length ? { label: '合计', marketRent: r.totals.marketRent, lostRent: r.totals.lostRent } : null,
            empty: '所有单元均已出租。',
          },
        ],
      };
    },
  },
  {
    id: 'current-tenants',
    category: 'rentals',
    title: '在租租户通讯录',
    description: '所有生效中租约的租户联系方式汇总。',
    params: ['properties'],
    run(p, env) {
      const r = R.currentTenants(env.store, { propertyIds: p.propertyIds }, env);
      return {
        sections: [
          {
            caption: '在租租户',
            columns: [
              col('name', '姓名', 'name', { render: (x) => tenantLink(x.tenantId) }),
              col('label', '单元', 'label', { render: (x) => h('a', { href: `#/leases/${x.leaseId}` }, x.label) }),
              col('email', '电子邮箱', 'email', { render: (x) => (x.email ? h('a', { href: `mailto:${x.email}` }, x.email) : '') }),
              col('phone', '电话', 'phone'),
              dateCol('start', '起租日'),
              dateCol('end', '到期日'),
            ],
            rows: r.rows,
            totals: null,
            note: pluralize(r.totals.tenants, '位租户'),
          },
        ],
      };
    },
  },
  {
    id: 'tenant-vehicles',
    category: 'rentals',
    title: '租户车辆登记表',
    description: '在租租户已登记的车辆信息，便于停车管理与核查。',
    params: ['properties'],
    run(p, env) {
      const r = R.tenantVehicles(env.store, { propertyIds: p.propertyIds }, env);
      return {
        sections: [
          {
            caption: '租户车辆',
            columns: [col('name', '租户', 'name', { render: (x) => tenantLink(x.tenantId) }), col('label', '单元', 'label'), col('vehicle', '车辆', (x) => [x.year, x.make, x.model].filter(Boolean).join(' ')), col('color', '颜色', 'color'), col('plate', '车牌号', 'plate')],
            rows: r.rows,
            empty: '暂无车辆登记记录，可在租户详情页中添加。',
          },
        ],
      };
    },
  },

  // Leasing
  {
    id: 'leases-ending',
    category: 'leasing',
    title: '即将到期租约',
    description: '合同到期日或退房日期落在指定周期内的租约。',
    params: ['range', 'properties'],
    defaults: { preset: 'next-90' },
    future: true,
    run(p, env) {
      const r = R.leasesEnding(env.store, { from: p.from, to: p.to, propertyIds: p.propertyIds }, env);
      return {
        summary: [{ label: '到期租约数', value: String(r.totals.leases) }, { label: '涉及月租金', value: money(r.totals.rent) }],
        sections: [
          {
            caption: '即将到期租约',
            columns: [leaseCol(), col('type', '租约类型', (x) => leaseTypeLabel(x.type)), dateCol('end', '到期日'), col('daysLeft', '剩余天数', (x) => (x.daysLeft >= 0 ? x.daysLeft : '已到期'), { align: 'r' }), moneyCol('rent', '月租金'), statusCol('renewal', '续约状态')],
            rows: r.rows,
            empty: '该时间段内没有到期的租约。',
          },
        ],
      };
    },
  },
  {
    id: 'renewal-status',
    category: 'leasing',
    title: '续约进度报表',
    description: '追踪每份即将到期租约的续约状态：未开始、已报价、已确认续约或退租。',
    params: ['days', 'properties'],
    daysLabel: '到期范围',
    defaults: { days: 90 },
    run(p, env) {
      const r = R.renewalStatus(env.store, { days: p.days, propertyIds: p.propertyIds }, env);
      const c = r.totals.counts;
      return {
        summary: ['not-started', 'offered', 'accepted', 'declined'].map((s) => ({ label: statusLabel(s), value: String(c[s] || 0) })),
        sections: [
          {
            caption: '续约进度',
            columns: [leaseCol(), dateCol('end', '到期日'), col('daysLeft', '剩余天数', 'daysLeft', { align: 'r' }), moneyCol('rent', '当前租金'), moneyCol('offerRent', '报价租金'), moneyCol('change', '租金变动'), statusCol()],
            rows: r.rows,
            empty: '当前时间窗口内暂无待续约租约。',
          },
        ],
      };
    },
  },
  {
    id: 'applicants',
    category: 'leasing',
    title: '租客申请报表',
    description: '按状态与获客渠道统计租房申请记录。',
    params: ['range', 'status', 'source'],
    defaults: { preset: 'last-90', status: '' },
    statusOptions: [{ value: '', label: '全部状态' }, ...APPLICANT_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))],
    run(p, env) {
      const r = R.applicantsReport(env.store, { from: p.from, to: p.to, status: p.status, source: p.source });
      const bySource = Object.entries(r.totals.bySource).sort((a, b) => b[1] - a[1]);
      return {
        summary: [{ label: '申请总数', value: String(r.totals.applicants) }, ...Object.entries(r.totals.byStatus).map(([s, n]) => ({ label: statusLabel(s), value: String(n) }))],
        sections: [
          {
            caption: '租客申请',
            columns: [
              col('name', '申请人', 'name', { render: (x) => recordLink(`#/applicants/${x.applicantId}`, x.name, { sub: x.email || x.phone || null }) }),
              col('label', '意向单元', 'label'),
              dateCol('appliedOn', '申请日期'),
              dateCol('moveIn', '期望入住日'),
              moneyCol('income', '月收入'),
              col('source', '来源渠道', 'source'),
              statusCol(),
            ],
            rows: r.rows,
            empty: '该时间段内暂无租客申请。',
          },
          bySource.length
            ? { title: '按来源渠道统计', caption: '按来源渠道统计申请数', columns: [col('source', '来源渠道', 'source'), col('n', '申请数', 'n', { align: 'r' })], rows: bySource.map(([source, n]) => ({ source, n })) }
            : null,
        ].filter(Boolean),
      };
    },
  },

  // Maintenance
  {
    id: 'work-orders',
    category: 'maintenance',
    title: '维修工单报表',
    description: '按状态、供应商和房产统计维修工单及对应费用。',
    params: ['range', 'status', 'vendor', 'properties'],
    defaults: { preset: 'last-90', status: '' },
    statusOptions: [{ value: '', label: '全部状态' }, { value: 'open', label: '未完结' }, ...WORK_ORDER_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))],
    run(p, env) {
      const r = R.workOrdersReport(env.store, { from: p.from, to: p.to, status: p.status, vendorId: p.vendor, propertyIds: p.propertyIds }, env);
      return {
        summary: [
          { label: '工单总数', value: String(r.totals.workOrders) },
          { label: '未完结', value: String(r.totals.open) },
          { label: '已逾期', value: String(r.totals.overdue), tone: r.totals.overdue ? 'danger' : null },
          { label: '维修费用', value: money(r.totals.cost) },
        ],
        sections: [
          {
            caption: '维修工单',
            columns: [
              col('number', '编号', (x) => `WO-${x.number}`, { render: (x) => h('a', { href: `#/work-orders/${x.workOrderId}` }, `WO-${x.number}`) }),
              col('title', '标题', 'title'),
              col('label', '单元', 'label'),
              col('vendor', '供应商', 'vendor'),
              statusCol('priority', '优先级'),
              statusCol(),
              col('dueDate', '截止日期', 'dueDate', { render: (x) => (x.dueDate ? h(`span${x.overdue ? '.rpt-overdue' : ''}`, date(x.dueDate)) : '') }),
              dateCol('completedOn', '完成日期'),
              moneyCol('cost', '费用'),
            ],
            rows: r.rows,
            totals: r.rows.length ? { label: '合计', cost: r.totals.cost } : null,
            empty: '当前条件下没有匹配的维修工单。',
          },
        ],
      };
    },
  },
  {
    id: 'vendor-insurance',
    category: 'maintenance',
    title: '供应商保险合规报表',
    description: '排查保险已过期、即将到期或未备案的供应商。',
    params: ['days', 'status'],
    daysLabel: '到期预警窗口',
    statusLabel: '显示范围',
    defaults: { days: 60, status: '' },
    statusOptions: [
      { value: '', label: '需重点关注' },
      { value: 'all', label: '全部供应商' },
    ],
    run(p, env) {
      const r = R.vendorInsurance(env.store, { days: p.days, includeCurrent: p.status === 'all' }, env);
      const STATE = { expired: ['已过期', 'danger'], expiring: ['即将到期', 'warning'], missing: ['未备案', 'neutral'], current: ['有效', 'success'] };
      return {
        summary: [
          { label: '已过期', value: String(r.totals.expired), tone: r.totals.expired ? 'danger' : null },
          { label: '即将到期', value: String(r.totals.expiring) },
          { label: '未备案', value: String(r.totals.missing) },
        ],
        sections: [
          {
            caption: '供应商保险合规',
            columns: [
              col('name', '供应商', 'name', { render: (x) => h('a', { href: `#/vendors/${x.vendorId}` }, x.name) }),
              col('category', '分类', 'category'),
              dateCol('expires', '到期日期'),
              col('daysLeft', '剩余天数', (x) => (x.daysLeft === null ? '' : x.daysLeft), { align: 'r' }),
              col('state', '状态', (x) => STATE[x.state][0], { render: (x) => h(`span.pill.${STATE[x.state][1]}`, STATE[x.state][0]) }),
              col('phone', '电话', 'phone'),
              col('email', '电子邮箱', 'email'),
            ],
            rows: r.rows,
            empty: '所有供应商的保险凭证均已备案且在有效期内。',
          },
        ],
      };
    },
  },
  {
    id: 'open-tasks',
    category: 'maintenance',
    title: '未完成任务报表',
    description: '按截止日期与负责人列示所有尚未完成的任务。',
    params: ['assignee', 'properties'],
    run(p, env) {
      const r = R.openTasksReport(env.store, { assigneeId: p.assignee, propertyIds: p.propertyIds }, env);
      return {
        summary: [{ label: '未完成任务', value: String(r.totals.tasks) }, { label: '已逾期', value: String(r.totals.overdue), tone: r.totals.overdue ? 'danger' : null }],
        sections: [
          {
            caption: '未完成任务',
            columns: [
              col('title', '任务', 'title', { render: (x) => h('a', { href: `#/tasks/${x.taskId}` }, x.title) }),
              col('kind', '类型', (x) => taskKindLabel(x.kind)),
              statusCol('priority', '优先级'),
              statusCol(),
              col('dueDate', '截止日期', 'dueDate', { render: (x) => (x.dueDate ? h(`span${x.overdue ? '.rpt-overdue' : ''}`, date(x.dueDate)) : '') }),
              col('assignee', '负责人', 'assignee'),
              col('label', '房产', 'label'),
            ],
            rows: r.rows,
            empty: '暂无未完成任务。',
          },
        ],
      };
    },
  },

  // Owners
  {
    id: 'owner-statement',
    category: 'owners',
    title: '业主对账单',
    description: '按房产明细汇总单名业主的期初期末现金、收入、支出与分红。',
    params: ['owner', 'range'],
    defaults: { preset: 'last-month' },
    async run(p, env) {
      if (!p.owner) return { sections: [], empty: '请先添加业主，再生成业主对账单。' };
      const f = await env.financials();
      const s = f.ownerStatement(env.store, { ownerId: p.owner, from: p.from, to: p.to });
      const t = s.totals;
      const owner = lookup.owner(p.owner);
      return {
        summary: [
          { label: '收入', value: money(t.income) },
          { label: '支出', value: money(t.expenses) },
          { label: '净收益', value: money(t.income - t.expenses), tone: t.income - t.expenses >= 0 ? 'success' : 'danger' },
          { label: '期末现金', value: money(t.closing) },
        ],
        sections: [
          {
            title: owner ? displayName(owner) : '业主',
            caption: '业主对账单',
            columns: [
              col('property', '房产', (x) => lookup.property(x.propertyId)?.name || '', { render: (x) => h('a', { href: `#/properties/${x.propertyId}` }, lookup.property(x.propertyId)?.name || '房产') }),
              col('pct', '持股比例', (x) => (x.pct == null ? '' : `${x.pct}%`), { align: 'r' }),
              moneyCol('opening', '期初现金'),
              moneyCol('income', '收入'),
              moneyCol('expenses', '支出'),
              moneyCol('contributions', '注资'),
              moneyCol('distributions', '分红'),
              moneyCol('managementFee', '管理费'),
              moneyCol('closing', '期末现金'),
            ],
            rows: s.properties,
            totals: { label: '合计', ...t },
            empty: '该业主名下暂无关联房产。',
            note: owner?.managementFee ? `管理费按实收租金的 ${owner.managementFee}% 估算。` : null,
          },
        ],
      };
    },
  },
  {
    id: 'owner-summary',
    category: 'owners',
    title: '业主汇总报表',
    description: '横向对比所有业主的房产数、收入、支出与净收益。',
    params: ['range'],
    defaults: { preset: 'this-year' },
    run(p, env) {
      const r = R.ownerSummary(env.store, { from: p.from, to: p.to });
      return {
        summary: [{ label: '业主数', value: String(r.totals.owners) }, { label: '总收入', value: money(r.totals.income) }, { label: '净收益', value: money(r.totals.net) }],
        sections: [
          {
            caption: '业主汇总',
            columns: [
              col('name', '业主', 'name', { render: (x) => h('a', { href: `#/owners/${x.ownerId}` }, x.name) }),
              col('properties', '房产数', 'properties', { align: 'r' }),
              col('units', '单元数', 'units', { align: 'r' }),
              moneyCol('income', '收入'),
              moneyCol('expense', '支出'),
              moneyCol('net', '净收益'),
              col('fee', '管理费比例', (x) => (x.fee ? `${x.fee}%` : ''), { align: 'r' }),
            ],
            rows: r.rows,
            totals: r.rows.length ? { label: '合计', income: r.totals.income, expense: r.totals.expense, net: r.totals.net } : null,
            empty: '暂无业主记录。',
          },
        ],
      };
    },
  },
];

export const reportById = (id) => REPORTS.find((r) => r.id === id) || null;

