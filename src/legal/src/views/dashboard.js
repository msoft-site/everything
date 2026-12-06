/**
 * Dashboard. Personal: today's agenda, my hours against target, firm billing
 * at a glance, recent matters with one-click timers, and upcoming
 * deadlines. Firm: firm-wide hours by person, receivables, and collections.
 */
import '../styles/calendar-tasks.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, meId } from '../app.js';
import { pageHeader, tabs, card, stat, meter, emptyState, avatar } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { startTimerOn } from '../ui/timer.js';
import { openActivityDialog, openTaskDialog, openEventDialog, toggleTask } from './dialogs.js';
import { matterLink, dueLabel, priorityPill, moneyCell } from './common.js';
import { activityAmount, billStatus, billTotals, billBalance, agingBuckets, accountBalance } from '../core/finance.js';
import { formatMoney, formatMoneyShort } from '../core/money.js';
import { formatHoursDecimal } from '../core/duration.js';
import { addDays, namedRange, formatDate, formatTime, diffDays, startOfMonth, endOfMonth } from '../core/dates.js';
import { matterLabel, colorFor, pluralize } from '../core/format.js';
import { where } from '../core/derive.js';

export function render(ctx) {
  const store = app.store;
  let tab = ctx.query.tab === 'firm' ? 'firm' : 'personal';
  const body = h('div.dash-body#dash-panel', { role: 'tabpanel' });

  const header = pageHeader({
    title: '仪表盘',
    subtitle: formatDate(app.today(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    actions: [
      h('button.btn', { type: 'button', onClick: () => openTaskDialog() }, icon('square-check', 16), h('span.hide-sm', '新建任务')),
      h('button.btn.primary', { type: 'button', onClick: () => openActivityDialog({ kind: 'time' }) }, icon('clock', 16), '记录工时'),
    ],
    tabs: tabs({
      label: '仪表盘',
      panelId: body.id,
      selected: tab,
      items: [
        { id: 'personal', label: '个人' },
        { id: 'firm', label: '律所' },
      ],
      onSelect: (id) => {
        tab = id;
        setQuery({ tab: id === 'firm' ? 'firm' : '' });
        draw();
      },
    }),
  });

  function draw() {
    body.setAttribute('aria-label', tab === 'firm' ? '律所' : '个人');
    body.replaceChildren(tab === 'firm' ? firmView(ctx) : personalView(ctx));
  }
  draw();

  return { title: '仪表盘', node: h('div.page.dash', header, body) };
}

// ---- Personal ------------------------------------------------------------------------

function personalView(ctx) {
  const me = app.me();
  return h(
    'div.dash-grid',
    !me ? h('div.notice.info.dash-span', icon('info', 16), h('span', '将自己添加为律所用户以追踪您的工时和任务。', h('a', { href: '#/settings/users' }, '打开律所用户设置'))) : null,
    h(
      'div.dash-col',
      ctx.live(() => agendaCard(), ['tasks', 'events', 'matters', 'users']),
      ctx.live(() => recentMattersCard(), ['activities', 'matters', 'contacts']),
    ),
    h(
      'div.dash-col',
      ctx.live(() => hoursCard(), ['activities', 'users', 'settings']),
      ctx.live(() => billingTiles(), ['bills', 'payments', 'transactions', 'accounts']),
      ctx.live(() => deadlinesCard(), ['matters', 'events']),
    ),
  );
}

function agendaCard() {
  const store = app.store;
  const today = app.today();
  const me = meId();
  const tasks = store
    .all('tasks')
    .filter((t) => !t.done && t.dueDate && t.dueDate <= today && (!me || t.assigneeId === me))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.priority === 'high' ? -1 : 0));
  const events = where(store, 'events', 'date', today)
    .filter((e) => !me || !(e.attendeeIds || []).length || e.attendeeIds.includes(me))
    .slice()
    .sort((a, b) => (a.allDay ? -1 : b.allDay ? 1 : String(a.start).localeCompare(String(b.start))));
  const overdue = tasks.filter((t) => t.dueDate < today).length;

  const taskList = tasks.length
    ? h(
        'ul.dash-list',
        tasks
          .slice(0, 8)
          .map((t) =>
            h(
              'li.dash-task',
              h('button.task-check', { type: 'button', 'aria-pressed': 'false', 'aria-label': `标记为已完成：${t.name}`, title: '标记为已完成', onClick: () => toggleTask(t) }, icon('check', 14)),
              h(
                'div.grow',
                h('button.task-name', { type: 'button', onClick: () => openTaskDialog({ task: t }) }, h('span.task-title', t.name)),
                h('div.dash-meta', dueLabel(t, today), t.matterId ? matterLink(t.matterId, { short: true }) : null, priorityPill(t.priority)),
              ),
            ),
          ),
        tasks.length > 8 ? h('li.dash-more', h('a', { href: '#/tasks?due=due' }, `查看全部 ${tasks.length} 项任务`)) : null,
      )
    : h('div.dash-empty', icon('circle-check', 18), h('span', '今日无到期任务。'));

  const eventList = events.length
    ? h(
        'ul.dash-list',
        events.map((e) =>
          h(
            'li',
            h(
              'button.dash-event',
              { type: 'button', onClick: () => openEventDialog({ event: e }) },
              h('span.dash-event-time', e.allDay || !e.start ? '全天' : formatTime(e.start)),
              h('span.grow', h('span.dash-event-title', e.title), h('span.dash-event-sub', [e.location, e.matterId ? matterLabel(lookup.matter(e.matterId)) : ''].filter(Boolean).join(' · '))),
            ),
          ),
        ),
      )
    : h('div.dash-empty', icon('calendar', 18), h('span', '今日暂无日程安排。'));

  return card({
    title: '今日议程',
    actions: h('a.btn.sm.ghost', { href: '#/calendar' }, '日程安排', icon('arrow-right', 14)),
    body: h(
      'div.agenda-split',
      h(
        'section',
        { 'aria-label': '到期任务' },
        h('h3.dash-sub', icon('list-checks', 15), '到期任务', h('span.count', String(tasks.length)), overdue ? h('span.pill.danger', `${overdue} 项逾期`) : null),
        taskList,
      ),
      h('section', { 'aria-label': '今日日程' }, h('h3.dash-sub', icon('calendar', 15), '今日日程', h('span.count', String(events.length))), eventList),
    ),
  });
}

