/**
 * AI assist, on Puter's built-in models.
 *
 * The app runs on Puter, where `puter.ai.chat` is available to the
 * signed-in user at no cost to this app - the one platform capability the
 * CRM never touched. Meanwhile the reason founders abandon a CRM is typing
 * into it. So: three narrow chores handed off, each one a button the user
 * pressed, each result landing in a field they can edit and nothing saved
 * on its own.
 *
 *   1. Paste to create - a signature or some scribbles become fields.
 *   2. Draft this email - a first pass into the same editable body.
 *   3. Catch me up - what a long timeline adds up to.
 *
 * Prompt building and response reading are pure functions (testable
 * without Puter); `askAI` is the only part that talks to the platform. No
 * model id is passed: Puter picks for the signed-in user, and naming a
 * model here would pin the app to one catalogue and break as it changes.
 */

import { formatDate, formatMoney } from './util.js';

/** Is the platform capability there at all? */
export function aiAvailable() {
  return typeof puter !== 'undefined' && typeof puter?.ai?.chat === 'function';
}

/**
 * Should the assist controls show? The switch defaults to on, but only
 * where the capability exists - with either half missing the app behaves
 * exactly as it did before any of this.
 */
export function aiEnabled(settings) {
  return settings?.aiAssist !== false && aiAvailable();
}

/**
 * The text out of whatever shape the platform hands back: a string, a
 * message with string content, a message with content blocks, or an object
 * that only knows how to print itself. Written wide on purpose - this is
 * someone else's response shape, and it is allowed to change.
 */
export function readAIText(response) {
  if (response === null || response === undefined) return '';
  if (typeof response === 'string') return response.trim();
  const content = response.message?.content ?? response.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  if (typeof response.text === 'string') return response.text.trim();
  const printed = String(response);
  return printed === '[object Object]' ? '' : printed.trim();
}

/**
 * Ask the model. Rejects with a plain Error on anything at all, so every
 * caller can fail the same way: a toast, and the form untouched.
 */
export async function askAI(prompt, { system = null } = {}) {
  if (!aiAvailable()) throw new Error('ai-unavailable');
  const options = system ? { system } : undefined;
  const answer = await puter.ai.chat(prompt, options);
  const text = readAIText(answer);
  if (!text) throw new Error('ai-empty');
  return text;
}

/* ---------- paste to create ---------- */

/** The lead fields the extractor is allowed to fill. */
export const CONTACT_DRAFT_FIELDS = ['name', 'title', 'email', 'phone', 'company'];
/** The company fields the extractor is allowed to fill. */
export const COMPANY_DRAFT_FIELDS = ['name', 'industry', 'website'];

const jsonInstruction = (fields) =>
  `Reply with one JSON object and nothing else - no prose, no code fence. Use exactly these keys: ${fields.join(', ')}. `
  + 'Leave a value as an empty string when the text does not say. Never invent a value.';

export function contactPrompt(text) {
  return `Pull the contact details out of the text below.\n\n${jsonInstruction(CONTACT_DRAFT_FIELDS)}\n`
    + '"name" is the person\'s full name, "title" their job title, "company" the organisation they work for.\n\n'
    + `Text:\n"""\n${String(text || '').slice(0, 4000)}\n"""`;
}

export function companyPrompt(text) {
  return `Pull the company details out of the text below.\n\n${jsonInstruction(COMPANY_DRAFT_FIELDS)}\n`
    + '"industry" is a short sector name; "website" is a bare domain with no protocol.\n\n'
    + `Text:\n"""\n${String(text || '').slice(0, 4000)}\n"""`;
}

/**
 * The model's answer as a draft record: only the keys asked for, only
 * strings, blanks dropped. Tolerant about the wrapper (a code fence, a
 * sentence either side) because that is what models do; strict about what
 * comes out, because it lands in a form.
 */
export function parseDraft(text, fields) {
  const raw = String(text || '');
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return {};
  let parsed;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out = {};
  for (const key of fields) {
    const value = parsed[key];
    const clean = typeof value === 'string' ? value.trim()
      : typeof value === 'number' ? String(value) : '';
    // "unknown" and friends are the model answering "the text doesn't say"
    // in words instead of leaving the string empty.
    if (!clean || /^(n\/?a|none|unknown|not (given|stated|provided))$/i.test(clean)) continue;
    out[key] = clean.slice(0, 200);
  }
  return out;
}

/* ---------- record context ----------
   What the model is told about a record: the fields on it and the recent
   history, and nothing else. One record per request - the one the user
   pressed a button on. */

const line = (label, value) => (value ? `${label}: ${value}\n` : '');

/**
 * A lead, a company, or a deal written out as plain text, plus its recent
 * timeline. `activities` are already the ones for this record.
 */
export function recordContext({
  contact = null, company = null, deal = null, activities = [], tasks = [],
  currency = 'USD', dealRate = null,
} = {}) {
  let out = '';
  if (contact) {
    out += line('联系人', contact.name)
      + line('职位', contact.title)
      + line('邮箱', contact.email)
      + line('状态', contact.status)
      + line('来源', contact.source)
      + line('备注', contact.notes);
  }
  if (company) {
    out += line('公司', company.name)
      + line('行业', company.industry)
      + line('公司备注', company.notes);
  }
  if (deal) {
    out += line('商机', deal.name)
      + line('金额', dealRate || formatMoney(deal.value, currency))
      + line('阶段', deal.stage)
      + line('预计成交日', deal.expectedClose ? formatDate(deal.expectedClose, { year: 'always' }) : '')
      + line('商机备注', deal.notes);
  }
  if (activities.length) {
    out += '\n最近沟通记录（按时间倒序）：\n';
    for (const a of activities.slice(0, 12)) {
      out += `- ${formatDate(a.date, { year: 'always' })} · ${a.type}: ${a.summary}`
        + `${a.notes ? ` - ${a.notes}` : ''}\n`;
    }
  }
  if (tasks.length) {
    out += '\n待处理跟进任务：\n';
    for (const t of tasks.slice(0, 8)) {
      out += `- 截止 ${formatDate(t.due, { year: 'always' })}: ${t.title}\n`;
    }
  }
  return out.trim();
}

/* ---------- draft an email ---------- */

export function emailPrompt(context, { subject = '', body = '', sender = '' } = {}) {
  return '请根据以下客户记录，用简体中文撰写一封简短、自然、专业的销售跟进邮件。'
    + '控制在两到三句话，结合实际沟通进展，不要空话套话，不要输出邮件主题，'
    + '不要使用占位符方括号。仅回复邮件正文内容。\n'
    + (subject ? `\n邮件主题已确定为：${subject}\n` : '')
    + (body ? `\n已有邮件草稿，请在此基础上润色完善，不要完全重写：\n"""\n${body}\n"""\n` : '')
    + (sender ? `\n落款署名为：${sender}。\n` : '')
    + `\n客户记录：\n"""\n${context}\n"""`;
}

/* ---------- catch me up ---------- */

export function summaryPrompt(context) {
  return '请用简体中文为销售人员总结当前进展，最多四行短句：'
    + '已推进的情况、待解决的事项，以及下一步最值得做的一件事。'
    + '仅依据记录中的事实回答，不要猜测；如有关键信息缺失请直接说明。'
    + '使用纯文本句子，不要使用标题或项目符号。\n'
    + `\n客户记录：\n"""\n${context}\n"""`;
}
