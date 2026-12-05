/**
 * A sample company: about nine months of a small design studio's books, so a
 * new user can explore every screen before entering their own numbers.
 * Deterministic (seeded), and every amount is generated through the same
 * saveTxn() path real entries use, so the sample is valid books by
 * construction.
 */
import { addDays, addMonths, startOfMonth } from './dates.js';
import { newId } from './ids.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CUSTOMERS = [
  ['北风商贸有限公司', '安娜 · 鲁伊斯', 'accounts@northwind.example'],
  ['蓝鸟烘焙坊', '山姆 · 奥卡福', 'sam@bluebird.example'],
  ['雪松建筑事务所', '莉娜 · 费舍尔', 'billing@cedarpine.example'],
  ['海港健康诊所', '普丽娅 · 奈尔', 'finance@harborhealth.example'],
  ['流明实验室', '迭戈 · 科斯塔', 'ap@lumenlabs.example'],
  ['枫叶街书店', '格蕾丝 · 金', 'grace@maplestreet.example'],
  ['巅峰户外用品公司', '汤姆 · 贝克尔', 'payables@summit.example'],
];

const VENDORS = [
  ['像素云主机服务', '办公用品与软件费', 2900, 4900],
  ['铜线联合办公空间', '房租与租赁费', 180000, 180000],
  ['城市电力与照明公司', '水电通讯费', 9000, 16000],
  ['绿叶咖啡馆', '业务招待与餐饮费', 1200, 6800],
  ['极速网约车', '差旅费', 1500, 5200],
  ['北极星保险公司', '保险费', 24000, 24000],
  ['墨井印刷厂', '广告与市场推广费', 8000, 42000],
  ['自由插画师协会', '外包服务费', 60000, 150000],
];

const ITEMS = [
  { name: '品牌视觉识别全案', kind: 'service', price: 450000, income: '服务收入', desc: 'Logo 设计、色彩规范、字体与品牌手册' },
  { name: '设计服务工时', kind: 'service', price: 12500, income: '服务收入', desc: '按小时计费的设计咨询服务' },
  { name: '企业官网设计', kind: 'service', price: 820000, income: '服务收入', desc: '响应式营销官网设计开发' },
  { name: '精印宣传海报', kind: 'nonInventory', price: 4500, cost: 1800, income: '销售收入', expense: '主营业务成本', taxable: true, desc: 'A2 规格哑光铜版纸海报' },
  { name: '月度设计顾问服务', kind: 'service', price: 250000, income: '服务收入', desc: '持续性品牌与设计支持服务' },
];

/**
 * Sample customers, vendors, and products whose names the books already use.
 * Names must be unique, so the sample can only be added when this is empty;
 * checking first means a clash never leaves the sample half added.
 */
export function sampleConflicts(store) {
  const used = (names, name) => names.has(name.toLowerCase());
  const lower = (list) => new Set(list.map((n) => n.toLowerCase()));
  const customers = lower(store.contactsOf('customer', { includeInactive: true }).map((c) => c.displayName));
  const vendors = lower(store.contactsOf('vendor', { includeInactive: true }).map((c) => c.displayName));
  const items = lower(store.itemsList({ includeInactive: true }).map((i) => i.name));
  return [
    ...CUSTOMERS.map(([name]) => name).filter((n) => used(customers, n)),
    ...VENDORS.map(([name]) => name).filter((n) => used(vendors, n)),
    ...ITEMS.map((i) => i.name).filter((n) => used(items, n)),
  ];
}

/**
 * `asCompany` is for books being created as the sample company: it fills in the
 * company's contact details (keeping a name the user typed) and sets up the
 * sales tax rate. Adding sample data to existing books leaves both alone.
 */
