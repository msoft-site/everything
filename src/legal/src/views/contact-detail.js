/** One contact: details, matters, bills, communications, and notes. */
import '../styles/contacts.css';
import { customFieldPairs } from './custom-fields.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, tabs, card, kvList, emptyState, dataTable, stat, moreButton, pill } from '../ui/components.js';
import { setQuery, navigate } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { matterStatusPill, userChip, moneyCell, billStatusPill, contactLink } from './common.js';
import { contactAvatar, companyLabel, contactMatters, isMatterClient, hasMoneyRecords, clientMoney } from './contacts-shared.js';
import { commColumns, commMobile } from './comms-table.js';
import { contactName, formatAddress, telHref, matterLabel } from '../core/format.js';
import { formatDate, toISODate } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { where } from '../core/derive.js';
import { billStatus, billTotals, billBalance } from '../core/finance.js';
import { practiceAreaName } from '../core/settings.js';

const TABS = [
  { id: 'overview', label: '概览' },
  { id: 'matters', label: '案件' },
  { id: 'bills', label: '账单' },
  { id: 'communications', label: '沟通记录' },
  { id: 'notes', label: '备忘录' },
];

const FIELD_TYPES = { work: '工作', personal: '个人', home: '住宅', mobile: '手机', fax: '传真', billing: '账单', other: '其他' };

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let tab = TABS.some((t) => t.id === ctx.query.tab) ? ctx.query.tab : 'overview';
  const headerWrap = h('div');
  const body = h('div.tab-panel#contact-panel', { role: 'tabpanel', tabindex: '-1' });

  function contact() {
    return store.get('contacts', id);
  }

  function drawHeader() {
    const c = contact();
    if (!c) {
      headerWrap.replaceChildren(
        emptyState({ icon: 'search', title: '未找到该联系人', text: '该联系人可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/contacts' }, '返回联系人列表')] }),
      );
      body.hidden = true;
      return;
    }
    body.hidden = false;
    const ms = contactMatters(c.id);
    const bills = where(store, 'bills', 'clientId', c.id);
    const comms = where(store, 'communications', 'contactId', c.id);
    const notes = where(store, 'notes', 'contactId', c.id);
    const counts = { matters: ms.length, bills: bills.length, communications: comms.length, notes: notes.length };
    const co = c.type !== 'company' && c.companyId ? store.get('contacts', c.companyId) : null;
    const sub = [
      c.type === 'company' ? pill('企业/机构', 'neutral') : null,
      c.type !== 'company' && (c.jobTitle || companyLabel(c)) ? h('span', [c.jobTitle, c.jobTitle && companyLabel(c) ? ' · ' : '', co ? contactLink(co.id) : companyLabel(c)]) : null,
      isMatterClient(c.id) ? pill('委托客户', 'accent') : null,
      ...(c.tags || []).map((t) => h('span.tag.static', t)),
    ].filter(Boolean);

    const logBtn = h('button.btn', { type: 'button', 'aria-label': '记录沟通' }, icon('phone', 16), h('span.hide-sm', '记录沟通'), icon('chevron-down', 14));
    logBtn.addEventListener('click', async () => {
      const { LOG_KINDS, openLogDialog } = await import('./dialogs.js');
      openMenu(
        logBtn,
        LOG_KINDS.filter((k) => k.id !== 'message').map((k) => ({ label: k.label, icon: k.icon, run: () => openLogDialog({ kind: k.id, contactId: c.id, matterId: singleMatter(c) }) })),
        { label: '记录沟通' },
      );
    });

    headerWrap.replaceChildren(
      pageHeader({
        crumbs: [{ label: '联系人', href: '#/contacts' }],
        title: h('span.contact-title', contactAvatar(c, 'lg'), h('span.truncate', contactName(c))),
        subtitle: sub.length ? sub : null,
        actions: [
          h('a.btn', { href: `#/contacts/${c.id}/edit` }, icon('pencil', 16), '编辑'),
          logBtn,
          h('a.btn.primary', { href: `#/matters/new?client=${c.id}` }, icon('plus', 16), '新建案件'),
          moreButton((anchor) =>
            openMenu(
              anchor,
              [
                { label: '添加备忘录', icon: 'sticky-note', run: () => newNote(c) },
                { label: '以此名称执行利益冲突检索', icon: 'shield-check', run: () => import('./dialogs.js').then((m) => m.openConflictCheck(contactName(c), { contactId: c.id })) },
                { separator: true },
                { label: '删除联系人', icon: 'trash', danger: true, run: () => remove(c) },
              ],
              { align: 'end', label: '更多操作' },
            ),
          ),
        ],
        tabs: tabs({
          label: '联系人分区',
          panelId: body.id,
          selected: tab,
          items: TABS.map((t) => ({ ...t, count: t.id === 'overview' ? null : counts[t.id] || null })),
          onSelect: (v) => {
            tab = v;
            setQuery({ tab: v === 'overview' ? '' : v });
            drawBody();
          },
        }),
      }),
    );
    document.title = `${contactName(c)} · 法务管理`;
  }

  /** The contact's only open matter, used as a sensible default for logs. */
  function singleMatter(c) {
    const open = contactMatters(c.id).filter((x) => x.matter.status !== 'closed');
    return open.length === 1 ? open[0].matter.id : '';
  }

  async function newNote(c) {
    const { openNoteDialog } = await import('./dialogs.js');
    openNoteDialog({ contactId: c.id });
  }

  async function remove(c) {
    if (isMatterClient(c.id)) {
      const n = where(store, 'matters', 'clientId', c.id).length;
      toast(`${contactName(c)} 是 ${n} 个案件的委托客户，请先修改相关案件的委托客户后再删除该联系人。`, { type: 'error', duration: 8000 });
      return;
    }
    if (hasMoneyRecords(c.id)) {
      toast(`${contactName(c)} 名下存在账单、收款或账户流水记录，为保持财务档案完整，暂不支持删除。`, { type: 'error', duration: 8000 });
      return;
    }
    const related = contactMatters(c.id).length;
    // Notes filed only on this contact would show nowhere once it is gone.
    const ownNotes = where(store, 'notes', 'contactId', c.id).filter((n) => !n.matterId);
    const notesLine = ownNotes.length ? `其名下仅关联该联系人的 ${ownNotes.length} 条备忘录将一并删除。` : '';
    const ok = await confirmDialog({
      title: `删除 ${contactName(c)}？`,
      message: related
        ? `该联系人是 ${related} 个案件的关联方。删除后，相关案件中将显示为已删除联系人，且利益冲突检索将不再命中。${notesLine}历史沟通记录会保留。`
        : `${notesLine}涉及该联系人的沟通记录将会保留。`,
      confirmLabel: '删除联系人',
      danger: true,
    });
    if (!ok) return;
    store.remove('contacts', c.id);
    store.bulkRemove(
      'notes',
      ownNotes.map((n) => n.id),
    );
    toast(`已删除 ${contactName(c)}`, { action: { label: '撤销', run: () => (store.restore('contacts', c), ownNotes.forEach((n) => store.restore('notes', n))) } });
    navigate('/contacts');
  }

  // ---- Tabs ----

  function overview(c) {
    const money = clientMoney(c.id);
    const emails = (c.emails || []).filter((e) => e.address);
    const phones = (c.phones || []).filter((p) => p.number);
    const addrs = (c.addresses || []).filter((a) => formatAddress(a));
    const typeLabel = (t) => (t ? h('span.subtle.small', ` ${FIELD_TYPES[t] || t}`) : null);
    const primaryMark = (x, list) => (x.primary && list.length > 1 ? h('span.subtle.small', '（常用）') : null);
    const info = kvList([
      [
        '电子邮箱',
        emails.length
          ? h(
              'div.stack-sm',
              emails.map((e) => h('div', h('a', { href: `mailto:${e.address}` }, e.address), typeLabel(e.type), primaryMark(e, emails))),
            )
          : '',
      ],
      [
        '联系电话',
        phones.length
          ? h(
              'div.stack-sm',
              phones.map((p) => h('div', h('a.num', { href: telHref(p.number) }, p.number), typeLabel(p.type), primaryMark(p, phones))),
            )
          : '',
      ],
      [
        '联系地址',
        addrs.length
          ? h(
              'div.stack-sm',
              addrs.map((a) => h('div.pre', formatAddress(a, { multiline: true }), typeLabel(a.type))),
            )
          : '',
      ],
      [
        '网站',
        c.website ? h('a', { href: /^https?:\/\//i.test(c.website) ? c.website : `https://${c.website}`, target: '_blank', rel: 'noopener noreferrer' }, c.website, ' ', icon('external', 12)) : '',
      ],
      ['出生日期', c.dob ? formatDate(c.dob, { year: 'numeric', month: 'long', day: 'numeric' }) : ''],
      ['小时费率', c.rateCents ? formatMoney(c.rateCents) : ''],
      ...customFieldPairs('contact', c.custom),
      ['创建日期', c.createdAt ? formatDate(toISODate(new Date(c.createdAt))) : ''],
    ]);
    const hasInfo = emails.length || phones.length || addrs.length || c.website || c.dob;
    const people =
      c.type === 'company'
        ? store
            .all('contacts')
            .filter((p) => p.companyId === c.id)
            .sort((a, b) => contactName(a).localeCompare(contactName(b)))
        : [];
    const ms = contactMatters(c.id)
      .sort((a, b) => (a.matter.status === 'closed') - (b.matter.status === 'closed') || (b.matter.number || 0) - (a.matter.number || 0))
      .slice(0, 6);

    return h(
      'div.split',
      h(
        'div.stack',
        card({
          title: '联系信息',
          actions: h('a.btn.sm.ghost', { href: `#/contacts/${c.id}/edit` }, icon('pencil', 14), '编辑'),
          body: hasInfo ? info : h('div.stack-sm', h('p.subtle', '尚未填写邮箱、电话或联系地址。'), h('div', h('a.btn.sm', { href: `#/contacts/${c.id}/edit` }, icon('plus', 14), '补充资料'))),
        }),
        c.notes ? card({ title: '简介备注', body: h('p.pre', c.notes) }) : null,
        c.type === 'company'
          ? card({
              title: '关联人员',
              count: people.length || null,
              flush: true,
              actions: h('a.btn.sm.ghost', { href: `#/contacts/new?type=person&company=${encodeURIComponent(c.id)}` }, icon('plus', 14), '添加人员'),
              body: people.length
                ? h(
                    'ul.list',
                    people.map((p) =>
                      h(
                        'li',
                        h(
                          'a.list-item',
                          { href: `#/contacts/${p.id}` },
                          contactAvatar(p, 'sm'),
                          h('span.grow', h('span.title', contactName(p)), p.jobTitle ? h('span.sub', p.jobTitle) : null),
                          icon('chevron-right', 16),
                        ),
                      ),
                    ),
                  )
                : h('p.subtle.card-pad', '暂无关联人员。在个人联系人资料中设置所属企业即可建立关联。'),
            })
          : null,
      ),
      h(
        'div.stack',
        card({
          title: '财务概览',
          body: h(
            'div.mini-stats',
            stat({ label: '未结应收', value: formatMoney(money.outstanding), tone: money.outstanding ? 'warning' : null, onClick: money.outstanding ? () => go('bills') : null }),
            stat({ label: '托管余额', value: formatMoney(money.trust) }),
            stat({ label: '未开票工时费用', value: formatMoney(money.wip) }),
            stat({ label: `${app.today().slice(0, 4)} 年已付`, value: formatMoney(money.paidYear) }),
          ),
        }),
        card({
          title: '相关案件',
          count: contactMatters(c.id).length || null,
          flush: true,
          actions: h('a.btn.sm.ghost', { href: `#/matters/new?client=${c.id}` }, icon('plus', 14), '新建'),
          body: ms.length
            ? h(
                'ul.list',
                ms.map(({ matter: m, relationships }) =>
                  h(
                    'li',
                    h('a.list-item', { href: `#/matters/${m.id}` }, h('span.grow', h('span.title.truncate', matterLabel(m)), h('span.sub', relationships.join('、'))), matterStatusPill(m.status)),
                  ),
                ),
                contactMatters(c.id).length > ms.length ? h('li', h('button.list-item.list-btn.contact-more-link', { type: 'button', onClick: () => go('matters') }, '查看全部案件')) : null,
              )
            : h('p.subtle.card-pad', '尚未关联任何案件。'),
        }),
      ),
    );
  }

  function go(t) {
    tab = t;
    setQuery({ tab: t });
    drawHeader();
    drawBody();
  }

  function mattersTab(c) {
    const s = app.settings();
    const rows = contactMatters(c.id).map(({ matter, relationships }) => ({ id: matter.id, matter, rel: relationships.join('、') }));
    return h(
      'section.card.list-card',
      { 'aria-label': '案件' },
      dataTable({
        caption: `${contactName(c)} 的相关案件`,
        rows,
        sort: { id: 'matter', dir: 'desc' },
        onSort: () => {},
        rowHref: (r) => `#/matters/${r.id}`,
        maxHeight: '70vh',
        columns: [
          { id: 'matter', label: '案件', render: (r) => h('span.matter-cell', h('span.matter-num', r.matter.displayNumber), h('span.truncate', r.matter.description)), sort: (r) => r.matter.number },
          { id: 'rel', label: '关系角色', render: (r) => r.rel, sort: (r) => r.rel },
          { id: 'status', label: '状态', render: (r) => matterStatusPill(r.matter.status), sort: (r) => r.matter.status },
          { id: 'resp', label: '主办律师', render: (r) => userChip(r.matter.responsibleId), sort: (r) => lookup.userName(r.matter.responsibleId) },
          { id: 'area', label: '业务领域', render: (r) => practiceAreaName(s, r.matter.practiceAreaId), sort: (r) => practiceAreaName(s, r.matter.practiceAreaId) },
          { id: 'open', label: '立案日期', render: (r) => formatDate(r.matter.openDate), sort: (r) => r.matter.openDate },
        ],
        mobile: (r) => h('a.list-item', { href: `#/matters/${r.id}` }, h('span.grow', h('span.title.truncate', matterLabel(r.matter)), h('span.sub', r.rel)), matterStatusPill(r.matter.status)),
        empty: emptyState({
          compact: true,
          icon: 'briefcase',
          title: '暂无案件',
          text: '该联系人目前不是任何案件的委托客户或关联方。',
          actions: [h('a.btn.primary', { href: `#/matters/new?client=${c.id}` }, icon('plus', 16), '新建案件')],
          headingLevel: 3,
        }),
      }).node,
    );
  }

  function billsTab(c) {
    const today = app.today();
    const payFor = (b) => where(store, 'payments', 'billId', b.id);
    const rows = where(store, 'bills', 'clientId', c.id);
    let outstanding = 0;
    for (const b of rows) outstanding += billBalance(b, payFor(b));
    return h(
      'section.card.list-card',
      { 'aria-label': '账单' },
      dataTable({
        caption: `${contactName(c)} 的账单`,
        rows,
        sort: { id: 'issued', dir: 'desc' },
        onSort: () => {},
        rowHref: (b) => `#/bills/${b.id}`,
        maxHeight: '70vh',
        columns: [
          { id: 'number', label: '账单', width: '90px', render: (b) => `#${b.number}`, sort: (b) => b.number },
          { id: 'matter', label: '案件', render: (b) => lookup.matter(b.matterId)?.displayNumber || '', sort: (b) => lookup.matter(b.matterId)?.displayNumber || '' },
          { id: 'issued', label: '签发日期', render: (b) => formatDate(b.issueDate), sort: (b) => b.issueDate },
          { id: 'due', label: '到期日期', render: (b) => formatDate(b.dueDate), sort: (b) => b.dueDate },
          { id: 'status', label: '状态', render: (b) => billStatusPill(billStatus(b, payFor(b), today)), sort: (b) => billStatus(b, payFor(b), today) },
          { id: 'total', label: '总额', align: 'r', render: (b) => moneyCell(billTotals(b).total), sort: (b) => billTotals(b).total },
          { id: 'balance', label: '待付余额', align: 'r', render: (b) => moneyCell(billBalance(b, payFor(b)), { muted: true }), sort: (b) => billBalance(b, payFor(b)) },
        ],
        mobile: (b) =>
          h(
            'a.list-item',
            { href: `#/bills/${b.id}` },
            h('span.grow', h('span.title', `账单 #${b.number}`), h('span.sub', `${formatDate(b.issueDate)} · ${formatMoney(billTotals(b).total)}`)),
            billStatusPill(billStatus(b, payFor(b), today)),
          ),
        empty: emptyState({ compact: true, icon: 'receipt-text', title: '暂无账单', text: '该联系人作为委托客户名下案件的账单将显示在此处。', headingLevel: 3 }),
        footer: (list) =>
          list.length ? [h('span', h('strong', String(list.length)), ' 笔账单'), h('span', '待付合计 ', h('strong', formatMoney(outstanding)))] : null,
      }).node,
    );
  }

  function commsTab(c) {
    const rows = where(store, 'communications', 'contactId', c.id);
    return h(
      'div.stack',
      h(
        'div.row',
        h('div.spacer'),
        h(
          'button.btn',
          {
            type: 'button',
            onClick: async (e) => {
              const anchor = e.currentTarget;
              const { LOG_KINDS, openLogDialog } = await import('./dialogs.js');
              openMenu(
                anchor,
                LOG_KINDS.filter((k) => k.id !== 'message').map((k) => ({ label: k.label, icon: k.icon, run: () => openLogDialog({ kind: k.id, contactId: c.id, matterId: singleMatter(c) }) })),
                { align: 'end', label: '记录沟通' },
              );
            },
          },
          icon('plus', 16),
          '记录沟通',
        ),
      ),
      h(
        'section.card.list-card',
        { 'aria-label': '沟通记录' },
        dataTable({
          caption: `与 ${contactName(c)} 的沟通记录`,
          rows,
          sort: { id: 'date', dir: 'desc' },
          onSort: () => {},
          maxHeight: '70vh',
          columns: commColumns({ party: false }),
          mobile: commMobile,
          empty: emptyState({ compact: true, icon: 'messages', title: '暂无沟通记录', text: '记录电话、邮件和会面详情，完整留存每次沟通档案。', headingLevel: 3 }),
        }).node,
      ),
    );
  }

  function notesTab(c) {
    const list = [...where(store, 'notes', 'contactId', c.id)].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
    return h(
      'div.stack',
      h('div.row', h('div.spacer'), h('button.btn', { type: 'button', onClick: () => newNote(c) }, icon('plus', 16), '新建备忘录')),
      list.length
        ? h(
            'ul.note-list',
            list.map((n) =>
              h(
                'li.card.note-card',
                h(
                  'div.note-head',
                  h('h3.grow', h('button.link-btn.note-title', { type: 'button', onClick: () => import('./dialogs.js').then((m) => m.openNoteDialog({ note: n })) }, n.subject || '无标题备忘录')),
                  h('span.subtle.small', formatDate(n.date)),
                ),
                n.body ? h('p.pre.note-body', n.body) : null,
                n.authorId ? h('div.note-foot', userChip(n.authorId)) : null,
              ),
            ),
          )
        : card({
            body: emptyState({
              compact: true,
              icon: 'sticky-note',
              title: '暂无备忘录',
              text: '记录该联系人的背景信息、沟通偏好与重要事项。',
              actions: [h('button.btn.primary', { type: 'button', onClick: () => newNote(c) }, icon('plus', 16), '新建备忘录')],
              headingLevel: 3,
            }),
          }),
    );
  }

  function drawBody() {
    const c = contact();
    if (!c) return;
    const fn = { overview, matters: mattersTab, bills: billsTab, communications: commsTab, notes: notesTab }[tab] || overview;
    body.setAttribute('aria-label', (TABS.find((t) => t.id === tab) || TABS[0]).label);
    body.replaceChildren(fn(c));
  }

  drawHeader();
  drawBody();
  ctx.watch(['contacts', 'matters', 'bills', 'payments', 'transactions', 'activities', 'communications', 'notes', 'users'], () => {
    drawHeader();
    drawBody();
  });

  const c = contact();
  return { title: c ? contactName(c) : '联系人', node: h('div.page.contact-page', headerWrap, body) };
}
