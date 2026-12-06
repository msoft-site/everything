import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { vehicleName, formatDecimal, pluralize, METER_UNITS } from '../core/format.js';
import { formatDate, relativeDays, addDays, lastMonths, monthShort, addInterval, formatTime } from '../core/dates.js';
import { reminderState, renewalState } from '../core/reminders.js';
import { issueOverdue, vehicleStatusMeta } from '../core/status.js';
import { costLines, monthlyCosts, sumBy, usageByVehicle } from '../core/costs.js';
import { inspectionsDue } from '../core/inspections.js';
import { formatMoneyShort } from '../core/money.js';
import { columnChart, stackBar } from '../ui/chart.js';
import { statusPill, pill } from '../ui/components.js';
import { money, vehicleThumb, miniEmpty, operatorOf } from './common.js';

const TONE_COLORS = { green: 'var(--success)', orange: 'var(--warning)', red: 'var(--danger)', blue: 'var(--info)', gray: 'var(--neutral)', purple: 'var(--purple)', teal: 'var(--teal)' };

export function render(ctx) {
  const greeting = (() => {
    const hr = new Date().getHours();
    return hr < 12 ? '早上好' : hr < 18 ? '下午好' : '晚上好';
  })();
  const header = ctx.live(
    () =>
      h(
        'header.page-header',
        h('div.titles', h('h1', app.settings().company.name || '车队概览'), h('div.subtitle', `${greeting}${app.user ? `，${app.user.username}` : ''}。以下是车队今日运行概况（${formatDate(app.today(), { weekday: 'long', month: 'long', day: 'numeric' })}）。`)),
        h(
          'div.actions',
          canEdit('inspections') ? h('a.btn', { href: '#/inspections/start' }, icon('clipboard-check', 16), '开始点检') : null,
          canEdit('issues') ? h('a.btn', { href: '#/issues/new' }, icon('warning', 16), '上报故障') : null,
          canEdit('fuel') ? h('a.btn', { href: '#/fuel/new' }, icon('fuel', 16), '新增油耗') : null,
        ),
      ),
    ['settings'],
  );
  const body = ctx.live(draw, ['vehicles', 'issues', 'reminders', 'renewals', 'workOrders', 'inspections', 'inspectionForms', 'fuel', 'serviceEntries', 'expenses', 'meters', 'settings', 'parts', 'assignments', 'contacts']);
  return { node: h('div.page.dashboard', header, body), title: '仪表盘' };
}

