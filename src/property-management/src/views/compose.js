/**
 * Compose an email to tenants, owners, vendors or anyone else, from
 * anywhere in the app:
 *
 *   composeEmail({ to: [{ name, email }], subject, body, related: { leaseId, propertyId, tenantId, ... }, template })
 *
 * Sends through the app's email worker when it is reachable; otherwise the
 * message can be opened in the user's own email app or copied. Every
 * message, sent or not, is kept in the communication log.
 */
import { h, uniqueId } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { field, textInput, textarea, select, combobox } from '../ui/components.js';
import { openDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { displayName, matches, personName } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { monthlyRent, leaseStatus, rentItem } from '../core/leases.js';
import { newId } from '../core/ids.js';
import { money } from './common.js';
import { sendEmail, mailerAvailable, describeResult, recipientResults, mailtoHref, isEmail, MAX_TOTAL_RECIPIENTS, MAX_SUBJECT_CHARS, MAX_BODY_CHARS } from '../mailer.js';

/** Everyone with an email address, for the recipient picker. */
export function contactOptions(store = app.store, today = app.today()) {
  const out = [];
  const leaseOf = new Map();
  for (const l of store.all('leases')) if (!l.draft && leaseStatus(l, today) !== 'past') for (const t of l.tenantIds || []) leaseOf.set(t, l);
  for (const t of store.all('tenants')) {
    for (const email of t.emails || []) {
      const l = leaseOf.get(t.id);
      out.push({ key: `t:${t.id}:${email}`, name: personName(t), email, kind: '租户', sub: l ? lookup.leaseLabel(l) : '租户', tenantId: t.id });
    }
  }
  for (const o of store.all('owners')) for (const email of o.emails || []) out.push({ key: `o:${o.id}:${email}`, name: displayName(o), email, kind: '业主', sub: '房产业主', ownerId: o.id });
  for (const v of store.all('vendors')) for (const email of v.emails || []) out.push({ key: `v:${v.id}:${email}`, name: displayName(v), email, kind: '供应商', sub: v.category || '供应商', vendorId: v.id });
  for (const m of store.all('team')) if (m.email) out.push({ key: `m:${m.id}`, name: m.name, email: m.email, kind: '团队', sub: m.role || '团队成员' });
  return out;
}

/** Recipients for a lease: every tenant on it that has an email address. */
export function leaseRecipients(lease, store = app.store) {
  return (lease?.tenantIds || [])
    .map((id) => store.get('tenants', id))
    .filter(Boolean)
    .flatMap((t) => (t.emails || []).slice(0, 1).map((email) => ({ name: personName(t), email, tenantId: t.id })));
}

export const TEMPLATES = [
  { id: 'general', label: '常规邮件' },
  { id: 'rent-reminder', label: '交租提醒' },
  { id: 'late-notice', label: '逾期催缴通知' },
  { id: 'renewal-offer', label: '续租邀约' },
];

export function fillTemplate(id, { lease = null, unitLabel = '', balance = 0, rent = 0, rentDay = 1, company = '', fmt = (c) => String(c / 100), today }) {
  const sign = company ? `\n\n此致\n${company}` : '\n\n此致敬礼。';
  const where = unitLabel ? `（${unitLabel}）` : '';
  switch (id) {
    case 'rent-reminder':
      return {
        subject: `交租提醒${where}`,
        body: `您好：\n\n温馨提醒您，${where ? `${unitLabel} 的` : ''}本期租金${rent ? `（${fmt(rent)}）` : ''}将于每月 ${Math.min(31, Math.max(1, Number(rentDay) || 1))} 日到期。${balance > 0 ? `您当前的待缴余额为 ${fmt(balance)}。` : ''}\n\n如您已完成付款，请忽略此邮件。${sign}`,
      };
    case 'late-notice':
      return {
        subject: `租金逾期提醒${where}`,
        body: `您好：\n\n系统记录显示，截至 ${formatDate(today, { month: 'long', day: 'numeric', year: 'numeric' })}，${where ? `${unitLabel} ` : ''}尚有逾期未结款项 ${fmt(Math.max(0, balance))}。请尽快完成支付，以免产生额外的滞纳金。\n\n如对账单金额有疑问或需要协商付款计划，请直接回复此邮件。${sign}`,
      };
    case 'renewal-offer': {
      const offer = lease?.renewal?.offerRent || rent;
      const end = lease?.renewal?.offerEnd;
      return {
        subject: `租约续签邀约${where}`,
        body: `您好：\n\n您的租约${where}将于 ${lease?.end ? formatDate(lease.end, { month: 'long', day: 'numeric', year: 'numeric' }) : '近期'}到期。我们非常希望能继续为您提供服务，现诚邀您续签租约${end ? `（租期至 ${formatDate(end, { month: 'long', day: 'numeric', year: 'numeric' })}）` : ''}${offer ? `，续租月租金为 ${fmt(offer)}` : ''}。\n\n请回复此邮件告知我们您是否愿意续签。${sign}`,
      };
    }
    default:
      return { subject: '', body: `您好：\n\n\n${sign.trimStart()}` };
  }
}

/** Save a message to the communication log. */
export function logMessage(rec) {
  return app.store.put('messages', { at: new Date().toISOString(), by: app.user?.username || (app.demo ? '演示用户' : ''), ...rec });
}

export function composeEmail({ to = [], subject = '', body = '', related = {}, template = null, title = '撰写新邮件', id = null, kind = 'email' } = {}) {
  const store = app.store;
  const lease = related.leaseId ? store.get('leases', related.leaseId) : null;
  const recipients = [];
  const keyOf = (r) => r.email.toLowerCase();
  const addRecipient = (r) => {
    if (!r?.email || !isEmail(r.email)) return false;
    if (recipients.some((x) => keyOf(x) === keyOf(r))) return true;
    if (recipients.length >= MAX_TOTAL_RECIPIENTS) {
      toast(`单次最多可发送给 ${MAX_TOTAL_RECIPIENTS} 位收件人。`, { type: 'error' });
      return false;
    }
    recipients.push({ name: r.name || '', email: r.email.trim(), ...(r.tenantId ? { tenantId: r.tenantId } : {}) });
    drawChips();
    return true;
  };

  const chipList = h('ul.recipient-chips', { 'aria-label': '收件人' });
  const subjectIn = textInput({ name: 'subject', value: subject, placeholder: '邮件主题', maxlength: MAX_SUBJECT_CHARS });
  const bodyIn = textarea({ name: 'body', value: body, rows: 10, maxlength: MAX_BODY_CHARS });
  const templateSel = select({ name: 'template', value: template || 'general', options: TEMPLATES.map((t) => ({ value: t.id, label: t.label })) });
  const status = h('p.compose-status', { role: 'status', 'aria-live': 'polite' });

  function drawChips() {
    chipList.replaceChildren(
      ...recipients.map((r, i) =>
        h(
          'li.recipient-chip',
          h('span.truncate', { title: r.email }, r.name ? `${r.name} ` : '', h('span.subtle', r.name ? `<${r.email}>` : r.email)),
          h(
            'button.icon-btn.sm',
            {
              type: 'button',
              'aria-label': `移除 ${r.name || r.email}`,
              onClick: () => {
                recipients.splice(i, 1);
                drawChips();
                picker.input.focus();
              },
            },
            icon('x', 14),
          ),
        ),
      ),
    );
    chipList.hidden = !recipients.length;
  }

  const picker = combobox({
    label: '添加收件人',
    placeholder: '添加租户、业主、供应商或输入邮箱地址',
    items: () => contactOptions().filter((c) => !recipients.some((r) => keyOf(r) === c.email.toLowerCase())),
    itemLabel: (c) => `${c.name} <${c.email}>`,
    filter: (c, q) => matches(`${c.name} ${c.email} ${c.sub} ${c.kind}`, q),
    renderItem: (c) => h('span.combo-item', h('span.grow', h('span.combo-title', c.name), h('span.combo-sub', `${c.kind} · ${c.email}${c.sub && c.sub !== c.kind ? ' · ' + c.sub : ''}`))),
    onSelect: (c) => {
      addRecipient(c);
      picker.input.value = '';
    },
    footerAction: {
      label: (q) => (isEmail(q) ? `添加 ${q.trim()}` : '请输入完整的电子邮箱地址以添加'),
      run: (q) => {
        if (addRecipient({ email: q.trim() })) picker.input.value = '';
        else if (q.trim()) toast(`“${q.trim()}”不是有效的电子邮箱地址。`, { type: 'error' });
      },
    },
  });
  // Typing an address and pressing comma or Enter adds it directly.
  picker.input.addEventListener('keydown', (e) => {
    if ((e.key === ',' || e.key === ';' || (e.key === 'Enter' && isEmail(picker.input.value))) && picker.input.value.trim()) {
      if (addRecipient({ email: picker.input.value.trim().replace(/[,;]$/, '') })) {
        e.preventDefault();
        picker.input.value = '';
      }
    }
  });

  for (const r of to) addRecipient(r);
  if (!to.length && lease) for (const r of leaseRecipients(lease)) addRecipient(r);

  const applyTemplate = (id) => {
    const info = lease ? app.ledger().lease(lease.id) : null;
    const filled = fillTemplate(id, {
      lease,
      unitLabel: lease ? lookup.leaseLabel(lease) : related.propertyId ? lookup.property(related.propertyId)?.name || '' : '',
      balance: info?.balance || 0,
      rent: lease ? monthlyRent(lease, app.today()) : 0,
      rentDay: (lease && rentItem(lease)?.day) || app.settings().leases?.rentDay || 1,
      company: app.settings().company?.name || '',
      fmt: money,
      today: app.today(),
    });
    subjectIn.value = filled.subject;
    bodyIn.value = filled.body;
  };
  templateSel.addEventListener('change', () => applyTemplate(templateSel.value));
  if (template || (!subject && !body)) applyTemplate(template || 'general');

  const canSend = mailerAvailable() && !app.demo;
  const messageBase = () => ({
    kind,
    subject: subjectIn.value.trim(),
    body: bodyIn.value,
    to: recipients.map((r) => ({ ...r })),
    propertyId: related.propertyId || lease?.propertyId || null,
    leaseId: related.leaseId || null,
    ...(related.tenantId ? { tenantId: related.tenantId } : {}),
    ...(related.ownerId ? { ownerId: related.ownerId } : {}),
    ...(related.vendorId ? { vendorId: related.vendorId } : {}),
    ...(related.workOrderId ? { workOrderId: related.workOrderId } : {}),
  });

  const validate = () => {
    if (!recipients.length) {
      status.textContent = '请至少添加一位收件人。';
      picker.input.focus();
      return false;
    }
    if (!subjectIn.value.trim()) {
      status.textContent = '请填写邮件主题。';
      subjectIn.setAttribute('aria-invalid', 'true');
      subjectIn.focus();
      return false;
    }
    if (!bodyIn.value.trim()) {
      status.textContent = '请填写邮件正文。';
      bodyIn.focus();
      return false;
    }
    return true;
  };

  return new Promise((resolve) => {
    let result = null;
    let busy = false;
    picker.input.id = uniqueId('compose-to');
    // One id for the message, kept across retries, so a failed send that is
    // retried updates its log entry and the worker can skip duplicates.
    const msgId = id || newId();
    openDialog({
      title,
      size: 'wide',
      onClose: () => resolve(result),
      body: () =>
        h(
          'div.compose',
          h('div.field', h('label', { for: picker.input.id }, '收件人'), chipList, picker),
          h('div.form-grid', field('邮件模板', templateSel), h('div')),
          field('主题', subjectIn),
          field('正文', bodyIn, { hint: '纯文本格式。每位收件人将收到单独的邮件副本，彼此无法看到其他收件人。' }),
          !canSend
            ? h('div.notice', icon('info'), h('span', app.demo ? '示例数据模式下不会实际发送邮件。您可选择“在邮件客户端打开”、“复制”或“保存至日志”。' : '当前邮件发送服务不可用，您可在邮件客户端中打开或复制内容，消息仍将保存至沟通日志。'))
            : null,
          status,
        ),
      footer: ({ close }) => {
        const sendBtn = h('button.btn.primary', { type: 'button', disabled: !canSend || null }, icon('send', 16), '发送');
        const mailtoBtn = h('button.btn', { type: 'button' }, icon('external', 16), h('span.hide-mobile', '在邮件客户端打开'), h('span.show-mobile', '邮件客户端'));
        const copyBtn = h('button.btn.ghost', { type: 'button' }, icon('copy', 16), '复制');
        const logBtn = !canSend ? h('button.btn.ghost', { type: 'button' }, icon('archive', 16), '保存至日志') : null;

        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(`主题：${subjectIn.value}\n\n${bodyIn.value}`);
            toast('邮件内容已复制');
          } catch {
            toast('无法自动复制，请手动选中文本后复制。', { type: 'error' });
          }
        });
        mailtoBtn.addEventListener('click', () => {
          if (!validate()) return;
          result = logMessage({ ...messageBase(), status: 'logged', note: '已在邮件客户端打开' });
          location.href = mailtoHref({ to: recipients, subject: subjectIn.value, body: bodyIn.value });
          close();
        });
        logBtn?.addEventListener('click', () => {
          if (!validate()) return;
          result = logMessage({ ...messageBase(), status: 'logged' });
          close();
          toast('已保存至沟通记录');
        });
        sendBtn.addEventListener('click', async () => {
          if (busy || !validate()) return;
          busy = true;
          sendBtn.disabled = true;
          status.textContent = recipients.length > 5 ? `正在发送给 ${recipients.length} 位收件人...` : '正在发送...';
          const base = messageBase();
          try {
            const out = await sendEmail({
              id: msgId,
              kind,
              to: recipients,
              subject: base.subject,
              body: base.body,
              senderName: app.settings().company?.name || '',
              replyTo: app.settings().company?.email || '',
            });
            const summary = describeResult(out);
            result = logMessage({ ...base, id: msgId, status: summary.ok ? 'sent' : 'failed', results: recipientResults(out), error: summary.ok && !summary.partial ? '' : summary.message });
            close();
            toast(summary.message, { type: !summary.ok ? 'error' : summary.partial ? 'info' : 'success', ...(summary.partial ? { duration: 8000 } : {}) });
          } catch (err) {
            busy = false;
            sendBtn.disabled = false;
            status.textContent = err.message;
            result = logMessage({ ...base, id: msgId, status: 'failed', error: err.message });
          }
        });
        return [copyBtn, logBtn, h('div.spacer'), h('button.btn.ghost.hide-mobile', { type: 'button', onClick: () => close() }, '取消'), mailtoBtn, sendBtn];
      },
      initialFocus: recipients.length ? (subject ? 'textarea' : 'input[name="subject"]') : '.combo input',
    });
  });
}