/** Billable hours per day for my last 7 days, plus totals for today, week, and month. */
function myHours() {
  const store = app.store;
  const me = meId();
  const today = app.today();
  const ws = app.settings().weekStart;
  const [wa, wb] = namedRange('week', today, ws);
  const [ma, mb] = namedRange('month', today, ws);
  const from7 = addDays(today, -6);
  const days = new Map();
  for (let i = 0; i < 7; i++) days.set(addDays(from7, i), { billable: 0, other: 0 });
  const t = { today: 0, week: 0, month: 0, monthValue: 0, monthAll: 0, weekValue: 0 };
  for (const a of me ? where(store, 'activities', 'userId', me) : []) {
    if (a.kind !== 'time') continue;
    const min = Number(a.minutes) || 0;
    const billable = a.billable !== false && !!a.matterId;
    const d = days.get(a.date);
    if (d) d[billable ? 'billable' : 'other'] += min;
    if (a.date >= ma && a.date <= mb) {
      t.monthAll += min;
      if (billable) {
        t.month += min;
        t.monthValue += activityAmount(a);
      }
    }
    if (!billable) continue;
    if (a.date === today) t.today += min;
    if (a.date >= wa && a.date <= wb) {
      t.week += min;
      t.weekValue += activityAmount(a);
    }
  }
  return { ...t, days };
}

function hoursCard() {
  const me = app.me();
  const h7 = myHours();
  const target = Number(me?.targetHours) || 0;
  const pct = target ? (h7.month / 60 / target) * 100 : 0;
  // Pace: share of the month's working days elapsed.
  const today = app.today();
  const dayOfMonth = diffDays(startOfMonth(today), today) + 1;
  const monthDays = diffDays(startOfMonth(today), endOfMonth(today)) + 1;
  const expected = target ? (target * dayOfMonth) / monthDays : 0;
  const onPace = !target || h7.month / 60 >= expected * 0.95;
  return card({
    title: '我的可计费工时',
    actions: h('a.btn.sm.ghost', { href: '#/activities' }, '工时与费用', icon('arrow-right', 14)),
    body: h(
      'div.stack',
      h('div.hours-stats', hourStat('今日', h7.today), hourStat('本周', h7.week, formatMoney(h7.weekValue)), hourStat('本月', h7.month, formatMoney(h7.monthValue))),
      target
        ? h(
            'div.target',
            h('div.target-row', h('span', '月度目标'), h('span.num', h('strong', formatHoursDecimal(h7.month, 1)), ` / ${target} 小时`)),
            meter(pct, { label: '月度可计费工时目标进度', tone: pct >= 100 ? 'success' : onPace ? 'accent' : 'warning' }),
            h('div.subtle.small', onPace ? '本月进度正常。' : `落后进度 ${Math.max(0, expected - h7.month / 60).toFixed(1)} 小时。`),
          )
        : h('div.subtle.small', me ? '可在“设置 · 律所用户”中为您自己设定月度工时目标。' : ''),
      weekChart(h7.days),
    ),
  });
}

