/**
 * Reports: an index of report cards, and one page per report with date
 * range controls, a chart, a totals table, CSV export, and printing.
 */
import '../styles/reports.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, select, textInput, stat, emptyState, field } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { columnChart, barList } from '../ui/report-chart.js';
import { matterLink, contactLink, contactPicker, matterPicker } from './common.js';
import { formatMoney, formatMoneyShort } from '../core/money.js';
import { formatHoursDecimal } from '../core/duration.js';
import { formatDate, namedRange, RANGE_OPTIONS, addDays, parseISODate } from '../core/dates.js';
import { downloadCsv } from '../core/csv.js';
import { contactName, matterLabel, padNumber } from '../core/format.js';
import {
  lastMonths,
  monthsBetween,
  revenueByMonth,
  agingByClient,
  clientLedger,
  hoursByUser,
  activityByCategory,
  mattersByArea,
  mattersByMonth,
  matterProfitability,
  trustByMatter,
  trustLedgerRows,
} from '../core/report-calc.js';

const money = (c) => formatMoney(c);
const cents = (c) => ((Number(c) || 0) / 100).toFixed(2);
const pct = (v) => (v === null || v === undefined ? '' : `${Math.round(v * 100)}%`);
const hours = (m) => formatHoursDecimal(m, 1);
const monthLabel = (ym, long = false) => new Intl.DateTimeFormat('zh-CN', long ? { month: 'long', year: 'numeric' } : { month: 'short' }).format(parseISODate(`${ym}-01`));

const PERIODS = [
  { value: '12m', label: '近 12 个月' },
  { value: 'year', label: '本年' },
  { value: 'last-year', label: '去年' },
];

function periodMonths(period, today) {
  if (period === 'year' || period === 'last-year') {
    const [from, to] = namedRange(period, today);
    return monthsBetween(from, to);
  }
  return lastMonths(today, 12);
}

/** Report definitions. kind: 'period' (monthly charts), 'range' (date range), or 'none'. */
const REPORTS = [
  { id: 'revenue', group: '账单与收费', groupKey: 'billing', icon: 'chart', title: '营收统计', description: '按月统计开票金额与回款金额。', kind: 'period', build: buildRevenue },
  { id: 'aging', group: '账单与收费', groupKey: 'billing', icon: 'coins', title: '应收账款账龄', description: '按客户汇总未付余额及逾期天数分布。', kind: 'none', build: buildAging },
  {
    id: 'ledger',
    group: '账单与收费',
    groupKey: 'billing',
    icon: 'file-spreadsheet',
    title: '客户对账单',
    description: '客户账单、付款记录与逐笔余额明细。',
    kind: 'range',
    defaultRange: 'year',
    build: buildLedger,
  },
  {
    id: 'hours',
    group: '效率与工时',
    groupKey: 'productivity',
    icon: 'timer',
    title: '成员计费工时',
    description: '统计工时与目标对比、工时利用率及变现率。',
    kind: 'range',
    defaultRange: 'month',
    build: buildHours,
  },
  {
    id: 'categories',
    group: '效率与工时',
    groupKey: 'productivity',
    icon: 'list',
    title: '活动分类汇总',
    description: '按活动分类统计工时与垫付费用。',
    kind: 'range',
    defaultRange: 'month',
    build: buildCategories,
  },
  {
    id: 'matters-area',
    group: '案件分析',
    groupKey: 'matters',
    icon: 'scale',
    title: '各业务领域案件',
    description: '查看在办、待定、已结案件数量及在办案件阶段分布。',
    kind: 'none',
    build: buildMattersArea,
  },
  { id: 'matters-month', group: '案件分析', groupKey: 'matters', icon: 'chart-line', title: '新立与结案趋势', description: '按月统计新立案件与结案数量。', kind: 'period', build: buildMattersMonth },
  {
    id: 'profitability',
    group: '案件分析',
    groupKey: 'matters',
    icon: 'trending-up',
    title: '案件盈利分析',
    description: '按案件统计已记录工费、已开票、已回款与未开票金额。',
    kind: 'range',
    defaultRange: 'all',
    build: buildProfitability,
  },
  { id: 'trust-balances', group: '资金托管', groupKey: 'trust', icon: 'vault', title: '托管资金余额', description: '按案件查看客户托管资金余额，并标记低于限额的案件。', kind: 'none', build: buildTrustBalances },
  {
    id: 'trust-ledger',
    group: '资金托管',
    groupKey: 'trust',
    icon: 'landmark',
    title: '托管资金台账',
    description: '记录每一笔托管存入与支取及逐笔余额。',
    kind: 'range',
    defaultRange: 'month',
    build: buildTrustLedger,
  },
];

