/** Rental owner page: properties owned, year-to-date statement, owner money, notes and files. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, emptyState, moreButton } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { navigate } from '../../ui/router.js';
import { displayName, secondaryName, telHref, formatAddress, primaryEmail } from '../../core/format.js';
import { kindLabel, txTotal } from '../../core/ledger.js';
import { propertyTypeLabel } from '../../core/settings.js';
import { money, date, kvList, notesCard, sectionEmpty, deleteWithUndo, personAvatar } from '../common.js';
import { attachmentsCard } from '../attachments.js';
import { ownerSummary, propertyFigures, tx } from '../properties/shared.js';
import { ownedProperties } from './owners.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let title = '业主';

  const body = ctx.live(draw, ['owners', 'properties', 'units', 'leases', 'transactions', 'accounts']);

  function draw() {
    const o = store.get('owners', id);
    if (!o) return emptyState({ icon: 'briefcase', title: '未找到该业主', text: '该业主可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/owners' }, '返回业主列表')] });
    title = displayName(o);
    const props = ownedProperties(o.id);
    const header = pageHeader({
      title: h('span.row.rn-title', personAvatar({ firstName: displayName(o) }, { size: 'lg' }), displayName(o)),
      crumbs: [{ label: '业主', href: '#/owners' }],
      subtitle: secondaryName(o) || (o.kind === 'company' ? '公司' : '个人'),
      actions: [
        moreButton((btn) => moreMenu(btn, o, props)),
        h('a.btn.hide-mobile', { href: `#/owners/${o.id}/edit` }, icon('pencil', 16), '编辑'),
        primaryEmail(o) ? h('button.btn', { type: 'button', onClick: () => import('../compose.js').then((m) => m.composeEmail({ to: [{ name: displayName(o), email: primaryEmail(o) }], subject: '', body: '', related: {} })) }, icon('mail', 16), '发送邮件') : null,
        h('button.btn.primary', { type: 'button', disabled: !props.length || null, onClick: () => tx().then((m) => m.ownerTransactionDialog({ kind: 'distribution', ownerId: o.id, propertyId: props[0]?.property.id })) }, icon('wallet', 16), '业主分红'),
      ],
    });
    return [header, h('div.detail', h('div.detail-main', statementCard(o, props), propertiesCard(o, props), moneyCard(o), attachmentsCard('owners', o, { folder: `files/owners/${o.id}` })), h('div.detail-aside', contactCard(o), agreementCard(o), notesCard('owners', o)))];
  }

  function statementCard(o, props) {
    const today = app.today();
    const from = `${today.slice(0, 4)}-01-01`;
    const s = ownerSummary(o.id, from, today);
    const fee = Number(o.managementFee) || 0;
    const feeEstimate = Math.round((s.totals.income * fee) / 100);
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '本年至今'), h('span.subtle', `${date(from)} 至 ${date(today)}`)),
      props.length
        ? [
            h(
              'div.card-body',
              h(
                'div.rn-figures',
                figure('收入', money(s.totals.income)),
                figure('支出', money(s.totals.expenses)),
                figure('净收入', money(s.totals.net), s.totals.net < 0 ? 'owed' : ''),
                figure('业主分红', money(s.totals.distributions)),
                figure('业主注资', money(s.totals.contributions)),
              ),
            ),
            h(
              'div.card-body.flush',
              h(
                'div.table-wrap',
                h(
                  'table.table',
                  h('caption.sr-only', '按房产统计本年至今收支'),
                  h('thead', h('tr', h('th', { scope: 'col' }, '房产'), h('th.r', { scope: 'col' }, '持股比例'), h('th.r', { scope: 'col' }, '收入'), h('th.r', { scope: 'col' }, '支出'), h('th.r', { scope: 'col' }, '净额'))),
                  h(
                    'tbody',
                    s.rows.map((r) =>
                      h('tr', h('td', h('a', { href: `#/properties/${r.property.id}?tab=financials&period=ytd` }, r.property.name)), h('td.r', h('span.num', `${r.pct}%`)), h('td.r', h('span.num', money(r.income))), h('td.r', h('span.num', money(r.expenses))), h('td.r', h(`span.num${r.net < 0 ? '.owed' : ''}`, money(r.net)))),
                    ),
                  ),
                ),
              ),
            ),
            h(
              'div.rn-card-foot.subtle',
              fee ? `按收入 ${fee}% 计提的管理费本期约为 ${money(feeEstimate)}。` : '',
              h('a', { href: `#/reports/owner-statement?owner=${o.id}&preset=this-year` }, '查看业主对账单报表'),
            ),
          ]
        : sectionEmpty('该业主尚未关联任何房产。请在房产详情页添加该业主以查看对账单。'),
    );
  }

  function figure(label, value, cls = '') {
    return h('div.rn-figure', h('div.section-title', label), h(`div.num.rn-big${cls ? '.' + cls : ''}`, value));
  }

  function propertiesCard(o, props) {
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '名下房产', props.length ? h('span.count', ` ${props.length}`) : null)),
      props.length
        ? h(
            'ul.list',
            props.map(({ property: p, pct }) => {
              const f = propertyFigures(p.id);
              return h(
                'li',
                h(
                  'a.list-item',
                  { href: `#/properties/${p.id}` },
                  h('div.grow', h('div.title', p.name), h('div.meta', `${propertyTypeLabel(p.type)} · 已租 ${f.occupied}/${f.units} 户 · ${money(f.rent)}/月`)),
                  h('span.num', `${pct}%`),
                ),
              );
            }),
          )
        : sectionEmpty('暂无房产。', h('a.btn.sm', { href: '#/properties' }, '前往房产列表')),
    );
  }

  function moneyCard(o) {
    const list = store
      .all('transactions')
      .filter((t) => !t.voided && t.ownerId === o.id)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 10);
    return h(
      'section.card',
      h(
        'div.card-head',
        h('h2.grow', '注资与分红记录'),
        h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.ownerTransactionDialog({ kind: 'contribution', ownerId: o.id, propertyId: ownedProperties(o.id)[0]?.property.id })) }, '记录注资'),
        h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.ownerTransactionDialog({ kind: 'distribution', ownerId: o.id, propertyId: ownedProperties(o.id)[0]?.property.id })) }, '记录分红'),
      ),
      list.length
        ? h(
            'ul.list',
            list.map((t) =>
              h(
                'li',
                h(
                  'a.list-item',
                  { href: `#/transactions/${t.id}` },
                  h('span.rn-date', date(t.date, { month: 'short', day: 'numeric', year: 'numeric' })),
                  h('div.grow', h('div.title', kindLabel(t.kind)), h('div.meta', [lookup.property(t.propertyId)?.name, t.memo].filter(Boolean).join(' · '))),
                  h(`span.num${t.kind === 'distribution' ? '.credit' : ''}`, `${t.kind === 'distribution' ? '-' : ''}${money(txTotal(t))}`),
                ),
              ),
            ),
          )
        : sectionEmpty('暂无业主资金往来记录。'),
    );
  }

  function contactCard(o) {
    const emails = o.emails || [];
    const phones = o.phones || [];
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '联系方式')),
      h(
        'div.card-body',
        kvList([
          ['电子邮箱', emails.length ? h('div.stack.sm', emails.map((e) => h('a', { href: `mailto:${e}` }, e))) : h('span.subtle', '无')],
          ['电话', phones.length ? h('div.stack.sm', phones.map((p) => h('a', { href: telHref(p) }, p))) : h('span.subtle', '无')],
          ['地址', formatAddress(o.address) || ''],
        ]),
      ),
    );
  }

  function agreementCard(o) {
    const today = app.today();
    const ended = o.agreementEnd && o.agreementEnd < today;
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '委托管理协议'), h('a.btn.sm.ghost', { href: `#/owners/${o.id}/edit` }, '编辑')),
      h(
        'div.card-body',
        kvList([
          ['管理费', o.managementFee ? `收入的 ${o.managementFee}%` : h('span.subtle', '未设置')],
          ['开始日期', o.agreementStart ? date(o.agreementStart) : h('span.subtle', '未设置')],
          ['结束日期', o.agreementEnd ? h('span', date(o.agreementEnd), ended ? h('span.subtle', '（已到期）') : null) : h('span.subtle', '无结束日期')],
        ]),
      ),
    );
  }

  function moreMenu(btn, o, props) {
    // Their money in and out stays in the books, so the owner must too.
    const hasMoney = store.all('transactions').some((t) => !t.voided && (t.ownerId === o.id || t.lines.some((l) => l.ownerId === o.id)));
    openMenu(btn, [
      { label: '编辑业主', icon: 'pencil', href: `#/owners/${o.id}/edit` },
      { label: '记录业主注资', icon: 'hand-coins', disabled: !props.length, run: () => tx().then((m) => m.ownerTransactionDialog({ kind: 'contribution', ownerId: o.id, propertyId: props[0]?.property.id })) },
      { label: '新建任务', icon: 'list-checks', href: `#/tasks/new?ownerId=${o.id}` },
      { separator: true },
      {
        label: '删除业主',
        icon: 'trash',
        danger: true,
        disabled: props.length > 0 || hasMoney,
        description: props.length ? '请先在名下房产中移除该业主' : hasMoney ? '账簿中存在该业主的注资或分红记录' : null,
        run: () => deleteWithUndo('owners', o, { title: `删除业主 ${displayName(o)}？`, label: '已删除业主', after: () => navigate('/owners') }),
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