function hourStat(label, minutes, sub) {
  return h('div.hour-stat', h('span.stat-label', label), h('span.hour-value', formatHoursDecimal(minutes, 1), h('span.unit', '小时')), sub ? h('span.stat-sub', sub) : null);
}

/** Seven-day stacked bar chart of hours (billable and other), drawn as SVG. */
function weekChart(days) {
  const W = 320;
  const H = 120;
  const padB = 20;
  const entries = [...days.entries()];
  const max = Math.max(4 * 60, ...entries.map(([, v]) => v.billable + v.other));
  const bw = 26;
  const gap = (W - bw * 7) / 7;
  const today = app.today();
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'week-chart', role: 'img' });
  const desc = entries.map(([d, v]) => `${formatDate(d, { weekday: 'short' })} 可计费 ${formatHoursDecimal(v.billable, 1)} 小时，其他 ${formatHoursDecimal(v.other, 1)} 小时`).join('；');
  svg.setAttribute('aria-label', `最近 7 天工时：${desc}`);
  const plotH = H - padB - 4;
  svg.append(el('line', { x1: 0, x2: W, y1: plotH + 4, y2: plotH + 4, class: 'wc-axis' }));
  entries.forEach(([d, v], i) => {
    const x = gap / 2 + i * (bw + gap);
    const hb = (v.billable / max) * plotH;
    const ho = (v.other / max) * plotH;
    const base = plotH + 4;
    if (ho > 0) svg.append(el('rect', { x, y: base - hb - ho, width: bw, height: Math.max(1, ho - (hb > 0 ? 2 : 0)), rx: 3, class: 'wc-other' }));
    if (hb > 0) svg.append(el('rect', { x, y: base - hb, width: bw, height: hb, rx: 3, class: 'wc-billable' }));
    const label = el('text', { x: x + bw / 2, y: H - 5, 'text-anchor': 'middle', class: `wc-label${d === today ? ' today' : ''}` });
    label.textContent = formatDate(d, { weekday: 'narrow' });
    svg.append(label);
  });
  return h('figure.week-fig', svg, h('figcaption.chart-legend', h('span.lg.billable', '可计费'), h('span.lg.other', '不可计费'), h('span.subtle', '最近 7 天')));
}

function billingTiles() {
  const store = app.store;
  const today = app.today();
  const payments = store.all('payments');
  let draftN = 0;
  let pendingN = 0;
  let draftT = 0;
  let unpaidN = 0;
  let unpaidT = 0;
  let overdueN = 0;
  let overdueT = 0;
  for (const b of store.all('bills')) {
    const st = billStatus(b, payments, today);
    if (st === 'draft' || st === 'pending') {
      if (st === 'draft') draftN++;
      else pendingN++;
      draftT += billTotals(b).total;
    } else if (st === 'unpaid' || st === 'partial' || st === 'overdue') {
      const bal = billBalance(b, payments);
      unpaidN++;
      unpaidT += bal;
      if (st === 'overdue') {
        overdueN++;
        overdueT += bal;
      }
    }
  }
  const tx = store.all('transactions');
  let trust = 0;
  for (const a of store.all('accounts')) if (a.type === 'trust') trust += accountBalance(a, tx);
  return card({
    title: '律所账单概览',
    actions: h('a.btn.sm.ghost', { href: '#/billing' }, '账单与收费', icon('arrow-right', 14)),
    body: h(
      'div.stats.dash-stats',
      // Drafts and bills awaiting approval: both are still to be issued.
      stat({
        label: '草稿账单',
        icon: 'file-pen',
        value: formatMoneyShort(draftT),
        sub: pendingN ? `${draftN} 份草稿，${pendingN} 份待审批` : `${draftN} 份账单`,
        href: !draftN && pendingN ? '#/billing?status=pending' : '#/billing?status=draft',
      }),
      stat({ label: '未付款', icon: 'receipt-text', value: formatMoneyShort(unpaidT), sub: `${unpaidN} 份账单`, href: '#/billing?status=unpaid' }),
      stat({ label: '已逾期', icon: 'alarm', value: formatMoneyShort(overdueT), sub: `${overdueN} 份账单`, tone: overdueN ? 'danger' : '', href: '#/billing?status=overdue' }),
      stat({ label: '托管资金余额', icon: 'vault', value: formatMoneyShort(trust), sub: '全部托管账户', href: '#/accounts' }),
    ),
  });
}