export function render(ctx) {
  const rep = REPORTS.find((r) => r.id === ctx.params.report);
  return rep ? renderReport(ctx, rep) : renderIndex();
}

// ---- Index ---------------------------------------------------------------------------

function renderIndex() {
  const groups = [...new Set(REPORTS.map((r) => r.group))];
  return {
    title: '报表',
    node: h(
      'div.page',
      pageHeader({ title: '报表', subtitle: '账单收费、效率工时、案件分析与托管资金报表，支持导出 CSV 或打印。' }),
      groups.map((g) => {
        const key = REPORTS.find((r) => r.group === g)?.groupKey || g;
        return h(
          'section.report-group',
          { 'aria-labelledby': `rg-${key}` },
          h('h2', { id: `rg-${key}` }, g),
          h(
            'ul.report-cards',
            REPORTS.filter((r) => r.group === g).map((r) =>
              h(
                'li',
                h(
                  'a.report-card',
                  { href: `#/reports/${r.id}` },
                  h('span.report-icon', icon(r.icon, 20)),
                  h('span.grow', h('span.report-title', r.title), h('span.report-desc', r.description)),
                  icon('chevron-right', 16),
                ),
              ),
            ),
          ),
        );
      }),
    ),
  };
}

// ---- One report -----------------------------------------------------------------------

function renderReport(ctx, rep) {
  const today = app.today();
  const state = {
    period: ctx.query.period || '12m',
    range: ctx.query.range || rep.defaultRange || 'month',
    from: ctx.query.from || '',
    to: ctx.query.to || '',
    client: ctx.query.client || '',
    matter: ctx.query.matter || '',
    account: ctx.query.account || '',
  };
  const weekStart = app.settings().weekStart || 0;
  const bounds = () => {
    if (state.range === 'custom') return [state.from, state.to];
    return namedRange(state.range, today, weekStart) || ['', ''];
  };

  const controls = h('div.report-controls.no-print');
  const body = h('div.report-body');
  const subtitle = h('span');

  function drawControls() {
    const parts = [];
    if (rep.kind === 'period') {
      const sel = select({ name: 'period', value: state.period, 'aria-label': '统计周期', options: PERIODS });
      sel.addEventListener('change', () => update({ period: sel.value }));
      parts.push(field('统计周期', sel));
    }
    if (rep.kind === 'range') {
      const sel = select({ name: 'range', value: state.range, 'aria-label': '日期范围', options: [...RANGE_OPTIONS, { value: 'custom', label: '自定义范围' }] });
      sel.addEventListener('change', () => {
        const patch = { range: sel.value };
        if (sel.value === 'custom' && !state.from) {
          const [f, t] = bounds();
          patch.from = f || addDays(today, -30);
          patch.to = t || today;
        }
        update(patch, true);
      });
      parts.push(field('日期范围', sel));
      if (state.range === 'custom') {
        const from = textInput({ name: 'from', type: 'date', value: state.from });
        const to = textInput({ name: 'to', type: 'date', value: state.to });
        from.addEventListener('change', () => update({ from: from.value }));
        to.addEventListener('change', () => update({ to: to.value }));
        parts.push(field('开始日期', from), field('结束日期', to));
      }
    }
    if (rep.id === 'ledger') {
      const withBills = new Set(app.store.all('bills').map((b) => b.clientId));
      parts.push(
        field('客户', contactPicker({ value: state.client, allowCreate: false, label: '客户', filter: (c) => withBills.has(c.id), onChange: (v) => update({ client: v }) }), {
          cls: 'report-picker',
        }),
      );
    }
    if (rep.id === 'trust-ledger') {
      const accts = app.store.all('accounts').filter((a) => a.type === 'trust');
      const sel = select({
        name: 'account',
        value: state.account,
        'aria-label': '托管账户',
        options: [{ value: '', label: '全部托管账户' }, ...accts.map((a) => ({ value: a.id, label: a.name }))],
      });
      sel.addEventListener('change', () => update({ account: sel.value }));
      parts.push(
        field('账户', sel),
        field('案件', matterPicker({ value: state.matter, label: '案件', placeholder: '全部案件', onChange: (v) => update({ matter: v }) }), { cls: 'report-picker' }),
      );
    }
    controls.replaceChildren(...parts);
    controls.hidden = !parts.length;
  }

  function update(patch, redrawControls = false) {
    Object.assign(state, patch);
    setQuery(patch);
    if (redrawControls || 'range' in patch) drawControls();
    draw();
  }

  let lastCsv = null;
  function draw() {
    const [from, to] = bounds();
    const out = rep.build({ state, from, to, today, months: periodMonths(state.period, today) });
    lastCsv = out.csv || null;
    exportBtn.disabled = !lastCsv?.length;
    subtitle.textContent = out.subtitle || (rep.kind === 'period' ? PERIODS.find((p) => p.value === state.period)?.label : rep.kind === 'range' ? rangeText(from, to) : `截至 ${formatDate(today)}`);
    const parts = out.empty
      ? [emptyState({ icon: rep.icon, title: out.empty.title, text: out.empty.text, headingLevel: 2 })]
      : [
          out.stats?.length
            ? h(
                'div.stats.report-stats',
                out.stats.map((s) => stat(s)),
              )
            : null,
          out.chart ? h('section.card.report-chart-card', { 'aria-label': '图表' }, h('div.card-body', out.chart)) : null,
          out.extra || null,
          out.table ? reportTable(out.table, rep.title) : null,
        ];
    body.replaceChildren(...parts.filter(Boolean));
  }

  const exportBtn = h(
    'button.btn',
    {
      type: 'button',
      onClick: () => {
        if (!lastCsv?.length) return;
        downloadCsv(`${rep.id}-${today}.csv`, lastCsv);
      },
    },
    icon('download', 16),
    h('span.hide-sm', '导出 CSV'),
  );
  const printBtn = h('button.btn', { type: 'button', onClick: () => window.print() }, icon('printer', 16), h('span.hide-sm', '打印'));

  drawControls();
  draw();
  ctx.watch(['activities', 'bills', 'payments', 'transactions', 'accounts', 'matters', 'contacts', 'users', 'settings'], draw);

  return {
    title: rep.title,
    node: h(
      'div.page.report-page',
      pageHeader({
        title: rep.title,
        crumbs: [{ label: '报表', href: '#/reports' }, { label: rep.group }],
        subtitle: [subtitle, h('span.print-only', app.settings().firm.name || '')],
        actions: [exportBtn, printBtn],
      }),
      controls,
      body,
    ),
  };
}

