/**
 * Sample dataset for "explore with sample data": a small design studio with
 * a few months of realistic billing, shaped exactly like an export so
 * store.importAll() installs it, and wipes it, through one hardened path.
 */

import { uid } from './util.js';
import { toISO, todayISO, addDays, yearOf } from './dates.js';
import { formatDocNumber } from './doc.js';
import { DEFAULT_SETTINGS } from './store.js';
import { retireSharePages } from './backup.js';

/**
 * A logo for the sample business, embedded exactly like a real upload so the
 * branding feature is visible while exploring. Hand-written rather than
 * generated: an inline SVG costs a few hundred bytes.
 */
const SAMPLE_LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="216" height="56" viewBox="0 0 216 56">'
  + '<g fill="none" stroke="#1f6f5c" stroke-width="4.5" stroke-linecap="round">'
  + '<path d="M7 42a23 23 0 0 1 46 0"/><path d="M19 42a11 11 0 0 1 22 0"/></g>'
  + '<text x="66" y="41" font-family="Georgia,&#39;Times New Roman&#39;,serif" font-size="26"'
  + ' fill="#14332c" textLength="140" lengthAdjust="spacingAndGlyphs">Aurora</text></svg>';

function sampleLogo() {
  try {
    return `data:image/svg+xml;base64,${btoa(SAMPLE_LOGO_SVG)}`;
  } catch {
    return '';
  }
}

