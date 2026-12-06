/**
 * Communication: a log of every email, announcement, letter and call note,
 * plus composing new ones. Announcements go to every current tenant of one
 * property or of the whole portfolio.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, searchBox, chips, dataTable, emptyState, statusPill, field, textInput, textarea, select, segmented } from '../ui/components.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { setQuery } from '../ui/router.js';
import { formatDate, timeAgo } from '../core/dates.js';
import { matches, personName, displayName, pluralize } from '../core/format.js';
import { leaseStatus } from '../core/leases.js';
import { newId } from '../core/ids.js';
import { propertySelect, rememberSort, saveSort } from './common.js';
import { composeEmail, logMessage } from './compose.js';
import { sendEmail, mailerAvailable, describeResult, recipientResults, MAX_SUBJECT_CHARS, MAX_BODY_CHARS } from '../mailer.js';

export const MESSAGE_KINDS = [
  { id: 'email', label: '电子邮件', icon: 'mail' },
  { id: 'announcement', label: '公告通知', icon: 'megaphone' },
  { id: 'letter', label: '书面信函', icon: 'file' },
  { id: 'note', label: '通话/沟通记录', icon: 'phone' },
];

const kindMeta = (id) => MESSAGE_KINDS.find((k) => k.id === id) || MESSAGE_KINDS[0];

/** Current (and optionally future) tenants with an email address, deduplicated. */
export function announcementAudience(store, { propertyId = null, includeFuture = false, today }) {
  const seen = new Set();
  const out = [];
  let withoutEmail = 0;
  for (const l of store.all('leases')) {
    if (l.draft) continue;
    if (propertyId && l.propertyId !== propertyId) continue;
    const st = leaseStatus(l, today);
    if (!(st === 'active' || (includeFuture && st === 'future'))) continue;
    for (const id of l.tenantIds || []) {
      if (seen.has(id)) continue;
      seen.add(id);
      const t = store.get('tenants', id);
      if (!t) continue;
      const email = (t.emails || [])[0];
      if (!email) withoutEmail++;
      out.push({ name: personName(t), email: email || '', tenantId: t.id });
    }
  }
  return { recipients: out, withoutEmail };
}

function recipientSummary(m) {
  const to = m.to || [];
  if (!to.length) return '';
  if (m.kind === 'announcement') return `${to.length} 位收件人`;
  const first = to[0].name || to[0].email;
  return to.length > 1 ? `${first} 等 ${to.length} 人` : first;
}