function rangeText(from, to) {
  if (!from && !to) return '全部日期';
  if (from === to) return formatDate(from);
  return `${from ? formatDate(from) : '最早'} 至 ${to ? formatDate(to) : '今天'}`;
}

/** table: { columns: [{ label, align, render(row) }], rows, totals?: [cells], caption } */
function reportTable(t, title) {
  if (!t.rows.length) return h('section.card', h('div.card-body', h('p.subtle', t.emptyText || '当前筛选条件下暂无数据。')));
  return h(
    'section.card.report-table-card',
    { 'aria-label': `${title}表格` },
    h(
      'div.report-table-wrap',
      { tabindex: '0', role: 'region', 'aria-label': `${title}数据` },
      h(
        'table.table-plain.report-table',
        h('caption.sr-only', title),
        h(
          'thead',
          h(
            'tr',
            t.columns.map((c) => h(`th${c.align === 'r' ? '.r' : ''}`, { scope: 'col' }, c.label)),
          ),
        ),
        h(
          'tbody',
          t.rows.map((r) =>
            h(
              `tr${t.rowClass?.(r) ? '.' + t.rowClass(r) : ''}`,
              t.columns.map((c, i) =>
                h(i === 0 ? 'th' : 'td', { scope: i === 0 ? 'row' : null, class: [c.align === 'r' ? 'r num' : '', i === 0 ? 'row-head' : ''].filter(Boolean).join(' ') || null }, c.render(r)),
              ),
            ),
          ),
        ),
        t.totals
          ? h(
              'tfoot',
              h(
                'tr',
                t.totals.map((cell, i) => h(`td${t.columns[i]?.align === 'r' ? '.r.num' : ''}`, cell)),
              ),
            )
          : null,
      ),
    ),
  );
}

const sum = (rows, f) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);

// ---- Builders ---------------------------------------------------------------------------

