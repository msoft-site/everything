/**
 * Global search over the in-memory books. The haystack strings are built
 * once per store version; a query is a linear scan with early exit, which
 * is well under a frame for tens of thousands of transactions.
 */
import { typeLabel, TXN_TYPES } from './txn.js';
import { parseMoney } from './money.js';
import { REPORTS } from './reports.js';

function norm(s) {
  return String(s || '').toLowerCase();
}

function index(store) {
  return store.memo('searchIndex', () => {
    const txns = [];
    for (const t of store.txnList()) {
      txns.push({
        t,
        hay: norm([typeLabel(t.type), t.num, store.contactName(t.contactId), t.memo, t.ref, ...(t.lines || []).map((l) => l.desc)].filter(Boolean).join(' ')),
        num: norm(t.num),
        total: store.total(t),
      });
    }
    const contacts = [...store.contacts.values()].map((c) => ({ c, hay: norm([c.displayName, c.company, c.email, c.phone].join(' ')) }));
    const accounts = store.chart().map(({ account: a }) => ({ a, hay: norm(`${a.number || ''} ${a.name} ${a.description || ''}`) }));
    const items = store.itemsList().map((i) => ({ i, hay: norm(`${i.name} ${i.sku || ''} ${i.desc || ''}`) }));
    return { txns, contacts, accounts, items };
  });
}

export const PAGES = [
  ['首页', 'home', 'home dashboard overview 概览 仪表盘'],
  ['银行流水', 'banking', 'banking bank transactions review import statement 导入 对账单'],
  ['账目对账', 'reconcile', 'reconcile statement 对账'],
  ['对账规则', 'rules', 'bank rules categorize automatically 规则'],
  ['会计科目表', 'accounts', 'chart of accounts ledger 科目表'],
  ['周期交易', 'recurring', 'recurring transactions schedule templates 周期 定期'],
  ['所有销售', 'sales', 'all sales transactions 销售'],
  ['销售发票', 'invoices', 'invoices unpaid overdue 发票 应收'],
  ['业务报价单', 'estimates', 'estimates quotes 报价单'],
  ['客户管理', 'customers', 'customers clients 客户'],
  ['商品与服务', 'items', 'products and services items price list 商品 服务'],
  ['所有支出', 'expenses', 'all purchases expenses spending 采购 支出 费用'],
  ['应付账单', 'bills', 'bills unpaid payable 账单 应付'],
  ['供应商', 'vendors', 'vendors suppliers 供应商'],
  ['财务报表', 'reports', 'reports financial statements 报表'],
  ['税费核算', 'sales-tax', 'sales tax rates 税费 税率'],
  ['系统设置', 'settings', 'settings company preferences 设置 公司'],
  ['审计日志', 'audit', 'audit log history changes 审计'],
];

/**
 * Returns [{ group, items: [{ label, sub, route, kind }] }].
 */
export function search(store, query, { limit = 8 } = {}) {
  const q = norm(query).trim();
  if (!q) return [];
  const ix = index(store);
  const groups = [];
  const words = q.split(/\s+/);
  const hit = (hay) => words.every((w) => hay.includes(w));

  const pages = PAGES.filter(([label, , extra]) => hit(norm(`${label} ${extra}`))).slice(0, 4)
    .map(([label, route]) => ({ label, sub: '前往页面', route, kind: 'page' }));
  const reports = REPORTS.filter((r) => hit(norm(`${r.title} ${r.group}`))).slice(0, 4)
    .map((r) => ({ label: r.title, sub: '财务报表', route: `report/${r.id}`, kind: 'report' }));

  const amount = /^[\d$.,()-]+$/.test(q) ? Math.abs(parseMoney(q)) : 0;
  const txns = [];
  for (const e of ix.txns) {
    const numMatch = e.num && (e.num === q || e.num.startsWith(q));
    const amtMatch = amount && Math.abs(e.total) === amount;
    if (numMatch || amtMatch || hit(e.hay)) {
      txns.push({ e, rank: numMatch ? 0 : amtMatch ? 1 : 2 });
      if (txns.length > 200) break;
    }
  }
  txns.sort((a, b) => a.rank - b.rank);
  const txnItems = txns.slice(0, limit).map(({ e }) => ({
    label: `${typeLabel(e.t.type)}${e.t.num ? ` ${e.t.num}` : ''}`,
    sub: [e.t.date, store.contactName(e.t.contactId)].filter(Boolean).join(' · '),
    amount: e.total,
    route: `txn/${e.t.id}`,
    kind: 'txn',
    txnType: e.t.type,
  }));

  const contacts = ix.contacts.filter((x) => hit(x.hay)).slice(0, limit).map(({ c }) => ({
    label: c.displayName, sub: c.kind === 'vendor' ? '供应商' : '客户', route: `${c.kind === 'vendor' ? 'vendor' : 'customer'}/${c.id}`, kind: 'contact',
  }));
  const accounts = ix.accounts.filter((x) => hit(x.hay)).slice(0, 5).map(({ a }) => ({
    label: store.accountName(a.id), sub: '会计科目', route: `register/${a.id}`, kind: 'account',
  }));
  const items = ix.items.filter((x) => hit(x.hay)).slice(0, 5).map(({ i }) => ({
    label: i.name, sub: '商品/服务', route: `items?edit=${i.id}`, kind: 'item',
  }));

  const create = Object.entries(TXN_TYPES)
    .filter(([, m]) => hit(norm(`新建 创建 添加 new create add ${m.label}`)))
    .slice(0, 3)
    .map(([type, m]) => ({ label: `新建${m.label}`, sub: '快捷创建', route: `new/${m.route}`, kind: 'create', txnType: type }));

  if (create.length && words.some((w) => ['新建', '创建', '添加', 'new', 'create', 'add'].includes(w))) groups.push({ group: '快捷创建', items: create });
  if (txnItems.length) groups.push({ group: '交易记录', items: txnItems });
  if (contacts.length) groups.push({ group: '往来单位', items: contacts });
  if (accounts.length) groups.push({ group: '会计科目', items: accounts });
  if (items.length) groups.push({ group: '商品与服务', items });
  if (reports.length) groups.push({ group: '财务报表', items: reports });
  if (pages.length) groups.push({ group: '功能页面', items: pages });
  if (create.length && !groups.some((g) => g.group === '快捷创建')) groups.push({ group: '快捷创建', items: create });
  return groups;
}
