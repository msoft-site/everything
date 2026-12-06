/** One vendor: contact, compliance, work orders, bills and payments. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, statusPill, emptyState, moreButton, card, dataTable, stat } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { money, date, kvList, notesCard, deleteWithUndo, detailTabs, addressBlock, accountName } from '../common.js';
import { attachmentsCard } from '../attachments.js';
import { displayName, secondaryName, telHref, formatAddress } from '../../core/format.js';
import { billStatus, txTotal } from '../../core/ledger.js';
import { isOverdue } from '../../core/status.js';
import { isOpenWorkOrder, txDialogs, openCompose, insuranceState } from './shared.js';
import { priorityTag } from './work-orders.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let lastTabs = null; // keeps the chosen tab when the page redraws
  const body = ctx.live(() => {
    const v = store.get('vendors', id);
    if (!v) return emptyState({ icon: 'truck', title: '未找到该供应商', headingLevel: 1, text: '该供应商可能已被删除。', actions: [h('a.btn.primary', { href: '#/vendors' }, '返回供应商列表')] });
    const today = app.today();
    const ledger = app.ledger();
    const owed = ledger.vendorOwed(v.id);
    const workOrders = store.all('workOrders').filter((w) => w.vendorId === v.id);
    const txs = store.all('transactions').filter((t) => t.vendorId === v.id && !t.voided);
    const bills = txs.filter((t) => t.kind === 'bill');
    const payments = txs.filter((t) => t.kind === 'bill-payment' || t.kind === 'expense');
    const yearStart = `${today.slice(0, 4)}-01-01`;
    const paidThisYear = payments.filter((t) => t.date >= yearStart).reduce((s, t) => s + txTotal(t), 0);
    const ins = insuranceState(v, today);

    const recordBill = async () => (await txDialogs()).billDialog({ vendorId: v.id, items: v.accountId ? [{ accountId: v.accountId, amount: 0 }] : undefined });
    const payBills = async () => (await txDialogs()).payBillsDialog({ vendorId: v.id });
    const more = moreButton((btn) =>
      openMenu(btn, [
        { label: '编辑', icon: 'pencil', href: `#/vendors/${v.id}/edit` },
        { label: '新建工单', icon: 'wrench', href: `#/work-orders/new?vendorId=${v.id}` },
        { label: '录入账单', icon: 'receipt', run: recordBill },
        { label: '录入支出', icon: 'wallet', run: async () => (await txDialogs()).expenseDialog({ vendorId: v.id }) },
        (v.emails || [])[0] ? { label: '发送邮件', icon: 'mail', run: () => openCompose({ to: [{ name: displayName(v), email: v.emails[0] }], subject: '', body: '', related: { type: 'vendor', id: v.id } }) } : null,
        { separator: true },
        v.active === false
          ? { label: '重新启用', icon: 'check', run: () => (store.patch('vendors', v.id, { active: true }), toast('已启用该供应商')) }
          : { label: '标记为停用', icon: 'archive', run: () => (store.patch('vendors', v.id, { active: false }), toast('已停用该供应商', { action: { label: '撤销', run: () => store.patch('vendors', v.id, { active: true }) } })) },
        {
          label: '删除',
          icon: 'trash',
          danger: true,
          run: () => {
            if (txs.length) {
              toast('该供应商已有账单或付款记录，请改为标记停用。', { type: 'error' });
              return;
            }
            deleteWithUndo('vendors', v, { title: `删除供应商 ${displayName(v)}？`, message: '将删除该供应商及其备注，历史工单记录会保留。', label: '已删除供应商', after: () => navigate('/vendors') });
          },
        },
      ]),
    );
    const primary = owed > 0 ? h('button.btn.primary', { type: 'button', onClick: payBills }, icon('wallet', 16), '支付账单') : h('button.btn.primary', { type: 'button', onClick: recordBill }, icon('receipt', 16), '录入账单');

    const tabs = detailTabs(
      { query: { tab: lastTabs ? lastTabs.selected() : ctx.query.tab } },
      [
        { id: 'work', label: '维修工单', count: workOrders.filter(isOpenWorkOrder).length },
        { id: 'bills', label: '应付账单', count: bills.length },
        { id: 'payments', label: '付款记录', count: payments.length },
        { id: 'notes', label: '备注与文件' },
      ],
      (tab) => {
        if (tab === 'work') {
          return h(
            'section.card.list-card',
            h('div.card-head', h('h2.grow', '维修工单'), h('a.btn.sm', { href: `#/work-orders/new?vendorId=${v.id}` }, icon('plus', 14), '新建工单')),
            dataTable({
              caption: '维修工单',
              rows: workOrders,
              sort: { id: 'due', dir: 'desc' },
              rowHref: (w) => `#/work-orders/${w.id}`,
              columns: [
                { id: 'title', label: '工单', cls: 'primary-cell', render: (w) => h('span', h('span.subtle', `WO-${w.number} `), w.title, priorityTag(w.priority)) },
                { id: 'unit', label: '单元', render: (w) => (w.unitId ? lookup.unitLabel(w.unitId) : lookup.property(w.propertyId)?.name || '') },
                { id: 'due', label: '截止日期', sort: (w) => w.dueDate || '', render: (w) => (w.dueDate ? h(`span${isOverdue(w, today) ? '.overdue' : ''}`, date(w.dueDate)) : h('span.subtle', '无')) },
                { id: 'status', label: '状态', render: (w) => statusPill(w.status) },
              ],
              mobile: (w) => h('a.mobile-row', { href: `#/work-orders/${w.id}` }, h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', `WO-${w.number} ${w.title}`), h('div.m-sub', w.unitId ? lookup.unitLabel(w.unitId) : '')), h('div.m-end', statusPill(w.status))),
              empty: emptyState({ compact: true, icon: 'wrench', title: '该供应商暂无维修工单', headingLevel: 3 }),
            }),
          );
        }
        if (tab === 'bills') {
          return h(
            'section.card.list-card',
            h('div.card-head', h('h2.grow', '应付账单'), h('button.btn.sm', { type: 'button', onClick: recordBill }, icon('plus', 14), '录入账单'), owed > 0 ? h('button.btn.sm.primary', { type: 'button', onClick: payBills }, '支付账单') : null),
            dataTable({
              caption: '应付账单',
              rows: bills,
              sort: { id: 'date', dir: 'desc' },
              rowHref: (b) => `#/bills/${b.id}`,
              columns: [
                { id: 'date', label: '日期', sort: (b) => b.date, render: (b) => h('span.nowrap', date(b.date)) },
                { id: 'memo', label: '账单', cls: 'primary-cell', render: (b) => h('span', b.memo || '账单', b.ref ? h('span.sub', { style: { display: 'block' } }, `单号 ${b.ref}`) : null) },
                { id: 'due', label: '到期日', sort: (b) => b.dueDate || '', render: (b) => h('span.nowrap', date(b.dueDate)) },
                { id: 'total', label: '金额', align: 'r', render: (b) => h('span.num', money(ledger.bill(b.id).total)) },
                { id: 'balance', label: '未付金额', align: 'r', render: (b) => (ledger.bill(b.id).balance > 0 ? h('span.num', money(ledger.bill(b.id).balance)) : h('span.subtle.num', money(0))) },
                { id: 'status', label: '状态', render: (b) => statusPill(billStatus(b, ledger.bill(b.id), today)) },
              ],
              mobile: (b) => h('a.mobile-row', { href: `#/bills/${b.id}` }, h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', b.memo || '账单'), h('div.m-sub', `${date(b.date)} · 到期 ${date(b.dueDate)}`)), h('div.m-end', h('span.num', money(ledger.bill(b.id).total)), statusPill(billStatus(b, ledger.bill(b.id), today)))),
              empty: emptyState({ compact: true, icon: 'receipt', title: '该供应商暂无账单', headingLevel: 3 }),
            }),
          );
        }
        if (tab === 'payments') {
          return h(
            'section.card.list-card',
            h('div.card-head', h('h2.grow', '付款记录')),
            dataTable({
              caption: '付款记录',
              rows: payments,
              sort: { id: 'date', dir: 'desc' },
              rowHref: (t) => `#/transactions/${t.id}`,
              columns: [
                { id: 'date', label: '日期', sort: (t) => t.date, render: (t) => h('span.nowrap', date(t.date)) },
                { id: 'kind', label: '类型', render: (t) => (t.kind === 'expense' ? '直接支出' : '账单付款') },
                { id: 'ref', label: '参考号', render: (t) => t.ref || h('span.subtle', '无') },
                { id: 'from', label: '付款账户', render: (t) => accountName(t.bankAccountId) },
                { id: 'amount', label: '金额', align: 'r', render: (t) => h('span.num', money(txTotal(t))) },
              ],
              mobile: (t) => h('a.mobile-row', { href: `#/transactions/${t.id}` }, h('div.grow', h('div.m-title', t.kind === 'expense' ? '直接支出' : '账单付款'), h('div.m-sub', date(t.date))), h('div.m-end', h('span.num', money(txTotal(t))))),
              empty: emptyState({ compact: true, icon: 'wallet', title: '暂无付款记录', headingLevel: 3 }),
            }),
          );
        }
        return h('div.stack', notesCard('vendors', v), attachmentsCard('vendors', v, { title: '文件', folder: 'files/vendors' }));
      },
      { label: '供应商详情分页' },
    );
    lastTabs = tabs;

    const aside = h(
      'div.detail-aside',
      card({
        title: '联系方式',
        actions: h('a.btn.sm.ghost', { href: `#/vendors/${v.id}/edit` }, icon('pencil', 14), '编辑'),
        body: kvList([
          ['联系人', secondaryName(v) || null],
          ['电话', (v.phones || []).length ? h('div.stack.xs', v.phones.map((p) => h('a', { href: telHref(p) }, p))) : null],
          ['电子邮箱', (v.emails || []).length ? h('div.stack.xs', v.emails.map((e) => h('a.truncate', { href: `mailto:${e}` }, e))) : null],
          ['网站', v.website ? h('a', { href: /^https?:/i.test(v.website) ? v.website : `https://${v.website}`, target: '_blank', rel: 'noopener noreferrer' }, v.website.replace(/^https?:\/\//i, '')) : null],
          ['地址', formatAddress(v.address) ? addressBlock(v.address) : null],
        ]),
      }),
      card({
        title: '财务与资质',
        body: kvList([
          ['分类', v.category || '无'],
          ['默认科目', v.accountId ? accountName(v.accountId) : '无'],
          ['保险有效期', v.insuranceExpires ? h(`span${ins ? '.overdue' : ''}`, ins === 'expired' ? `已于 ${date(v.insuranceExpires)} 过期` : `${date(v.insuranceExpires)} 到期`) : '未备案'],
        ]),
      }),
    );

    return h(
      'div',
      pageHeader({
        title: displayName(v),
        crumbs: [{ label: '供应商', href: '#/vendors' }],
        after: h('div.row.header-pills', v.category ? h('span.pill.plain', v.category) : null, v.active === false ? h('span.pill', '已停用') : null),
        actions: [more, primary],
      }),
      ins ? h(`div.notice.${ins === 'expired' ? 'danger' : 'warning'}`, icon('shield'), h('span', ins === 'expired' ? `保险凭证已于 ${date(v.insuranceExpires)} 过期，请在派发新工单前索取最新保险凭证。` : `保险凭证将于 ${date(v.insuranceExpires)} 到期。`)) : null,
      h(
        'div.stats.list-stats',
        stat({ label: '应付欠款', value: money(owed), sub: owed ? '待付账单' : '已全部结清', tone: owed ? 'warning' : null }),
        stat({ label: '本年已付', value: money(paidThisYear), sub: `自 ${date(yearStart, { month: 'short', day: 'numeric' })} 起` }),
        stat({ label: '未结工单', value: String(workOrders.filter(isOpenWorkOrder).length), sub: `累计 ${workOrders.length} 笔` }),
      ),
      h('div.detail', h('div.detail-main', tabs.node), aside),
    );
  }, ['vendors', 'workOrders', 'transactions']);
  return { node: h('div.page', body), title: displayName(store.get('vendors', id)) || '供应商' };
}