function buildRevenue({ months }) {
  const rows = revenueByMonth({ bills: app.store.all('bills'), payments: app.store.all('payments'), months });
  const billed = sum(rows, (r) => r.billed);
  const collected = sum(rows, (r) => r.collected);
  return {
    stats: [
      { label: '已开票', value: formatMoney(billed), icon: 'receipt-text' },
      { label: '已回款', value: formatMoney(collected), icon: 'hand-coins', tone: 'success' },
      { label: '回款率', value: billed ? pct(collected / billed) : '无', sub: '回款占开票比例' },
      { label: '月均回款', value: formatMoney(Math.round(collected / Math.max(1, rows.length))), sub: '已回款' },
    ],
    chart: columnChart({
      title: '按月开票与回款统计',
      categories: rows.map((r) => ({ label: monthLabel(r.month), full: monthLabel(r.month, true), values: [r.billed, r.collected] })),
      series: [{ name: '已开票' }, { name: '已回款' }],
      format: money,
      short: (v) => formatMoneyShort(v),
    }),
    table: {
      columns: [
        { label: '月份', render: (r) => monthLabel(r.month, true) },
        { label: '已开票', align: 'r', render: (r) => money(r.billed) },
        { label: '已回款', align: 'r', render: (r) => money(r.collected) },
      ],
      rows,
      totals: ['合计', money(billed), money(collected)],
    },
    csv: [['月份', '已开票', '已回款'], ...rows.map((r) => [r.month, cents(r.billed), cents(r.collected)])],
  };
}

function buildAging({ today }) {
  const rows = agingByClient({ bills: app.store.all('bills'), payments: app.store.all('payments'), today });
  const t = { current: sum(rows, (r) => r.current), d30: sum(rows, (r) => r.d30), d60: sum(rows, (r) => r.d60), d90: sum(rows, (r) => r.d90), d90plus: sum(rows, (r) => r.d90plus) };
  const total = t.current + t.d30 + t.d60 + t.d90 + t.d90plus;
  if (!rows.length) return { empty: { title: '暂无应收款项', text: '所有已开具账单均已全额付清。' }, csv: null };
  const buckets = [
    ['未逾期', t.current],
    ['1 至 30 天', t.d30],
    ['31 至 60 天', t.d60],
    ['61 至 90 天', t.d90],
    ['超过 90 天', t.d90plus],
  ];
  return {
    stats: [
      { label: '应收总额', value: formatMoney(total), icon: 'coins' },
      { label: '已逾期', value: formatMoney(total - t.current), tone: total - t.current ? 'danger' : '' },
      { label: '逾期超 90 天', value: formatMoney(t.d90plus), tone: t.d90plus ? 'danger' : '' },
      { label: '有欠款客户数', value: String(rows.length) },
    ],
    chart: columnChart({
      title: '按账龄分布的未付金额',
      categories: buckets.map(([label, v]) => ({ label, values: [v] })),
      series: [{ name: '未付金额' }],
      format: money,
      short: (v) => formatMoneyShort(v),
      height: 220,
    }),
    table: {
      columns: [
        { label: '客户', render: (r) => (r.clientId ? contactLink(r.clientId) : '无客户') },
        { label: '未逾期', align: 'r', render: (r) => money(r.current) },
        { label: '1 至 30 天', align: 'r', render: (r) => money(r.d30) },
        { label: '31 至 60 天', align: 'r', render: (r) => money(r.d60) },
        { label: '61 至 90 天', align: 'r', render: (r) => money(r.d90) },
        { label: '超过 90 天', align: 'r', render: (r) => money(r.d90plus) },
        { label: '合计', align: 'r', render: (r) => h('strong', money(r.total)) },
      ],
      rows,
      totals: ['合计', money(t.current), money(t.d30), money(t.d60), money(t.d90), money(t.d90plus), money(total)],
    },
    csv: [
      ['客户', '未逾期', '1-30天', '31-60天', '61-90天', '超过90天', '合计'],
      ...rows.map((r) => [lookup.contactName(r.clientId), cents(r.current), cents(r.d30), cents(r.d60), cents(r.d90), cents(r.d90plus), cents(r.total)]),
    ],
  };
}