function draw() {
  const store = app.store;
  const s = app.settings();
  const today = app.today();
  const vehicles = store.all('vehicles').filter((v) => !v.archived);
  if (!vehicles.length) return welcome();
  const vIds = new Set(vehicles.map((v) => v.id));

  // ---- Needs attention ----
  const issues = store.all('issues').filter((i) => i.status === 'open' && vIds.has(i.vehicleId));
  const overdueIssues = issues.filter((i) => issueOverdue(i, today, lookup.vehicle(i.vehicleId)));
  const rem = store.all('reminders').filter((r) => !r.archived && vIds.has(r.vehicleId)).map((r) => ({ r, st: reminderState(r, lookup.vehicle(r.vehicleId), today, s) }));
  const remOver = rem.filter((x) => x.st.status === 'overdue');
  const remSoon = rem.filter((x) => x.st.status === 'due_soon');
  const remVehOver = new Set(remOver.map((x) => x.r.vehicleId)).size;
  const remVehSoon = new Set(remSoon.map((x) => x.r.vehicleId)).size;
  // As in Needs attention: renewals of archived or deleted vehicles and contacts are left out.
  const activeOwner = (r) => (r.kind === 'contact' ? lookup.contact(r.contactId) && !lookup.contact(r.contactId).archived : vIds.has(r.vehicleId));
  const ren = store.all('renewals').filter((r) => !r.done && activeOwner(r)).map((r) => ({ r, st: renewalState(r, today, s) }));
  const renOver = ren.filter((x) => x.st.status === 'overdue');
  const renSoon = ren.filter((x) => x.st.status === 'due_soon');
  const wos = store.all('workOrders').filter((w) => w.status !== 'completed' && w.status !== 'cancelled' && vIds.has(w.vehicleId));
  const due = inspectionsDue(store.all('inspectionForms'), vehicles.filter((v) => vehicleStatusMeta(s, v.status).id === 'active' || v.status === 'active'), store.all('inspections'), today, addInterval);
  const overdueInsp = due.filter((d) => d.overdue);
  const recentSubs = store.all('inspections').filter((i) => i.date >= addDays(today, -6));
  const failedRecent = recentSubs.reduce((n, i) => n + (i.failed || 0), 0);

  const attention = h(
    'section.dash-section',
    { 'aria-labelledby': 'dash-attn' },
    h('div.dash-section-head', h('h2#dash-attn', '待办事项'), h('span.subtle', '需要及时处理以保障车辆正常运营的事项')),
    h(
      'div.tile-grid',
      tile('未解决故障', '#/issues', [num(issues.length, '未解决', issues.length ? 'orange' : null), num(overdueIssues.length, '已逾期', overdueIssues.length ? 'red' : null)]),
      tile('维保提醒', '#/reminders', [num(remVehOver, '逾期车辆', remVehOver ? 'red' : null), num(remVehSoon, '即将到期', remVehSoon ? 'orange' : null)]),
      tile('证件续期', '#/renewals', [num(renOver.length, '已逾期', renOver.length ? 'red' : null), num(renSoon.length, '即将到期', renSoon.length ? 'orange' : null)]),
      tile('维修工单', '#/work-orders', [num(wos.filter((w) => w.status === 'open').length, '待处理', null), num(wos.filter((w) => w.status === 'in_progress').length, '进行中', null), num(wos.filter((w) => w.status === 'on_hold').length, '已挂起', wos.some((w) => w.status === 'on_hold') ? 'orange' : null)]),
      tile('近7天巡检', '#/inspections', [num(recentSubs.length, '已提交', null), num(failedRecent, '不合格项', failedRecent ? 'red' : null)]),
      tile('计划点检', '#/inspection-forms', [num(overdueInsp.length, '已逾期', overdueInsp.length ? 'red' : null), num(due.filter((d) => d.dueDate === today).length, '今日到期', null)]),
    ),
  );

  // ---- Fleet status ----
  const statusParts = s.vehicleStatuses.map((st) => ({ label: st.label, value: vehicles.filter((v) => v.status === st.id).length, color: TONE_COLORS[st.color] || 'var(--neutral)', href: `#/vehicles?f_status=${st.id}` }));
  // Today's operator from the assignments; the stored one goes stale as days pass.
  const assigned = vehicles.filter((v) => operatorOf(v)).length;
  const fleetCard = h(
    'section.card.panel',
    { 'aria-labelledby': 'dash-fleet' },
    h('div.card-head', h('h2.grow#dash-fleet', '车辆状态'), h('a.btn.sm.ghost', { href: '#/vehicles' }, '查看全部')),
    h(
      'div.card-body',
      stackBar(statusParts, { label: '各状态车辆分布' }),
      h('div.metric-row.top-gap', metricBox('车辆总数', vehicles.length), metricBox('已分配', assigned), metricBox('未分配', vehicles.length - assigned)),
    ),
  );

  // ---- Costs ----
  const lines = costLines({ fuel: store.all('fuel'), serviceEntries: store.all('serviceEntries'), expenses: store.all('expenses') }).filter((l) => vIds.has(l.vehicleId));
  const months = lastMonths(today, 6);
  const series = monthlyCosts(lines, months);
  const m0 = `${today.slice(0, 7)}-01`;
  const prevStart = `${months[4]}-01`;
  const thisMonth = sumBy(lines, m0, today);
  const prevEnd = addDays(m0, -1);
  const lastMonth = sumBy(lines, prevStart, prevEnd);
  // The trend compares this month so far with the same days of last month;
  // against all of last month it would read as a drop for most of the month.
  const sameDay = `${months[4]}-${today.slice(8, 10)}`;
  const lastMonthToDate = sumBy(lines, prevStart, sameDay < prevEnd ? sameDay : prevEnd);
  // Cost per mile (or km) covers vehicles measured in the fleet's distance
  // unit; hour meters and vehicles in the other unit would mix units.
  const unit = s.units.distance;
  const unitLabel = METER_UNITS[unit]?.short || unit;
  const inUnit = (id) => (lookup.vehicle(id)?.meterUnit || unit) === unit;
  const usage = usageByVehicle(store.all('meters').filter((m) => vIds.has(m.vehicleId) && inUnit(m.vehicleId)), addDays(today, -30), today);
  const dist = [...usage.values()].reduce((a, b) => a + b, 0);
  const cost30 = sumBy(lines.filter((l) => inUnit(l.vehicleId)), addDays(today, -30), today);
  const costCard = h(
    'section.card.panel.span-2',
    { 'aria-labelledby': 'dash-cost' },
    h('div.card-head', h('h2.grow#dash-cost', '运营成本'), h('a.btn.sm.ghost', { href: '#/reports/costs' }, '成本报表')),
    h(
      'div.card-body',
      h(
        'div.metric-row',
        metricBox('本月', money(thisMonth), lastMonthToDate ? trend(thisMonth, lastMonthToDate) : null),
        metricBox('上月', money(lastMonth)),
        metricBox(`近30天单位成本 (/${unitLabel})`, dist > 0 ? money(Math.round(cost30 / dist)) : '-'),
        metricBox(`近30天行驶里程`, dist ? `${Math.round(dist).toLocaleString()} ${unitLabel}` : '-'),
      ),
      columnChart({
        title: '月度运营成本',
        categories: months.map((m, i) => ({ label: monthShort(m).split(' ')[0], full: monthShort(m), values: [series.fuel[i], series.service[i], series.other[i]] })),
        series: [
          { name: '油电费用', color: 'var(--series-1)' },
          { name: '维保费用', color: 'var(--series-2)' },
          { name: '其他费用', color: 'var(--series-3)' },
        ],
        stacked: true,
        height: 220,
        format: (c) => money(c),
        short: (c) => formatMoneyShort(c),
      }),
    ),
  );

  // ---- Lists ----
  const order = { overdue: 0, due_soon: 1, snoozed: 2, upcoming: 3 };
  const upcoming = rem
    .filter((x) => x.st.status === 'overdue' || x.st.status === 'due_soon')
    .sort((a, b) => order[a.st.status] - order[b.st.status] || String(a.st.nextDate || '').localeCompare(String(b.st.nextDate || '')))
    .slice(0, 6);
  const serviceCard = listPanel(
    '即将到期的维保',
    '#/reminders',
    upcoming.map(({ r, st }) => {
      const v = lookup.vehicle(r.vehicleId);
      return h('a.dash-row', { href: `#/reminders/${r.id}` }, vehicleThumb(v, 'sm'), h('span.grow.truncate', h('span.row-title', lookup.taskName(r.taskId) || '维保'), h('span.row-sub', vehicleName(v))), h('span.row-end', statusPill('reminder', st.status), h('span.row-sub', st.nextDate ? relativeDays(st.nextDate, today) : '')));
    }),
    '近期暂无到期维保。',
  );
  const pr = { critical: 0, high: 1, medium: 2, low: 3, none: 4 };
  const issueCard = listPanel(
    '未解决故障',
    '#/issues',
    [...issues]
      .sort((a, b) => pr[a.priority] - pr[b.priority] || String(b.reportedDate).localeCompare(String(a.reportedDate)))
      .slice(0, 6)
      .map((i) => h('a.dash-row', { href: `#/issues/${i.id}` }, vehicleThumb(lookup.vehicle(i.vehicleId), 'sm'), h('span.grow.truncate', h('span.row-title', `#${i.number} ${i.summary}`), h('span.row-sub', vehicleName(lookup.vehicle(i.vehicleId)))), h('span.row-end', statusPill('priority', i.priority), h('span.row-sub', relativeDays(i.reportedDate, today))))),
    '暂无未解决故障。',
  );
  const subs = [...store.all('inspections')].sort((a, b) => String(b.submittedAt || b.date).localeCompare(String(a.submittedAt || a.date))).slice(0, 6);
  const inspCard = listPanel(
    '最近巡检记录',
    '#/inspections',
    subs.map((i) => h('a.dash-row', { href: `#/inspections/${i.id}` }, vehicleThumb(lookup.vehicle(i.vehicleId), 'sm'), h('span.grow.truncate', h('span.row-title', vehicleName(lookup.vehicle(i.vehicleId))), h('span.row-sub', `${i.formName}${i.by ? ` · ${i.by}` : ''}`)), h('span.row-end', i.failed ? pill(`${i.failed} 项不合格`, 'red') : pill('合格', 'green'), h('span.row-sub', `${relativeDays(i.date, today)}${i.submittedAt || i.startedAt ? ` ${localTime(i.submittedAt || i.startedAt)}` : ''}`)))),
    '暂无巡检记录。',
  );
  const renewalCard = listPanel(
    '即将到期的证件',
    '#/renewals',
    // Most overdue first, then the soonest due.
    [...renOver, ...renSoon]
      .sort((a, b) => String(a.r.dueDate || '').localeCompare(String(b.r.dueDate || '')))
      .slice(0, 6)
      .map(({ r, st }) => {
        const owner = r.kind === 'contact' ? lookup.contactName(r.contactId) : vehicleName(lookup.vehicle(r.vehicleId));
        return h('a.dash-row', { href: r.kind === 'contact' ? '#/contact-renewals' : '#/renewals' }, h('span.row-icon', icon(r.kind === 'contact' ? 'id-card' : 'calendar-clock', 16)), h('span.grow.truncate', h('span.row-title', r.type), h('span.row-sub', owner)), h('span.row-end', statusPill('reminder', st.status), h('span.row-sub', relativeDays(r.dueDate, today))));
      }),
    '未来两周内暂无到期证件。',
  );

  return h('div.dash', attention, h('div.dash-grid', costCard, fleetCard, serviceCard, issueCard, inspCard, renewalCard));
}

