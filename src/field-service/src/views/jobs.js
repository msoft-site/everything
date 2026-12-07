/** Jobs list. */
import { h } from '../ui/dom.js';
import { app, lookup } from '../app.js';
import { statusPill } from '../ui/components.js';
import { renderList } from './listview.js';
import { jobStatus, openVisits, amountToInvoice } from '../core/status.js';
import { computeTotals } from '../core/totals.js';
import { clientName, formatAddress, pluralize } from '../core/format.js';
import { formatDate, relativeDay } from '../core/dates.js';
import { describeSchedule } from '../core/recurrence.js';
import { money, teamAvatars } from './common.js';
import { formatMoneyShort } from '../core/money.js';

const ACTIVE = ['late', 'today', 'upcoming', 'unscheduled', 'active'];

function nextVisit(job) {
  return openVisits(job).find((v) => v.date) || null;
}

export function render(ctx) {
  const total = (j) => computeTotals(j).total;
  const today = app.today();
  return renderList(ctx, {
    coll: 'jobs',
    title: '工单',
    newHref: '#/jobs/new',
    newLabel: '新建工单',
    watch: ['invoices'],
    searchPlaceholder: '搜索编号、标题或客户',
    defaultSort: { id: 'next', dir: 'asc' },
    statusOf: (j) => jobStatus(j, app.today(), app.store.all('invoices')),
    filters: [
      { id: 'active', label: '进行中', match: (s) => ACTIVE.includes(s) },
      { id: 'requires_invoicing', label: '待开票', match: (s) => s === 'requires_invoicing' },
      { id: 'late', label: '已逾期', match: (s) => s === 'late' },
      { id: 'today', label: '今日上门', match: (s) => s === 'today' },
      { id: 'upcoming', label: '即将上门', match: (s) => s === 'upcoming' },
      { id: 'unscheduled', label: '待排班', match: (s) => s === 'unscheduled' },
      { id: 'recurring', label: '定期工单', match: (s, j) => ACTIVE.includes(s) && j.schedule?.repeat && j.schedule.repeat !== 'none' },
      { id: 'completed', label: '已完成', match: (s) => s === 'completed' },
      { id: 'archived', label: '已归档', match: (s) => s === 'archived' },
      { id: 'all', label: '全部', match: () => true },
    ],
    stats: (all, statusOf) => {
      const by = (s) => all.filter((j) => statusOf(j) === s);
      const toInvoice = by('requires_invoicing');
      const late = by('late');
      const active = all.filter((j) => ACTIVE.includes(statusOf(j)));
      const unscheduled = by('unscheduled');
      return [
        { label: '待开票', value: formatMoneyShort(toInvoice.reduce((s, j) => s + amountToInvoice(j), 0)), sub: pluralize(toInvoice.length, '个工单'), filter: 'requires_invoicing', tone: toInvoice.length ? 'warning' : null },
        { label: '已逾期', value: String(late.length), sub: '上门日期已过', filter: 'late', tone: late.length ? 'danger' : null },
        { label: '进行中', value: String(active.length), sub: '已排班或执行中', filter: 'active' },
        { label: '待排班', value: String(unscheduled.length), sub: '需要安排日期', filter: 'unscheduled' },
      ];
    },
    searchText: (j) => `#${j.number} ${j.title || ''} ${clientName(lookup.client(j.clientId))}`,
    columns: (statusOf) => [
      { id: 'client', label: '客户', sort: (j) => clientName(lookup.client(j.clientId)).toLowerCase(), cls: 'primary-cell', render: (j) => h('span', clientName(lookup.client(j.clientId)), h('span.sub', { style: { display: 'block' } }, formatAddress(lookup.property(lookup.client(j.clientId), j.propertyId)) || '')) },
      { id: 'number', label: '工单', sort: (j) => j.number, render: (j) => h('span', h('span', { style: { fontWeight: '600' } }, `#${j.number}`), h('span.sub', { style: { display: 'block' } }, j.title || '未命名')) },
      {
        id: 'next',
        label: '排班日程',
        sort: (j) => nextVisit(j)?.date || (j.closedAt ? 'zz' : 'zy'),
        render: (j) => {
          const v = nextVisit(j);
          const recurring = j.schedule?.repeat && j.schedule.repeat !== 'none';
          return h('span', h('span.nowrap', v ? relativeDay(v.date, today) : j.schedule?.start ? '无待办上门' : '待排班'), recurring ? h('span.sub', { style: { display: 'block' } }, describeSchedule(j.schedule, { end: false })) : null);
        },
      },
      { id: 'team', label: '团队', render: (j) => teamAvatars(j.assignees || []) },
      { id: 'status', label: '状态', sort: (j) => statusOf(j), render: (j) => statusPill(statusOf(j)) },
      { id: 'total', label: '合计', align: 'r', sort: (j) => total(j), render: (j) => h('span.money', money(total(j))) },
    ],
    mobile: (j, s) => {
      const v = nextVisit(j);
      return h(
        'a.mobile-row',
        { href: `#/jobs/${j.id}` },
        h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', clientName(lookup.client(j.clientId))), h('div.m-sub', `#${j.number} · ${j.title || '未命名'}`), h('div.m-sub', v ? `下次上门：${formatDate(v.date)}` : '暂无后续上门')),
        h('div.m-end', statusPill(s), h('span.money', { style: { fontSize: '13px', fontWeight: '600' } }, money(total(j)))),
      );
    },
    empty: { icon: 'hammer', title: '创建您的第一个工单', text: '工单用于管理已承接的业务：安排上门日程、指派服务团队以及跟踪开票进度。' },
  });
}