function buildLedger({ state, from, to }) {
  if (!state.client) return { empty: { title: '请选择客户', text: '在上方选择一位客户，查看其账单与付款对账明细。' } };
  const name = lookup.contactName(state.client);
  const l = clientLedger({ clientId: state.client, bills: app.store.all('bills'), payments: app.store.all('payments'), from, to });
  const rows = from ? [{ date: from, description: '期初余额', charge: 0, credit: 0, balance: l.opening, opening: true }, ...l.rows] : l.rows;
  return {
    subtitle: `${name} · ${rangeText(from, to)}`,
    stats: [
      { label: '已开票', value: formatMoney(l.charges) },
      { label: '已收款', value: formatMoney(l.credits), tone: 'success' },
      { label: '余额', value: formatMoney(l.closing), tone: l.closing > 0 ? 'warning' : '' },
    ],
    table: {
      columns: [
        { label: '日期', render: (r) => formatDate(r.date) },
        {
          label: '摘要',
          render: (r) =>
            r.kind === 'bill'
              ? h('a.rec-link', { href: `#/bills/${r.ref.id}` }, r.description)
              : r.kind === 'payment'
                ? `${r.description}${r.ref.reference ? ` (${r.ref.reference})` : ''}`
                : h('em', r.description),
        },
        { label: '案件', render: (r) => (r.ref?.matterId ? matterLink(r.ref.matterId, { short: true }) : '') },
        { label: '应收金额', align: 'r', render: (r) => (r.charge ? money(r.charge) : '') },
        { label: '已收金额', align: 'r', render: (r) => (r.credit ? money(r.credit) : '') },
        { label: '余额', align: 'r', render: (r) => money(r.balance) },
      ],
      rows,
      totals: ['合计', '', '', money(l.charges), money(l.credits), money(l.closing)],
      emptyText: '该日期范围内暂无账单或收款记录。',
    },
    csv: [
      ['日期', '摘要', '案件', '应收金额', '已收金额', '余额'],
      ...rows.map((r) => [r.date, r.description, r.ref?.matterId ? lookup.matter(r.ref.matterId)?.displayNumber || '' : '', cents(r.charge), cents(r.credit), cents(r.balance)]),
    ],
  };
}

function buildHours({ from, to }) {
  const rows = hoursByUser({ activities: app.store.all('activities'), users: app.store.all('users'), bills: app.store.all('bills'), from, to, today: app.today() }).sort(
    (a, b) => b.billableMinutes - a.billableMinutes,
  );
  if (!rows.length) return { empty: { title: '暂无工时记录', text: '该日期范围内没有工时记录。' } };
  const bill = sum(rows, (r) => r.billableMinutes);
  const non = sum(rows, (r) => r.nonBillableMinutes);
  const target = sum(rows, (r) => r.targetMinutes);
  const worked = sum(rows, (r) => r.workedValue);
  const billed = sum(rows, (r) => r.billedValue);
  return {
    stats: [
      { label: '计费工时', value: hours(bill), icon: 'timer' },
      { label: '非计费工时', value: hours(non) },
      { label: '工时利用率', value: target ? pct(bill / target) : '未设目标', sub: target ? `目标工时 ${hours(target)} 小时` : '请在「设置 → 团队成员」中设置目标' },
      { label: '变现率', value: worked ? pct(billed / worked) : '无', sub: '已开票占计费工时的比例' },
    ],
    extra: h(
      'section.card.report-chart-card',
      { 'aria-label': '成员计费工时' },
      h(
        'div.card-body',
        barList({
          title: '成员计费工时',
          rows: rows.map((r) => ({
            label: r.name,
            value: r.billableMinutes / 60,
            display: `${hours(r.billableMinutes)} 小时`,
            target: r.targetMinutes ? r.targetMinutes / 60 : null,
            sub: r.targetMinutes ? `目标 ${hours(r.targetMinutes)} 小时 · 利用率 ${pct(r.utilization)}` : '未设目标',
          })),
        }),
      ),
    ),
    table: {
      columns: [
        { label: '成员', render: (r) => r.name },
        { label: '计费工时', align: 'r', render: (r) => hours(r.billableMinutes) },
        { label: '非计费工时', align: 'r', render: (r) => hours(r.nonBillableMinutes) },
        { label: '目标工时', align: 'r', render: (r) => (r.targetMinutes ? hours(r.targetMinutes) : '') },
        { label: '利用率', align: 'r', render: (r) => pct(r.utilization) },
        { label: '工时价值', align: 'r', render: (r) => money(r.workedValue) },
        { label: '已开票', align: 'r', render: (r) => money(r.billedValue) },
        { label: '变现率', align: 'r', render: (r) => pct(r.realization) },
      ],
      rows,
      totals: ['合计', hours(bill), hours(non), target ? hours(target) : '', target ? pct(bill / target) : '', money(worked), money(billed), worked ? pct(billed / worked) : ''],
    },
    csv: [
      ['成员', '计费工时', '非计费工时', '目标工时', '利用率', '工时价值', '已开票', '变现率'],
      ...rows.map((r) => [r.name, hours(r.billableMinutes), hours(r.nonBillableMinutes), hours(r.targetMinutes), pct(r.utilization), cents(r.workedValue), cents(r.billedValue), pct(r.realization)]),
    ],
  };
}

