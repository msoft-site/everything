/**
 * Sending a document straight from the app — the calling side of
 * src/workers/email-worker.js.
 *
 * The app has no server, so for a long time "send" meant composing the message
 * in the user's own mail client (`mailto:`) or handing them the text to paste.
 * That still works and is still offered; what it could never do is carry the
 * invoice PDF, or tell the user whether anything actually left.
 *
 * This module posts the finished message to the app's one shared email worker
 * through `puter.workers.exec()`, which forwards the signed-in user's Puter
 * token. That is what lets the worker send at all, and what makes each send
 * billed to and rate-limited as the person who pressed the button rather than
 * the app owner. Nothing here composes wording: the message is exactly what the
 * user read on the compose sheet (src/ui/compose.js), built from their own
 * templates (src/lib/message.js).
 */

/** The one shared, app-owned worker (see src/workers/email-worker.js). */
export const EMAIL_WORKER_URL = 'https://invoicing-email.puter.work';

/** What the worker accepts in one request; the sheet holds itself to these. */
export const MAX_RECIPIENTS = 5;
export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 6 * 1024 * 1024;
/**
 * The worker cuts a subject or a body past these to length rather than
 * refusing it, so a message over them would go out shortened while the app
 * recorded the whole of it as delivered. The sheet refuses first, naming the
 * limit; a test keeps both numbers equal to the worker's own.
 */
export const MAX_SUBJECT_CHARS = 200;
export const MAX_BODY_CHARS = 20_000;

const puterOf = () => (typeof puter !== 'undefined' ? puter : null);

/**
 * Whether this device can send at all. Sending needs the worker bridge — it is
 * what carries the user's session — so without it there is no authenticated
 * caller and the worker would refuse anyway. False on an old SDK, and false
 * offline, where `mailto:` and Copy are still perfectly good answers.
 */
export function mailerAvailable(getPuter = puterOf) {
  const p = getPuter();
  return Boolean(p && p.workers && typeof p.workers.exec === 'function');
}

/**
 * A short, SYNCHRONOUS digest of one recipient's message. Deliberately not
 * SHA-256: it is computed while assembling a request, and crypto.subtle is
 * async. This is a change detector, not a secret — the worker compares it only
 * against the digest it last sent to the same address for the same document,
 * and the cost of the (vanishingly unlikely) collision is one message that is
 * skipped as a duplicate, which "Send anyway" covers.
 */
