/** One lease: terms, money, ledger, tenants, notes and files. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, card, emptyState, statusPill, moreButton, field, textInput, textarea, select, moneyInput, segmented } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { openDialog, confirmDialog, formDialog } from '../../ui/dialog.js';
import { toast } from '../../ui/toast.js';
import { navigate } from '../../ui/router.js';
import { ACC, chargeableAccounts } from '../../core/accounts.js';
import { kindLabel } from '../../core/ledger.js';
import { leaseStatus, daysLeft, effectiveEnd, monthlyRent, renewalStatus, newRecurring, tenantName } from '../../core/leases.js';
import { leaseTypeLabel } from '../../core/settings.js';
import { addDays, addMonths } from '../../core/dates.js';
import { primaryEmail, primaryPhone, telHref, formatAddress } from '../../core/format.js';
import { attachmentsCard } from '../attachments.js';
import { money, moneyCell, balanceCell, date, kvList, detailTabs, notesCard, tenantPicker, accountSelect, exportCSV, csvMoney, personAvatar, sectionEmpty } from '../common.js';
import { ledgerRows, accountSummary } from '../transactions/logic.js';
import { termText } from './list.js';

const tx = () => import('../transactions/dialogs.js');
const accName = (id) => lookup.account(id)?.name || '未知科目';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  const prefs = { ledgerView: 'date', newestFirst: false, showVoided: false };
  // The selected tab survives redraws (ctx.query only reflects the first load).
  let tabsNode = null;

  const body = ctx.live(() => {
    const lease = store.get('leases', id);
    if (!lease) {
      return h('div.page', emptyState({ icon: 'file-signature', title: '未找到该租约', headingLevel: 1, text: '该租约可能已被删除。', actions: [h('a.btn.primary', { href: '#/leases' }, '返回租金台账')] }));
    }
    const today = app.today();
    const status = leaseStatus(lease, today);
    const info = app.ledger().lease(lease.id);
    const label = lookup.leaseLabel(lease);

    const actions = [
      moreButton((btn) => openMenu(btn, menuItems(lease, info, status))),
      h('button.btn', { type: 'button', onClick: () => tx().then((m) => m.chargeDialog({ leaseId: lease.id })) }, icon('receipt-text', 16), h('span.hide-mobile', '记账收费')),
      lease.draft
        ? h('a.btn.primary', { href: `#/leases/${lease.id}/edit` }, icon('check', 16), '完善并激活')
        : h('button.btn.primary', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog({ leaseId: lease.id })) }, icon('hand-coins', 16), '记录收款'),
    ];

    const header = pageHeader({
      title: label,
      crumbs: [{ label: '租金台账', href: '#/leases' }, { label: lease.number ? `租约 #${lease.number}` : '租约' }],
      subtitle: h('span.ls-subtitle', statusPill(status), lease.evictionPending ? statusPill('eviction') : null, h('span', lookup.tenantNames(lease) || '无租户'), h('span.subtle', `${leaseTypeLabel(lease.type)}，${termText(lease)}`)),
      actions,
    });

    const left = daysLeft(lease, today);
    const glance = h(
      'section.ls-glance',
      { 'aria-label': '租约概览' },
      glanceItem(info.balance < 0 ? '预存余额' : '欠款余额', h(`span${info.balance > 0 ? '.owed' : info.balance < 0 ? '.credit' : ''}`, money(Math.abs(info.balance)))),
      glanceItem('月租金', money(monthlyRent(lease, today))),
      glanceItem('代管押金', money(info.deposits)),
      glanceItem('最近付款', info.lastPayment ? `${date(info.lastPayment.date, { month: 'short', day: 'numeric' })} 付款 ${money(info.lastPayment.lines.find((l) => l.amount > 0)?.amount || 0)}` : '暂无'),
      glanceItem(lease.moveOut?.date ? '搬离日期' : '租期结束', lease.moveOut?.date ? date(lease.moveOut.date) : left !== null ? `${date(lease.end)}（剩 ${left} 天）` : lease.type === 'at-will' ? '按月续租' : lease.end ? date(lease.end) : '不定期'),
    );

    const tabCtx = { ...ctx, query: { ...ctx.query, tab: tabsNode ? tabsNode.selected() : ctx.query.tab } };
    tabsNode = detailTabs(tabCtx, [
      { id: 'summary', label: '概览' },
      { id: 'ledger', label: '租户台账' },
      { id: 'tenants', label: '租户', count: (lease.tenantIds || []).length },
      { id: 'notes', label: '备注', count: Array.isArray(lease.notes) ? lease.notes.length : undefined },
      { id: 'files', label: '文件', count: (lease.attachments || []).length || undefined },
    ], (tab) => {
      const current = store.get('leases', id) || lease;
      if (tab === 'ledger') return ledgerTab(current);
      if (tab === 'tenants') return tenantsTab(current);
      if (tab === 'notes') return h('div.ls-tab-narrow', notesCard('leases', current));
      if (tab === 'files') return h('div.ls-tab-narrow', attachmentsCard('leases', current, { folder: 'leases' }));
      return summaryTab(current, info, status);
    }, { label: '租约模块' });

    return h('div.page', header, lease.draft ? h('div.notice.accent', icon('info', 16), h('span', '此租约当前为草稿，完善并激活后才会开始计费。')) : null, glance, tabsNode.node);
  }, ['leases', 'transactions', 'tenants', 'units', 'properties', 'accounts', 'settings']);

  // ---- Summary ----------------------------------------------------------------

  function summaryTab(lease, info, status) {
    const unit = lookup.unit(lease.unitId);
    const property = lookup.property(lease.propertyId);
    const terms = card({
      title: '租约条款',
      actions: h('a.btn.ghost.sm', { href: `#/leases/${lease.id}/edit` }, icon('pencil', 14), '编辑'),
      body: kvList([
        ['所属房产', property ? h('a', { href: `#/properties/${property.id}` }, property.name) : null],
        ['房源单元', unit && !property?.singleUnit ? h('a', { href: `#/units/${unit.id}` }, unit.name) : null],
        ['租约编号', lease.number ? String(lease.number) : null],
        ['租约类型', leaseTypeLabel(lease.type)],
        ['起租日期', date(lease.start)],
        ['结束日期', lease.type === 'at-will' ? '按月续租' : lease.end ? date(lease.end) : null],
        ['签约日期', lease.signedOn ? date(lease.signedOn) : null],
        ['履约押金', lease.deposit ? money(lease.deposit) : null],
        ['搬离日期', lease.moveOut?.date ? `${date(lease.moveOut.date)}${lease.moveOut.reason ? `，${lease.moveOut.reason}` : ''}` : null],
        ['退租通知日', lease.moveOut?.noticeDate ? date(lease.moveOut.noticeDate) : null],
        ['退租联系地址', lease.moveOut?.forwardingAddress || null],
      ]),
    });

    const recurring = lease.recurring || [];
    const recurringCard = card({
      title: '周期性收费项',
      count: recurring.length,
      actions: lease.draft || status === 'past' ? null : h('button.btn.ghost.sm', { type: 'button', onClick: () => recurringDialog(lease) }, icon('plus', 14), '添加'),
      flush: true,
      body: recurring.length
        ? h(
            'ul.ls-recurring',
            recurring.map((r) => {
              const ended = r.end && r.end < app.today();
              return h(
                'li',
                h(
                  'div.grow',
                  h('div.ls-rec-title', r.memo || accName(r.accountId), ended ? h('span.pill.plain', '已停止') : null),
                  h('div.subtle', `${accName(r.accountId)}，每月 ${r.day || 1} 日到期${r.start ? `，自 ${date(r.start)} 起` : ''}${r.end ? ` 至 ${date(r.end)}` : ''}`),
                  r.postedThrough ? h('div.subtle.ls-small', `已出账至 ${date(r.postedThrough)}`) : null,
                ),
                h('strong.num', money(r.amount)),
                lease.draft
                  ? null
                  : moreButton(
                      (btn) =>
                        openMenu(btn, [
                          { label: '编辑', icon: 'pencil', run: () => recurringDialog(lease, r) },
                          !ended ? { label: '停止计费', icon: 'ban', run: () => stopRecurring(lease, r) } : null,
                          !r.postedThrough ? { label: '移除', icon: 'trash', danger: true, run: () => removeRecurring(lease, r) } : null,
                        ]),
                      `${r.memo || accName(r.accountId)} 操作`,
                    ),
              );
            }),
          )
        : sectionEmpty('暂无周期性收费项。'),
    });

    const moneyCard = card({
      title: '账务概览',
      body: h(
        'div.stack',
        kvList([
          [info.balance < 0 ? '预存余额' : '欠款余额', balanceCell(info.balance)],
          ['预收租金余额', info.prepaid ? money(info.prepaid) : null],
          ['代管押金', money(info.deposits)],
          ['累计应收', money(info.charged)],
          ['累计实收', money(info.paid)],
        ]),
        h(
          'div.ls-quick',
          h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog({ leaseId: lease.id })) }, '记录收款'),
          h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.creditDialog({ leaseId: lease.id })) }, '费用减免'),
          info.deposits ? h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.applyDepositDialog({ leaseId: lease.id })) }, '押金抵扣') : null,
          info.prepaid || info.deposits ? h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.refundDialog({ leaseId: lease.id })) }, '退款') : null,
        ),
      ),
    });

    const tenants = lookup.tenants(lease.tenantIds);
    const tenantsCard = card({
      title: '租户',
      count: tenants.length,
      flush: true,
      body: tenants.length
        ? h(
            'ul.ls-people',
            tenants.map((t) =>
              h(
                'li',
                personAvatar(t),
                h('div.grow', { style: { minWidth: '0' } }, h('a.ls-person-name', { href: `#/tenants/${t.id}` }, tenantName(t)), primaryPhone(t) ? h('a.subtle.ls-contact', { href: telHref(primaryPhone(t)) }, primaryPhone(t)) : null, primaryEmail(t) ? h('a.subtle.ls-contact', { href: `mailto:${primaryEmail(t)}` }, primaryEmail(t)) : null),
              ),
            ),
          )
        : sectionEmpty('该租约暂未关联租户。', h('button.btn.sm', { type: 'button', onClick: () => goTab('tenants') }, '添加租户')),
    });

    const settings = app.settings();
    const policy = lease.lateFee?.enabled === false ? null : { ...settings.lateFee, ...(lease.lateFee || {}) };
    const customFee = lease.lateFee && Object.keys(lease.lateFee).some((k) => k !== 'enabled');
    const lateCard = card({
      title: '滞纳金规则',
      actions: h('button.btn.ghost.sm', { type: 'button', onClick: () => lateFeeDialog(lease) }, icon('pencil', 14), '修改'),
      body: policy?.enabled
        ? h('p.ls-policy', `逾期 ${policy.graceDays} 天后未缴清，按${policy.kind === 'percent' ? `租金的 ${policy.percent}%` : money(policy.amount)} 加收滞纳金。`, h('span.subtle', customFee ? '（本租约单独设置）' : '（沿用公司规则）'))
        : h('p.subtle', '本租约不收取滞纳金。'),
    });

    return h('div.detail', h('div.detail-main', terms, recurringCard, renewalCard(lease, status), lateCard), h('div.detail-aside', moneyCard, tenantsCard));
  }

  function renewalCard(lease, status) {
    if (lease.draft || status === 'past' || lease.type === 'at-will' || !lease.end || lease.moveOut?.date) return null;
    const renewal = lease.renewal || {};
    const st = renewalStatus(lease);
    const renewedBy = store.all('leases').find((l) => l.renewsLeaseId === lease.id);
    const left = daysLeft(lease, app.today());
    let content;
    if (renewedBy) {
      content = h('div.stack', h('p', '该租约已完成续签。'), h('a.btn.sm', { href: `#/leases/${renewedBy.id}` }, '打开续签租约'));
    } else if (st === 'offered') {
      content = h(
        'div.stack',
        kvList([
          ['邀约月租金', renewal.offerRent ? money(renewal.offerRent) : null],
          ['新租期截止日', renewal.offerEnd ? date(renewal.offerEnd) : null],
          ['发送日期', renewal.offeredOn ? date(renewal.offeredOn) : null],
          ['备注', renewal.notes || null],
        ]),
        h(
          'div.ls-quick',
          h('a.btn.sm.primary', { href: `#/leases/new?renews=${lease.id}` }, '租户已接受'),
          h('button.btn.sm', { type: 'button', onClick: () => declineRenewal(lease) }, '租户将搬离'),
          h('button.btn.sm.ghost', { type: 'button', onClick: () => offerDialog(lease) }, '修改邀约'),
        ),
      );
    } else if (st === 'declined') {
      content = h('div.stack', h('p', '租户不打算续签。', renewal.notes ? h('span.subtle', ` ${renewal.notes}`) : null), h('div.ls-quick', h('button.btn.sm.primary', { type: 'button', onClick: () => moveOutDialog(lease) }, '记录退房'), h('button.btn.sm', { type: 'button', onClick: () => offerDialog(lease) }, '改发续租邀约')));
    } else {
      content = h(
        'div.stack',
        h('p', left !== null ? `距离租期结束还有 ${left} 天。` : '固定租期已结束。', lease.type === 'fixed-rollover' ? '到期后将自动转为按月续租。' : '到期后租约将终止。'),
        h('div.ls-quick', h('button.btn.sm.primary', { type: 'button', onClick: () => offerDialog(lease) }, icon('send', 14), '发送续租邀约'), h('a.btn.sm', { href: `#/leases/new?renews=${lease.id}` }, '立即续签'), h('button.btn.sm.ghost', { type: 'button', onClick: () => declineRenewal(lease) }, '不再续签')),
      );
    }
    return card({ title: '租约续签', actions: renewedBy ? null : statusPill(st), body: content });
  }

  // ---- Ledger ---------------------------------------------------------------------

  function ledgerTab(lease) {
    const all = store.all('transactions');
    const rows = ledgerRows(all, lease.id).filter((r) => prefs.showVoided || !r.tx.voided);
    const view = segmented({
      label: '台账视图',
      value: prefs.ledgerView,
      items: [
        { value: 'date', label: '按日期' },
        { value: 'account', label: '按科目' },
      ],
      onChange: (v) => ((prefs.ledgerView = v), redrawTab()),
    });
    const tools = h(
      'div.ls-ledger-tools',
      view,
      h('div.grow'),
      prefs.ledgerView === 'date'
        ? [
            h('label.check', h('input', { type: 'checkbox', checked: prefs.newestFirst, onChange: (e) => ((prefs.newestFirst = e.target.checked), redrawTab()) }), '最新优先'),
            h('label.check', h('input', { type: 'checkbox', checked: prefs.showVoided, onChange: (e) => ((prefs.showVoided = e.target.checked), redrawTab()) }), '显示已作废'),
          ]
        : null,
      moreButton((btn) =>
        openMenu(btn, [
          { label: '导出为 CSV', icon: 'file-down', run: () => exportLedger(lease, rows) },
          { label: '打印对账单', icon: 'printer', run: () => printStatement(lease) },
        ]),
      ),
    );
    if (prefs.ledgerView === 'account') {
      const sum = accountSummary(all, lease.id).sort((a, b) => b.balance - a.balance);
      const info = app.ledger().lease(lease.id);
      return h(
        'section.card.list-card',
        { 'aria-label': '按科目汇总余额' },
        h('div.toolbar', tools),
        sum.length
          ? h(
              'div.table-wrap',
              h(
                'table.table',
                h('caption.sr-only', '按科目汇总余额'),
                h('thead', h('tr', h('th', { scope: 'col' }, '科目'), h('th.r', { scope: 'col' }, '应收'), h('th.r', { scope: 'col' }, '已收/减免'), h('th.r', { scope: 'col' }, '余额'))),
                h(
                  'tbody',
                  sum.map((r) => h('tr', h('td', accName(r.accountId)), h('td.r', moneyCell(r.charged)), h('td.r', moneyCell(r.paid)), h('td.r', balanceCell(r.balance)))),
                  info.prepaid ? h('tr', h('td', '预收租金余额'), h('td.r'), h('td.r', moneyCell(info.prepaid)), h('td.r', balanceCell(-info.prepaid))) : null,
                ),
                h('tfoot', h('tr', h('th', { scope: 'row' }, '合计'), h('td.r'), h('td.r'), h('td.r', balanceCell(info.balance)))),
              ),
            )
          : sectionEmpty('暂无应收费用记录。'),
      );
    }
    const shown = prefs.newestFirst ? [...rows].reverse() : rows;
    return h(
      'section.card.list-card',
      { 'aria-label': '租户台账' },
      h('div.toolbar', tools),
      rows.length
        ? h(
            'div.table-wrap',
            { tabindex: '0', role: 'region', 'aria-label': '租户台账' },
            h(
              'table.table.ls-ledger',
              h('caption.sr-only', '租户台账'),
              h('thead', h('tr', h('th', { scope: 'col' }, '日期'), h('th', { scope: 'col' }, '交易类型'), h('th.hide-mobile', { scope: 'col' }, '科目'), h('th.r', { scope: 'col' }, '应收'), h('th.r', { scope: 'col' }, '收款/减免'), h('th.r', { scope: 'col' }, '余额'), h('th', h('span.sr-only', '操作')))),
              h('tbody', shown.map((r) => ledgerRow(r))),
            ),
          )
        : emptyState({ compact: true, icon: 'receipt-text', title: '暂无交易记录', text: lease.draft ? '租约激活后将开始生成应收记录。' : '本租约的应收费用与收款记录将显示在此处。', headingLevel: 3 }),
    );
  }

  function ledgerRow({ tx: t, charge, credit, balance }) {
    const accounts = [...new Set(t.lines.filter((l) => l.leaseId && l.accountId === ACC.ar).map((l) => accName(l.forAccountId)))];
    if (!accounts.length && t.lines.some((l) => l.accountId === ACC.prepaid)) accounts.push('预收款');
    const title = h('a', { href: `#/transactions/${t.id}` }, kindLabel(t.kind));
    return h(
      `tr${t.voided ? '.ls-void' : ''}`,
      h('td.nowrap', date(t.date)),
      h('td', h('div.ls-tx-title', title, t.voided ? h('span.pill.plain', '已作废') : null, t.auto ? h('span.ls-auto', { title: '自动出账' }, icon('repeat', 12)) : null), h('div.sub', [t.memo, t.ref ? `单号 ${t.ref}` : ''].filter(Boolean).join(' · '))),
      h('td.hide-mobile.sub', accounts.join('、')),
      h('td.r', charge ? h('span.num', money(charge)) : null),
      h('td.r', credit ? h('span.num', money(credit)) : null),
      h('td.r', balanceCell(balance)),
      h(
        'td.r',
        moreButton(
          (btn) =>
            openMenu(btn, [
              { label: '查看详情', icon: 'external', href: `#/transactions/${t.id}` },
              !t.voided ? { label: '编辑', icon: 'pencil', run: () => tx().then((m) => m.editTransaction(t.id)) } : null,
              t.kind === 'payment' ? { label: '打印收据', icon: 'printer', run: () => tx().then((m) => m.printReceipt(t.id)) } : null,
              t.kind === 'payment' ? { label: '邮件发送收据', icon: 'mail', run: () => tx().then((m) => m.emailReceipt(t.id)) } : null,
              { separator: true },
              { label: t.voided ? '恢复' : '作废', icon: t.voided ? 'undo' : 'ban', danger: !t.voided, run: () => tx().then((m) => m.voidTransaction(t.id)) },
            ]),
          `${date(t.date)} ${kindLabel(t.kind)} 操作`,
        ),
      ),
    );
  }

  function exportLedger(lease, rows) {
    exportCSV(`lease-ledger-${lease.number || lease.id}`, [
      { label: '日期', value: (r) => r.tx.date },
      { label: '类型', value: (r) => kindLabel(r.tx.kind) },
      { label: '摘要', value: (r) => r.tx.memo || '' },
      { label: '参考号', value: (r) => r.tx.ref || '' },
      { label: '已作废', value: (r) => (r.tx.voided ? '是' : '') },
      { label: '应收金额', value: (r) => (r.charge ? csvMoney(r.charge) : '') },
      { label: '收款及减免', value: (r) => (r.credit ? csvMoney(r.credit) : '') },
      { label: '余额', value: (r) => csvMoney(r.balance) },
    ], rows);
  }

  async function printStatement(lease) {
    const m = await tx();
    const s = app.settings();
    const rows = ledgerRows(store.all('transactions'), lease.id).filter((r) => !r.tx.voided);
    const bal = rows.length ? rows[rows.length - 1].balance : 0;
    const property = lookup.property(lease.propertyId);
    m.printNode(
      h(
        'article.receipt.ls-statement',
        h('header.receipt-head', h('div', h('div.receipt-company', s.company?.name || '物业房产管理'), s.company?.address ? h('div.receipt-small', { style: { whiteSpace: 'pre-line' } }, s.company.address) : null), h('div.receipt-title', h('div', '租户对账单'), h('div.receipt-small', `截至 ${date(app.today(), { month: 'long', day: 'numeric', year: 'numeric' })}`))),
        h('dl.receipt-meta', h('dt', '租户'), h('dd', lookup.tenantNames(lease) || ''), h('dt', '房产'), h('dd', lookup.leaseLabel(lease)), property?.address ? [h('dt', '地址'), h('dd', formatAddress(property.address))] : null),
        h(
          'table.receipt-lines',
          h('thead', h('tr', h('th', '日期'), h('th', '说明'), h('th.r', '应收'), h('th.r', '收款'), h('th.r', '余额'))),
          h('tbody', rows.map((r) => h('tr', h('td', date(r.tx.date)), h('td', [kindLabel(r.tx.kind), r.tx.memo].filter(Boolean).join('：')), h('td.r', r.charge ? money(r.charge) : ''), h('td.r', r.credit ? money(r.credit) : ''), h('td.r', money(r.balance))))),
        ),
        h('div.receipt-amount', h('span', bal < 0 ? '预存余额' : '待缴余额'), h('strong', money(Math.abs(bal)))),
        s.receipts?.footer ? h('footer.receipt-foot', s.receipts.footer) : null,
      ),
      `对账单 ${lookup.leaseLabel(lease)}`,
    );
  }

  // ---- Tenants ----------------------------------------------------------------------

  function tenantsTab(lease) {
    const tenants = lookup.tenants(lease.tenantIds);
    const picker = tenantPicker({
      exclude: lease.tenantIds || [],
      placeholder: '添加已有租户',
      onSelect: (t) => {
        store.patch('leases', lease.id, (l) => ((l.tenantIds = [...new Set([...(l.tenantIds || []), t.id])]), l));
        toast(`已将 ${tenantName(t)} 添加至租约`);
      },
      onCreate: (q) => navigate(`/tenants/new?leaseId=${lease.id}${q ? `&name=${encodeURIComponent(q)}` : ''}`),
    });
    return h(
      'div.stack',
      h('section.card', h('div.card-head', h('h2.grow', '添加租户')), h('div.card-body', picker)),
      tenants.length
        ? h(
            'div.ls-tenant-grid',
            tenants.map((t) =>
              h(
                'section.card.ls-tenant',
                h(
                  'div.card-body',
                  h('div.row', personAvatar(t, { size: 'lg' }), h('div.grow', { style: { minWidth: '0' } }, h('a.ls-person-name', { href: `#/tenants/${t.id}` }, tenantName(t)), t.company && t.firstName ? h('div.subtle', t.company) : null)),
                  kvList([
                    ['电话', (t.phones || []).length ? h('span.stack.sm', t.phones.map((p) => h('a', { href: telHref(p) }, p))) : null],
                    ['邮箱', (t.emails || []).length ? h('span.stack.sm', t.emails.map((e) => h('a', { href: `mailto:${e}` }, e))) : null],
                    ['紧急联系人', t.emergency?.name ? `${t.emergency.name}${t.emergency.relation ? `（${t.emergency.relation}）` : ''}${t.emergency.phone ? `，${t.emergency.phone}` : ''}` : null],
                  ]),
                  h(
                    'div.ls-quick',
                    h('a.btn.sm', { href: `#/tenants/${t.id}` }, '查看详情'),
                    (lease.tenantIds || []).length > 1
                      ? h(
                          'button.btn.sm.ghost',
                          {
                            type: 'button',
                            onClick: async () => {
                              const ok = await confirmDialog({ title: `从本租约中移除 ${tenantName(t)}？`, message: '租户档案本身将保留，仅从本租约中移除其姓名。', confirmLabel: '移除' });
                              if (ok) store.patch('leases', lease.id, (l) => ((l.tenantIds = l.tenantIds.filter((x) => x !== t.id)), l));
                            },
                          },
                          '从租约移除',
                        )
                      : null,
                  ),
                ),
              ),
            ),
          )
        : emptyState({ compact: true, icon: 'users', title: '本租约暂无租户', text: '添加居住于此并负责缴租的租户。', headingLevel: 3 }),
    );
  }

  // ---- Actions -----------------------------------------------------------------------

  function goTab(id) {
    navigate(`/leases/${ctx.params.id}${id === 'summary' ? '' : `?tab=${id}`}`, { replace: true });
  }

  function redrawTab() {
    body.redraw();
  }

  function menuItems(lease, info, status) {
    const hasTx = store.all('transactions').some((t) => t.leaseId === lease.id);
    return [
      { label: '费用减免', icon: 'receipt', run: () => tx().then((m) => m.creditDialog({ leaseId: lease.id })) },
      { label: '退款', icon: 'arrow-up-right', disabled: !(info.prepaid || info.deposits), run: () => tx().then((m) => m.refundDialog({ leaseId: lease.id })) },
      { label: '押金抵扣', icon: 'vault', disabled: !info.deposits, run: () => tx().then((m) => m.applyDepositDialog({ leaseId: lease.id })) },
      { label: '打印对账单', icon: 'printer', run: () => printStatement(lease) },
      { separator: true },
      !lease.draft && status !== 'past' ? { label: '续签租约', icon: 'repeat', href: `#/leases/new?renews=${lease.id}` } : null,
      !lease.draft ? { label: lease.moveOut?.date ? '编辑退房信息' : '记录退房', icon: 'door', run: () => moveOutDialog(lease) } : null,
      lease.moveOut?.date ? { label: '取消退房', icon: 'undo', run: () => cancelMoveOut(lease) } : null,
      !lease.draft ? { label: lease.evictionPending ? '取消待清退标记' : '标记为待清退', icon: 'gavel', run: () => toggleEviction(lease) } : null,
      { separator: true },
      { label: '编辑租约', icon: 'pencil', href: `#/leases/${lease.id}/edit` },
      { label: '删除租约', icon: 'trash', danger: true, run: () => deleteLease(lease, hasTx) },
    ];
  }

  function toggleEviction(lease) {
    store.patch('leases', lease.id, { evictionPending: !lease.evictionPending });
    toast(lease.evictionPending ? '已取消待清退标记' : '已标记为待清退');
  }

  async function deleteLease(lease, hasTx) {
    if (hasTx) {
      await confirmDialog({ title: '该租约存在交易记录', message: '包含应收或收款记录的租约无法删除，以保证财务历史完整。如需结束租约，请改用“记录退房”。', confirmLabel: '知道了', cancelLabel: '关闭' });
      return;
    }
    const renewed = lease.renewsLeaseId ? store.get('leases', lease.renewsLeaseId) : null;
    const original = renewed?.renewedByLeaseId === lease.id ? renewed : null;
    const ok = await confirmDialog({
      title: '删除此租约？',
      message: original ? '该续签租约将被移除，原租约将恢复至原有租期。租户档案仍会保留。' : '该租约将被移除，租户档案仍会保留。',
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return;
    const removed = store.remove('leases', lease.id);
    // An applicant this lease was made for goes back to approved, ready for
    // another lease.
    const applicants = store.all('applicants').filter((a) => a.leaseId === lease.id);
    for (const a of applicants) store.patch('applicants', a.id, { status: a.status === 'converted' ? 'approved' : a.status, leaseId: null });
    // Undo the renewal on the lease it renewed.
    const before = original ? structuredClone(original) : null;
    if (original) {
      store.patch('leases', original.id, (l) => {
        const b = l.beforeRenewal;
        if (b) {
          l.type = b.type;
          l.end = b.end;
          l.renewal = b.renewal;
          l.recurring = (l.recurring || []).map((r) => {
            const was = b.recurring.find((x) => x.id === r.id);
            return was ? { ...r, end: was.end } : r;
          });
        } else if (l.renewal?.status === 'accepted') l.renewal = { ...l.renewal, status: 'not-started' };
        delete l.beforeRenewal;
        delete l.renewedByLeaseId;
        return l;
      });
    }
    navigate('/leases');
    toast('租约已删除', {
      action: {
        label: '撤销',
        run: () => {
          store.restore('leases', removed);
          if (before) store.put('leases', before);
          for (const a of applicants) store.put('applicants', a);
        },
      },
    });
  }

  function moveOutDialog(lease) {
    const mo = lease.moveOut || {};
    const notice = textInput({ type: 'date', value: mo.noticeDate || app.today() });
    const moveDate = textInput({ type: 'date', value: mo.date || (lease.end && lease.end >= app.today() ? lease.end : addDays(app.today(), 30)), required: true });
    const reason = textInput({ value: mo.reason || '', placeholder: '选填' });
    const forwarding = textarea({ value: mo.forwardingAddress || '', rows: 2, placeholder: '用于寄送押金退款及最终对账单的地址' });
    return formDialog({
      title: mo.date ? '编辑退房信息' : '记录退房',
      submitLabel: '保存退房信息',
      body: h('div.stack', h('p.subtle', '退房日期之后将停止自动计收周期性费用。租户搬离后，可在此租约中结算退还押金。'), h('div.form-grid', field('通知日期', notice), field('搬离日期', moveDate, { required: true })), field('退房原因', reason), field('新通讯地址', forwarding)),
      onSubmit: () => {
        store.patch('leases', lease.id, (l) => {
          l.moveOut = { date: moveDate.value, noticeDate: notice.value || null, reason: reason.value.trim(), forwardingAddress: forwarding.value.trim() };
          if (l.renewal?.status !== 'accepted') l.renewal = { ...(l.renewal || {}), status: 'declined' };
          return l;
        });
        toast(`已设置退房日期为 ${date(moveDate.value)}`);
      },
    });
  }

  async function cancelMoveOut(lease) {
    const ok = await confirmDialog({ title: '取消退房登记？', message: '租约将继续有效，周期性收费项将恢复计费。', confirmLabel: '取消退房' });
    if (!ok) return;
    store.patch('leases', lease.id, (l) => {
      delete l.moveOut;
      if (l.renewal?.status === 'declined') l.renewal = { ...l.renewal, status: 'not-started' };
      return l;
    });
  }

  function offerDialog(lease) {
    const r = lease.renewal || {};
    const current = monthlyRent(lease, app.today());
    const rent = moneyInput({ cents: r.offerRent || Math.round((current * 1.03) / 100) * 100 });
    const end = textInput({ type: 'date', value: r.offerEnd || addMonths(lease.end || app.today(), app.settings().leases?.termMonths || 12) });
    const notes = textarea({ value: r.notes || '', rows: 2 });
    const email = h('input', { type: 'checkbox', checked: true });
    const tenantsWithEmail = lookup.tenants(lease.tenantIds).filter((t) => primaryEmail(t));
    return formDialog({
      title: '续租邀约',
      submitLabel: '保存邀约',
      body: h(
        'div.stack',
        h('p.subtle', `当前月租金为 ${money(current)}，原租期将于 ${date(lease.end)} 到期。`),
        h('div.form-grid', field('邀约月租金', rent), field('新租期截止日', end)),
        field('备注', notes),
        tenantsWithEmail.length ? h('label.check', email, '同时通过邮件发送续租邀约给租户') : null,
      ),
      onSubmit: async () => {
        store.patch('leases', lease.id, { renewal: { status: 'offered', offerRent: rent.cents, offerEnd: end.value, offeredOn: app.today(), notes: notes.value.trim() } });
        toast('续租邀约已保存');
        if (tenantsWithEmail.length && email.checked) {
          const first = tenantsWithEmail.map((t) => t.firstName).filter(Boolean).join('、');
          const s = app.settings();
          const body = [`${first} 您好：`, '', `您在 ${lookup.leaseLabel(lease)} 的租约将于 ${date(lease.end)} 到期。我们非常希望能继续为您提供居住服务。`, '', `现诚邀您续签租约至 ${date(end.value)}，续租月租金为 ${money(rent.cents)}。`, notes.value.trim() ? `\n${notes.value.trim()}` : '', '', '请回复此邮件告知我们您是否愿意续签。', '', s.company?.name || ''].join('\n');
          try {
            const m = await import('../compose.js');
            m.composeEmail({ to: tenantsWithEmail.map((t) => ({ name: tenantName(t), email: primaryEmail(t), tenantId: t.id })), subject: `租约续签邀约（${lookup.leaseLabel(lease)}）`, body, related: { leaseId: lease.id, propertyId: lease.propertyId } });
          } catch {
            toast('邮件功能当前不可用。', { type: 'error' });
          }
        }
      },
    });
  }

  async function declineRenewal(lease) {
    const notes = textInput({ placeholder: '选填，例如：已购置新房' });
    return formDialog({
      title: '租户不再续签',
      submitLabel: '保存',
      body: h('div.stack', h('p.subtle', '将租约标记为不再续签。确定搬离日期后请及时记录退房。'), field('原因', notes)),
      onSubmit: () => {
        store.patch('leases', lease.id, { renewal: { ...(lease.renewal || {}), status: 'declined', notes: notes.value.trim() } });
        toast('已标记为不再续签', { action: { label: '记录退房', run: () => moveOutDialog(store.get('leases', lease.id)) } });
      },
    });
  }

  function lateFeeDialog(lease) {
    const s = app.settings().lateFee || {};
    const lf = lease.lateFee || {};
    const mode = lf.enabled === false ? 'none' : Object.keys(lf).some((k) => k !== 'enabled') ? 'custom' : 'company';
    let choice = mode;
    const grace = textInput({ type: 'number', min: 0, max: 31, value: lf.graceDays ?? s.graceDays ?? 5 });
    const kind = select({ value: lf.kind || s.kind || 'flat', options: [{ value: 'flat', label: '固定金额' }, { value: 'percent', label: '租金比例' }] });
    const amount = moneyInput({ cents: lf.amount ?? s.amount ?? 5000 });
    const pct = textInput({ type: 'number', min: 0, max: 100, step: '0.5', value: lf.percent ?? s.percent ?? 5 });
    const custom = h('div.form-grid.three', field('宽限天数', grace), field('计费方式', kind), h('div', field('金额', amount), field('比例 (%)', pct)));
    const showCustom = () => {
      custom.hidden = choice !== 'custom';
      amount.closest('.field').hidden = kind.value !== 'flat';
      pct.closest('.field').hidden = kind.value !== 'percent';
    };
    kind.addEventListener('change', showCustom);
    return formDialog({
      title: '本租约滞纳金规则',
      submitLabel: '保存',
      body: () => {
        const node = h(
          'div.stack',
          segmented({
            label: '滞纳金规则',
            value: choice,
            items: [
              { value: 'company', label: '沿用公司规则' },
              { value: 'custom', label: '自定义' },
              { value: 'none', label: '不收取' },
            ],
            onChange: (v) => ((choice = v), showCustom()),
          }),
          h('p.subtle', s.enabled ? `公司默认规则：逾期 ${s.graceDays} 天后按${s.kind === 'percent' ? `租金的 ${s.percent}%` : money(s.amount)} 收取。` : '公司设置中当前已关闭滞纳金。'),
          custom,
        );
        queueMicrotask(showCustom);
        return node;
      },
      onSubmit: () => {
        const next = choice === 'none' ? { enabled: false } : choice === 'company' ? {} : { enabled: true, graceDays: Number(grace.value) || 0, kind: kind.value, amount: amount.cents, percent: Number(pct.value) || 0 };
        store.patch('leases', lease.id, { lateFee: next });
        toast('滞纳金规则已更新');
      },
    });
  }

  function recurringDialog(lease, item = null) {
    const accounts = chargeableAccounts(store.all('accounts')).filter((a) => a.type === 'income');
    const acc = accountSelect({ value: item?.accountId || accounts[0]?.id, filter: (a) => accounts.some((x) => x.id === a.id) });
    const amount = moneyInput({ cents: item?.amount || 0, required: true });
    const day = textInput({ type: 'number', min: 1, max: 31, value: item?.day || app.settings().leases?.rentDay || 1 });
    const start = textInput({ type: 'date', value: item?.start || app.today() });
    const end = textInput({ type: 'date', value: item?.end || '' });
    const memo = textInput({ value: item?.memo || '', placeholder: '例如：12号车位费' });
    return formDialog({
      title: item ? '编辑周期性收费项' : '添加周期性收费项',
      submitLabel: '保存',
      body: h(
        'div.stack',
        item?.postedThrough ? h('p.subtle', `已出账至 ${date(item.postedThrough)}，本次修改仅对该日期之后的收费生效。`) : h('p.subtle', '每月将在到期日自动生成应收记录。'),
        h('div.form-grid', field('科目', acc), field('金额', amount, { required: true })),
        h('div.form-grid.three', field('每月到期日', day), field('开始日期', start), field('结束日期', end, { hint: '留空则跟随租约' })),
        field('说明', memo),
      ),
      onSubmit: () => {
        if (!(amount.cents > 0)) {
          amount.setAttribute('aria-invalid', 'true');
          amount.focus();
          return false;
        }
        const d = Math.min(31, Math.max(1, Number(day.value) || 1));
        store.patch('leases', lease.id, (l) => {
          const list = l.recurring || [];
          if (item) l.recurring = list.map((r) => (r.id === item.id ? { ...r, accountId: acc.value, amount: amount.cents, day: d, start: start.value || r.start, end: end.value || null, memo: memo.value.trim() } : r));
          else l.recurring = [...list, newRecurring({ accountId: acc.value, amount: amount.cents, day: d, start: start.value || app.today(), end: end.value || null, memo: memo.value.trim() })];
          return l;
        });
        toast(item ? '周期性收费项已更新' : '周期性收费项已添加');
      },
    });
  }

  async function stopRecurring(lease, item) {
    const end = textInput({ type: 'date', value: app.today() });
    return formDialog({
      title: '停止周期性收费',
      submitLabel: '停止计费',
      body: h('div.stack', h('p', `${item.memo || accName(item.accountId)}，每月 ${money(item.amount)}。`), field('最后计费日期', end)),
      onSubmit: () => {
        store.patch('leases', lease.id, (l) => ((l.recurring = l.recurring.map((r) => (r.id === item.id ? { ...r, end: end.value || app.today() } : r))), l));
        toast('已停止该周期性收费');
      },
    });
  }

  async function removeRecurring(lease, item) {
    const ok = await confirmDialog({ title: '移除此周期性收费项？', message: '该收费项尚未产生任何应收记录。', confirmLabel: '移除', danger: true });
    if (ok) store.patch('leases', lease.id, (l) => ((l.recurring = l.recurring.filter((r) => r.id !== item.id)), l));
  }

  return {
    node: body,
    title: (() => {
      const l = store.get('leases', id);
      return l ? lookup.leaseLabel(l) : '租约';
    })(),
  };
}

function glanceItem(label, value) {
  return h('div.ls-glance-item', h('span.ls-glance-label', label), h('span.ls-glance-value', value));
}

export { termText };
