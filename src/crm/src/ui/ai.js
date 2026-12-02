/**
 * The three AI assist controls, and nothing else: paste-to-fill on the
 * lead and company forms, draft-this-email in the compose flow, and
 * catch-me-up on a lead or deal.
 *
 * Every one of them is a button with a visible pending state, a result
 * that lands in a field the user can edit, and a failure that leaves what
 * was on screen exactly as it was.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import {
  aiEnabled, askAI, contactPrompt, companyPrompt, parseDraft, recordContext,
  summaryPrompt, CONTACT_DRAFT_FIELDS, COMPANY_DRAFT_FIELDS,
} from '../lib/ai.js';
import { rateText } from '../lib/recurring.js';

/** Is the assist on for this session? */
export const assistOn = () => aiEnabled(store.settings);

/**
 * Run one request behind a button: pending label while it is out, the
 * button back exactly as it was afterwards, whatever happened.
 */
async function withPending(button, label, run) {
  const before = button.innerHTML;
  button.disabled = true;
  button.replaceChildren(el('span.ai-spinner', { 'aria-hidden': 'true' }), ` ${label}`);
  button.setAttribute('aria-busy', 'true');
  try {
    return await run();
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.innerHTML = before;
  }
}

const failed = () => toast('智能引擎未响应，内容未作修改', { icon: 'alert' });

/* ---------- 1. paste to create ---------- */

/**
 * The dashed button that opens the paste sheet, or null when assist is
 * off. `fields` maps a draft key to the form control it fills; `onFilled`
 * hears which keys landed so a form can say so in its own words.
 */
export function pasteToFillButton({ kind, fields, onFilled = null }) {
  if (!assistOn()) return null;
  return el('button.btn.btn-ghost.btn-sm.btn-dashed.ai-btn', {
    type: 'button',
    html: icon('sparkle', 14, 2),
    'aria-haspopup': 'dialog',
    onclick: () => openPasteSheet({ kind, fields, onFilled }),
  }, ' 智能粘贴识别');
}

function openPasteSheet({ kind, fields, onFilled }) {
  const isCompany = kind === 'companies';
  const text = el('textarea.input.textarea', {
    rows: 7,
    id: 'ai-paste',
    placeholder: isCompany
      ? '请粘贴公司简介、官网页脚或任何包含企业信息的文本…'
      : '请粘贴邮件签名、个人简介或您的通话记录笔记…',
  });

  const fill = el('button.btn.btn-primary', { type: 'button' }, '智能填充表单');
  fill.addEventListener('click', () => withPending(fill, '识别中…', async () => {
    const source = text.value.trim();
    if (!source) {
      toast('请先粘贴文本内容', { icon: 'alert' });
      return;
    }
    let draft;
    try {
      const answer = await askAI(isCompany ? companyPrompt(source) : contactPrompt(source));
      draft = parseDraft(answer, isCompany ? COMPANY_DRAFT_FIELDS : CONTACT_DRAFT_FIELDS);
    } catch {
      failed();
      return;
    }
    const keys = Object.keys(draft);
    if (!keys.length) {
      toast('未能从文本中识别出有效信息', { icon: 'alert' });
      return;
    }
    // Only empty fields are filled: an extraction is a suggestion, and it
    // must never overwrite something the user typed themselves.
    const filled = [];
    const skipped = [];
    for (const [key, value] of Object.entries(draft)) {
      const target = fields[key];
      if (!target) { skipped.push([key, value]); continue; }
      if (target.apply) {
        const done = target.apply(value);
        if (done) filled.push(key);
        else skipped.push([key, value]);
        continue;
      }
      if (target.value?.trim()) { skipped.push([key, value]); continue; }
      target.value = value;
      filled.push(key);
    }
    modal.close();
    onFilled?.({ filled, skipped, draft });
  }));

  const modal = openModal({
    title: '智能粘贴识别',
    focusFirst: true,
    content: el('div', {},
      el('p.settings-note.sheet-note', {},
        '您粘贴的内容将发送给本地智能引擎提取为表单字段。在您保存表单前不会写入任何数据。'),
      el('div.settings-body', {},
        el('div.field', {},
          el('label.field-label', { for: 'ai-paste' }, '待识别文本'),
          text
        )
      ),
      el('div.form-actions', {},
        el('div.grow'),
        el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
        fill
      )
    ),
  });
  return modal;
}