export function digest(parts) {
  const text = JSON.stringify(parts);
  // 64-bit FNV-1a, carried in two 32-bit halves (JS bitwise ops are 32-bit).
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/**
 * Everything one recipient will see, as a digest. Attachments count by name and
 * size rather than by content: re-rendering the same invoice produces bytes
 * that differ in nothing a client would notice, and hashing megabytes to learn
 * that would be waste.
 */
export function sendVersion({ to = '', subject = '', body = '', attachments = [] } = {}) {
  return digest([
    String(to).trim().toLowerCase(),
    subject,
    body,
    (attachments || []).map((a) => [a.filename, (a.content || '').length]),
  ]);
}

/** Base64 for a Blob, a Uint8Array, or an ArrayBuffer — what an attachment is. */
export async function base64Of(data) {
  const bytes = data instanceof Uint8Array
    ? data
    : new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
  // Chunked: String.fromCharCode(...bytes) blows the argument limit on
  // anything bigger than a page or two of PDF.
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Send one document's message to its recipients.
 *
 *   sendDocument({ doc, settings, recipients, subject, body, link, payLink,
 *                  attachments, force })
 *
 * `recipients` is a list of { email, name }; each gets its own private message,
 * so a copy to a second contact never discloses the other address. Resolves to
 * the worker's summary ({ sent, skipped, failed, suppressed, results }) and
 * rejects with a message fit for a toast.
 */
/**
 * How long one send may take before the sheet gives up waiting: six megabytes
 * of attachments on a slow uplink is a couple of minutes, and the worker's
 * hand-off to the transport comes after that.
 */
export const SEND_TIMEOUT_MS = 180_000;
class SendTimeout extends Error {}

export async function sendDocument({
  doc,
  settings = {},
  recipients = [],
  subject = '',
  body = '',
  link = '',
  payLink = '',
  attachments = [],
  force = false,
} = {}, { getPuter = puterOf, workerUrl = EMAIL_WORKER_URL, timeoutMs = SEND_TIMEOUT_MS } = {}) {
  if (!mailerAvailable(getPuter)) throw new Error('发送邮件需要 Puter SDK，请改用您的本地邮件客户端。');

  const list = [];
  const seen = new Set();
  for (const r of recipients) {
    const email = String((r && r.email) || '').trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    list.push({
      email,
      name: String((r && r.name) || ''),
      version: sendVersion({ to: email, subject, body, attachments }),
    });
    if (list.length >= MAX_RECIPIENTS) break;
  }
  if (!list.length) throw new Error('没有可发送的收件人。');

  const request = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      document: {
        id: doc.id,
        number: doc.number || '',
        kind: doc.kind === 'quote' ? 'quote' : 'invoice',
        businessName: settings?.business?.name || '',
        businessEmail: settings?.business?.email || '',
        viewUrl: link || '',
        payUrl: payLink || '',
      },
      recipients: list,
      subject,
      body,
      attachments,
      force,
    }),
  };
  // A worker that cannot be reached at all — the device dropped off the
  // network mid-send, or nobody has deployed one — makes the bridge itself
  // reject, and the SDK's own words for that ("Failed to fetch") are not
  // something to put in front of the user. Every other path below already
  // answers in a sentence they can act on; this one has to as well.
  // Bounded: a request the browser never settles (a connection that drops
  // without an error) left the sheet's three exits faded and refusing in
  // silence for as long as the tab stayed open. The worker's own dedupe is
  // the safety net for a send that did go out after all — pressing Send
  // again is answered with "they already have this".
  let res = null;
  let timer = null;
  try {
    res = await Promise.race([
      getPuter().workers.exec(`${workerUrl}/send`, request),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new SendTimeout()), timeoutMs);
      }),
    ]);
  } catch (err) {
    if (err instanceof SendTimeout) {
      throw new Error('邮件服务响应超时。邮件仍可能已发出：若再次发送时系统提示对方已收到，则无需重复发送。');
    }
    console.error(err);
    throw new Error('无法连接邮件服务。请检查网络连接，或改用本地邮件客户端发送。');
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error(failureMessage(res.status, data));
  return data;
}

/**
 * Whether one address was actually reached, read from the worker's
 * per-recipient results. The tally counts every recipient alike, and with
 * "Send me a copy" ticked the one that went can be the sender's own — a reply
 * of `sent: 1` then says nothing about the client. Reached means the message
 * went ('sent') or they had this exact one already ('already_sent'). A reply
 * with no per-recipient results (an older worker) can only fall back to the
 * tally, and an address the worker did not answer for at all was not reached.
 */
export function recipientOutcome(out, email) {
  const results = Array.isArray(out && out.results) ? out.results : [];
  const wanted = String(email || '').trim().toLowerCase();
  if (!results.length) return { reached: ((out && out.sent) || 0) > 0, status: 'unknown', reason: '' };
  const r = results.find((x) => x && String(x.email || '').trim().toLowerCase() === wanted);
  if (!r) return { reached: false, status: 'missing', reason: '' };
  const reached = r.status === 'sent' || (r.status === 'skipped' && r.reason === 'already_sent');
  return { reached, status: r.status, reason: r.reason || '' };
}