/** Local time of day from a UTC timestamp ("2026-10-12T16:40:00Z"). */
function localTime(iso) {
  return formatTime(new Date(iso).toTimeString().slice(0, 5));
}

function tile(title, href, nums) {
  return h('a.tile', { href }, h('span.tile-title', title, icon('chevron-right', 15)), h('span.tile-nums', nums));
}

function num(n, label, tone) {
  return h(`span.tile-num${tone ? '.tone-' + tone : ''}`, h('span.tile-value', String(n)), h('span.tile-label', label));
}

function metricBox(label, value, extra = null) {
  return h('div.metric', h('span.metric-label', label), h('span.metric-value', value), extra);
}

function trend(now, before) {
  const pct = ((now - before) / before) * 100;
  if (!Number.isFinite(pct)) return null;
  const up = pct > 0;
  return h(`span.trend.${up ? 'up' : 'down'}`, icon(up ? 'trending-up' : 'trending-down', 14), `较上月同期${up ? '增长' : '下降'} ${formatDecimal(Math.abs(pct), 0)}%`);
}

function listPanel(title, href, rows, empty) {
  return h('section.card.panel', { 'aria-label': title }, h('div.card-head', h('h2.grow', title), h('a.btn.sm.ghost', { href }, '查看全部')), h('div.card-body.flush', rows.length ? h('div.dash-list', rows) : miniEmpty(empty)));
}