function recentMattersCard() {
  const store = app.store;
  const me = meId();
  const latest = new Map(); // matterId -> latest activity date
  const source = me ? where(store, 'activities', 'userId', me) : store.all('activities');
  for (const a of source) {
    if (!a.matterId) continue;
    const cur = latest.get(a.matterId);
    if (!cur || a.date > cur) latest.set(a.matterId, a.date);
  }
  let recent = [...latest.entries()]
    .map(([id, date]) => ({ m: lookup.matter(id), date }))
    .filter((x) => x.m && x.m.status !== 'closed')
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);
  if (!recent.length) {
    recent = store
      .all('matters')
      .filter((m) => m.status === 'open' && (!me || m.responsibleId === me))
      .slice(-6)
      .reverse()
      .map((m) => ({ m, date: '' }));
  }
  return card({
    title: '最近处理的案件',
    actions: h('a.btn.sm.ghost', { href: '#/matters' }, '案件卷宗', icon('arrow-right', 14)),
    flush: true,
    body: recent.length
      ? h(
          'ul.recent-list',
          recent.map(({ m, date }) =>
            h(
              'li.recent-row',
              h(
                'div.grow',
                h('a.recent-title', { href: `#/matters/${m.id}` }, h('span.matter-num', m.displayNumber), ' ', m.description),
                h('div.dash-meta', lookup.contactName(m.clientId), date ? h('span', `最近办理 ${formatDate(date, { month: 'short', day: 'numeric' })}`) : null),
              ),
              h(
                'button.icon-btn.bordered.sm',
                {
                  type: 'button',
                  'aria-label': `为 ${matterLabel(m)} 开始计时`,
                  title: '开始为此案件计时',
                  onClick: async () => {
                    if (await startTimerOn(m.id)) toast(`正在为 ${m.displayNumber || '此案件'} 计时`, { type: 'info' });
                  },
                },
                icon('play', 14),
              ),
              h(
                'button.icon-btn.bordered.sm',
                { type: 'button', 'aria-label': `为 ${matterLabel(m)} 记录工时`, title: '记录工时', onClick: () => openActivityDialog({ kind: 'time', matterId: m.id }) },
                icon('clock', 14),
              ),
            ),
          ),
        )
      : emptyState({
          compact: true,
          icon: 'briefcase',
          title: '暂无最近案件',
          text: '您经办的案件将显示在这里。',
          actions: [h('a.btn.primary.sm', { href: '#/matters/new' }, '新建案件')],
          headingLevel: 3,
        }),
  });
}

