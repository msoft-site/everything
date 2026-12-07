/** Requests list. */
import { h } from '../ui/dom.js';
import { app, lookup } from '../app.js';
import { statusPill } from '../ui/components.js';
import { renderList } from './listview.js';
import { requestStatus } from '../core/status.js';
import { clientName, formatAddress } from '../core/format.js';
import { formatDate, addDays, timeAgo, localDate } from '../core/dates.js';

const OPEN = ['new', 'assessment_scheduled', 'assessment_overdue', 'assessment_complete'];

export function render(ctx) {
  return renderList(ctx, {
    coll: 'requests',
    title: '服务请求',
    newHref: '#/requests/new',
    newLabel: '新建服务请求',
    searchPlaceholder: '搜索标题、详情或客户',
    defaultSort: { id: 'received', dir: 'desc' },
    statusOf: (r) => requestStatus(r, app.today()),
    filters: [
      { id: 'open', label: '待处理', match: (s) => OPEN.includes(s) },
      { id: 'new', label: '新请求', match: (s) => s === 'new' },
      { id: 'assessment_scheduled', label: '已安排勘查', match: (s) => s === 'assessment_scheduled' },
      { id: 'assessment_overdue', label: '勘查逾期', match: (s) => s === 'assessment_overdue' },
      { id: 'assessment_complete', label: '勘查已完成', match: (s) => s === 'assessment_complete' },
      { id: 'converted', label: '已转化', match: (s) => s === 'converted' },
      { id: 'archived', label: '已归档', match: (s) => s === 'archived' },
      { id: 'all', label: '全部', match: () => true },
    ],
    stats: (all, statusOf) => {
      const since = addDays(app.today(), -30);
      const recent = all.filter((r) => localDate(r.createdAt) >= since);
      const converted = recent.filter((r) => statusOf(r) === 'converted');
      return [
        { label: '新请求', value: String(all.filter((r) => statusOf(r) === 'new').length), sub: '等待回复', filter: 'new' },
        { label: '现场勘查', value: String(all.filter((r) => statusOf(r) === 'assessment_scheduled').length), sub: '已安排', filter: 'assessment_scheduled' },
        { label: '已逾期', value: String(all.filter((r) => statusOf(r) === 'assessment_overdue').length), sub: '勘查日期已过', filter: 'assessment_overdue', tone: all.some((r) => statusOf(r) === 'assessment_overdue') ? 'danger' : null },
        { label: '转化率', value: recent.length ? `${Math.round((converted.length / recent.length) * 100)}%` : '暂无', sub: '近 30 天' },
      ];
    },
    searchText: (r) => `#${r.number} ${r.title || ''} ${r.details || ''} ${clientName(lookup.client(r.clientId))}`,
    columns: (statusOf) => [
      { id: 'client', label: '客户', sort: (r) => clientName(lookup.client(r.clientId)).toLowerCase(), cls: 'primary-cell', render: (r) => h('span', clientName(lookup.client(r.clientId)), h('span.sub', { style: { display: 'block' } }, formatAddress(lookup.property(lookup.client(r.clientId), r.propertyId)) || '')) },
      { id: 'title', label: '服务请求', sort: (r) => r.title || '', render: (r) => h('span', h('span', { style: { fontWeight: '600' } }, r.title || '未命名'), h('span.sub', { style: { display: 'block' } }, `#${r.number || ''} · ${r.source || ''}`)) },
      { id: 'received', label: '接收时间', sort: (r) => r.createdAt || '', render: (r) => h('span.nowrap', timeAgo(r.createdAt)) },
      { id: 'assessment', label: '现场勘查', sort: (r) => r.assessment?.date || '', render: (r) => (r.assessment?.date ? h('span.nowrap', formatDate(r.assessment.date)) : h('span.subtle', '无')) },
      { id: 'status', label: '状态', sort: (r) => statusOf(r), render: (r) => statusPill(statusOf(r)) },
    ],
    mobile: (r, s) =>
      h(
        'a.mobile-row',
        { href: `#/requests/${r.id}` },
        h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', r.title || '未命名'), h('div.m-sub', `${clientName(lookup.client(r.clientId))} · ${timeAgo(r.createdAt)}`)),
        h('div.m-end', statusPill(s)),
      ),
    empty: { icon: 'inbox', title: '暂无服务请求', text: '服务请求用于记录新收到的业务咨询。安排现场勘查后，可一键转为报价单或工单。' },
  });
}
