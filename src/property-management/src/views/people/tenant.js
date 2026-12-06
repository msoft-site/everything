/** Tenant page: contact details, leases, recent ledger activity, messages, notes and files. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, emptyState, moreButton, statusPill } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { navigate } from '../../ui/router.js';
import { personName, telHref, primaryEmail } from '../../core/format.js';
import { leaseStatus, monthlyRent, effectiveEnd } from '../../core/leases.js';
import { kindLabel, leaseEffect } from '../../core/ledger.js';
import { money, balanceCell, date, kvList, notesCard, sectionEmpty, deleteWithUndo, personAvatar } from '../common.js';
import { attachmentsCard } from '../attachments.js';
import { tenantLeases, tenantStatus, primaryLease, TENANT_STATUS, tonePill, tx } from '../properties/shared.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let title = '租户';

  const body = ctx.live(draw, ['tenants', 'leases', 'transactions', 'units', 'properties', 'messages']);

  function draw() {
    const t = store.get('tenants', id);
    if (!t) return emptyState({ icon: 'users', title: '未找到该租户', text: '该租户可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/tenants' }, '返回租户列表')] });
    title = personName(t);
    const status = tenantStatus(t.id);
    const lease = primaryLease(t.id);
    const header = pageHeader({
      title: h('span.row.rn-title', personAvatar(t, { size: 'lg' }), personName(t), tonePill(TENANT_STATUS[status].label, TENANT_STATUS[status].tone)),
      crumbs: [{ label: '租户', href: '#/tenants' }],
      subtitle: lease ? h('span', h('a', { href: `#/leases/${lease.id}` }, lookup.leaseLabel(lease)), t.company && (t.firstName || t.lastName) ? ` · ${t.company}` : null) : t.company || null,
      actions: [
        moreButton((btn) => moreMenu(btn, t)),
        h('a.btn.hide-mobile', { href: `#/tenants/${t.id}/edit` }, icon('pencil', 16), '编辑'),
        primaryEmail(t) ? h('button.btn', { type: 'button', onClick: () => email(t, lease) }, icon('mail', 16), '发送邮件') : null,
        lease ? h('button.btn.primary', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog({ leaseId: lease.id })) }, icon('hand-coins', 16), '收取款项') : null,
      ],
    });
    return [header, h('div.detail', h('div.detail-main', lease ? ledgerCard(lease) : null, leasesCard(t), messagesCard(t), attachmentsCard('tenants', t, { folder: `files/tenants/${t.id}` })), h('div.detail-aside', contactCard(t), extrasCard(t), notesCard('tenants', t)))];
  }

  function email(t, lease) {
    import('../compose.js').then((m) =>
      m.composeEmail({ to: [{ name: personName(t), email: primaryEmail(t), tenantId: t.id }], subject: '', body: '', related: { leaseId: lease?.id || null, propertyId: lease?.propertyId || null } }),
    );
  }

  function ledgerCard(lease) {
    const info = app.ledger().lease(lease.id);
    const recent = store
      .all('transactions')
      .filter((x) => !x.voided && x.leaseId === lease.id && leaseEffect(x, lease.id))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || '').localeCompare(a.createdAt || '')))
      .slice(0, 5);
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '账户概览'), h('a.btn.sm.ghost', { href: `#/leases/${lease.id}?tab=ledger` }, '完整账本')),
      h(
        'div.card-body.stack',
        h(
          'div.rn-lease-summary',
          h('div', h('div.section-title', '当前余额'), h('div.rn-big', balanceCell(info.balance))),
          h('div', h('div.section-title', '月租金'), h('div.rn-big.num', money(monthlyRent(lease, app.today())))),
          h('div', h('div.section-title', '在押押金'), h('div.rn-big.num', money(info.deposits))),
          h('div', h('div.section-title', '最近收款'), h('div.rn-big', info.lastPayment ? date(info.lastPayment.date) : '无')),
        ),
      ),
      recent.length
        ? h(
            'ul.list.rn-ledger-mini',
            recent.map((x) => {
              const eff = leaseEffect(x, lease.id);
              return h(
                'li',
                h(
                  'a.list-item',
                  { href: `#/transactions/${x.id}` },
                  h('span.rn-date', date(x.date, { month: 'short', day: 'numeric' })),
                  h('div.grow', h('div.title', x.memo || kindLabel(x.kind)), h('div.meta', kindLabel(x.kind))),
                  h(`span.num${eff < 0 ? '.credit' : ''}`, money(eff)),
                ),
              );
            }),
          )
        : sectionEmpty('暂无交易记录。'),
      h(
        'div.rn-card-actions',
        h('button.btn.sm.primary', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog({ leaseId: lease.id })) }, '收取款项'),
        h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.chargeDialog({ leaseId: lease.id })) }, '录入费用'),
        h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.creditDialog({ leaseId: lease.id })) }, '发放抵扣'),
      ),
    );
  }

  function leasesCard(t) {
    const today = app.today();
    const leases = tenantLeases(t.id);
    const ledger = app.ledger();
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '租约', leases.length ? h('span.count', ` ${leases.length}`) : null), h('a.btn.sm.ghost', { href: `#/leases/new?tenantId=${t.id}` }, icon('plus', 14), '新建租约')),
      leases.length
        ? h(
            'ul.list',
            leases.map((l) => {
              const end = effectiveEnd(l) || (l.type !== 'at-will' ? l.end : null);
              return h(
                'li',
                h(
                  'a.list-item',
                  { href: `#/leases/${l.id}` },
                  h('div.grow', h('div.title', lookup.leaseLabel(l)), h('div.meta', `${date(l.start)}${end ? ` 至 ${date(end)}` : '，按月续租'} · ${money(monthlyRent(l, app.today()))}/月`)),
                  ledger.lease(l.id).balance ? balanceCell(ledger.lease(l.id).balance) : null,
                  statusPill(leaseStatus(l, today)),
                ),
              );
            }),
          )
        : sectionEmpty('尚未关联任何租约。', h('a.btn.sm', { href: `#/leases/new?tenantId=${t.id}` }, '创建租约')),
    );
  }

  function messagesCard(t) {
    const msgs = store
      .all('messages')
      .filter((m) => (m.to || []).some((r) => r.tenantId === t.id))
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 8);
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '消息记录', msgs.length ? h('span.count', ` ${msgs.length}`) : null), primaryEmail(t) ? h('button.btn.sm.ghost', { type: 'button', onClick: () => email(t, primaryLease(t.id)) }, icon('mail', 14), '发送邮件') : null),
      msgs.length
        ? h(
            'ul.list',
            msgs.map((m) =>
              h(
                'li',
                h(
                  'div.list-item',
                  h('div.grow', h('div.title', m.subject || '（无主题）'), h('div.meta.truncate', (m.body || '').slice(0, 140))),
                  h('span.rn-when', m.at ? date(m.at) : ''),
                  m.status ? statusPill(m.status) : null,
                ),
              ),
            ),
          )
        : sectionEmpty('暂无消息记录。'),
    );
  }

  function contactCard(t) {
    const emails = t.emails || [];
    const phones = t.phones || [];
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '联系方式')),
      h(
        'div.card-body',
        kvList([
          ['电子邮箱', emails.length ? h('div.stack.sm', emails.map((e) => h('a', { href: `mailto:${e}` }, e))) : h('span.subtle', '无')],
          ['电话', phones.length ? h('div.stack.sm', phones.map((p) => h('a', { href: telHref(p) }, p))) : h('span.subtle', '无')],
          ['公司', t.company || ''],
          ['出生日期', t.dob ? date(t.dob) : ''],
        ]),
      ),
    );
  }

  function extrasCard(t) {
    const e = t.emergency || {};
    const vehicles = t.vehicles || [];
    const pets = t.pets || [];
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '住户附加信息'), h('a.btn.sm.ghost', { href: `#/tenants/${t.id}/edit` }, '编辑')),
      h(
        'div.card-body.stack',
        h('div', h('div.section-title', '紧急联系人'), e.name || e.phone ? h('div.rn-line', [e.name, e.relation ? `（${e.relation}）` : '', e.phone ? h('a', { href: telHref(e.phone) }, e.phone) : ''].filter(Boolean).flatMap((x, i) => (i ? [' ', x] : [x]))) : h('div.subtle', '无')),
        h('div', h('div.section-title', '车辆'), vehicles.length ? h('ul.rn-plain', vehicles.map((v) => h('li', [v.color, v.make, v.model].filter(Boolean).join(' ') || '车辆', v.plate ? h('span.subtle', ` · ${v.plate}`) : null))) : h('div.subtle', '无')),
        h('div', h('div.section-title', '宠物'), pets.length ? h('ul.rn-plain', pets.map((p) => h('li', [p.name, p.type ? `（${p.type}）` : ''].filter(Boolean).join(' ') || '宠物', p.notes ? h('span.subtle', ` · ${p.notes}`) : null))) : h('div.subtle', '无')),
      ),
    );
  }

  function moreMenu(btn, t) {
    const onLease = tenantLeases(t.id).length > 0;
    openMenu(btn, [
      { label: '编辑租户', icon: 'pencil', href: `#/tenants/${t.id}/edit` },
      { label: '新建租约', icon: 'file-signature', href: `#/leases/new?tenantId=${t.id}` },
      { label: '新建任务', icon: 'list-checks', href: `#/tasks/new?tenantId=${t.id}` },
      { separator: true },
      {
        label: '删除租户',
        icon: 'trash',
        danger: true,
        disabled: onLease,
        description: onLease ? '已关联租约的租户无法删除' : null,
        run: () => deleteWithUndo('tenants', t, { title: `删除租户 ${personName(t)}？`, label: '已删除租户', after: () => navigate('/tenants') }),
      },
    ]);
  }

  return {
    node: h('div.page', body),
    get title() {
      return title;
    },
  };
}
