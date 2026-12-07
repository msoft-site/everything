/** Invoices list. */
import { h } from '../ui/dom.js';
import { app, lookup } from '../app.js';
import { statusPill } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { renderList } from './listview.js';
import { invoiceStatus, invoiceBalance } from '../core/status.js';
import { computeTotals } from '../core/totals.js';
import { clientName, pluralize } from '../core/format.js';
import { formatDate, diffDays, addDays } from '../core/dates.js';
import { money } from './common.js';
import { formatMoneyShort } from '../core/money.js';
import { downloadText, toCSV } from '../core/csv.js';
import { statusLabel } from '../core/status.js';

export function render(ctx) {
  const store = app.store;
  const total = (i) => computeTotals(i).total;
  const balance = (i) => invoiceBalance(i, store.all('payments'));
  // Read the date on each redraw: the list refreshes past midnight.
  return renderList(ctx, {
    coll: 'invoices',
    title: '发票',
    newHref: '#/invoices/new',
    newLabel: '新建发票',
    watch: ['payments'],
    searchPlaceholder: '搜索编号、主题或客户',
    defaultSort: { id: 'number', dir: 'desc' },
    statusOf: (i) => invoiceStatus(i, app.today(), store.all('payments')),
    filters: [
      { id: 'all', label: '全部', match: () => true },
      { id: 'draft', label: '草稿', match: (s) => s === 'draft' },
      { id: 'open', label: '未收款', match: (s) => s === 'awaiting_payment' || s === 'past_due' },
      { id: 'past_due', label: '已逾期', match: (s) => s === 'past_due' },
      { id: 'paid', label: '已收款', match: (s) => s === 'paid' },
      { id: 'bad_debt', label: '坏账', match: (s) => s === 'bad_debt' },
    ],
    stats: (all, statusOf) => {
      const by = (pred) => all.filter((i) => pred(statusOf(i)));
      const pastDue = by((s) => s === 'past_due');
      const awaiting = by((s) => s === 'awaiting_payment');
      const drafts = by((s) => s === 'draft');
      const sumBal = (list) => list.reduce((s, i) => s + Math.max(0, balance(i)), 0);
      const issued30 = all.filter((i) => i.sentAt && i.issueDate >= addDays(app.today(), -30));
      return [
        { label: '已逾期', value: formatMoneyShort(sumBal(pastDue)), sub: pluralize(pastDue.length, '张发票'), filter: 'past_due', tone: pastDue.length ? 'danger' : null },
        { label: '待收款', value: formatMoneyShort(sumBal(awaiting)), sub: pluralize(awaiting.length, '张发票'), filter: 'open' },
        { label: '草稿', value: formatMoneyShort(drafts.reduce((s, i) => s + total(i), 0)), sub: `${drafts.length} 张未发送`, filter: 'draft' },
        { label: '已开具', value: formatMoneyShort(issued30.reduce((s, i) => s + total(i), 0)), sub: `近 30 天，${pluralize(issued30.length, '张发票')}` },
      ];
    },
    searchText: (i) => `#${i.number} ${i.subject || ''} ${clientName(lookup.client(i.clientId))}`,
    columns: (statusOf) => [
      { id: 'client', label: '客户', sort: (i) => clientName(lookup.client(i.clientId)).toLowerCase(), cls: 'primary-cell', render: (i) => clientName(lookup.client(i.clientId)) },
      { id: 'number', label: '发票', sort: (i) => i.number, render: (i) => h('span', h('span', { style: { fontWeight: '600' } }, `#${i.number}`), h('span.sub', { style: { display: 'block' } }, i.subject || '')) },
      { id: 'due', label: '到期日', sort: (i) => i.dueDate || '', render: (i) => {
        const s = statusOf(i);
        const late = s === 'past_due' ? diffDays(i.dueDate, app.today()) : 0;
        return h('span', h('span.nowrap', formatDate(i.dueDate)), late ? h('span.sub', { style: { display: 'block', color: 'var(--danger)' } }, `已逾期 ${late} 天`) : null);
      } },
      { id: 'status', label: '状态', sort: (i) => statusOf(i), render: (i) => statusPill(statusOf(i)) },
      { id: 'total', label: '合计', align: 'r', sort: (i) => total(i), render: (i) => h('span.money', money(total(i))) },
      { id: 'balance', label: '余额', align: 'r', sort: (i) => balance(i), render: (i) => h('span.money', { style: { fontWeight: '600' } }, money(Math.max(0, balance(i)))) },
    ],
    mobile: (i, s) =>
      h(
        'a.mobile-row',
        { href: `#/invoices/${i.id}` },
        h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', clientName(lookup.client(i.clientId))), h('div.m-sub', `#${i.number} · 到期 ${formatDate(i.dueDate)}`)),
        // A paid invoice's balance is always zero, so show what it was for instead.
        h('div.m-end', statusPill(s), h('span.money', { style: { fontSize: '13px', fontWeight: '600' } }, money(s === 'paid' ? total(i) : Math.max(0, balance(i))))),
      ),
    moreMenu: (btn) =>
      openMenu(btn, [
        {
          label: '导出发票为 CSV',
          icon: 'file-down',
          run: () => {
            const payments = store.all('payments');
            const today = app.today();
            const rows = [['编号', '客户', '主题', '开具日期', '到期日', '状态', '合计', '余额']];
            for (const i of store.all('invoices')) rows.push([i.number, clientName(lookup.client(i.clientId)), i.subject || '', i.issueDate, i.dueDate, statusLabel(invoiceStatus(i, today, payments)), (total(i) / 100).toFixed(2), (Math.max(0, invoiceBalance(i, payments)) / 100).toFixed(2)]);
            downloadText(`invoices-${today}.csv`, toCSV(rows));
          },
        },
      ]),
    empty: { icon: 'receipt-text', title: '创建您的第一张发票', text: '为已完成的工作向客户开具账单，清晰跟踪已收款与未结余额。' },
  });
}

