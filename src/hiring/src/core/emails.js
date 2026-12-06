/**
 * Candidate email templates. The app never sends mail itself: every action
 * opens the user's own mail client through a mailto: URL, so there is no
 * sending infrastructure and no deliverability question. Templates are
 * stored as overrides in settings.emailTemplates and merged over these
 * defaults, so new defaults reach existing users.
 */

export const EMAIL_TEMPLATES = [
  {
    key: 'invite',
    label: '面试邀请',
    variables: ['name', 'company', 'job', 'date', 'time', 'where'],
    subject: '{{company}} 面试邀请：{{job}}',
    body: `{{name}} 您好：

感谢您对 {{company}}「{{job}}」职位的关注。我们非常期待与您进一步交流。

面试时间：{{date}} {{time}}
面试地点/方式：{{where}}

如果该时间不方便，请随时回复此邮件，我们将为您另行协调时间。

顺颂商祺，
{{company}}`,
  },
  {
    key: 'slots',
    label: '可选面试时间',
    variables: ['name', 'company', 'job', 'options', 'where'],
    subject: '{{company}} 面试邀请：{{job}}',
    body: `{{name}} 您好：

感谢您对 {{company}}「{{job}}」职位的关注。我们非常期待与您进一步交流。

以下是我们目前方便安排的几个面试时段，请回复您最合适的时间，我们将随后发送正式日程邀请：

{{options}}

如果以上时间均不方便，请告知您方便的时间段，我们会尽力协调安排。

顺颂商祺，
{{company}}`,
  },
  {
    key: 'reject',
    label: '婉拒信',
    variables: ['name', 'company', 'job'],
    subject: '关于您在 {{company}} 的职位申请',
    body: `{{name}} 您好：

感谢您抽出宝贵时间申请「{{job}}」职位并与我们交流。

经过慎重考虑，我们此次未能继续推进您的申请。本次招聘竞争十分激烈，如未来有其他适合您的职位机会，我们非常欢迎您再次申请。

祝您求职顺利，前程似锦。

顺颂商祺，
{{company}}`,
  },
  {
    key: 'offer',
    label: 'Offer 跟进邮件',
    variables: ['name', 'company', 'job', 'letter'],
    subject: '来自 {{company}} 的录用通知',
    body: `{{name}} 您好：

我们非常高兴向您发出「{{job}}」职位的正式录用通知。完整录用函内容如下，请您查收；如有任何疑问，欢迎随时与我们联系。

{{letter}}

期待与您携手共事！

顺颂商祺，
{{company}}`,
  },
];

/**
 * What one template is actually rendered with. Each is only ever given
 * the values its own call site builds, so offering the whole union
 * everywhere invited a {{date}} into the rejection email — accepted,
 * saved, and then sent as a blank space in front of a candidate.
 */
export function templateVariables(key) {
  return EMAIL_TEMPLATES.find((t) => t.key === key)?.variables ?? [];
}

/** Every variable any email template can use. */
export const TEMPLATE_VARIABLES = [...new Set(EMAIL_TEMPLATES.flatMap((t) => t.variables))];

/** The {{placeholders}} in a piece of template text, in order, deduped. */
export function templatePlaceholders(text) {
  return [...new Set([...String(text ?? '').matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(([, name]) => name))];
}

/** Replace {{variable}} markers; unknown or missing variables become ''. */
export function renderTemplate(text, vars = {}) {
  // Own keys only: templates are user-editable, and a bare property read
  // would resolve {{constructor}} or {{toString}} to function source.
  return String(text ?? '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) =>
    Object.hasOwn(vars, key) ? String(vars[key] ?? '') : ''
  );
}

/** The effective template for a key: stored override merged over the default. */
export function emailTemplate(settings, key) {
  const base = EMAIL_TEMPLATES.find((t) => t.key === key);
  if (!base) return null;
  const override = settings?.emailTemplates?.[key];
  return {
    ...base,
    subject: override?.subject ?? base.subject,
    body: override?.body ?? base.body,
  };
}

/**
 * Practical mailto length ceiling. Above it, some clients truncate or
 * refuse the URL entirely; callers should fall back to copying the body.
 */
export const MAILTO_LIMIT = 1800;

/** A mailto: URL, or null without a recipient. */
export function mailtoUrl(email, subject, body) {
  const to = String(email ?? '').trim();
  if (!to) return null;
  const params = [];
  if (subject) params.push(`subject=${encodeURIComponent(subject)}`);
  if (body) params.push(`body=${encodeURIComponent(body)}`);
  return `mailto:${encodeURIComponent(to)}${params.length ? `?${params.join('&')}` : ''}`;
}

/* ---- Contact history ---------------------------------------------------- */

/** Email events on a candidate's timeline, newest first. */
export function emailEvents(candidate) {
  return (candidate?.history ?? []).filter((e) => e?.type === 'email').reverse();
}

/**
 * When we last wrote to this candidate, or null. A draft counts: mailto
 * cannot confirm a send, and "I opened a draft and never sent it" is still
 * the last thing that happened — the timeline says which it was.
 */
export function lastContactedAt(candidate) {
  let latest = null;
  for (const event of candidate?.history ?? []) {
    if (event?.type !== 'email') continue;
    const at = String(event.at ?? '');
    if (at > (latest ?? '')) latest = at;
  }
  return latest;
}
