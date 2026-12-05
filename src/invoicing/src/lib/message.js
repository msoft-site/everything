/**
 * The messages that carry a document to a client.
 *
 * The app has no server and never will, so "send" means composing the mail
 * in the user's own client (`mailto:`) or handing them the text to paste.
 * Everything here is pure: templates in, subject and body out, so the
 * wording can be tested and edited rather than hardcoded in a view.
 */

import { docTotals, fmtMoney } from './money.js';
import { dueDateFor } from './doc.js';
import { fmtDate } from './dates.js';

/** Templates the user can edit, in the order Settings lists them. */
export const TEMPLATE_KEYS = ['invoice', 'quote', 'reminderUpcoming', 'reminderDue', 'reminderLate'];

export const TEMPLATE_LABELS = {
  invoice: '发票邮件',
  quote: '报价单邮件',
  reminderUpcoming: '催款提醒 · 到期前',
  reminderDue: '催款提醒 · 刚逾期',
  reminderLate: '催款提醒 · 逾期 30 天以上',
};

export const DEFAULT_TEMPLATES = {
  invoice: {
    subject: '来自 {business} 的发票 {number}',
    body: '您好 {client}，\n\n'
      + '发票 {number}（总金额 {total}）已开具，付款截止日为 {dueDate}。\n\n'
      + '在线查看或下载 PDF：{link}\n'
      + '在线支付：{payLink}\n\n'
      + '感谢您的支持！\n{business}',
  },
  quote: {
    subject: '来自 {business} 的报价单 {number}',
    body: '您好 {client}，\n\n'
      + '请查收报价单 {number}（总金额 {total}）。\n\n'
      + '在线查看详情：{link}\n'
      + '本报价单有效期至 {validUntil}。\n\n'
      + '如有任何疑问，欢迎随时联系。\n\n'
      + '{business}',
  },
  // Reminders escalate in tone, not in volume: the balance, the date, and a
  // way to pay are what actually gets an invoice settled.
  reminderUpcoming: {
    subject: '付款提醒：发票 {number} 将于 {dueDate} 到期',
    body: '您好 {client}，\n\n'
      + '温馨提醒您，发票 {number}（待付余额 {balance}）将于 {dueDate} 到期。\n\n'
      + '在线查看或下载 PDF：{link}\n'
      + '在线支付：{payLink}\n\n'
      + '感谢配合！\n{business}',
  },
  reminderDue: {
    subject: '逾期提醒：发票 {number} 已逾期',
    body: '您好 {client}，\n\n'
      + '发票 {number}（待付余额 {balance}）的付款截止日为 {dueDate}，目前已逾期 {days}。'
      + '如您已完成付款，请忽略此提醒。\n\n'
      + '在线查看或下载 PDF：{link}\n'
      + '在线支付：{payLink}\n\n'
      + '感谢配合！\n{business}',
  },
  reminderLate: {
    subject: '再次提醒：发票 {number} 已逾期 {days}',
    body: '您好 {client}，\n\n'
      + '发票 {number}（待付余额 {balance}）目前已逾期 {days}，尚未收到款项。\n\n'
      + '烦请告知预计付款时间，或是否有其他问题需要沟通？\n\n'
      + '在线查看或下载 PDF：{link}\n'
      + '在线支付：{payLink}\n\n'
      + '感谢配合！\n{business}',
  },
};

/** Placeholders offered for a template, as the Settings legend lists them. */
export function placeholdersFor(key) {
  const common = [
    ['number', '单据编号'],
    ['client', '客户名称'],
    ['business', '您的企业名称'],
    ['total', '单据总金额'],
    ['link', '在线查看链接'],
  ];
  if (key === 'quote') return [...common, ['validUntil', '有效期至'], ['issueDate', '开票日期']];
  const invoiceKeys = [
    ...common,
    ['balance', '待付余额'],
    ['dueDate', '付款截止日'],
    ['payLink', '在线支付链接'],
    ['issueDate', '开票日期'],
  ];
  if (key === 'reminderUpcoming') return [...invoiceKeys, ['daysUntil', '剩余天数，如“3 天”']];
  if (key.startsWith('reminder')) return [...invoiceKeys, ['days', '逾期天数，如“12 天”']];
  return invoiceKeys;
}

/** The user's template for a key, falling back to the shipped default. */
export function templateFor(settings, key) {
  const fallback = DEFAULT_TEMPLATES[key] || DEFAULT_TEMPLATES.invoice;
  const saved = settings?.templates?.[key];
  return {
    subject: typeof saved?.subject === 'string' && saved.subject.trim() ? saved.subject : fallback.subject,
    body: typeof saved?.body === 'string' && saved.body.trim() ? saved.body : fallback.body,
  };
}