function buildCategories({ from, to }) {
  const rows = activityByCategory({ activities: app.store.all('activities'), settings: app.settings(), from, to });
  if (!rows.length) return { empty: { title: '暂无活动记录', text: '该日期范围内没有工时或费用记录。' } };
  const time = rows.filter((r) => r.kind === 'time');
  const exp = rows.filter((r) => r.kind === 'expense');
  return {
    stats: [
      { label: '已记工时', value: hours(sum(time, (r) => r.minutes)), icon: 'clock' },
      { label: '工时价值', value: formatMoney(sum(time, (r) => r.amount)) },
      { label: '垫付费用', value: formatMoney(sum(exp, (r) => r.amount)), icon: 'receipt' },
      { label: '记录条数', value: String(sum(rows, (r) => r.count)) },
    ],
    extra: time.length
      ? h(
          'section.card.report-chart-card',
          { 'aria-label': '各分类工时分布' },
          h('div.card-head', h('h2', '各分类工时分布')),
          h('div.card-body', barList({ title: '各分类工时分布', rows: time.filter((r) => r.minutes).map((r) => ({ label: r.name, value: r.minutes / 60, display: `${hours(r.minutes)} 小时` })) })),
        )
      : null,
    table: {
      columns: [
        { label: '分类', render: (r) => r.name },
        { label: '类型', render: (r) => (r.kind === 'expense' ? '费用' : '工时') },
        { label: '条数', align: 'r', render: (r) => String(r.count) },
        { label: '工时', align: 'r', render: (r) => (r.kind === 'time' ? hours(r.minutes) : '') },
        { label: '金额', align: 'r', render: (r) => money(r.amount) },
        { label: '计费金额', align: 'r', render: (r) => money(r.billableAmount) },
      ],
      rows,
      totals: ['合计', '', String(sum(rows, (r) => r.count)), hours(sum(time, (r) => r.minutes)), money(sum(rows, (r) => r.amount)), money(sum(rows, (r) => r.billableAmount))],
    },
    csv: [
      ['分类', '类型', '条数', '工时', '金额', '计费金额'],
      ...rows.map((r) => [r.name, r.kind === 'expense' ? '费用' : '工时', r.count, r.kind === 'time' ? hours(r.minutes) : '', cents(r.amount), cents(r.billableAmount)]),
    ],
  };
}

function buildMattersArea() {
  const rows = mattersByArea({ matters: app.store.all('matters'), settings: app.settings() });
  if (!rows.length) return { empty: { title: '暂无案件', text: '立案后，案件将按业务领域汇总显示在此。' } };
  const open = sum(rows, (r) => r.open);
  const pending = sum(rows, (r) => r.pending);
  const closed = sum(rows, (r) => r.closed);
  return {
    stats: [
      { label: '在办', value: String(open), icon: 'briefcase' },
      { label: '待定', value: String(pending) },
      { label: '已结案', value: String(closed) },
      { label: '涉及业务领域', value: String(rows.filter((r) => r.practiceAreaId).length) },
    ],
    chart: columnChart({
      title: '各业务领域案件数量',
      categories: rows.map((r) => ({ label: r.name, values: [r.open, r.pending, r.closed] })),
      series: [{ name: '在办' }, { name: '待定' }, { name: '已结案' }],
      format: String,
      short: (v) => String(Math.round(v)),
      stacked: true,
    }),
    extra: h(
      'section.card',
      { 'aria-label': '在办案件阶段分布' },
      h('div.card-head', h('h2', '在办与待定案件阶段分布')),
      h(
        'div.card-body.stage-breakdown',
        rows
          .filter((r) => r.open + r.pending)
          .map((r) =>
            h(
              'div.stage-area',
              h('h3', r.name),
              h(
                'ul.stage-chips',
                r.stageList.map((s) => h(`li.stage-chip${s.count ? '' : '.zero'}`, h('span', s.name), h('strong.num', String(s.count)))),
              ),
            ),
          ),
      ),
    ),
    table: {
      columns: [
        { label: '业务领域', render: (r) => r.name },
        { label: '在办', align: 'r', render: (r) => String(r.open) },
        { label: '待定', align: 'r', render: (r) => String(r.pending) },
        { label: '已结案', align: 'r', render: (r) => String(r.closed) },
        { label: '合计', align: 'r', render: (r) => h('strong', String(r.total)) },
      ],
      rows,
      totals: ['合计', String(open), String(pending), String(closed), String(open + pending + closed)],
    },
    csv: [['业务领域', '在办', '待定', '已结案', '合计'], ...rows.map((r) => [r.name, r.open, r.pending, r.closed, r.total])],
  };
}

