/** One transaction: summary, journal lines, related records, files. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, card, moreButton, statusPill } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { methodLabel } from '../../core/settings.js';
import { accountLabel } from '../../core/accounts.js';
import { billStatus } from '../../core/ledger.js';
import { attachmentsCard } from '../attachments.js';
import { money, date, kvList, leaseLink, vendorLink, ownerLink, propertyLink, unitLink } from '../common.js';
import { kindLabel, txTotal, txParty, voidPill, notFound, runTx } from './shared.js';

const RECEIPT_KINDS = new Set(['payment']);

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;

  const view = ctx.live(() => {
    const tx = store.get('transactions', id);
    if (!tx) return notFound('交易', { href: '#/ledger', label: '返回总分类账' });
    return draw(tx);
  }, ['transactions', 'accounts', 'leases', 'tenants', 'vendors', 'owners', 'properties', 'units', 'workOrders']);

  function draw(tx) {
    const total = txTotal(tx);
    const party = txParty(tx);
    const actions = [];
    if (!tx.voided && RECEIPT_KINDS.has(tx.kind)) actions.push(h('button.btn', { type: 'button', onClick: () => runTx('printReceipt', tx.id) }, icon('printer', 16), '打印收据'));
    if (tx.kind === 'bill') actions.push(h('a.btn', { href: `#/bills/${tx.id}` }, '打开账单'));
    if (!tx.voided && !tx.auto) actions.push(h('button.btn.primary', { type: 'button', onClick: () => runTx('editTransaction', tx.id) }, icon('pencil', 16), '编辑'));
    if (!tx.voided)
      actions.unshift(
        moreButton((btn) =>
          openMenu(btn, [
            tx.auto ? { label: '编辑', icon: 'pencil', run: () => runTx('editTransaction', tx.id) } : null,
            { label: '作废交易', icon: 'ban', danger: true, run: () => runTx('voidTransaction', tx.id) },
          ]),
        ),
      );

    const summary = kvList([
      ['类型', kindLabel(tx.kind)],
      ['日期', date(tx.date)],
      tx.dueDate && tx.kind === 'bill' ? ['到期日', date(tx.dueDate)] : null,
      ['金额', h('span.num', money(total))],
      party ? [tx.kind === 'bill' || tx.kind === 'bill-payment' || tx.kind === 'expense' ? '收款方' : tx.kind === 'payment' ? '付款方' : '往来对象', party] : null,
      tx.payer ? ['付款人', tx.payer] : null,
      tx.method ? ['支付方式', methodLabel(tx.method) || tx.method] : null,
      tx.bankAccountId ? ['银行账户', lookup.account(tx.bankAccountId)?.name || ''] : null,
      tx.ref ? ['参考号', tx.ref] : null,
      tx.memo ? ['备注', tx.memo] : null,
      tx.auto ? ['过账来源', '由租约周期性费用自动生成'] : null,
      tx.createdAt ? ['录入时间', new Date(tx.createdAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })] : null,
    ]);

    let debit = 0;
    let credit = 0;
    const lines = h(
      'div.table-wrap',
      { tabindex: '0', role: 'region', 'aria-label': '会计分录明细' },
      h(
        'table.table.acct-lines',
        h('caption.sr-only', '会计分录明细'),
        h('thead', h('tr', h('th', { scope: 'col' }, '科目'), h('th', { scope: 'col' }, '房产'), h('th.r', { scope: 'col' }, '借方'), h('th.r', { scope: 'col' }, '贷方'))),
        h(
          'tbody',
          tx.lines.map((l) => {
            if (l.amount > 0) debit += l.amount;
            else credit -= l.amount;
            const a = lookup.account(l.accountId);
            const forAcc = l.forAccountId ? lookup.account(l.forAccountId) : null;
            return h(
              'tr',
              h('td', a ? h('a', { href: `#/accounts/${a.id}` }, accountLabel(a)) : '未知科目', forAcc ? h('div.subtle.acct-small', `对应科目：${forAcc.name}`) : null, l.memo ? h('div.subtle.acct-small', l.memo) : null),
              h('td', l.unitId ? lookup.unitLabel(l.unitId) : l.propertyId ? lookup.property(l.propertyId)?.name || '' : h('span.subtle', '公司公摊')),
              h('td.r', l.amount > 0 ? h('span.num', money(l.amount)) : ''),
              h('td.r', l.amount < 0 ? h('span.num', money(-l.amount)) : ''),
            );
          }),
        ),
        h('tfoot', h('tr', h('th', { scope: 'row', colspan: 2 }, '合计'), h('td.r', h('span.num.strong', money(debit))), h('td.r', h('span.num.strong', money(credit))))),
      ),
    );

    return h(
      'div.page.acct-page',
      pageHeader({
        title: `${kindLabel(tx.kind)} ${money(total)}`,
        crumbs: [{ label: '总分类账', href: '#/ledger' }],
        subtitle: [date(tx.date), party].filter(Boolean).join(' · '),
        after: tx.voided ? h('div.row', voidPill()) : null,
        actions,
      }),
      tx.voided ? h('div.notice.warning', { role: 'note' }, icon('ban'), h('span', '该交易已作废，仅保留历史记录，不影响任何账户余额。')) : null,
      h(
        'div.detail',
        h('div.detail-main', card({ title: '详情', body: summary }), card({ title: '会计分录', flush: true, body: lines })),
        h('div.detail-aside', related(tx), attachmentsCard('transactions', tx, { title: '附件', folder: 'files/transactions' })),
      ),
    );
  }

  return { node: view, title: '交易详情' };
}

function related(tx) {
  const store = app.store;
  const items = [];
  if (tx.leaseId) items.push(['租约', leaseLink(lookup.lease(tx.leaseId))]);
  if (tx.propertyId) items.push(['房产', propertyLink(tx.propertyId)]);
  if (tx.unitId) items.push(['单元', unitLink(tx.unitId)]);
  if (tx.vendorId) items.push(['供应商', vendorLink(tx.vendorId)]);
  if (tx.ownerId) items.push(['业主', ownerLink(tx.ownerId)]);
  if (tx.workOrderId) {
    const wo = store.get('workOrders', tx.workOrderId);
    items.push(['维修工单', wo ? h('a', { href: `#/work-orders/${wo.id}` }, `WO-${wo.number}: ${wo.title}`) : h('span.subtle', '已删除')]);
  }
  const ledger = app.ledger();
  if (tx.kind === 'bill') {
    const info = ledger.bill(tx.id);
    items.push(['状态', statusPill(billStatus(tx, info, app.today()))]);
    items.push(['未付余额', h('span.num', money(info.balance))]);
  }
  const billLinks = (tx.allocations || [])
    .map((a) => {
      const bill = store.get('transactions', a.billId);
      return bill ? h('li', h('a', { href: `#/bills/${bill.id}` }, bill.memo || bill.ref || '账单'), h('span.num', money(a.amount))) : null;
    })
    .filter(Boolean);
  const payments = tx.kind === 'bill' ? ledger.bill(tx.id).payments : [];
  return card({
    title: '关联记录',
    body: h(
      'div.stack',
      items.length ? kvList(items) : h('p.subtle', '未关联租约、供应商或业主。'),
      billLinks.length ? h('div', h('h3.acct-subhead', '已核销账单'), h('ul.acct-cash', billLinks)) : null,
      payments.length
        ? h(
            'div',
            h('h3.acct-subhead', '付款记录'),
            h(
              'ul.acct-cash',
              payments.map((p) => h('li', h('a', { href: `#/transactions/${p.id}` }, date(p.date), p.ref ? ` · ${p.ref}` : ''), h('span.num', money((p.allocations || []).filter((a) => a.billId === tx.id).reduce((s, a) => s + a.amount, 0))))),
            ),
          )
        : null,
    ),
  });
}
