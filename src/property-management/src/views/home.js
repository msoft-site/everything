/** Dashboard: rent this month, what is owed, occupancy, and everything that needs attention. */
import { h, uniqueId } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { monthlyIncomeExpense } from '../core/financials.js';
import { app, lookup, occupancyMap, derived } from '../app.js';
import { emptyState, statusPill, stat, chips } from '../ui/components.js';
import { columnChart } from '../ui/chart.js';
import { addDays, diffDays, formatDate, relativeDay } from '../core/dates.js';
import { formatMoneyShort } from '../core/money.js';
import { displayName, personName, pluralize } from '../core/format.js';
import { ACC } from '../core/accounts.js';
import { billStatus } from '../core/ledger.js';
import { daysLeft, leaseStatus, renewalStatus } from '../core/leases.js';
import { occupancyStats, OPEN_WORK_ORDER, INCOMING_KINDS } from '../core/counts.js';
import { agingFor } from '../core/reports.js';
import { isOverdue, taskKindLabel } from '../core/status.js';
import { money } from './common.js';
import { calendarItems } from './calendar.js';
import { currentMember, relatedText } from './tasks/list.js';
import { toast } from '../ui/toast.js';


// ---- Pure calculations (unit tested) ---------------------------------------------

/** Rent and other charges posted this month, and what was collected against them. */
export function monthCollection(transactions, month) {
  let charged = 0;
  let collected = 0;
  for (const tx of transactions) {
    if (tx.voided || !tx.date || tx.date.slice(0, 7) !== month) continue;
    if (tx.kind === 'charge') {
      for (const l of tx.lines) if (l.accountId === ACC.ar && l.amount > 0 && l.forAccountId !== ACC.depositsHeld) charged += l.amount;
    } else if (tx.kind === 'payment') {
      for (const l of tx.lines) {
        // Everything received except money set aside as a security deposit.
        if ((l.accountId === ACC.ar && l.forAccountId !== ACC.depositsHeld) || l.accountId === ACC.prepaid) collected += -l.amount;
      }
    }
  }
  return { charged, collected };
}

/**
 * The date of the oldest charge a lease still owes (first in, first out),
 * or null when nothing is owed. Rent paid early is credit for the charges
 * that follow, and moving it onto a charge is not a new debt.
 */
export function oldestUnpaid(info, asOf = '9999-12-31') {
  return agingFor(info, asOf).oldest;
}

// ---- View ---------------------------------------------------------------------------

export function render(ctx) {
  const store = app.store;
  const today = app.today();
  const hour = new Date().getHours();
  const greeting = hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  const me = currentMember();
  const who = (me?.name || store.all('team').find((m) => /owner|所有者/i.test(m.role || ''))?.name || app.user?.username || '').split(' ')[0];

  const pay = async (leaseId) => {
    const m = await import('./transactions/dialogs.js');
    m.receivePaymentDialog(leaseId ? { leaseId } : {});
  };

  const header = h(
    'header.page-header',
    h('div.titles', h('div.subtle.home-date', formatDate(today, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })), h('h1', `${greeting}${who ? '，' + who : ''}`)),
    h(
      'div.actions.home-actions',
      h('button.btn', { type: 'button', onClick: () => pay() }, icon('hand-coins', 16), '记录收款'),
      h('a.btn', { href: '#/work-orders/new' }, icon('wrench', 16), h('span.hide-mobile', '新建工单'), h('span.show-mobile', '工单')),
      h('a.btn.primary', { href: '#/leases/new' }, icon('file-signature', 16), '新建租约'),
    ),
  );

  const leaseColls = ['leases', 'transactions', 'tenants', 'units', 'properties'];
  return {
    node: h(
      'div.page.home',
      header,
      ctx.live(() => kpis(), ['leases', 'transactions', 'units', 'properties', 'workOrders']),
      h(
        'div.home-grid',
        h(
          'div.home-col',
          ctx.live(() => balancesCard(pay), leaseColls),
          ctx.live(() => chartCard(), ['transactions', 'accounts']),
          ctx.live(() => expiringCard(), ['leases', 'tenants', 'units', 'properties']),
          ctx.live(() => upcomingCard(), ['leases', 'events', 'inspections', 'tenants', 'units']),
        ),
        h(
          'div.home-col',
          ctx.live(() => requestsCard(me), ['tasks', 'team', 'tenants', 'units', 'properties']),
          ctx.live(() => overdueTasksCard(), ['tasks', 'team']),
          ctx.live(() => applicationsCard(), ['applicants', 'units', 'properties']),
          ctx.live(() => vacancyCard(), ['units', 'leases', 'properties']),
          ctx.live(() => billsCard(), ['transactions', 'vendors']),
        ),
      ),
    ),
    title: '仪表盘',
  };
}