/** Every template, defaults filled in — the shape the Settings editor works on. */
export function allTemplates(settings) {
  return Object.fromEntries(TEMPLATE_KEYS.map((k) => [k, templateFor(settings, k)]));
}

/**
 * Substitute {placeholders} in a body.
 *
 * A line holding a placeholder that has no value is left out entirely, which
 * is what makes one template work for an invoice with a pay link and one
 * without: put the optional parts on their own lines. Unknown placeholders
 * are left visible, so a typo shows up instead of silently deleting text —
 * and "unknown" is measured against the values themselves, never what every
 * object inherits: `key in values` counted {constructor} and {toString} as
 * known and pasted a lump of JavaScript source into the message.
 */
export function fillTemplate(text, values = {}) {
  const kept = [];
  for (const line of String(text ?? '').split('\n')) {
    let empty = false;
    const filled = line.replace(/\{(\w+)\}/g, (match, key) => {
      if (!Object.hasOwn(values, key)) return match;
      const value = values[key];
      if (value === null || value === undefined || value === '') { empty = true; return ''; }
      return String(value);
    });
    if (empty) continue;
    kept.push(filled.replace(/[ \t]+$/, ''));
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Subjects are one line: substitute, then tidy the spacing. */
export function fillSubject(text, values = {}) {
  return String(text ?? '')
    .replace(/\{(\w+)\}/g, (match, key) => (Object.hasOwn(values, key) ? String(values[key] ?? '') : match))
    .replace(/\s+/g, ' ')
    .trim();
}

/** What a client is called in a greeting. */
export function clientGreeting(client) {
  return (client?.name || client?.company || '').trim() || '客户';
}

/**
 * The placeholder values for one document.
 * `link` is the public share URL and `payLink` the checkout URL; either may
 * be empty, and the lines carrying them then drop out of the message.
 */
export function messageValues(doc, client, settings, { link = '', payLink = '', extra = {} } = {}) {
  const t = docTotals(doc);
  const isInvoice = doc.kind === 'invoice';
  const dueDate = isInvoice ? dueDateFor(doc) : '';
  return {
    number: doc.number || '',
    client: clientGreeting(client),
    business: (settings?.business?.name || '').trim(),
    total: fmtMoney(t.total, doc.currency),
    balance: fmtMoney(t.balance, doc.currency),
    // Invoices always say something about timing; the paper says "on
    // receipt" when there is no due date, so the message matches it. On an
    // invoice split into installments the date that matters is the earliest
    // one still open — the same date {days} counts from, and the one the
    // statement flags as overdue — so a reminder cannot say "was due
    // 31 Dec, so it is now 201 days overdue".
    dueDate: isInvoice ? (dueDate ? fmtDate(dueDate) : 'on receipt') : '',
    validUntil: !isInvoice && doc.validUntil ? fmtDate(doc.validUntil) : '',
    issueDate: doc.issueDate ? fmtDate(doc.issueDate) : '',
    link: link || '',
    payLink: payLink || '',
    ...extra,
  };
}

/**
 * buildMessage(doc, client, settings, { link, payLink, templateKey, extra })
 * -> { subject, body }
 */
export function buildMessage(doc, client, settings, opts = {}) {
  const key = opts.templateKey || (doc.kind === 'quote' ? 'quote' : 'invoice');
  const tpl = templateFor(settings, key);
  const values = messageValues(doc, client, settings, opts);
  return {
    subject: fillSubject(tpl.subject, values),
    body: fillTemplate(tpl.body, values),
  };
}

/**
 * A mailto: URL for one recipient. The address is stripped of anything that
 * could end the field early and smuggle in extra headers, and the parts are
 * percent-encoded (never form-encoded: a '+' for a space would show up
 * literally in some mail clients).
 */
export function mailtoUrl({ to = '', subject = '', body = '' } = {}) {
  // '#' belongs in the strip set too: it starts the URL fragment, which
  // would swallow the ?subject=&body= that follow and silently discard
  // the composed message.
  const address = String(to).trim().replace(/[\s<>()[\]:;,"?&%#]/g, '');
  const query = [
    subject ? `subject=${encodeURIComponent(subject)}` : '',
    body ? `body=${encodeURIComponent(body)}` : '',
  ].filter(Boolean).join('&');
  return `mailto:${address}${query ? `?${query}` : ''}`;
}

/** Loose sanity check for the To field; mail clients own the real rules. The
 *  length cap is the worker's (src/workers/email-worker.js lowerEmail): an
 *  address past it is dropped there without a word, so it is refused here. */
export function looksLikeEmail(value) {
  const s = String(value || '').trim();
  return s.length <= 254 && /^[^\s@,;]+@[^\s@,;.]+\.[^\s@,;]+$/.test(s);
}