export function loadSample(store, { asCompany = false } = {}) {
  const today = store.clock();
  const rand = rng(20261011);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const between = (lo, hi) => Math.round(lo + rand() * (hi - lo));
  const acct = (name) => [...store.accounts.values()].find((a) => a.name === name)?.id;
  const start = startOfMonth(addMonths(today, -8));

  const tax = store.taxRateList()[0];
  if (asCompany) {
    store.saveSettings({ company: { name: store.settings.company?.name || '明线设计工作室', email: 'hello@brightline.example', phone: '021-5550-2040', address: { line1: '市场路 120 号', city: '上海市', state: '上海', zip: '200001', country: '中国' } } });
    if (tax) store.put('taxRates', { ...tax, name: '增值税 (6% 现代服务业)', rate: 600, agency: '国家税务总局' });
  }

  const customers = CUSTOMERS.map(([name, contact, email]) => {
    const [firstName, lastName] = contact.split(' · ');
    return store.saveContact({ kind: 'customer', displayName: name, company: name, firstName: firstName || contact, lastName: lastName || '', email, terms: pick(['net15', 'net30', 'net30']) });
  });
  const vendors = VENDORS.map(([name, category]) => store.saveContact({ kind: 'vendor', displayName: name, company: name, defaultAccountId: acct(category) }));

  const items = ITEMS.map(({ income, expense, ...item }) => store.saveItem({ ...item, incomeAccountId: acct(income), ...(expense ? { expenseAccountId: acct(expense) } : {}) }));

  const checking = acct('基本户存款');
  const savings = acct('储蓄账户');
  const card = acct('企业信用卡');

  store.saveTxn({ type: 'deposit', date: start, accountId: checking, memo: '期初资本金投入', lines: [{ accountId: acct('实收资本'), amount: 2500000, desc: '股东投资' }] });
  store.saveTxn({ type: 'transfer', date: addDays(start, 2), fromId: checking, toId: savings, amount: 800000, memo: '备用金划转' });
  store.saveTxn({ type: 'expense', date: addDays(start, 3), accountId: checking, contactId: null, lines: [{ accountId: acct('办公家具与设备'), amount: 389900, desc: '工作站与显示器采购' }], memo: '办公设备采购' });

  let invNum = 1001;
  const openInvoices = [];
  for (let m = 0; m < 9; m++) {
    const monthStart = addMonths(start, m, 1);
    if (monthStart > today) break;
    // Rent, hosting, insurance, utilities.
    const bills = [
      [vendors[1], 180000, 1],
      [vendors[2], between(9000, 16000), 6],
    ];
    for (const [v, amount, day] of bills) {
      const date = addDays(monthStart, day);
      if (date > today) continue;
      const bill = store.saveTxn({ type: 'bill', date, dueDate: addDays(date, 15), contactId: v.id, num: `B-${m}${day}`, lines: [{ accountId: v.defaultAccountId, amount, desc: `${v.displayName}月度账单` }] });
      const payDate = addDays(date, between(5, 14));
      if (payDate <= addDays(today, -3)) store.saveTxn({ type: 'billPayment', date: payDate, contactId: v.id, accountId: checking, amount, applied: [{ txnId: bill.id, amount }] });
    }
    // Card spending.
    for (let k = 0; k < 6; k++) {
      const v = pick([vendors[0], vendors[3], vendors[4], vendors[6], vendors[3]]);
      const date = addDays(monthStart, between(0, 27));
      if (date > today) continue;
      const [, , lo, hi] = VENDORS[vendors.indexOf(v)];
      store.saveTxn({ type: 'expense', date, accountId: card, contactId: v.id, paymentMethod: '信用卡', lines: [{ accountId: v.defaultAccountId, amount: between(lo, hi), desc: v.displayName }] });
    }
    if (m % 3 === 0) {
      const date = addDays(monthStart, 9);
      if (date <= today) store.saveTxn({ type: 'check', date, num: String(2001 + m), accountId: checking, contactId: vendors[5].id, lines: [{ accountId: acct('保险费'), amount: 72000, desc: '季度企业责任险' }] });
    }
    // Contractors, on a bill.
    if (m % 2 === 1) {
      const date = addDays(monthStart, 12);
      if (date <= today) {
        const amount = between(60000, 150000);
        const bill = store.saveTxn({ type: 'bill', date, dueDate: addDays(date, 30), contactId: vendors[7].id, lines: [{ accountId: acct('外包服务费'), amount, desc: '商业插画外包服务' }] });
        if (addDays(date, 25) <= today) store.saveTxn({ type: 'billPayment', date: addDays(date, 25), contactId: vendors[7].id, accountId: checking, amount, applied: [{ txnId: bill.id, amount }] });
      }
    }
    // Pay the card from checking.
    const ccDate = addDays(monthStart, 20);
    if (ccDate <= today && m > 0) store.saveTxn({ type: 'ccPayment', date: ccDate, ccAccountId: card, bankAccountId: checking, amount: between(30000, 60000) });

    // Invoices.
    for (let k = 0; k < 4; k++) {
      const c = customers[(m * 4 + k) % customers.length];
      const date = addDays(monthStart, between(0, 25));
      if (date > today) continue;
      const lines = [];
      const kind = rand();
      if (kind < 0.25) lines.push({ itemId: items[0].id, desc: items[0].desc, qty: 1, rate: items[0].price });
      else if (kind < 0.4) lines.push({ itemId: items[2].id, desc: items[2].desc, qty: 1, rate: items[2].price });
      else if (kind < 0.7) lines.push({ itemId: items[4].id, desc: items[4].desc, qty: 1, rate: items[4].price });
      else lines.push({ itemId: items[1].id, desc: items[1].desc, qty: between(6, 40), rate: items[1].price });
      if (rand() < 0.35) lines.push({ itemId: items[3].id, desc: items[3].desc, qty: between(10, 60), rate: items[3].price, taxable: true });
      const terms = c.terms || 'net30';
      const days = terms === 'net15' ? 15 : 30;
      const inv = store.saveTxn({ type: 'invoice', date, dueDate: addDays(date, days), terms, num: String(invNum++), contactId: c.id, taxRateId: tax?.id || null, lines, message: '感谢您的支持与合作。' });
      const total = store.total(inv);
      const payDate = addDays(date, between(8, 45));
      if (payDate <= addDays(today, -2) && rand() < 0.85) {
        const amount = rand() < 0.12 ? Math.round(total / 2) : total;
        store.saveTxn({ type: 'payment', date: payDate, contactId: c.id, amount, depositToId: rand() < 0.7 ? checking : acct('未存入款项'), paymentMethod: pick(['支票', '银行转账', '信用卡']), applied: [{ txnId: inv.id, amount }] });
      } else {
        openInvoices.push(inv);
      }
    }
  }

  // Deposit whatever is sitting in Undeposited Funds, except the newest.
  const undeposited = store.undepositedItems().filter((t) => t.date < addDays(today, -10));
  if (undeposited.length) {
    store.saveTxn({ type: 'deposit', date: addDays(today, -7), accountId: checking, memo: '款项存入银行', lines: undeposited.map((t) => ({ paymentId: t.id, contactId: t.contactId, amount: store.total(t), desc: '客户回款' })) });
  }

  // An estimate waiting for an answer, and a recurring retainer.
  store.saveTxn({ type: 'estimate', date: addDays(today, -4), expiryDate: addDays(today, 26), num: '1001', contactId: customers[4].id, status: 'pending', lines: [{ itemId: items[2].id, desc: items[2].desc, qty: 1, rate: items[2].price }] });
  store.put('recurring', {
    name: '蓝鸟烘焙坊月度顾问费', type: 'invoice', interval: 'month', every: 1, startDate: addMonths(startOfMonth(today), 1), nextDate: addMonths(startOfMonth(today), 1), mode: 'scheduled', active: true, count: 0,
    template: { type: 'invoice', contactId: customers[1].id, terms: 'net15', lines: [{ itemId: items[4].id, desc: items[4].desc, qty: 1, rate: items[4].price }] },
  });

  // A bank rule and a fresh batch of statement lines to review.
  store.put('rules', { name: '云主机服务费', direction: 'out', match: 'all', conditions: [{ field: 'desc', op: 'contains', value: '像素云' }], set: { categoryId: acct('办公用品与软件费'), contactId: vendors[0].id }, accountIds: [], active: true, priority: 0 });
  const importId = newId();
  const feed = [
    [-4900, '像素云主机月度服务费'],
    [-1875, '绿叶咖啡馆工作餐'],
    [-3240, '极速网约车差旅支出'],
    [-1299, '正版图库素材月度订阅'],
    [125, '银行存款结息收入'],
    [-2500, '银行账户管理手续费'],
  ];
  feed.forEach(([amount, desc], i) => {
    store.put('bankLines', { accountId: checking, date: addDays(today, -6 + i), amount, desc, fitid: `S${i}`, status: 'review', importId });
  });
  void openInvoices;
}