function deadlinesCard() {
  const store = app.store;
  const today = app.today();
  const until = addDays(today, 60);
  const items = [];
  for (const m of store.all('matters')) {
    if (m.status === 'closed' || !m.solDate || m.solSatisfied || m.solDate > until) continue;
    items.push({ date: m.solDate, kind: 'sol', title: '诉讼时效', sub: matterLabel(m), href: `#/matters/${m.id}` });
  }
  for (const e of store.all('events')) {
    if ((e.kind !== 'deadline' && e.kind !== 'court') || e.date < today || e.date > addDays(today, 21)) continue;
    items.push({
      date: e.date,
      kind: e.kind,
      title: e.title,
      sub: [e.start && !e.allDay ? formatTime(e.start) : '全天', e.matterId ? lookup.matter(e.matterId)?.displayNumber : ''].filter(Boolean).join(' · '),
      event: e,
    });
  }
  items.sort((a, b) => a.date.localeCompare(b.date));
  return card({
    title: '即将到来的期限',
    count: items.length || null,
    flush: true,
    body: items.length
      ? h(
          'ul.deadline-list',
          items.slice(0, 8).map((it) => {
            const d = diffDays(today, it.date);
            const tone = d < 0 ? 'danger' : d <= 7 ? 'danger' : d <= 30 ? 'warning' : 'neutral';
            const inner = [
              h(`span.deadline-date.${tone}`, h('span.dd-day', String(Number(it.date.slice(8)))), h('span.dd-mon', formatDate(it.date, { month: 'short' }))),
              h('span.grow', h('span.deadline-title', icon(it.kind === 'sol' ? 'flag' : it.kind === 'court' ? 'gavel' : 'alarm', 14), it.title), h('span.deadline-sub', it.sub)),
              h(`span.pill.${tone}`, d < 0 ? '已过期' : d === 0 ? '今天' : d === 1 ? '明天' : `${d} 天后`),
            ];
            return h('li', it.href ? h('a.deadline-row', { href: it.href }, inner) : h('button.deadline-row', { type: 'button', onClick: () => openEventDialog({ event: it.event }) }, inner));
          }),
        )
      : h('div.dash-empty.pad', icon('circle-check', 18), h('span', '近期无诉讼时效或开庭期限。')),
  });
}

// ---- Firm ---------------------------------------------------------------------------------

function firmView(ctx) {
  return h(
    'div.stack.dash-firm',
    ctx.live(() => firmStats(), ['activities', 'bills', 'payments', 'transactions', 'accounts']),
    h(
      'div.dash-grid',
      h(
        'div.dash-col',
        ctx.live(() => hoursByUserCard(), ['activities', 'users', 'settings']),
      ),
      h(
        'div.dash-col',
        ctx.live(() => agingCard(), ['bills', 'payments']),
      ),
    ),
  );
}

function firmStats() {
  const store = app.store;
  const today = app.today();
  const [ma, mb] = namedRange('month', today, app.settings().weekStart);
  let billableMin = 0;
  let value = 0;
  for (const a of store.all('activities')) {
    if (a.date < ma || a.date > mb) continue;
    if (a.kind === 'time' && a.billable !== false && a.matterId) billableMin += Number(a.minutes) || 0;
    if (a.billable !== false && a.matterId) value += activityAmount(a);
  }
  let billed = 0;
  let outstanding = 0;
  const payments = store.all('payments');
  for (const b of store.all('bills')) {
    if (b.status === 'draft' || b.status === 'pending' || b.status === 'void') continue;
    if (b.issueDate >= ma && b.issueDate <= mb) billed += billTotals(b).total;
    outstanding += billBalance(b, payments);
  }
  let collected = 0;
  for (const p of payments) if (p.date >= ma && p.date <= mb) collected += Number(p.amountCents) || 0;
  const tx = store.all('transactions');
  let trust = 0;
  for (const a of store.all('accounts')) if (a.type === 'trust') trust += accountBalance(a, tx);
  return h(
    'div.stats',
    stat({ label: '本月可计费工时', icon: 'clock', value: formatHoursDecimal(billableMin, 1), sub: `价值 ${formatMoney(value)}`, href: '#/activities' }),
    stat({ label: '本月已开票', icon: 'receipt-text', value: formatMoneyShort(billed), href: '#/billing?status=all' }),
    stat({ label: '本月已收款', icon: 'hand-coins', value: formatMoneyShort(collected), tone: collected ? 'success' : '', href: '#/billing?status=paid' }),
    stat({ label: '应收账款', icon: 'coins', value: formatMoneyShort(outstanding), href: '#/billing/outstanding' }),
    stat({ label: '托管账户余额', icon: 'vault', value: formatMoneyShort(trust), href: '#/accounts' }),
  );
}