/** What to say about an address that was not reached while another was. */
export function describeUnreached(email, outcome, { copySent = false } = {}) {
  let why = `无法投递至 ${email}。`;
  if (outcome.status === 'suppressed') why = `${email} 已退订此类邮件。`;
  else if (outcome.status === 'skipped' && outcome.reason === 'daily_limit') why = `${email} 因今日发信限额暂未发送。`;
  return copySent ? `${why} 您的抄送副本已发送。` : why;
}

/** Why a send did not happen, in words the user can act on. */
export function failureMessage(status, data) {
  const code = (data && data.error) || '';
  if (status === 401 || code === 'sign_in_required') return '请重新登录后再发送邮件。';
  if (status === 429 || code === 'daily_limit') return '已达到今日发信上限，请明天再试。';
  // The worker could not read its own books (the daily counter), so it sent
  // nothing rather than guess. Transient, and nothing to change on this end.
  if (status === 503 || code === 'temporarily_unavailable') return '邮件服务当前繁忙，请稍后重试，或改用本地邮件客户端。';
  // Too many, too large, or unreadable — the sheet holds itself to the first
  // two, so reaching this means something the app could not see coming.
  if (code === 'attachments_invalid') return '部分附件无法通过邮件发送，请减少附件数量，或改为分享在线链接。';
  if (status === 404) return '邮件服务当前不可用，请改用本地邮件客户端。';
  return '发送邮件失败，请重试。';
}

/**
 * What to tell the user about a send. `resend` is true when nothing went out
 * because the worker had already sent this exact message — the honest answer is
 * "they already have it", and the sheet then offers to send it anyway.
 *
 * The addresses come from the worker's per-recipient results, never from the
 * list that was asked for: a send where the client was skipped as a duplicate
 * and only the sender's own copy went out must not report the client as
 * emailed. `recipients` is the fallback for a reply that carries no results.
 */
export function describeSendResult(out, { recipients = [] } = {}) {
  const results = Array.isArray(out && out.results) ? out.results : [];
  const sent = (out && out.sent) || 0;
  const failed = (out && out.failed) || 0;
  const optedOut = (out && out.suppressed) || 0;
  const held = results.filter((r) => r && r.status === 'skipped');
  const already = held.filter((r) => r.reason === 'already_sent').length;
  const capped = held.filter((r) => r.reason === 'daily_limit').length;
  const delivered = results.filter((r) => r && r.status === 'sent').map((r) => r.email);
  const to = results.length ? delivered[0] || '' : recipients[0] || '';
  if (failed) {
    return {
      icon: 'alert',
      message: sent ? `已发送 ${sent} 封，另有 ${failed} 封投递失败。` : '邮件投递失败。',
      resend: false,
    };
  }
  if (optedOut) {
    // Not a failure to retry: they unsubscribed from this sender's mail, and
    // no amount of pressing Send will reach them.
    return {
      icon: 'ban',
      message: sent
        ? `已发送 ${sent} 封。另有 ${optedOut} 个邮箱已退订此类邮件。`
        : `该收件邮箱已退订此类邮件。`,
      resend: false,
    };
  }
  if (sent) {
    // Some went, some did not. Saying only "emailed" would leave the user
    // believing an address was reached that the worker never spent a send on.
    const rest = [
      already ? `${already} 个邮箱此前已收到过相同邮件。` : '',
      capped ? `${capped} 个邮箱因今日发信限额暂未发送。` : '',
    ].filter(Boolean).join(' ');
    const named = sent === 1 && to ? `已发送至 ${to}` : `已发送至 ${sent} 位收件人`;
    return { icon: 'send', message: rest ? `${named}。${rest}` : named, resend: false };
  }
  // Nothing went out, nothing failed, nobody opted out: the worker recognised
  // this exact message as one it had already delivered. A reply with no
  // per-recipient results can only be that case too.
  if (!results.length || already) {
    return { icon: 'check', message: '对方已收到过这封完全相同的邮件。', resend: true };
  }
  return { icon: 'alert', message: '未发送任何邮件，请重试。', resend: false };
}
