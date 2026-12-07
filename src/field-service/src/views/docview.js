/**
 * The client-facing document (quote or invoice) as it appears on screen and
 * on paper, plus print and send helpers.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { openDialog } from '../ui/dialog.js';
import { field, textInput, textarea } from '../ui/components.js';
import { toast } from '../ui/toast.js';
import { clientName, formatAddress, primaryEmail, primaryPhone } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { computeTotals } from '../core/totals.js';
import { amountPaid } from '../core/totals.js';
import { lineItemsTable, totalsBlock, money } from './common.js';
import { PAYMENT_TERMS } from '../core/settings.js';
import { mailerAvailable, sendDocument, parseRecipients, describeResult } from '../mailer.js';

const NOUN = { quotes: '报价单', invoices: '发票' };

/** Paper-like rendering of a quote or invoice. */
export function documentSheet(coll, doc, { forPrint = false } = {}) {
  const s = app.settings();
  const client = lookup.client(doc.clientId);
  const property = client ? lookup.property(client, doc.propertyId) : null;
  const billing = client?.billingSame === false && client.billing?.street1 ? client.billing : property;
  const payments = app.store.all('payments');
  const paid = coll === 'invoices' ? amountPaid(doc.id, payments) : null;
  const meta =
    coll === 'quotes'
      ? [
          ['报价单', `#${doc.number}`],
          ['创建日期', formatDate(doc.createdAt)],
          doc.validUntil ? ['有效期至', formatDate(doc.validUntil)] : null,
        ]
      : [
          ['发票', `#${doc.number}`],
          ['开具日期', formatDate(doc.issueDate)],
          ['到期日', doc.terms === 'receipt' ? '收到即付' : formatDate(doc.dueDate)],
          ['付款条款', PAYMENT_TERMS.find((t) => t.id === doc.terms)?.label || ''],
        ];

  return h(
    `article.doc-sheet${forPrint ? '.print' : ''}`,
    { 'aria-label': `${NOUN[coll]} #${doc.number}` },
    h(
      'header.sheet-head',
      h(
        'div.sheet-company',
        h('div.sheet-company-name', s.company.name || '您的企业'),
        h('div.sheet-small', [s.company.address, s.company.phone, s.company.email, s.company.website].filter(Boolean).join('\n')),
      ),
      h('div.sheet-title', h('div.sheet-kind', NOUN[coll]), h('dl.sheet-meta', meta.filter(Boolean).map(([k, v]) => [h('dt', k), h('dd', v)]))),
    ),
    h(
      'section.sheet-parties',
      h('div', h('div.sheet-label', coll === 'quotes' ? '致客户' : '账单抬头'), h('div.sheet-strong', clientName(client)), h('div.sheet-small', [formatAddress(billing, { multiline: true }), primaryPhone(client), primaryEmail(client)].filter(Boolean).join('\n'))),
      property && property !== billing ? h('div', h('div.sheet-label', '服务地址'), h('div.sheet-small', formatAddress(property, { multiline: true }))) : null,
    ),
    doc.title || doc.subject ? h('h2.sheet-subject', doc.title || doc.subject) : null,
    lineItemsTable(doc.items, { showCost: false }),
    h('div.sheet-totals', totalsBlock(doc, { showDeposit: coll === 'quotes', paid })),
    doc.message ? h('section.sheet-note', h('div.sheet-label', '附言'), h('p.message-block', doc.message)) : null,
    doc.disclaimer ? h('section.sheet-note', h('div.sheet-label', coll === 'quotes' ? '条款说明' : '备注'), h('p.message-block.sheet-small', doc.disclaimer)) : null,
    coll === 'quotes' && forPrint
      ? h('section.sheet-sign', h('div', h('div.sheet-line'), h('div.sheet-label', '客户签名')), h('div', h('div.sheet-line'), h('div.sheet-label', '日期')))
      : null,
  );
}