export function render(ctx) {
  const store = app.store;
  const state = {
    q: ctx.query.q || '',
    kind: MESSAGE_KINDS.some((k) => k.id === ctx.query.kind) ? ctx.query.kind : 'all',
    propertyId: ctx.query.property || '',
    sort: rememberSort('messages', { id: 'at', dir: 'desc' }),
  };

  const header = pageHeader({
    title: '消息沟通',
    subtitle: '电子邮件、公告通知、书面信函与通话记录',
    actions: [
      h('button.btn', { type: 'button', onClick: (e) => openMenu(e.currentTarget, [
        { label: '发布公告', icon: 'megaphone', description: '通知指定房产的所有租户', run: () => announcementDialog() },
        { label: '记录书面信函', icon: 'file', run: () => logDialog({ kind: 'letter' }) },
        { label: '记录通话/沟通', icon: 'phone', run: () => logDialog({ kind: 'note' }) },
      ], { label: '新建' }) }, icon('plus', 16), '新建', icon('chevron-down', 14)),
      h('button.btn.primary', { type: 'button', onClick: () => composeEmail() }, icon('send', 16), '撰写邮件'),
    ],
  });

  const search = searchBox({
    value: state.q,
    placeholder: '搜索主题、内容或收件人',
    label: '搜索消息',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      results.redraw();
    },
  });

  const prop = propertySelect({ value: state.propertyId, empty: '全部房产', 'aria-label': '房产' });
  prop.addEventListener('change', () => {
    state.propertyId = prop.value;
    setQuery({ property: prop.value });
    results.redraw();
  });

  const filterRow = h('div');
  const results = ctx.live(() => {
    const all = store.all('messages');
    filterRow.replaceChildren(
      chips({
        label: '类型',
        selected: state.kind,
        onSelect: (id) => {
          state.kind = id;
          setQuery({ kind: id === 'all' ? '' : id });
          results.redraw();
        },
        items: [{ id: 'all', label: '全部', count: all.length }, ...MESSAGE_KINDS.map((k) => ({ id: k.id, label: k.label, count: all.filter((m) => m.kind === k.id).length }))],
      }),
    );
    const rows = all.filter(
      (m) =>
        (state.kind === 'all' || m.kind === state.kind) &&
        (!state.propertyId || m.propertyId === state.propertyId) &&
        (!state.q || matches(`${m.subject} ${m.body} ${(m.to || []).map((r) => `${r.name} ${r.email}`).join(' ')}`, state.q)),
    );
    return [
      h('div.sr-only', { role: 'status' }, `共 ${rows.length} 条记录`),
      dataTable({
        caption: '消息记录',
        rows,
        sort: state.sort,
        onSort: (s) => {
          state.sort = s;
          saveSort('messages', s);
          results.redraw();
        },
        columns: [
          {
            id: 'subject',
            label: '主题',
            sort: (m) => m.subject || '',
            render: (m) =>
              h(
                'button.link-btn.msg-open',
                { type: 'button', onClick: () => messageDialog(m.id) },
                h('span.msg-kind-icon', { 'aria-hidden': 'true' }, icon(kindMeta(m.kind).icon, 15)),
                h('span.msg-text', h('span.msg-subject', m.subject || '（无主题）'), h('span.msg-snippet', (m.body || '').replace(/\s+/g, ' ').slice(0, 90))),
              ),
          },
          { id: 'kind', label: '类型', sort: (m) => m.kind, render: (m) => kindMeta(m.kind).label },
          { id: 'to', label: '收件人/对象', render: (m) => h('span.truncate', recipientSummary(m)) },
          { id: 'property', label: '房产', sort: (m) => lookup.property(m.propertyId)?.name || '', render: (m) => (m.propertyId ? lookup.property(m.propertyId)?.name || '' : h('span.subtle', '全部')) },
          { id: 'status', label: '状态', sort: (m) => m.status, render: (m) => statusPill(m.status || 'logged') },
          { id: 'at', label: '日期', sort: (m) => m.at || '', render: (m) => h('span.nowrap', { title: m.at ? new Date(m.at).toLocaleString('zh-CN') : '' }, m.at ? formatDate(m.at) : '') },
        ],
        mobile: (m) =>
          h(
            'button.mobile-row.msg-row',
            { type: 'button', onClick: () => messageDialog(m.id) },
            h('span.msg-kind-icon', { 'aria-hidden': 'true' }, icon(kindMeta(m.kind).icon, 16)),
            h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', m.subject || '（无主题）'), h('div.m-sub', recipientSummary(m))),
            h('div.m-end', statusPill(m.status || 'logged'), h('span.subtle', { style: { fontSize: '12px' } }, m.at ? timeAgo(m.at) : '')),
          ),
        empty: all.length
          ? emptyState({ compact: true, icon: 'search', title: '无匹配消息', text: '请尝试更换搜索关键词或筛选条件。', headingLevel: 3 })
          : emptyState({
              icon: 'mail',
              title: '暂无消息记录',
              text: '向租户、业主和供应商发送邮件，向整栋楼宇发布公告，或记录通话与信函往来。',
              actions: [h('button.btn.primary', { type: 'button', onClick: () => composeEmail() }, icon('send', 16), '撰写邮件'), h('button.btn', { type: 'button', onClick: () => announcementDialog() }, icon('megaphone', 16), '发布公告')],
              headingLevel: 3,
            }),
      }),
    ];
  }, ['messages', 'properties']);

  return {
    node: h(
      'div.page',
      header,
      h('section.card.list-card', { 'aria-label': '消息记录' }, h('div.toolbar', search, prop, h('div.grow'), filterRow), results),
    ),
    title: '消息沟通',
  };
}

// ---- Dialogs -------------------------------------------------------------------