function hoursByUserCard() {
  const store = app.store;
  const today = app.today();
  const [ma, mb] = namedRange('month', today, app.settings().weekStart);
  const per = new Map();
  for (const a of store.all('activities')) {
    if (a.kind !== 'time' || a.date < ma || a.date > mb || !a.userId) continue;
    let r = per.get(a.userId);
    if (!r) per.set(a.userId, (r = { billable: 0, other: 0, value: 0 }));
    const min = Number(a.minutes) || 0;
    if (a.billable !== false && a.matterId) {
      r.billable += min;
      r.value += activityAmount(a);
    } else r.other += min;
  }
  // Active people, plus anyone deactivated who still recorded time this month.
  const users = [...lookup.activeUsers(), ...[...per.keys()].map((id) => lookup.user(id)).filter((u) => u && u.active === false)];
  const rows = users.map((u) => ({ u, ...(per.get(u.id) || { billable: 0, other: 0, value: 0 }) })).sort((a, b) => b.billable - a.billable);
  const totals = rows.reduce((t, r) => ({ billable: t.billable + r.billable, other: t.other + r.other, value: t.value + r.value }), { billable: 0, other: 0, value: 0 });
  return card({
    title: '本月人员工时统计',
    flush: true,
    body: rows.length
      ? h(
          'div.table-scroll',
          h(
            'table.table-plain.hours-table',
            h('caption.sr-only', '本月人员工时统计'),
            h(
              'thead',
              h(
                'tr',
                h('th', { scope: 'col' }, '人员'),
                h('th.r', { scope: 'col' }, '可计费'),
                h('th.r', { scope: 'col' }, '不可计费'),
                h('th', { scope: 'col' }, '目标'),
                h('th.r', { scope: 'col' }, '金额'),
              ),
            ),
            h(
              'tbody',
              rows.map((r) => {
                const target = Number(r.u.targetHours) || 0;
                const pct = target ? (r.billable / 60 / target) * 100 : 0;
                return h(
                  'tr',
                  h('td', h('span.user-chip', avatar(r.u.name, { color: r.u.color || colorFor(r.u.id), size: 'xs' }), h('span.truncate', r.u.name))),
                  h('td.r.num', formatHoursDecimal(r.billable, 1)),
                  h('td.r.num.subtle', formatHoursDecimal(r.other, 1)),
                  h(
                    'td.target-cell',
                    target
                      ? h(
                          'div.target-mini',
                          meter(pct, { label: `${r.u.name} 的 ${target} 小时目标进度`, tone: pct >= 100 ? 'success' : 'accent' }),
                          h('span.small.subtle.num', `${Math.round(pct)}%（目标 ${target} 小时）`),
                        )
                      : h('span.subtle.small', '无目标'),
                  ),
                  h('td.r', moneyCell(r.value, { muted: true })),
                );
              }),
            ),
            h(
              'tfoot',
              h('tr', h('td', '合计'), h('td.r.num', formatHoursDecimal(totals.billable, 1)), h('td.r.num', formatHoursDecimal(totals.other, 1)), h('td'), h('td.r', moneyCell(totals.value))),
            ),
          ),
        )
      : emptyState({
          compact: true,
          icon: 'users',
          title: '暂无律所用户',
          text: '添加律所成员以追踪其工时。',
          actions: [h('a.btn.sm.primary', { href: '#/settings/users' }, '律所用户')],
          headingLevel: 3,
        }),
  });
}

function agingCard() {
  const store = app.store;
  const a = agingBuckets(store.all('bills'), store.all('payments'), app.today());
  const buckets = [
    ['未到期', a.current, 'accent'],
    ['逾期 1–30 天', a.d30, 'warning'],
    ['逾期 31–60 天', a.d60, 'warning'],
    ['逾期 61–90 天', a.d90, 'danger'],
    ['逾期 90 天以上', a.d90plus, 'danger'],
  ];
  const total = buckets.reduce((s, b) => s + b[1], 0);
  return card({
    title: '应收账款账龄',
    actions: h('a.btn.sm.ghost', { href: '#/billing/outstanding' }, '未结余额', icon('arrow-right', 14)),
    body: h(
      'div.stack',
      h('div.aging-total', h('span.stat-label', '未结总额'), h('span.stat-value', formatMoney(total))),
      h(
        'ul.aging-list',
        buckets.map(([label, v, tone]) =>
          h(
            'li.aging-row',
            h('span.aging-label', label),
            h('div.aging-bar', meter(total ? (v / total) * 100 : 0, { label: `${label}：${formatMoney(v)}`, tone })),
            h('span.num.aging-value', formatMoney(v)),
          ),
        ),
      ),
    ),
  });
}