export function sampleDataset(store) {
  const now = new Date();
  const daysAgo = (n) => addDays(todayISO(), -n);
  const monthsAgo = (n, day) => {
    const d = new Date(now.getFullYear(), now.getMonth() - n, 1);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return toISO(d);
  };

  const c = { northwind: uid(), bluebird: uid(), harbor: uid(), tom: uid() };
  const clients = [
    { id: c.northwind, name: '陈默', company: '星河创新实验室', email: 'chenmo@xinghelab.example', phone: '', address: '上海市徐汇区漕河泾路 88 号', createdAt: Date.now() },
    { id: c.bluebird, name: '林晓', company: '青鸟精品咖啡', email: 'linxiao@qingniaocafe.example', phone: '021-5550-0114', address: '杭州市西湖区文三路 19 号', createdAt: Date.now() },
    { id: c.harbor, name: '张敏', company: '海湾建筑设计事务所', email: 'zhangmin@haiwanarch.example', phone: '', address: '深圳市南山区科苑南路 400 号', taxId: '91440300MA5D12345X', createdAt: Date.now() },
    { id: c.tom, name: '王磊', company: '', email: 'wanglei@example.com', phone: '', address: '', createdAt: Date.now() },
  ];

  const items = [
    { id: uid(), name: '品牌视觉设计（按天）', rate: 3200 },
    { id: uid(), name: '前端开发服务（按小时）', rate: 480 },
    { id: uid(), name: '设计顾问咨询', rate: 1200 },
    { id: uid(), name: '网站月度运维托管', rate: 1500 },
  ];

  const quoteHarborId = uid();
  const invHarborId = uid();
  const recurringId = uid();
  let receiptN = 1;
  const pay = (date, amount, method) => ({
    id: uid(), number: formatDocNumber('RCT-', receiptN),
    date, amount, method, note: '', createdAt: Date.now() + receiptN++,
  });

  const doc = (over) => ({
    id: uid(),
    kind: 'invoice',
    clientId: c.northwind,
    currency: 'CNY',
    items: [],
    taxRate: 0,
    discountType: 'none',
    discountValue: 0,
    notes: '感谢您的惠顾与支持。',
    status: 'sent',
    payments: [],
    createdAt: Date.now(),
    ...over,
  });

  const invoice = (over) => doc({ ...over });
  const quote = (over) => doc({ kind: 'quote', ...over });

  const docs = [
    invoice({
      number: 'INV-0001', clientId: c.northwind,
      issueDate: monthsAgo(4, 6), dueDate: monthsAgo(4, 20),
      items: [{ id: uid(), name: '品牌视觉设计（按天）', qty: 4, rate: 3200 }],
      payments: [pay(monthsAgo(4, 18), 12800, '银行转账')],
    }),
    invoice({
      number: 'INV-0002', clientId: c.bluebird,
      issueDate: monthsAgo(3, 2), dueDate: monthsAgo(3, 16),
      items: [
        { id: uid(), name: '门店菜单改版设计', qty: 1, rate: 2800 },
        { id: uid(), name: '设计顾问咨询', qty: 1, rate: 1200 },
      ],
      payments: [pay(monthsAgo(3, 12), 4000, '微信支付')],
    }),
    invoice({
      id: invHarborId, number: 'INV-0003', clientId: c.harbor, quoteId: quoteHarborId,
      issueDate: monthsAgo(2, 15), dueDate: monthsAgo(1, 15),
      items: [
        { id: uid(), name: '官网作品集页面设计', qty: 1, rate: 12000 },
        { id: uid(), name: '前端开发服务（按小时）', qty: 20, rate: 480 },
      ],
      payments: [
        pay(monthsAgo(2, 20), 10800, '对公转账'),
        pay(monthsAgo(1, 10), 10800, '对公转账'),
      ],
    }),
    invoice({
      number: 'INV-0004', clientId: c.bluebird,
      issueDate: daysAgo(40), dueDate: daysAgo(26),
      items: [{ id: uid(), name: '季度营销活动物料设计', qty: 1, rate: 4800 }],
    }),
    invoice({
      number: 'INV-0005', clientId: c.harbor,
      issueDate: daysAgo(10), dueDate: addDays(todayISO(), 20),
      taxes: [{ label: '增值税 (现代服务 6%)', rate: 6 }],
      items: [
        { id: uid(), name: '前端开发服务（按小时）', qty: 16, rate: 480 },
        { id: uid(), name: '设计顾问咨询', qty: 1, rate: 1200, taxes: [{ label: '增值税 (小规模 3%)', rate: 3 }] },
      ],
      payments: [pay(daysAgo(4), 3000, '支付宝')],
    }),
    invoice({
      number: 'INV-0006', clientId: c.northwind,
      issueDate: daysAgo(8), dueDate: addDays(todayISO(), 6),
      reference: 'PO 2026-118',
      items: [{ id: uid(), name: '设计规范系统审计', qty: 1, rate: 8000 }],
    }),
    invoice({
      number: 'INV-0007', clientId: c.tom, status: 'draft',
      issueDate: daysAgo(2), dueDate: addDays(todayISO(), 12),
      items: [{ id: uid(), name: '设计顾问咨询', qty: 2, rate: 1200 }],
      notes: '',
    }),
    invoice({
      number: 'INV-0008', clientId: c.bluebird, recurringId,
      issueDate: monthsAgo(0, 1), dueDate: monthsAgo(0, 15),
      items: [{ id: uid(), name: '网站月度运维托管', qty: 1, rate: 1500 }],
    }),
    quote({
      id: quoteHarborId, number: 'EST-0001', clientId: c.harbor,
      status: 'accepted', invoiceId: invHarborId,
      issueDate: monthsAgo(3, 8), validUntil: monthsAgo(2, 8),
      items: [
        { id: uid(), name: '官网作品集页面设计', qty: 1, rate: 12000 },
        { id: uid(), name: '前端开发服务（按小时）', qty: 20, rate: 480 },
      ],
      notes: '包含两轮免费修改。',
    }),
    quote({
      number: 'EST-0002', clientId: c.northwind,
      issueDate: daysAgo(20), validUntil: addDays(todayISO(), 10),
      deposit: { type: 'percent', value: 30 },
      items: [{ id: uid(), name: '新品发布微官网搭建', qty: 1, rate: 18000 }],
      notes: '包含两轮免费修改。',
    }),
    quote({
      number: 'EST-0003', clientId: c.bluebird,
      issueDate: daysAgo(45), validUntil: daysAgo(15),
      items: [{ id: uid(), name: '会员积分小程序原型设计', qty: 1, rate: 9600 }],
    }),
    quote({
      number: 'EST-0004', clientId: c.tom, status: 'declined',
      issueDate: daysAgo(10), validUntil: addDays(todayISO(), 20),
      items: [{ id: uid(), name: '品牌视觉设计（按天）', qty: 2, rate: 3200 }],
    }),
  ];

  const byYear = {};
  for (const d of docs) (byYear[yearOf(d.issueDate)] ||= []).push(d);

  // Next occurrence of day 1, strictly after today.
  const nd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const recurring = [{
    id: recurringId,
    name: '青鸟咖啡网站月度运维',
    clientId: c.bluebird,
    currency: 'CNY',
    items: [{ id: uid(), name: '网站月度运维托管', qty: 1, rate: 1500 }],
    taxRate: 0,
    discountType: 'none',
    discountValue: 0,
    notes: '感谢您的惠顾与支持。',
    freq: 'monthly',
    anchorDay: 1,
    nextDue: toISO(nd),
    paused: false,
    createdAt: Date.now(),
  }];

  return {
    app: 'invoicing',
    version: 1,
    settings: {
      ...store.settings,
      business: {
        name: '极光设计工作室',
        email: 'hello@jiguangstudio.example',
        phone: '021-5550-0199',
        address: '上海市静安区南京西路 412 号',
        taxId: '91310106MA1F88888Y',
        logo: sampleLogo(),
      },
      brandColor: '#1f6f5c',
      currency: 'CNY',
      baseCurrency: 'CNY',
      paymentInstructions: '推荐使用对公银行转账。\n极光设计工作室 · 招商银行上海静安支行\n账号：4802 1234 5678 9012',
      lateFee: { type: 'percent', value: 2 },
      nextInvoice: 9,
      nextQuote: 5,
      nextReceipt: 6,
      sampleData: true,
      onboarded: true,
    },
    clients,
    items,
    recurring,
    docs: byYear,
  };
}

/** One-tap exit from sample mode: everything gone, onboarding reopens. */
export async function wipeSampleData(store) {
  // Emailing or sharing a sample document published a real page on the
  // account's subdomain. The wipe drops the tokens that name those pages,
  // so they must be taken offline first — exactly as a restore does —
  // or they would stay live with no way left to unshare them.
  await retireSharePages(store);
  await store.importAll({
    app: 'invoicing',
    version: 1,
    settings: {
      ...DEFAULT_SETTINGS,
      theme: store.settings.theme,
      currency: store.settings.currency,
      share: store.settings.share,
      onboarded: false,
      sampleData: false,
    },
    clients: [],
    items: [],
    recurring: [],
    docs: {},
  });
}