function welcome() {
  const step = (n, ic, title, text, href, label) => h('li.step', h('span.step-num', String(n)), h('div.grow', h('h3', icon(ic, 16), title), h('p', text)), h('a.btn.sm', { href }, label));
  return h(
    'div.getting-started',
    h('section.card.panel', h('div.card-head', h('h2.grow', '开始配置您的车队')), h(
      'div.card-body',
      h('p.muted', '只需几步，仪表盘即可自动呈现完整的车队数据。'),
      h(
        'ol.steps',
        step(1, 'truck', '添加车辆', '逐台录入车辆信息，或通过 CSV 表格批量导入。', '#/vehicles/new', '添加车辆'),
        step(2, 'users', '添加驾驶员与技师', '可为联系人分配车辆、指派维修工单，并跟踪驾驶证等证件到期。', '#/contacts/new', '添加联系人'),
        step(3, 'clipboard-check', '配置点检表单', '一键使用预设的出车前检查表，或自定义检查项。', '#/inspection-forms', '点检表单'),
        step(4, 'bell', '安排预防性维保', '按时间或里程创建维保提醒，或为多台车辆批量应用维保方案。', '#/service-programs', '维保方案'),
        step(5, 'users', '邀请团队成员', '驾驶员可使用自己的账号登录，随时提交点检、加油和故障上报。', '#/settings/team', '团队协作'),
      ),
    )),
  );
}

export { pluralize };
