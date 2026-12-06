/** One vendor bill: amounts, lines, payments, linked work order, files. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, card, stat, statusPill, moreButton, dataTable } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { billStatus } from '../../core/ledger.js';
import { ACC } from '../../core/accounts.js';
import { displayName, primaryEmail, primaryPhone } from '../../core/format.js';
import { methodLabel } from '../../core/settings.js';
import { attachmentsCard } from '../attachments.js';
import { money, date, kvList } from '../common.js';
import { notFound, voidPill, runTx } from './shared.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;

  const view = ctx.live(() => {
    const bill = store.get('transactions', id);
    if (!bill || bill.kind !== 'bill') return notFound('账单', { href: '#/bills', label: '返回应付账单' });
    return draw(bill);
  }, ['transactions', 'vendors', 'accounts', 'properties', 'units', 'workOrders']);

  function draw(bill) {
    const ledger = app.ledger();
    const info = ledger.bill(bill.id);
    const status = billStatus(bill, info, app.today());
    const vendor = lookup.vendor(bill.vendorId);
    const items = bill.lines.filter((l) => l.accountId !== ACC.ap);
    const open = !bill.voided && info.balance > 0;

    const actions = [];
    if (!bill.voided)
      actions.push(
        moreButton((btn) =>
          openMenu(btn, [
            { label: '查看会计分录', icon: 'book', href: `#/transactions/${bill.id}` },
            { separator: true },
            { label: '作废账单', icon: 'ban', danger: true, run: () => runTx('voidTransaction', bill.id) },
          ]),
        ),
        h('button.btn', { type: 'button', onClick: () => runTx('billDialog', { billId: bill.id }) }, icon('pencil', 16), '编辑'),
      );
    if (open) actions.push(h('button.btn.primary', { type: 'button', onClick: () => runTx('payBillsDialog', { vendorId: bill.vendorId, billIds: [bill.id] }) }, icon('wallet', 16), '支付账单'));

    const linesTable = dataTable({
      caption: '账单明细',
      rows: items,
      columns: [
        { id: 'acc', label: '科目', render: (l) => h('span.acct-desc', h('span', lookup.account(l.accountId)?.name || '未知科目'), l.memo ? h('span.acct-memo', l.memo) : null) },
        { id: 'prop', label: '房产', render: (l) => (l.unitId ? h('a', { href: `#/units/${l.unitId}` }, lookup.unitLabel(l.unitId)) : l.propertyId ? h('a', { href: `#/properties/${l.propertyId}` }, lookup.property(l.propertyId)?.name || '') : h('span.subtle', '公司公摊')) },
        { id: 'amt', label: '金额', align: 'r', render: (l) => h('span.num', money(l.amount)) },
      ],
      mobile: (l) => h('div.mobile-row', h('div.grow', h('div.m-title', lookup.account(l.accountId)?.name || ''), h('div.m-sub', l.unitId ? lookup.unitLabel(l.unitId) : lookup.property(l.propertyId)?.name || '公司公摊')), h('div.m-end', h('span.num', money(l.amount)))),
    });

    const payments = info.payments.filter((p) => !p.voided);
    const paymentsBody = payments.length
      ? h(
          'ul.acct-cash',
          payments.map((p) => {
            const amt = (p.allocations || []).filter((a) => a.billId === bill.id).reduce((s, a) => s + a.amount, 0);
            const meta = [methodLabel(p.method), p.ref].filter(Boolean).join(' \u00b7 ');
            return h('li', h('a', { href: `#/transactions/${p.id}` }, h('span', date(p.date)), meta ? h('span.subtle', ` \u00b7 ${meta}`) : null), h('span.num', money(amt)));
          }),
        )
      : h('div.section-empty', '暂无付款记录。', open ? h('button.btn.sm', { type: 'button', onClick: () => runTx('payBillsDialog', { vendorId: bill.vendorId, billIds: [bill.id] }) }, '立即支付') : null);

    const wo = bill.workOrderId ? store.get('workOrders', bill.workOrderId) : null;

    return h(
      'div.page.acct-page',
      pageHeader({
        title: `${displayName(vendor) || '未知供应商'} 的账单`,
        crumbs: [{ label: '应付账单', href: '#/bills' }],
        subtitle: [bill.memo, bill.ref ? `单号 ${bill.ref}` : null].filter(Boolean).join(' · '),
        after: h('div.row', bill.voided ? voidPill() : statusPill(status)),
        actions,
      }),
      h(
        'div.stats',
        stat({ label: '账单金额', value: money(info.total) }),
        stat({ label: '已付金额', value: money(info.paid) }),
        stat({ label: '未付余额', value: money(Math.max(0, info.balance)), tone: status === 'overdue' ? 'danger' : null, sub: bill.dueDate ? `到期日 ${date(bill.dueDate)}` : null }),
      ),
      h(
        'div.detail',
        h(
          'div.detail-main',
          card({ title: '详情', body: kvList([['账单日期', date(bill.date)], ['到期日', date(bill.dueDate)], ['单号/参考号', bill.ref], ['备注', bill.memo]]) }),
          card({ title: '费用明细', flush: true, body: linesTable }),
          card({ title: '付款记录', flush: !!payments.length, body: paymentsBody }),
        ),
        h(
          'div.detail-aside',
          card({
            title: '供应商',
            body: vendor
              ? h(
                  'div.stack.sm',
                  h('a.primary-link', { href: `#/vendors/${vendor.id}` }, displayName(vendor)),
                  vendor.category ? h('span.subtle', vendor.category) : null,
                  primaryPhone(vendor) ? h('span', primaryPhone(vendor)) : null,
                  primaryEmail(vendor) ? h('a', { href: `mailto:${primaryEmail(vendor)}` }, primaryEmail(vendor)) : null,
                  h('span.subtle', `该供应商应付余额：${money(ledger.vendorOwed(vendor.id))}`),
                )
              : h('p.subtle', '该供应商已被删除。'),
          }),
          wo ? card({ title: '关联工单', body: h('a', { href: `#/work-orders/${wo.id}` }, `WO-${wo.number}: ${wo.title}`) }) : null,
          attachmentsCard('transactions', bill, { title: '附件', folder: 'files/bills' }),
        ),
      ),
    );
  }

  return { node: view, title: '应付账单' };
}