function homeCard({ title, icon: ic, href, linkLabel = '查看全部', body, extra, count }) {
  const id = uniqueId('hc');
  return h(
    'section.card.home-card',
    { 'aria-labelledby': id },
    h(
      'div.card-head',
      h('h2.grow', { id }, h('span.home-card-icon', { 'aria-hidden': 'true' }, icon(ic, 16)), title, count !== undefined ? h('span.count', ` ${count}`) : null),
      extra || null,
      href ? h('a.link-more', { href, 'aria-label': `${linkLabel}: ${title}` }, linkLabel, icon('arrow-right', 14)) : null,
    ),
    body,
  );
}

function kpis() {
  const store = app.store;
  const today = app.today();
  const ledger = app.ledger();
  const month = today.slice(0, 7);
  const { charged, collected } = derived('home.collection', ['transactions'], () => monthCollection(store.all('transactions'), month), { daily: true });
  let owed = 0;
  let owing = 0;
  for (const l of store.all('leases')) {
    if (l.draft) continue;
    const b = ledger.lease(l.id).balance;
    if (b > 0) {
      owed += b;
      owing++;
    }
  }
  const occ = occupancyStats(store, today);
  const wos = store.all('workOrders').filter((w) => OPEN_WORK_ORDER.has(w.status));
  const urgent = wos.filter((w) => w.priority === 'urgent').length;
  const pct = charged ? Math.min(100, Math.round((collected / charged) * 100)) : 0;

  const collectedTile = h(
    'a.stat.kpi-collected',
    { href: '#/leases' },
    h('span.stat-label', `${formatDate(today, { month: 'long' })}实收`),
    h('span.stat-value', money(collected)),
    h('span.stat-sub', charged ? `应收 ${money(charged)}，已收 ${pct}%` : '本月暂无应收账款'),
    h('span.kpi-progress', { role: 'progressbar', 'aria-label': '本月应收款项回收比例', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, h('span', { style: { width: `${pct}%` } })),
  );

  return h(
    'section.stats.home-kpis',
    { 'aria-label': '关键指标' },
    collectedTile,
    stat({ label: '未结欠款', value: money(owed), sub: owing ? `${owing} 份租约有欠款` : '所有租户均已结清', tone: owing ? 'danger' : 'success', href: '#/balances' }),
    stat({ label: '出租率', value: `${Math.round(occ.rate * 100)}%`, sub: `已租 ${occ.occupied} / 共 ${occ.units} 套单元`, href: '#/properties' }),
    stat({ label: '待处理工单', value: String(wos.length), sub: urgent ? `其中 ${urgent} 个紧急` : '暂无紧急工单', tone: urgent ? 'warning' : null, href: '#/work-orders' }),
  );
}

function balancesCard(pay) {
  const store = app.store;
  const today = app.today();
  const ledger = app.ledger();
  const rows = store
    .all('leases')
    .filter((l) => !l.draft)
    .map((l) => ({ lease: l, info: ledger.lease(l.id) }))
    .filter((r) => r.info.balance > 0)
    .sort((a, b) => b.info.balance - a.info.balance);
  const total = rows.reduce((s, r) => s + r.info.balance, 0);
  const body = rows.length
    ? h(
        'ul.home-list',
        rows.slice(0, 5).map(({ lease, info }) => {
          const since = oldestUnpaid(info);
          const late = since && since <= today ? diffDays(since, today) : 0;
          return h(
            'li.home-row',
            h(
              'a.home-row-main',
              { href: `#/leases/${lease.id}?tab=ledger` },
              h('span.home-row-title', lookup.leaseLabel(lease)),
              h('span.home-row-sub', [lookup.tenantNames(lease), leaseStatus(lease, today) === 'past' ? '历史租户' : ''].filter(Boolean).join(' · ') || '无租户'),
            ),
            h('span.home-row-end', h('span.num.owed', money(info.balance)), late ? h(`span.home-late${late > 30 ? '.bad' : ''}`, `逾期 ${late} 天`) : h('span.subtle', '待缴')),
            h('button.btn.sm.home-row-action', { type: 'button', 'aria-label': `为 ${lookup.leaseLabel(lease)} 记录收款`, onClick: () => pay(lease.id) }, icon('hand-coins', 14), h('span.hide-mobile', '收款')),
          );
        }),
      )
    : emptyState({ compact: true, icon: 'circle-check', title: '暂无未结欠款', text: '所有租户均已结清款项。', headingLevel: 3 });
  return homeCard({
    title: '未结欠款',
    icon: 'hand-coins',
    href: '#/balances',
    extra: rows.length ? h('span.home-total', money(total)) : null,
    body: [body, rows.length > 5 ? h('p.home-foot.subtle', `显示前 5 条，共 ${rows.length} 条`) : null],
  });
}

function chartCard() {
  const store = app.store;
  const data = derived('home.incomeExpense', ['transactions', 'accounts'], () => monthlyIncomeExpense(store, { months: 12, today: app.today() }), { daily: true });
  const any = data.some((d) => d.income || d.expense);
  const totalIncome = data.reduce((s, d) => s + d.income, 0);
  const totalExpense = data.reduce((s, d) => s + d.expense, 0);
  const body = any
    ? h(
        'div.card-body',
        h(
          'div.home-chart-summary',
          h('span', '总收入 ', h('strong', money(totalIncome))),
          h('span', '总支出 ', h('strong', money(totalExpense))),
          h('span', '净收益 ', h(`strong${totalIncome - totalExpense < 0 ? '.owed' : ''}`, money(totalIncome - totalExpense))),
        ),
        columnChart({
          title: '近 12 个月月度收支趋势',
          categories: data.map((d) => ({ label: formatDate(`${d.month}-01`, { month: 'short' }), values: [Math.max(0, d.income), Math.max(0, d.expense)] })),
          series: [
            { name: '收入', color: 'var(--series-1)' },
            { name: '支出', color: 'var(--series-2)' },
          ],
          format: money,
          short: (c) => formatMoneyShort(c),
          height: 220,
        }),
      )
    : emptyState({ compact: true, icon: 'chart', title: '暂无收支数据', text: '租金应收、应付账单与费用支出将按月统计显示在此处。', headingLevel: 3 });
  return homeCard({ title: '收支趋势', icon: 'chart', href: '#/financials', linkLabel: '财务概览', body });
}

let expiringBucket = '30';
function expiringCard() {
  const store = app.store;
  const today = app.today();
  const leases = store
    .all('leases')
    .filter((l) => leaseStatus(l, today) === 'active')
    .map((l) => ({ l, d: daysLeft(l, today) }))
    .filter((x) => x.d !== null && x.d <= 90)
    .sort((a, b) => a.d - b.d);
  const buckets = [
    { id: '30', label: '0 至 30 天', match: (d) => d <= 30 },
    { id: '60', label: '31 至 60 天', match: (d) => d > 30 && d <= 60 },
    { id: '90', label: '61 至 90 天', match: (d) => d > 60 },
  ];
  const wrap = h('div');
  const draw = () => {
    const b = buckets.find((x) => x.id === expiringBucket);
    const rows = leases.filter((x) => b.match(x.d));
    wrap.replaceChildren(
      h(
        'div.home-chips',
        chips({
          label: '到期时间范围',
          selected: expiringBucket,
          onSelect: (id) => {
            expiringBucket = id;
            draw();
          },
          items: buckets.map((x) => ({ id: x.id, label: x.label, count: leases.filter((y) => x.match(y.d)).length })),
        }),
      ),
      rows.length
        ? h(
            'ul.home-list',
            rows.slice(0, 6).map(({ l, d }) =>
              h(
                'li.home-row',
                h('a.home-row-main', { href: `#/leases/${l.id}` }, h('span.home-row-title', lookup.leaseLabel(l)), h('span.home-row-sub', `${lookup.tenantNames(l) || '无租户'} · ${formatDate(l.end)} 到期`)),
                h('span.home-row-end', statusPill(renewalStatus(l)), h('span.subtle', d === 0 ? '今天' : `${d} 天`)),
              ),
            ),
          )
        : h('p.home-empty', '该时间段内暂无到期租约。'),
    );
  };
  draw();
  return homeCard({ title: '即将到期租约', icon: 'calendar-clock', href: '#/renewals', linkLabel: '续租管理', body: leases.length ? wrap : emptyState({ compact: true, icon: 'calendar-check', title: '暂无即将到期的租约', text: '未来 90 天内到期的固定租期租约将显示在此处。', headingLevel: 3 }) });
}

function upcomingCard() {
  const today = app.today();
  const items = calendarItems(app.store, { from: today, to: addDays(today, 6), today, ledger: app.ledger() }).filter((i) => ['lease', 'event', 'inspection'].includes(i.type));
  const body = items.length
    ? h(
        'ul.home-list',
        items.slice(0, 8).map((it) => {
          const content = [h('span.home-row-main', h('span.home-row-title', it.title), it.sub ? h('span.home-row-sub', it.sub) : null), h('span.home-row-end', h('span.subtle.nowrap', relativeDay(it.date, today)))];
          return h('li.home-row', it.href ? h('a.home-row-link', { href: it.href }, content) : h('a.home-row-link', { href: '#/calendar' }, content));
        }),
      )
    : emptyState({ compact: true, icon: 'calendar-days', title: '本周暂无安排', text: '未来 7 天内暂无入住、退房、巡检或日程安排。', headingLevel: 3 });
  return homeCard({ title: '本周日程', icon: 'calendar-days', href: '#/calendar', linkLabel: '日程日历', body });
}

function requestsCard(me) {
  const store = app.store;
  const list = store
    .all('tasks')
    .filter((t) => INCOMING_KINDS.has(t.kind) && t.status === 'new')
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const accept = (t) => {
    store.patch('tasks', t.id, { status: 'in-progress', assigneeId: t.assigneeId || me?.id || null });
    toast(`已接单：${t.title}`, { action: { label: '撤销', run: () => store.patch('tasks', t.id, { status: 'new', assigneeId: t.assigneeId || null }) } });
  };
  const body = list.length
    ? h(
        'ul.home-list',
        list.slice(0, 5).map((t) =>
          h(
            'li.home-row',
            h('a.home-row-main', { href: `#/tasks/${t.id}` }, h('span.home-row-title', t.title), h('span.home-row-sub', [taskKindLabel(t.kind), relatedText(t)].filter(Boolean).join(' · '))),
            h('button.btn.sm.home-row-action', { type: 'button', 'aria-label': `受理 ${t.title}`, onClick: () => accept(t) }, icon('check', 14), '受理'),
          ),
        ),
      )
    : emptyState({ compact: true, icon: 'inbox', title: '暂无新请求', text: '来自住户和业主的新请求将显示在此处。', headingLevel: 3 });
  return homeCard({ title: '待受理请求', icon: 'inbox', href: '#/tasks?view=incoming', count: list.length || undefined, body });
}

function overdueTasksCard() {
  const store = app.store;
  const today = app.today();
  const list = store
    .all('tasks')
    .filter((t) => isOverdue(t, today))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const body = list.length
    ? h(
        'ul.home-list',
        list.slice(0, 5).map((t) =>
          h(
            'li.home-row',
            h('a.home-row-main', { href: `#/tasks/${t.id}` }, h('span.home-row-title', t.title), h('span.home-row-sub', [lookup.member(t.assigneeId)?.name || '未指派', relatedText(t)].filter(Boolean).join(' · '))),
            h('span.home-row-end', h('span.overdue.nowrap', relativeDay(t.dueDate, today))),
          ),
        ),
      )
    : emptyState({ compact: true, icon: 'check-check', title: '暂无逾期任务', text: '超过截止日期的待办任务将显示在此处。', headingLevel: 3 });
  return homeCard({ title: '逾期任务', icon: 'clock', href: '#/tasks?view=open', count: list.length || undefined, body });
}

function applicationsCard() {
  const store = app.store;
  const today = app.today();
  const list = store
    .all('applicants')
    .filter((a) => a.status === 'new' || a.status === 'screening')
    .sort((a, b) => (b.appliedOn || '').localeCompare(a.appliedOn || ''));
  const body = list.length
    ? h(
        'ul.home-list',
        list.slice(0, 5).map((a) =>
          h(
            'li.home-row',
            h('a.home-row-main', { href: `#/applicants/${a.id}` }, h('span.home-row-title', personName(a)), h('span.home-row-sub', a.unitId ? lookup.unitLabel(a.unitId) : '未选择单元')),
            h('span.home-row-end', statusPill(a.status), a.appliedOn ? h('span.subtle.nowrap', relativeDay(a.appliedOn, today)) : null),
          ),
        ),
      )
    : emptyState({ compact: true, icon: 'contact', title: '暂无待审核申请', text: '新提交和审核中的租房申请将显示在此处。', headingLevel: 3 });
  return homeCard({ title: '租房申请', icon: 'contact', href: '#/applicants', count: list.length || undefined, body });
}

function vacancyCard() {
  const store = app.store;
  const occ = occupancyMap();
  const today = app.today();
  const vacant = store.all('units').filter((u) => store.get('properties', u.propertyId)?.active !== false && !occ.get(u.id));
  const listed = vacant.filter((u) => u.listing?.listed);
  const upcoming = new Map();
  for (const l of store.all('leases')) if (!l.draft && leaseStatus(l, today) === 'future') upcoming.set(l.unitId, l);
  const body = vacant.length
    ? [
        h(
          'div.home-split',
          h('a.home-split-item', { href: '#/listings' }, h('span.home-split-num', String(listed.length)), h('span', '招租中')),
          h('a.home-split-item', { href: '#/listings' }, h('span.home-split-num', String(vacant.length - listed.length)), h('span', '未挂牌')),
        ),
        h(
          'ul.home-list',
          vacant.slice(0, 5).map((u) =>
            h(
              'li.home-row',
              h('a.home-row-main', { href: `#/units/${u.id}` }, h('span.home-row-title', lookup.unitLabel(u.id)), h('span.home-row-sub', upcoming.get(u.id) ? `${formatDate(upcoming.get(u.id).start)} 起租` : u.marketRent ? `市场租金 ${money(u.marketRent)}` : '空置')),
              h('span.home-row-end', statusPill(upcoming.get(u.id) ? 'future' : u.listing?.listed ? 'listed' : 'vacant')),
            ),
          ),
        ),
      ]
    : emptyState({ compact: true, icon: 'home', title: '全部已满租', text: '当前所有房源单元均在租约期内。', headingLevel: 3 });
  return homeCard({ title: '空置单元', icon: 'door', href: '#/listings', linkLabel: '招租房源', count: vacant.length || undefined, body });
}

/** "今天到期", "明天到期", "10月20日到期", "已逾期 6 天". */
export function dueText(due, today) {
  const n = diffDays(today, due);
  if (n < 0) return `已逾期 ${-n} 天`;
  if (n === 0) return '今天到期';
  if (n === 1) return '明天到期';
  return `${formatDate(due, { month: 'short', day: 'numeric' })} 到期`;
}

function billsCard() {
  const store = app.store;
  const today = app.today();
  const ledger = app.ledger();
  const horizon = addDays(today, 14);
  const list = store
    .all('transactions')
    .filter((t) => t.kind === 'bill' && !t.voided && t.dueDate && t.dueDate <= horizon)
    .map((t) => ({ t, info: ledger.bill(t.id) }))
    .filter((x) => x.info.balance > 0)
    .sort((a, b) => a.t.dueDate.localeCompare(b.t.dueDate));
  const overdueTotal = list.filter((x) => x.t.dueDate < today).reduce((s, x) => s + x.info.balance, 0);
  const body = list.length
    ? [
        overdueTotal ? h('p.home-alert', icon('alert', 14), `已逾期 ${money(overdueTotal)}`) : null,
        h(
          'ul.home-list',
          list.slice(0, 5).map(({ t, info }) => {
            const st = billStatus(t, info, today);
            const vendor = store.get('vendors', t.vendorId);
            return h(
              'li.home-row',
              h('a.home-row-main', { href: `#/bills/${t.id}` }, h('span.home-row-title', vendor ? displayName(vendor) : '供应商'), h('span.home-row-sub', t.memo || t.ref || '应付账单')),
              h('span.home-row-end', h('span.num', money(info.balance)), h(`span.nowrap${st === 'overdue' ? '.overdue' : '.subtle'}`, dueText(t.dueDate, today))),
            );
          }),
        ),
      ]
    : emptyState({ compact: true, icon: 'receipt', title: '近期无待付账单', text: '未来两周内到期的未付账单将显示在此处。', headingLevel: 3 });
  return homeCard({ title: '待付账单', icon: 'receipt', href: '#/bills', count: list.length || undefined, body });
}