/** "已填充姓名、职位、邮箱" - what a paste actually did. */
export function fillSummary({ filled, skipped }) {
  const map = { name: '姓名', title: '职位', email: '邮箱', phone: '电话', company: '公司', industry: '行业', website: '官网' };
  const label = (k) => map[k] || k;
  if (!filled.length) return '没有需要填充的新字段 — 相关字段均已有值';
  const names = filled.map(label);
  const list = names.length === 1 ? names[0] : names.join('、');
  const left = skipped.length ? ` · ${skipped.length} 个字段已保留原值` : '';
  return `已填充${list}${left}`;
}

/* ---------- 2. draft this email ---------- */

/**
 * The "Draft it" button for the compose sheet. Writes into the same
 * editable body a template fills, so the founder edits and sends exactly
 * as they always did.
 */
export function draftEmailButton({ contact, deal, subject, body }) {
  if (!assistOn()) return null;
  const button = el('button.btn.btn-ghost.btn-sm.btn-dashed.ai-btn', {
    type: 'button',
    html: icon('sparkle', 14, 2),
  }, ' AI 帮我起草');
  button.addEventListener('click', () => withPending(button, '撰稿中…', async () => {
    const { emailPrompt } = await import('../lib/ai.js');
    const context = contextFor({ contact, deal });
    let text;
    try {
      text = await askAI(emailPrompt(context, {
        subject: subject.value.trim(),
        body: body.value.trim(),
        sender: store.user?.username || '',
      }));
    } catch {
      failed();
      return;
    }
    body.value = text;
    body.focus();
    toast('邮件草稿已生成 — 发送前请核对并修改', { icon: 'sparkle' });
  }));
  return button;
}

/* ---------- 3. catch me up ---------- */

/** Everything the model is told: this record, and its own history. */
function contextFor({ contact = null, deal = null, company = null }) {
  const activities = deal
    ? store.dealActivities(deal)
    : contact ? store.activitiesFor({ contactId: contact.id })
      : company ? store.activitiesFor({ companyId: company.id }) : [];
  const tasks = (deal || contact)
    ? store.tasksFor({ dealId: deal?.id, contactId: contact?.id }).filter((t) => !t.done)
    : [];
  return recordContext({
    contact: contact || (deal ? store.contactById(deal.contactId) : null),
    company: company || store.companyById(deal?.companyId ?? contact?.companyId),
    deal,
    activities,
    tasks,
    currency: store.settings.currency,
    dealRate: deal ? rateText(deal, store.settings.currency) : null,
  });
}

/** How much history makes "catch me up" worth offering at all. */
const WORTH_SUMMARIZING = 3;

/**
 * The "Catch me up" button for a lead or deal page - only once there is
 * enough history that reading it back is a chore.
 */
export function catchUpButton({ contact = null, deal = null }) {
  if (!assistOn()) return null;
  const activities = deal
    ? store.dealActivities(deal)
    : contact ? store.activitiesFor({ contactId: contact.id }) : [];
  if (activities.length < WORTH_SUMMARIZING) return null;

  const button = el('button.btn.btn-ghost.btn-sm.ai-btn', {
    type: 'button',
    html: icon('sparkle', 14, 2),
    'aria-haspopup': 'dialog',
  }, ' AI 速览进展');
  button.addEventListener('click', () => withPending(button, '分析中…', async () => {
    let text;
    try {
      text = await askAI(summaryPrompt(contextFor({ contact, deal })));
    } catch {
      failed();
      return;
    }
    openSummary(text, deal?.name || contact?.name || '');
  }));
  return button;
}

function openSummary(text, who) {
  const area = el('textarea.input.textarea.ai-summary', { rows: 8, value: text, id: 'ai-summary' });
  const modal = openModal({
    title: who ? `${who} · 当前进展` : 'AI 速览进展',
    content: el('div', {},
      el('div.settings-body', {},
        el('div.field', {},
          el('label.field-label.sr-only', { for: 'ai-summary' }, '进展摘要'),
          area,
          el('p.field-hint', {},
            '由本地智能引擎根据此记录的历史动态自动生成。内容不会自动保存，请按需复制使用。')
        )
      ),
      el('div.form-actions', {},
        el('div.grow'),
        el('button.btn.btn-primary', { type: 'button', onclick: () => modal.close() }, '完成')
      )
    ),
  });
  // Whatever else it is, it is text to be read: give the reader the top of
  // it rather than a field scrolled to its end by focus.
  area.setSelectionRange(0, 0);
  return modal;
}