function buildMattersMonth({ months }) {
  const rows = mattersByMonth({ matters: app.store.all('matters'), months });
  const opened = sum(rows, (r) => r.opened);
  const closed = sum(rows, (r) => r.closed);
  return {
    stats: [
      { label: '新立案件', value: String(opened), icon: 'briefcase' },
      { label: '已结案件', value: String(closed) },
      { label: '净增案件', value: `${opened - closed >= 0 ? '+' : ''}${opened - closed}` },
    ],
    chart: columnChart({
      title: '按月新立与结案数量',
      categories: rows.map((r) => ({ label: monthLabel(r.month), full: monthLabel(r.month, true), values: [r.opened, r.closed] })),
      series: [{ name: '新立' }, { name: '结案' }],
      format: String,
      short: (v) => String(Math.round(v * 10) / 10),
    }),
    table: {
      columns: [
        { label: '月份', render: (r) => monthLabel(r.month, true) },
        { label: '新立', align: 'r', render: (r) => String(r.opened) },
        { label: '结案', align: 'r', render: (r) => String(r.closed) },
      ],
      rows,
      totals: ['合计', String(opened), String(closed)],
    },
    csv: [['月份', '新立', '结案'], ...rows.map((r) => [r.month, r.opened, r.closed])],
  };
}

function buildProfitability({ from, to }) {
  const rows = matterProfitability({ matters: app.store.all('matters'), activities: app.store.all('activities'), bills: app.store.all('bills'), payments: app.store.all('payments'), from, to });
  if (!rows.length) return { empty: { title: '该范围内暂无计费工作', text: '在案件中记录工时或费用后，即可查看盈利分析。' } };
  const t = { worked: sum(rows, (r) => r.worked), billed: sum(rows, (r) => r.billed), collected: sum(rows, (r) => r.collected), wip: sum(rows, (r) => r.wip) };
  const top = rows.slice(0, 10);
  return {
    stats: [
      { label: '已记工费', value: formatMoney(t.worked), icon: 'clock' },
      { label: '已开票', value: formatMoney(t.billed) },
      { label: '已回款', value: formatMoney(t.collected), tone: 'success' },
      { label: '未开票工费', value: formatMoney(t.wip), tone: t.wip ? 'warning' : '' },
    ],
    chart: columnChart({
      title: '回款额前十案件',
      categories: top.map((r) => {
        const m = lookup.matter(r.matterId);
        // The number itself: "2026-00012" and "00012-Lopez" both shorten to "00012".
        return { label: m?.number ? padNumber(m.number) : m?.displayNumber?.slice(0, 5) || '', full: matterLabel(m), values: [r.worked, r.billed, r.collected] };
      }),
      series: [{ name: '已记工费' }, { name: '已开票' }, { name: '已回款' }],
      format: money,
      short: (v) => formatMoneyShort(v),
    }),
    table: {
      columns: [
        { label: '案件', render: (r) => matterLink(r.matterId) },
        { label: '客户', render: (r) => lookup.contactName(lookup.matter(r.matterId)?.clientId) },
        { label: '工时', align: 'r', render: (r) => hours(r.workedMinutes) },
        { label: '已记工费', align: 'r', render: (r) => money(r.worked) },
        { label: '已开票', align: 'r', render: (r) => money(r.billed) },
        { label: '已回款', align: 'r', render: (r) => money(r.collected) },
        { label: '回款率', align: 'r', render: (r) => pct(r.collectionRate) },
        { label: '未开票', align: 'r', render: (r) => money(r.wip) },
      ],
      rows,
      totals: ['合计', '', hours(sum(rows, (r) => r.workedMinutes)), money(t.worked), money(t.billed), money(t.collected), t.billed ? pct(t.collected / t.billed) : '', money(t.wip)],
    },
    csv: [
      ['案件', '客户', '工时', '已记工费', '已开票', '已回款', '回款率', '未开票'],
      ...rows.map((r) => {
        const m = lookup.matter(r.matterId);
        return [matterLabel(m), lookup.contactName(m?.clientId), hours(r.workedMinutes), cents(r.worked), cents(r.billed), cents(r.collected), pct(r.collectionRate), cents(r.wip)];
      }),
    ],
  };
}

