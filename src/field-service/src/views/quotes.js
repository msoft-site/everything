/** Quotes list. */
import { h } from '../ui/dom.js';
import { app, lookup } from '../app.js';
import { statusPill } from '../ui/components.js';
import { renderList } from './listview.js';
import { quoteStatus } from '../core/status.js';
import { computeTotals } from '../core/totals.js';
import { clientName, formatAddress, pluralize } from '../core/format.js';
import { addDays, formatDate, localDate } from '../core/dates.js';
import { clientLink, money } from './common.js';
import { formatMoneyShort } from '../core/money.js';

const OPEN = ['draft', 'awaiting_response', 'changes_requested', 'approved'];

export function render(ctx) {
  const total = (q) => computeTotals(q).total;
  return renderList(ctx, {
    coll: 'quotes',
    title: '报价单',
    newHref: '#/quotes/new',
    newLabel: '新建报价单',
    searchPlaceholder: '搜索编号、标题或客户',
    defaultSort: { id: 'number', dir: 'desc' },
    statusOf: (q) => quoteStatus(q),
    filters: [
      { id: 'open', label: '全部未结', match: (s) => OPEN.includes(s) },
      { id: 'draft', label: '草稿', match: (s) => s === 'draft' },
      { id: 'awaiting_response', label: '待回复', match: (s) => s === 'awaiting_response' },
      { id: 'changes_requested', label: '需修改', match: (s) => s === 'changes_requested' },
      { id: 'approved', label: '已批准', match: (s) => s === 'approved' },
      { id: 'converted', label: '已转化', match: (s) => s === 'converted' },
      { id: 'archived', label: '已归档', match: (s) => s === 'archived' },
      { id: 'all', label: '全部', match: () => true },
    ],
    stats: (all, statusOf) => {
      const since = addDays(app.today(), -30);
      const recent = all.filter((q) => localDate(q.sentAt) >= since);
      const converted = recent.filter((q) => ['approved', 'converted'].includes(statusOf(q)));
      const sum = (list) => list.reduce((s, q) => s + total(q), 0);
      const awaiting = all.filter((q) => statusOf(q) === 'awaiting_response');
      const approved = all.filter((q) => statusOf(q) === 'approved');
      return [
        { label: '待回复', value: formatMoneyShort(sum(awaiting)), sub: pluralize(awaiting.length, '份报价单'), filter: 'awaiting_response' },
        { label: '已批准，待排班', value: formatMoneyShort(sum(approved)), sub: pluralize(approved.length, '份报价单'), filter: 'approved', tone: approved.length ? 'success' : null },
        { label: '成交率', value: recent.length ? `${Math.round((converted.length / recent.length) * 100)}%` : '暂无', sub: '近 30 天已发送' },
        { label: '已发送', value: String(recent.length), sub: `近 30 天，${formatMoneyShort(sum(recent))}` },
      ];
    },
    searchText: (q) => `#${q.number} ${q.title || ''} ${clientName(lookup.client(q.clientId))}`,
    columns: (statusOf) => [
      { id: 'client', label: '客户', sort: (q) => clientName(lookup.client(q.clientId)).toLowerCase(), cls: 'primary-cell', render: (q) => h('span', clientName(lookup.client(q.clientId)), h('span.sub', { style: { display: 'block' } }, formatAddress(lookup.property(lookup.client(q.clientId), q.propertyId)) || '')) },
      { id: 'number', label: '报价单', sort: (q) => q.number, render: (q) => h('span', h('span', { style: { fontWeight: '600' } }, `#${q.number}`), h('span.sub', { style: { display: 'block' } }, q.title || '未命名')) },
      { id: 'created', label: '创建日期', sort: (q) => q.createdAt || '', render: (q) => h('span.nowrap', formatDate(q.createdAt)) },
      { id: 'status', label: '状态', sort: (q) => statusOf(q), render: (q) => statusPill(statusOf(q)) },
      { id: 'total', label: '合计', align: 'r', sort: (q) => total(q), render: (q) => h('span.money', money(total(q))) },
    ],
    mobile: (q, s) =>
      h(
        'a.mobile-row',
        { href: `#/quotes/${q.id}` },
        h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', clientName(lookup.client(q.clientId))), h('div.m-sub', `#${q.number} · ${q.title || '未命名'}`)),
        h('div.m-end', statusPill(s), h('span.money', { style: { fontSize: '13px', fontWeight: '600' } }, money(total(q)))),
      ),
    empty: { icon: 'file-pen', title: '创建您的第一份报价单', text: '通过报价单向客户清晰展示服务明细与费用。客户批准后，可一键转换为工单。' },
  });
}