/** Read a logged message, with per-recipient results and follow-up actions. */
export function messageDialog(id) {
  const store = app.store;
  const m = store.get('messages', id);
  if (!m) return;
  const results = new Map((m.results || []).map((r) => [r.email, r.status]));
  openDialog({
    title: m.subject || '（无主题）',
    size: 'wide',
    body: h(
      'div.msg-detail',
      h(
        'div.msg-meta',
        h('span.row', icon(kindMeta(m.kind).icon, 16), kindMeta(m.kind).label),
        statusPill(m.status || 'logged'),
        h('span.subtle', [m.at ? new Date(m.at).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }) : '', m.by].filter(Boolean).join(' · ')),
        m.propertyId ? h('a', { href: `#/properties/${m.propertyId}` }, lookup.property(m.propertyId)?.name || '房产') : null,
        m.leaseId && store.get('leases', m.leaseId) ? h('a', { href: `#/leases/${m.leaseId}` }, lookup.leaseLabel(store.get('leases', m.leaseId))) : null,
      ),
      m.error ? h('div.notice.danger', icon('alert'), h('span', m.error)) : null,
      h('h3.msg-section', '收件人'),
      (m.to || []).length
        ? h(
            'ul.msg-recipients',
            m.to.map((r) =>
              h(
                'li',
                h('span.grow', r.tenantId ? h('a', { href: `#/tenants/${r.tenantId}` }, r.name || r.email) : r.name || r.email, r.email && r.name ? h('span.subtle', ` ${r.email}`) : null, !r.email ? h('span.subtle', '（无邮箱地址）') : null),
                results.get(r.email) ? statusPill(results.get(r.email) === 'skipped' ? 'logged' : results.get(r.email) === 'suppressed' ? 'failed' : results.get(r.email)) : null,
              ),
            ),
          )
        : h('p.subtle', '未记录收件人。'),
      h('h3.msg-section', '正文内容'),
      h('div.msg-body', m.body || ''),
    ),
    footer: ({ close }) => [
      h(
        'button.btn.subtle-danger',
        {
          type: 'button',
          onClick: async () => {
            const ok = await confirmDialog({ title: '从日志中删除此消息？', message: '已发送的邮件不会被撤回，仅移除本地日志记录。', confirmLabel: '删除', danger: true });
            if (!ok) return;
            const removed = store.remove('messages', m.id);
            close();
            toast('消息已删除', { action: { label: '撤销', run: () => store.restore('messages', removed) } });
          },
        },
        icon('trash', 16),
        '删除',
      ),
      h('div.spacer'),
      m.kind === 'email' || m.kind === 'announcement'
        ? h(
            'button.btn',
            {
              type: 'button',
              onClick: () => {
                close();
                // Trying again keeps the message's id, so people who already
                // received it are skipped; sending again is a fresh send.
                const retry = m.status === 'failed' || !!m.error;
                composeEmail({ to: (m.to || []).filter((r) => r.email), subject: m.subject, body: m.body, related: { leaseId: m.leaseId, propertyId: m.propertyId }, title: retry ? '重试发送' : '再次发送', id: retry ? m.id : null, kind: m.kind });
              },
            },
            icon('copy', 16),
            m.status === 'failed' || m.error ? '重试发送' : '再次发送',
          )
        : null,
      h('button.btn.primary', { type: 'button', onClick: () => close() }, '完成'),
    ],
  });
}

/** Announcement to every current tenant of one property, or of all properties. */
export function announcementDialog({ propertyId = '' } = {}) {
  const store = app.store;
  const prop = propertySelect({ value: propertyId, empty: '全部房产' });
  const future = h('input', { type: 'checkbox', id: 'ann-future' });
  const subject = textInput({ name: 'subject', placeholder: '例如：周四上午临时停水通知', maxlength: MAX_SUBJECT_CHARS });
  const body = textarea({ name: 'body', rows: 8, placeholder: '需要通知住户的具体事项', maxlength: MAX_BODY_CHARS });
  const canEmail = mailerAvailable() && !app.demo;
  const delivery = segmented({
    label: '发送方式',
    value: canEmail ? 'email' : 'log',
    items: [
      { value: 'email', label: '向每位租户发邮件', icon: 'mail' },
      { value: 'log', label: '仅记录日志', icon: 'archive' },
    ],
    onChange: (v) => (deliveryValue = v),
  });
  let deliveryValue = canEmail ? 'email' : 'log';
  const audience = h('p.ann-audience', { role: 'status', 'aria-live': 'polite' });
  const err = h('p.form-error', { role: 'alert' });
  const describe = () => {
    const { recipients, withoutEmail } = announcementAudience(store, { propertyId: prop.value || null, includeFuture: future.checked, today: app.today() });
    audience.textContent = recipients.length
      ? `共 ${recipients.length} 位租户${withoutEmail ? `，其中 ${withoutEmail} 位未填写邮箱地址` : ''}。`
      : '当前筛选条件下暂无在租租户。';
  };
  prop.addEventListener('change', describe);
  future.addEventListener('change', describe);
  describe();

  openDialog({
    title: '发布新公告',
    size: 'wide',
    body: h(
      'div.stack',
      h('div.form-grid', field('发送对象所属房产', prop), h('div.field.check-field', h('label.check', future, h('span', '包含待生效租约租户')))),
      audience,
      field('公告主题', subject, { required: true }),
      field('公告内容', body, { required: true }),
      h('div.field', h('span.field-label', '发送方式'), delivery, !canEmail ? h('span.hint', app.demo ? '示例数据模式下不会实际发送邮件。' : '当前邮件发送服务不可用，此公告将仅保存为日志记录。') : null),
      err,
    ),
    footer: ({ close }) => {
      const btn = h('button.btn.primary', { type: 'button' }, icon('megaphone', 16), '发布公告');
      const fail = (text, el) => {
        err.textContent = text;
        el?.focus();
      };
      // One id for the whole dialog: posting again after a timeout or an
      // error skips tenants who already received the identical message.
      const id = newId();
      btn.addEventListener('click', async () => {
        if (!subject.value.trim()) return fail('请填写公告主题。', subject);
        if (!body.value.trim()) return fail('请填写公告内容。', body);
        const { recipients } = announcementAudience(store, { propertyId: prop.value || null, includeFuture: future.checked, today: app.today() });
        if (!recipients.length) return fail('当前没有可发送的租户。', prop);
        const base = { id, kind: 'announcement', subject: subject.value.trim(), body: body.value, to: recipients, propertyId: prop.value || null };
        if (deliveryValue === 'email' && canEmail) {
          const emailable = recipients.filter((r) => r.email);
          if (!emailable.length) return fail('所选租户均未填写邮箱地址。');
          btn.disabled = true;
          err.textContent = '';
          audience.textContent = `正在发送给 ${emailable.length} 位租户...`;
          try {
            const out = await sendEmail({ id, kind: 'announcement', to: emailable, subject: base.subject, body: base.body, senderName: app.settings().company?.name || '', replyTo: app.settings().company?.email || '' });
            const summary = describeResult(out);
            logMessage({ ...base, status: summary.ok ? 'sent' : 'failed', results: recipientResults(out), error: summary.ok && !summary.partial ? '' : summary.message });
            close();
            toast(summary.message, { type: !summary.ok ? 'error' : summary.partial ? 'info' : 'success', ...(summary.partial ? { duration: 8000 } : {}) });
          } catch (e) {
            btn.disabled = false;
            err.textContent = e.message;
            logMessage({ ...base, status: 'failed', error: e.message });
          }
          return;
        }
        logMessage({ ...base, status: 'logged' });
        close();
        toast(`已为 ${recipients.length} 位租户记录公告`);
      });
      return [h('button.btn', { type: 'button', onClick: () => close() }, '取消'), btn];
    },
  });
}