function buildTrustBalances() {
  const rows = trustByMatter({ matters: app.store.all('matters'), transactions: app.store.all('transactions'), accounts: app.store.all('accounts') });
  if (!rows.length) return { empty: { title: '暂无托管资金', text: '在案件中记录托管存入后，余额将显示在此。' } };
  const total = sum(rows, (r) => r.balance);
  const low = rows.filter((r) => r.low);
  return {
    stats: [
      { label: '托管资金总额', value: formatMoney(total), icon: 'vault' },
      { label: '有余额案件', value: String(rows.filter((r) => r.balance > 0).length) },
      { label: '低于最低限额', value: String(low.length), tone: low.length ? 'warning' : '' },
    ],
    table: {
      columns: [
        { label: '案件', render: (r) => matterLink(r.matterId) },
        { label: '客户', render: (r) => (r.clientId ? contactLink(r.clientId) : '') },
        { label: '最低限额', align: 'r', render: (r) => (r.minimum ? money(r.minimum) : '') },
        { label: '余额', align: 'r', render: (r) => h(r.low ? 'strong.text-warning' : 'span', money(r.balance)) },
        { label: '状态', render: (r) => (r.low ? h('span.pill.warning', '低于限额') : r.balance > 0 ? h('span.pill.success', '充足') : h('span.pill', '无余额')) },
      ],
      rows,
      totals: ['合计', '', '', money(total), ''],
    },
    csv: [['案件', '客户', '最低限额', '余额'], ...rows.map((r) => [matterLabel(lookup.matter(r.matterId)), contactName(lookup.contact(r.clientId)), cents(r.minimum), cents(r.balance)])],
  };
}

function buildTrustLedger({ state, from, to }) {
  const accounts = app.store.all('accounts');
  if (!accounts.some((a) => a.type === 'trust')) return { empty: { title: '暂无托管账户', text: '请在「账户」中添加托管账户，以开始记录客户托管资金。' } };
  const l = trustLedgerRows({ transactions: app.store.all('transactions'), accounts, accountId: state.account, matterId: state.matter, from, to });
  const rows = from ? [{ id: 'opening', date: from, description: '期初余额', amountCents: 0, balance: l.opening, opening: true }, ...l.rows] : l.rows;
  return {
    stats: [
      { label: '期初余额', value: formatMoney(l.opening) },
      { label: '存入总额', value: formatMoney(l.deposits), tone: 'success' },
      { label: '支取总额', value: formatMoney(l.withdrawals) },
      { label: '期末余额', value: formatMoney(l.closing), icon: 'vault' },
    ],
    table: {
      columns: [
        { label: '日期', render: (r) => formatDate(r.date) },
        {
          label: '摘要',
          render: (r) => (r.opening ? h('em', r.description) : [r.description || (r.type === 'withdrawal' ? '支取' : '存入'), r.reference ? h('span.subtle', ` (${r.reference})`) : null]),
        },
        { label: '案件', render: (r) => (r.matterId ? matterLink(r.matterId, { short: true }) : '') },
        { label: '账户', render: (r) => (r.accountId ? app.store.get('accounts', r.accountId)?.name || '' : '') },
        { label: '存入', align: 'r', render: (r) => (!r.opening && r.type !== 'withdrawal' ? money(r.amountCents) : '') },
        { label: '支取', align: 'r', render: (r) => (r.type === 'withdrawal' ? money(r.amountCents) : '') },
        { label: '余额', align: 'r', render: (r) => money(r.balance) },
      ],
      rows,
      totals: ['合计', '', '', '', money(l.deposits), money(l.withdrawals), money(l.closing)],
      emptyText: '该日期范围内暂无托管交易记录。',
    },
    csv: [
      ['日期', '摘要', '参考号', '案件', '账户', '存入', '支取', '余额'],
      ...rows.map((r) => [
        r.date,
        r.description || '',
        r.reference || '',
        r.matterId ? lookup.matter(r.matterId)?.displayNumber || '' : '',
        r.accountId ? app.store.get('accounts', r.accountId)?.name || '' : '',
        !r.opening && r.type !== 'withdrawal' ? cents(r.amountCents) : '',
        r.type === 'withdrawal' ? cents(r.amountCents) : '',
        cents(r.balance),
      ]),
    ],
  };
}