/** Print (or save as PDF from the print dialog). */
export function printDocument(coll, doc) {
  let root = document.getElementById('print-root');
  if (!root) {
    root = h('div#print-root', { 'aria-hidden': 'true' });
    document.body.append(root);
  }
  root.replaceChildren(documentSheet(coll, doc, { forPrint: true }));
  // Print only the document (a browser Print elsewhere prints the page).
  document.body.classList.add('printing-doc');
  const prevTitle = document.title;
  document.title = `${NOUN[coll]} ${doc.number} · ${clientName(lookup.client(doc.clientId))}`;
  const cleanup = () => {
    document.title = prevTitle;
    root.replaceChildren();
    document.body.classList.remove('printing-doc');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
}

/** Plain-text summary used for email bodies and the clipboard. */
export function documentText(coll, doc) {
  const s = app.settings();
  const client = lookup.client(doc.clientId);
  const t = computeTotals(doc);
  const lines = [];
  const first = client?.firstName || clientName(client);
  lines.push(`您好 ${first}：`, '');
  if (doc.message) lines.push(doc.message, '');
  lines.push(`${NOUN[coll]} #${doc.number}${doc.title || doc.subject ? `：${doc.title || doc.subject}` : ''}`);
  for (const it of (doc.items || []).filter((i) => !i.optional || i.selected)) lines.push(`  ${it.name || '未命名项目'} × ${it.qty}：${money(Math.round(it.qty * it.unitPrice))}`);
  const optional = (doc.items || []).filter((i) => i.optional && !i.selected);
  if (optional.length) {
    lines.push('', '可选增值项：');
    for (const it of optional) lines.push(`  ${it.name || '未命名项目'}：${money(Math.round(it.qty * it.unitPrice))}`);
  }
  lines.push('');
  if (t.discount) lines.push(`折扣：-${money(t.discount)}`);
  if (t.tax) lines.push(`税费：${money(t.tax)}`);
  lines.push(`合计：${money(t.total)}`);
  if (coll === 'quotes' && t.deposit) lines.push(`应付定金：${money(t.deposit)}`);
  if (coll === 'invoices') {
    const paid = amountPaid(doc.id, app.store.all('payments'));
    if (paid) lines.push(`已付金额：${money(paid)}`, `待付余额：${money(Math.max(0, t.total - paid))}`);
    if (doc.dueDate) lines.push(`到期日：${doc.terms === 'receipt' ? '收到即付' : formatDate(doc.dueDate)}`);
  }
  lines.push('', '感谢您的支持，', s.company.name || '');
  if (s.company.phone) lines.push(s.company.phone);
  return lines.join('\n');
}

/**
 * Send dialog. With a local session the message is emailed through the app's
 * email worker; it can also open in the person's own email app, or be copied.
 * onSent() runs when the document should be marked as sent.
 */
export function sendDialog(coll, doc, { onSent } = {}) {
  const s = app.settings();
  const client = lookup.client(doc.clientId);
  const kind = coll === 'quotes' ? 'quote' : 'invoice';
  const to = textInput({ type: 'email', value: primaryEmail(client), autocomplete: 'email', multiple: true });
  const subject = textInput({ value: `来自${s.company.name || '我们'}的${NOUN[coll]} #${doc.number}` });
  const body = textarea({ value: documentText(coll, doc), rows: 12 });
  const canSend = !app.demo && mailerAvailable();
  const status = h('div', { role: 'status', 'aria-live': 'polite' });
  const { dialog } = openDialog({
    title: `发送${NOUN[coll]} #${doc.number}`,
    size: 'wide',
    body: h(
      'div.stack',
      h('div.form-grid', field('收件人', to, { hint: '多个邮箱地址请用逗号分隔' }), field('主题', subject), field('正文', body, { span2: true })),
      canSend
        ? h('div.notice', icon('info'), h('span', `邮件将代表您发出${s.company.email ? `，客户回复将发送至 ${s.company.email}` : ''}。如需附带 PDF，请先点击“打印或保存 PDF”，再通过您的邮件应用发送。`))
        : h('div.notice', icon('info'), h('span', app.demo ? '演示模式已关闭直接发送邮件功能，您仍可在本地邮件应用中打开此邮件。' : '点击下方按钮将在您的默认邮件应用中打开并填充好此邮件内容。')),
      status,
    ),
    footer: ({ close }) => {
      const record = (addresses) => {
        app.store.patch(coll, doc.id, (d) => ((d.emails = [...(d.emails || []), { to: addresses, at: new Date().toISOString() }].slice(-20)), d));
        onSent?.();
      };
      const sendBtn = canSend
        ? h(
            'button.btn.primary',
            {
              type: 'button',
              onClick: async () => {
                const parsed = parseRecipients(to.value);
                if (parsed.error) {
                  to.setAttribute('aria-invalid', 'true');
                  to.focus();
                  status.replaceChildren(h('p.error-text', parsed.error));
                  return;
                }
                sendBtn.disabled = true;
                sendBtn.replaceChildren(icon('loader', 16, 'spin'), '发送中');
                try {
                  const out = await sendDocument({ kind, doc, settings: s, to: parsed.list, subject: subject.value, body: body.value });
                  const res = describeResult(out);
                  if (res.ok) {
                    // Only the addresses that got it: the rest were skipped or failed.
                    record(res.delivered.length ? res.delivered : parsed.list);
                    close();
                    toast(res.message, res.partial ? { type: 'info', duration: 9000 } : {});
                  } else status.replaceChildren(h('div.notice.danger', icon('alert'), h('span', res.message)));
                } catch (err) {
                  status.replaceChildren(h('div.notice.danger', icon('alert'), h('span', err.message)));
                } finally {
                  sendBtn.disabled = false;
                  sendBtn.replaceChildren(icon('send', 16), '发送邮件');
                }
              },
            },
            icon('send', 16),
            '发送邮件',
          )
        : null;
      return [
        h(
          'button.btn',
          {
            type: 'button',
            // The visible label is hidden on phones; keep the button named.
            'aria-label': '复制',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(`${subject.value}\n\n${body.value}`);
                toast('已复制到剪贴板');
              } catch {
                toast('复制失败，请手动选中文本后复制。', { type: 'error' });
              }
            },
          },
          icon('copy', 16),
          h('span.hide-mobile', '复制'),
        ),
        h('button.btn', { type: 'button', 'aria-label': '打印或保存 PDF', onClick: () => printDocument(coll, app.store.get(coll, doc.id) || doc) }, icon('printer', 16), h('span.hide-mobile', '打印或保存 PDF')),
        h('div.spacer'),
        h('button.btn.ghost.hide-mobile', { type: 'button', onClick: () => (onSent?.(), close()) }, '标记为已发送'),
        h(
          `button.btn${canSend ? '' : '.primary'}`,
          {
            type: 'button',
            onClick: () => {
              const href = `mailto:${encodeURIComponent(to.value.replace(/\s+/g, ''))}?subject=${encodeURIComponent(subject.value)}&body=${encodeURIComponent(body.value)}`;
              window.location.href = href;
              record(to.value.split(/[,;\s]+/).filter(Boolean));
              close();
            },
          },
          icon('mail', 16),
          '在邮件应用中打开',
        ),
        sendBtn,
      ];
    },
  });
  dialog.classList.add('send-dialog');
}

/** Timeline entries from a record's timestamps. */
export function timeline(entries) {
  const list = entries.filter((e) => e && e.at).sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  if (!list.length) return null;
  return h(
    'ol.timeline',
    list.map((e) =>
      h(
        'li',
        h(`span.tl-icon${e.tone ? '.' + e.tone : ''}`, icon(e.icon || 'circle-dot', 14)),
        h('div', h('div.tl-title', e.label), h('div.tl-when', formatDate(e.at) + (e.at.length > 10 ? `, ${new Date(e.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''))),
      ),
    ),
  );
}