/** Log a letter that was mailed, or a phone call or in-person conversation. */
export function logDialog({ kind = 'note', related = {} } = {}) {
  const store = app.store;
  const people = [
    ...store.all('tenants').map((t) => ({ value: `t:${t.id}`, label: `${personName(t)}（租户）`, rec: { name: personName(t), email: (t.emails || [])[0] || '', tenantId: t.id } })),
    ...store.all('owners').map((o) => ({ value: `o:${o.id}`, label: `${displayName(o)}（业主）`, rec: { name: displayName(o), email: (o.emails || [])[0] || '', ownerId: o.id } })),
    ...store.all('vendors').map((v) => ({ value: `v:${v.id}`, label: `${displayName(v)}（供应商）`, rec: { name: displayName(v), email: (v.emails || [])[0] || '', vendorId: v.id } })),
  ].sort((a, b) => a.label.localeCompare(b.label));
  const kindSel = select({ name: 'kind', value: kind, options: MESSAGE_KINDS.filter((k) => k.id === 'letter' || k.id === 'note').map((k) => ({ value: k.id, label: k.label })) });
  const who = select({ name: 'who', value: related.tenantId ? `t:${related.tenantId}` : '', options: [{ value: '', label: '其他联系人' }, ...people.map(({ value, label }) => ({ value, label }))] });
  const other = textInput({ name: 'other', placeholder: '姓名' });
  const prop = propertySelect({ value: related.propertyId || '', empty: '无' });
  const dateIn = textInput({ name: 'date', type: 'date', value: app.today() });
  const subject = textInput({ name: 'subject', placeholder: '例如：沟通分期付款方案' });
  const body = textarea({ name: 'body', rows: 6 });
  const otherField = field('姓名', other);
  const syncOther = () => (otherField.hidden = !!who.value);
  who.addEventListener('change', syncOther);
  syncOther();
  const err = h('p.form-error', { role: 'alert' });
  openDialog({
    title: kind === 'letter' ? '记录书面信函' : '记录通话或沟通',
    body: h('div.form-grid', field('类型', kindSel), field('日期', dateIn), field('沟通对象', who), otherField, field('关联房产', prop), h('div'), field('主题', subject, { span2: true, required: true }), field('详细内容', body, { span2: true }), err),
    footer: ({ close }) => [
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            if (!subject.value.trim()) {
              err.textContent = '请填写主题。';
              subject.focus();
              return;
            }
            const person = people.find((p) => p.value === who.value)?.rec || (other.value.trim() ? { name: other.value.trim(), email: '' } : null);
            const at = dateIn.value && dateIn.value !== app.today() ? `${dateIn.value}T12:00:00.000Z` : new Date().toISOString();
            logMessage({ kind: kindSel.value, subject: subject.value.trim(), body: body.value, to: person ? [person] : [], propertyId: prop.value || null, leaseId: related.leaseId || null, at, status: 'logged' });
            close();
            toast('已保存至沟通记录');
          },
        },
        '保存',
      ),
    ],
  });
}
