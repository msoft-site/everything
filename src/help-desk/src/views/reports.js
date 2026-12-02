/**
 * Reports: how the team is doing over a period. Everything is computed from
 * the local copy (see client/metrics.js), so changing the range or a filter
 * is instant. Sections: Overview, Agents, Satisfaction and Knowledge.
 */
import './reports.css';
import { h, clear, uid, debounce } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { selectField, emptyState, avatar } from '../ui/components.js';
import { createChart } from '../ui/charts.js';
import { toast } from '../ui/toast.js';
import { relTime } from '../ui/format.js';
import { STATUS_LABEL, PRIORITY_LABEL, CHANNEL_LABEL } from '../shared/model.js';
import {
  computeReport, resolveRange, articleStats, delta, toCsv, BACKLOG_STATUSES, PRIORITY_KEYS, dayKey,
} from '../client/metrics.js';
import { app } from '../app.js';

const STATE_KEY = 'help-desk:reports';
const SECTIONS = [
  ['overview', '概览', 'chart-column'],
  ['agents', '客服人员', 'users'],
  ['satisfaction', '满意度', 'thumbs-up'],
  ['knowledge', '知识库', 'book-open'],
];
const RANGES = [
  ['7d', '最近 7 天'],
  ['30d', '最近 30 天'],
  ['90d', '最近 90 天'],
  ['month', '本月'],
  ['custom', '自定义范围'],
];
const STATUS_COLOR = { new: '--st-new', open: '--st-open', pending: '--st-pending', hold: '--st-hold' };
const PRIORITY_COLOR = { urgent: '--pri-urgent', high: '--pri-high', normal: '--chart-1', low: '--pri-low', none: '--border-strong' };

const nf = new Intl.NumberFormat('zh-CN');
const pctFmt = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 0 });
const dayFmt = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' });
const dayLongFmt = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', month: 'short', day: 'numeric' });
const rangeFmt = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', year: 'numeric' });

/** 45分, 3小时20分, 2天4小时 */
export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '-';
  const m = Math.round(ms / 60000);
  if (m < 1) return '<1分钟';
  if (m < 60) return `${m}分`;
  const hrs = Math.floor(m / 60);
  if (hrs < 24) return m % 60 ? `${hrs}小时${m % 60}分` : `${hrs}小时`;
  const d = Math.floor(hrs / 24);
  return hrs % 24 ? `${d}天${hrs % 24}小时` : `${d}天`;
}

function pct(v) {
  return v === null || v === undefined ? '-' : pctFmt.format(v);
}

function loadState() {
  try {
    return { range: '30d', from: '', to: '', group: null, agent: null, channel: null, priority: null, ...JSON.parse(sessionStorage.getItem(STATE_KEY) || '{}') };
  } catch {
    return { range: '30d', from: '', to: '', group: null, agent: null, channel: null, priority: null };
  }
}

export function mount(main, ctx) {
  const section = SECTIONS.some(([k]) => k === ctx.sub) ? ctx.sub : 'overview';
  const state = loadState();
  let charts = [];
  let report = null;
  let range = null;
  let agentSort = { key: 'solved', dir: 'desc' };
  let articleSort = { key: 'views', dir: 'desc' };

  const save = () => {
    try {
      sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  };

  const rangeText = h('p.page-sub.reports-range');
  const exportBtn = h('button.btn.export-btn', { type: 'button', 'aria-label': '导出 CSV', title: '导出为 CSV', onclick: () => exportCsv() }, icon('download', { size: 15 }), h('span.export-label', '导出 CSV'));
  const nav = h('nav.seg', { 'aria-label': '报表分区' }, SECTIONS.map(([k, label, ic]) =>
    h('a.seg-item', { href: `#/reports/${k}`, 'aria-current': k === section ? 'page' : undefined }, icon(ic, { size: 15 }), h('span', label))));
  const toolbar = h('div.report-toolbar', { role: 'group', 'aria-label': '报表筛选' });
  const body = h('div.report-body');
  const page = h('div.page.reports', h('div.page-inner.reports-inner',
    h('header.page-head.reports-head', h('div.grow', h('h1', '报表'), rangeText), exportBtn),
    nav, toolbar, body));
  main.append(page);

  /* ----------------------------------------------------------- toolbar */
  function paintToolbar() {
    clear(toolbar);
    // Knowledge numbers are all time and not per ticket, so nothing to filter.
    toolbar.hidden = section === 'knowledge';
    if (section === 'knowledge') return;
    const rangeId = uid('range');
    toolbar.append(h('div.report-filter', h('label.sr-only', { for: rangeId }, '日期范围'),
      selectField({ id: rangeId, value: state.range, label: '日期范围', options: RANGES.map(([value, label]) => ({ value, label })), onChange: (v) => { state.range = v; refresh(); paintToolbar(); } })));
    if (state.range === 'custom') {
      const fromId = uid('from');
      const toId = uid('to');
      const today = dayKey(Date.now());
      const mk = (id, key, label) => h('div.report-date', h('label.field-label', { for: id }, label), h(`input#${id}.input`, {
        type: 'date', value: state[key] || '', max: today,
        onchange: (e) => { state[key] = e.target.value; refresh(); },
      }));
      toolbar.append(h('div.report-dates', mk(fromId, 'from', '开始日期'), mk(toId, 'to', '结束日期')));
    }
    const groups = app.replica.cfg.groups || [];
    const filter = (key, label, options) => {
      const id = uid(key);
      return h('div.report-filter', h('label.sr-only', { for: id }, label),
        selectField({ id, value: state[key], label, options: [{ value: null, label: `全部${label}` }, ...options], onChange: (v) => { state[key] = v; refresh(); paintToolbar(); } }));
    };
    toolbar.append(
      filter('group', '分组', groups.map((g) => ({ value: g.id, label: g.name }))),
      filter('agent', '客服', app.replica.agents({ includeInactive: true }).map((a) => ({ value: a.uuid, label: a.name }))),
      filter('channel', '渠道', Object.entries(CHANNEL_LABEL).map(([value, label]) => ({ value, label }))),
      filter('priority', '优先级', [...PRIORITY_KEYS.filter((p) => p !== 'none').map((p) => ({ value: p, label: PRIORITY_LABEL[p] })), { value: 'none', label: '无优先级' }]),
    );
    if (state.group || state.agent || state.channel || state.priority) {
      toolbar.append(h('button.btn.btn-ghost.btn-sm.report-clear', { type: 'button', onclick: () => { state.group = state.agent = state.channel = state.priority = null; refresh(); paintToolbar(); } }, icon('x', { size: 14 }), '清除筛选'));
    }
  }

  /* ----------------------------------------------------------- compute */
  function compute() {
    range = resolveRange(state.range, Date.now(), { from: state.from, to: state.to });
    report = computeReport(app.replica.tickets.values(), {
      ...range,
      filters: { group: state.group, agent: state.agent, channel: state.channel, priority: state.priority },
      sla: app.replica.cfg.sla,
    });
    const last = range.to - 1;
    if (section === 'knowledge') {
      rangeText.textContent = '帮助中心文章累计浏览量与评价统计';
      return;
    }
    rangeText.textContent = `${rangeFmt.format(range.from)} 至 ${rangeFmt.format(last)}（与前 ${range.days} 天对比）`;
  }

  function destroyCharts() {
    charts.forEach((c) => c.destroy());
    charts = [];
  }

  function chart(spec, cls = '') {
    const c = createChart(spec);
    charts.push(c);
    if (cls) c.el.classList.add(...cls.split(' '));
    return c.el;
  }

  /* -------------------------------------------------------------- KPIs */
  function kpi({ label, value, cur, prev, better = 'up', format = (v) => nf.format(v), hint = '' }) {
    const d = delta(cur, prev, better);
    let chip = null;
    if (d && d.dir !== 'flat') {
      const amount = d.pct !== null ? pctFmt.format(Math.abs(d.pct)) : format(Math.abs(d.diff));
      chip = h(`span.kpi-delta.${d.good === null ? 'neutral' : d.good ? 'good' : 'bad'}`, icon(d.dir === 'up' ? 'arrow-up' : 'arrow-down', { size: 12 }), amount,
        h('span.sr-only', ` 较上一周期${d.dir === 'up' ? '上升' : '下降'}${d.good === null ? '' : `（${d.good ? '向好' : '走弱'}）`}`));
    } else if (d) chip = h('span.kpi-delta.flat', '无变化');
    return h('div.kpi', { title: hint || undefined },
      h('div.kpi-label', label),
      h('div.kpi-value', value),
      h('div.kpi-foot', chip, prev !== null && prev !== undefined ? h('span.kpi-prev', `上期：${format(prev)}`) : h('span.kpi-prev', '无上期数据')));
  }

  function kpis() {
    const c = report.current;
    const p = report.previous;
    return h('section.kpis', { 'aria-label': '核心指标' },
      kpi({ label: '新建工单', value: nf.format(c.created), cur: c.created, prev: p.created, better: null, hint: '统计周期内收到的新建工单数量' }),
      kpi({ label: '已解决工单', value: nf.format(c.solved), cur: c.solved, prev: p.solved }),
      h('div.kpi', { title: '当前处于新建、处理中、待回复或挂起状态的工单' }, h('div.kpi-label', '当前积压'), h('div.kpi-value', nf.format(c.backlog)), h('div.kpi-foot', h('span.kpi-prev', '实时数据'))),
      kpi({ label: '首次回复中位耗时', value: formatDuration(c.medianFirstReply), cur: c.medianFirstReply, prev: p.medianFirstReply, better: 'down', format: formatDuration, hint: '从工单创建到客服首次公开回复的中位耗时' }),
      kpi({ label: '解决中位耗时', value: formatDuration(c.medianResolution), cur: c.medianResolution, prev: p.medianResolution, better: 'down', format: formatDuration, hint: '统计周期内已解决工单从创建到解决的中位耗时' }),
      kpi({ label: '一次解决率', value: pct(c.oneTouchRate), cur: c.oneTouchRate, prev: p.oneTouchRate, format: pct, hint: '仅需客服一次回复即解决的工单占比' }),
      kpi({ label: '客户满意度', value: pct(c.csat.score), cur: c.csat.score, prev: p.csat.score, format: pct, hint: `共收到 ${nf.format(c.csat.rated)} 条评价中的满意占比` }),
      kpi({ label: '首次回复 SLA 达标率', value: pct(c.slaRate), cur: c.slaRate, prev: p.slaRate, format: pct, hint: '首次回复满足对应优先级目标时限的已解决工单占比' }),
    );
  }

  /* ------------------------------------------------------------ charts */
  function dailyChart() {
    const days = report.daily;
    const created = days.reduce((s, d) => s + d.created, 0);
    const solved = days.reduce((s, d) => s + d.solved, 0);
    return chart({
      kind: range.days > 45 ? 'line' : 'column',
      title: '新建与已解决趋势',
      subtitle: '每日工单数',
      categoryLabel: '日期',
      labels: days.map((d) => dayFmt.format(d.day)),
      tooltipLabels: days.map((d) => dayLongFmt.format(d.day)),
      series: [
        { name: '新建', color: '--chart-1', values: days.map((d) => d.created) },
        { name: '已解决', color: '--chart-2', values: days.map((d) => d.solved) },
      ],
      summary: `${range.days} 天内新建 ${nf.format(created)} 个工单，解决 ${nf.format(solved)} 个工单。`,
      empty: '该时段内没有新建或解决的工单',
    }, 'span-2');
  }

  function backlogChart() {
    const total = BACKLOG_STATUSES.reduce((s, k) => s + report.backlog[k], 0);
    return chart({
      kind: 'hbar',
      title: '按状态统计积压',
      subtitle: '当前未解决工单',
      categoryLabel: '状态',
      labels: BACKLOG_STATUSES.map((s) => STATUS_LABEL[s]),
      colors: BACKLOG_STATUSES.map((s) => STATUS_COLOR[s]),
      series: [{ name: '工单数', color: '--chart-1', values: BACKLOG_STATUSES.map((s) => report.backlog[s]) }],
      summary: `当前共有 ${nf.format(total)} 个未解决工单：${BACKLOG_STATUSES.map((s) => `${STATUS_LABEL[s]} ${report.backlog[s]}`).join('，')}。`,
      empty: '暂无未解决工单，干得漂亮！',
    });
  }

  function channelChart() {
    const keys = Object.keys(CHANNEL_LABEL).filter((k) => report.byChannel[k]);
    return chart({
      kind: 'hbar',
      title: '按渠道分布',
      subtitle: '新建工单',
      categoryLabel: '渠道',
      labels: keys.map((k) => CHANNEL_LABEL[k]),
      series: [{ name: '工单数', color: '--chart-1', values: keys.map((k) => report.byChannel[k]) }],
      summary: keys.length ? keys.map((k) => `${CHANNEL_LABEL[k]}：${report.byChannel[k]}`).join('，') : '该时段内无新建工单。',
      empty: '该时段内无新建工单',
    });
  }

  function priorityChart() {
    const keys = PRIORITY_KEYS.filter((k) => report.byPriority[k]);
    const label = (k) => (k === 'none' ? '无优先级' : PRIORITY_LABEL[k]);
    return chart({
      kind: 'hbar',
      title: '按优先级分布',
      subtitle: '新建工单',
      categoryLabel: '优先级',
      labels: keys.map(label),
      colors: keys.map((k) => PRIORITY_COLOR[k]),
      series: [{ name: '工单数', color: '--chart-1', values: keys.map((k) => report.byPriority[k]) }],
      summary: keys.length ? keys.map((k) => `${label(k)}：${report.byPriority[k]}`).join('，') : '该时段内无新建工单。',
      empty: '该时段内无新建工单',
    });
  }

  function heatChart() {
    const days = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const hours = Array.from({ length: 24 }, (_, i) => `${i}时`);
    let best = [0, 0];
    report.heat.forEach((row, r) => row.forEach((v, c) => { if (v > report.heat[best[0]][best[1]]) best = [r, c]; }));
    const busiest = report.heat[best[0]][best[1]];
    return chart({
      kind: 'heatmap',
      title: '高峰时段分布',
      subtitle: '按星期与小时统计新建工单（本地时区）',
      rows: days,
      cols: hours,
      values: report.heat,
      unit: '个工单',
      color: '--chart-1',
      summary: busiest ? `最繁忙时段为${days[best[0]]} ${hours[best[1]]}，共收到 ${busiest} 个新工单。` : '该时段内无新建工单。',
      empty: '该时段内无新建工单',
    }, 'span-2');
  }

  function csatChart() {
    const weeks = report.weekly;
    const rated = weeks.reduce((s, w) => s + w.rated, 0);
    return chart({
      kind: 'column',
      stacked: true,
      title: '每周满意度趋势',
      subtitle: '满意与不满意评价数',
      categoryLabel: '周起始日',
      labels: weeks.map((w) => dayFmt.format(w.week)),
      tooltipLabels: weeks.map((w) => `${dayLongFmt.format(w.week)} 当周${w.score !== null ? `，满意率 ${pctFmt.format(w.score)}` : ''}`),
      series: [
        { name: '满意', color: '--chart-2', values: weeks.map((w) => w.good) },
        { name: '不满意', color: '--chart-3', values: weeks.map((w) => w.bad) },
      ],
      summary: rated ? `共 ${nf.format(rated)} 条评价，满意率 ${pct(report.current.csat.score)}。` : '该时段内暂无评价。',
      empty: '该时段内暂无评价。工单解决后系统可邀请客户进行评价。',
    });
  }

  /* ------------------------------------------------------------ tables */
  function sortableTable({ caption, columns, rows, sort, onSort, empty }) {
    if (!rows.length) return h('p.report-empty', empty);
    const sorted = [...rows].sort((a, b) => {
      const col = columns.find((c) => c.key === sort.key);
      const x = col.sortValue ? col.sortValue(a) : a[sort.key];
      const y = col.sortValue ? col.sortValue(b) : b[sort.key];
      const nx = x === null || x === undefined ? -Infinity : x;
      const ny = y === null || y === undefined ? -Infinity : y;
      const r = typeof nx === 'string' ? nx.localeCompare(ny) : nx - ny;
      return sort.dir === 'asc' ? r : -r;
    });
    return h('div.report-table-wrap', h('table.table.report-table',
      h('caption.sr-only', caption),
      h('thead', h('tr', columns.map((c) => {
        const activeCol = sort.key === c.key;
        return h(`th${c.num ? '.num' : ''}`, { scope: 'col', 'aria-sort': activeCol ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined },
          onSort ? h('button.sort-btn', { type: 'button', onclick: () => onSort(c.key) }, c.label, icon(activeCol ? (sort.dir === 'asc' ? 'arrow-up' : 'arrow-down') : 'arrow-up-down', { size: 12 })) : c.label);
      }))),
      h('tbody', sorted.map((r) => h('tr', columns.map((c) => h(`td${c.num ? '.num' : ''}`, c.render ? c.render(r) : r[c.key])))))));
  }

  function agentRows() {
    const rows = report.agents.map((a) => ({ ...a, name: app.memberName(a.uuid) }));
    // Agents with nothing in range still appear, so the table is a roster.
    for (const m of app.replica.agents()) {
      if (state.agent && state.agent !== m.uuid) continue;
      if (!rows.some((r) => r.uuid === m.uuid)) rows.push({ uuid: m.uuid, name: m.name, assigned: 0, solved: 0, open: 0, medianFirstReply: null, medianResolution: null, rated: 0, csat: null });
    }
    return rows;
  }

  function agentsTable() {
    return sortableTable({
      caption: '客服绩效',
      sort: agentSort,
      onSort: (key) => {
        agentSort = { key, dir: agentSort.key === key && agentSort.dir === 'desc' ? 'asc' : 'desc' };
        render();
      },
      empty: '暂无客服人员。',
      columns: [
        { key: 'name', label: '客服人员', sortValue: (r) => r.name.toLowerCase(), render: (r) => h('span.row.report-agent', avatar(r.name, { size: 'sm', agent: true }), h('span.ellipsis', r.name)) },
        { key: 'assigned', label: '已分配', num: true, render: (r) => nf.format(r.assigned) },
        { key: 'solved', label: '已解决', num: true, render: (r) => nf.format(r.solved) },
        { key: 'open', label: '当前待处理', num: true, render: (r) => nf.format(r.open) },
        { key: 'medianFirstReply', label: '首次回复', num: true, sortValue: (r) => (r.medianFirstReply === null ? null : -r.medianFirstReply), render: (r) => formatDuration(r.medianFirstReply) },
        { key: 'medianResolution', label: '解决耗时', num: true, sortValue: (r) => (r.medianResolution === null ? null : -r.medianResolution), render: (r) => formatDuration(r.medianResolution) },
        { key: 'csat', label: '满意度', num: true, render: (r) => (r.rated ? h('span', pct(r.csat), h('span.subtle', ` (${r.rated})`)) : h('span.subtle', '-')) },
      ],
      rows: agentRows(),
    });
  }

  function tagsTable(limit = 12) {
    const total = report.current.created || 1;
    const rows = report.tags.slice(0, limit);
    if (!rows.length) return h('p.report-empty', '该时段内没有带标签的工单。');
    const max = rows[0].count;
    return h('ol.tag-bars', rows.map((t) => h('li.tag-bar',
      h('span.tag-name.ellipsis', t.tag),
      h('span.tag-track', { 'aria-hidden': 'true' }, h('span.tag-fill', { style: { width: `${(t.count / max) * 100}%` } })),
      h('span.tag-count', nf.format(t.count), h('span.subtle', pctFmt.format(t.count / total))))));
  }

  function card(title, sub, content, cls = '') {
    return h(`section.card.report-card${cls ? `.${cls}` : ''}`, h('div.card-head', h('div', h('h2', title), sub ? h('p.card-sub', sub) : null)), h('div.card-body', content));
  }

  function recentRatings() {
    const list = app.replica.ticketsFor((t) => t.csat?.at && t.csat.at >= range.from && t.csat.at < range.to && !t.deleted && !t.spam
      && (!state.group || t.group === state.group) && (!state.agent || t.assignee === state.agent) && (!state.channel || t.via === state.channel) && (!state.priority || (t.priority || 'none') === state.priority))
      .sort((a, b) => b.csat.at - a.csat.at).slice(0, 25);
    if (!list.length) return h('p.report-empty', '该时段内暂无评价。');
    return h('ul.ratings', list.map((t) => h('li', h('a.rating', { href: `#/tickets/${t.id}` },
      h(`span.rating-icon.${t.csat.score}`, icon(t.csat.score === 'good' ? 'thumbs-up' : 'thumbs-down', { size: 15, label: t.csat.score === 'good' ? '满意' : '不满意' })),
      h('span.rating-main',
        h('span.rating-top', h('strong.ellipsis', app.userName(t.requester)), h('span.subtle', relTime(t.csat.at))),
        h('span.ellipsis.rating-subject', `#${t.id} ${t.subject}`),
        t.csat.comment ? h('span.rating-comment', `“${t.csat.comment}”`) : null)))));
  }

  function knowledge() {
    const stats = articleStats(app.replica.articles.values());
    if (!stats.length) {
      return emptyState({ glyph: 'book-open', title: '暂无已发布文章', text: '在知识库中发布文章后，可在此查看客户阅读频次及文章帮助度反馈。', action: h('a.btn', { href: '#/kb' }, '打开知识库') });
    }
    const totalViews = stats.reduce((s, a) => s + a.views, 0);
    const up = stats.reduce((s, a) => s + a.up, 0);
    const down = stats.reduce((s, a) => s + a.down, 0);
    const top = stats.slice(0, 8);
    return h('div.report-grid',
      h('section.kpis.kpis-3.span-2', { 'aria-label': '知识库汇总' },
        h('div.kpi', h('div.kpi-label', '已发布文章'), h('div.kpi-value', nf.format(stats.length))),
        h('div.kpi', h('div.kpi-label', '文章浏览量'), h('div.kpi-value', nf.format(totalViews)), h('div.kpi-foot', h('span.kpi-prev', '全部时间'))),
        h('div.kpi', h('div.kpi-label', '有帮助率'), h('div.kpi-value', up + down ? pct(up / (up + down)) : '-'), h('div.kpi-foot', h('span.kpi-prev', `共 ${nf.format(up + down)} 票`)))),
      chart({ kind: 'hbar', title: '热门浏览文章', subtitle: '全部时间', categoryLabel: '文章', labels: top.map((a) => (a.title.length > 42 ? `${a.title.slice(0, 41)}\u2026` : a.title)), tooltipLabels: top.map((a) => a.title), series: [{ name: '浏览量', color: '--chart-5', values: top.map((a) => a.views) }], summary: top.map((a) => `${a.title}：${a.views} 次浏览`).join('，'), empty: '暂无文章浏览记录。客户在帮助中心打开文章后将计入浏览量。' }, 'span-2'),
      card('全部文章', '来自帮助中心的浏览与评价数据', sortableTable({
        caption: '文章表现',
        sort: articleSort,
        onSort: (key) => {
          articleSort = { key, dir: articleSort.key === key && articleSort.dir === 'desc' ? 'asc' : 'desc' };
          render();
        },
        empty: '',
        columns: [
          { key: 'title', label: '文章', sortValue: (a) => a.title.toLowerCase(), render: (a) => h('a', { href: `#/kb/articles/${a.id}` }, a.title) },
          { key: 'views', label: '浏览量', num: true, render: (a) => nf.format(a.views) },
          { key: 'up', label: '有帮助', num: true, render: (a) => nf.format(a.up) },
          { key: 'down', label: '没帮助', num: true, render: (a) => nf.format(a.down) },
          { key: 'helpful', label: '有帮助率', num: true, render: (a) => pct(a.helpful) },
        ],
        rows: stats,
      }), 'span-2'));
  }

  /* ------------------------------------------------------------ render */
  function render() {
    destroyCharts();
    clear(body);
    if (!app.replica.tickets.size && section !== 'knowledge') {
      body.append(emptyState({ glyph: 'chart-column', title: '暂无工单数据', text: '收到并处理工单后，报表数据将自动生成。', action: h('a.btn.btn-primary', { href: '#/tickets/new' }, icon('plus', { size: 14 }), '新建工单') }));
      return;
    }
    if (section === 'overview') {
      body.append(kpis(), h('div.report-grid', dailyChart(), backlogChart(), card('热门标签', '新建工单标签分布', tagsTable(8)), channelChart(), priorityChart(), heatChart()));
    } else if (section === 'agents') {
      body.append(h('div.report-grid',
        card('客服绩效', '周期内分配与解决量及中位耗时', agentsTable(), 'span-2'),
        card('热门标签', '新建工单标签分布', tagsTable(20), 'span-2')));
    } else if (section === 'satisfaction') {
      const c = report.current.csat;
      const p = report.previous.csat;
      body.append(h('section.kpis.kpis-3', { 'aria-label': '满意度' },
        kpi({ label: '满意度评分', value: pct(c.score), cur: c.score, prev: p.score, format: pct }),
        kpi({ label: '满意评价', value: nf.format(c.good), cur: c.good, prev: p.good }),
        kpi({ label: '不满意评价', value: nf.format(c.bad), cur: c.bad, prev: p.bad, better: 'down' })),
      h('div.report-grid', csatChart(), card('最新评价', '按时间倒序', recentRatings())));
    } else {
      body.append(knowledge());
    }
  }

  function refresh() {
    save();
    compute();
    render();
  }

  function exportCsv() {
    if (section === 'knowledge') {
      const stats = articleStats(app.replica.articles.values());
      download(toCsv([['文章', '浏览量', '有帮助', '没帮助', '有帮助率'], ...stats.map((a) => [a.title, a.views, a.up, a.down, ratioCell(a.helpful)])]), 'help-desk-articles.csv');
      return;
    }
    const c = report.current;
    const p = report.previous;
    const rows = [
      ['报表', '服务台', app.replica.meta?.name || ''],
      ['开始日期', dayKey(range.from)], ['结束日期', dayKey(range.to - 1)],
      [],
      ['指标', '本期', '上期'],
      ['新建工单', c.created, p.created],
      ['已解决工单', c.solved, p.solved],
      ['当前未解决积压', c.backlog, ''],
      ['首次回复中位耗时（分钟）', minutes(c.medianFirstReply), minutes(p.medianFirstReply)],
      ['解决中位耗时（分钟）', minutes(c.medianResolution), minutes(p.medianResolution)],
      ['一次解决率', ratioCell(c.oneTouchRate), ratioCell(p.oneTouchRate)],
      ['客户满意度', ratioCell(c.csat.score), ratioCell(p.csat.score)],
      ['首次回复 SLA 达标率', ratioCell(c.slaRate), ratioCell(p.slaRate)],
      [],
      ['日期', '新建', '已解决'],
      ...report.daily.map((d) => [dayKey(d.day), d.created, d.solved]),
      [],
      ['状态', '当前未解决'],
      ...BACKLOG_STATUSES.map((s) => [STATUS_LABEL[s], report.backlog[s]]),
      [],
      ['渠道', '新建'],
      ...Object.entries(report.byChannel).map(([k, v]) => [CHANNEL_LABEL[k] || k, v]),
      [],
      ['优先级', '新建'],
      ...PRIORITY_KEYS.map((k) => [k === 'none' ? '无优先级' : PRIORITY_LABEL[k], report.byPriority[k]]),
      [],
      ['客服人员', '已分配', '已解决', '当前待处理', '首次回复中位耗时（分钟）', '解决中位耗时（分钟）', '评价数', '满意度'],
      ...agentRows().map((a) => [a.name, a.assigned, a.solved, a.open, minutes(a.medianFirstReply), minutes(a.medianResolution), a.rated, ratioCell(a.csat)]),
      [],
      ['标签', '工单数'],
      ...report.tags.map((t) => [t.tag, t.count]),
    ];
    download(toCsv(rows), `help-desk-report-${dayKey(range.from)}-to-${dayKey(range.to - 1)}.csv`);
  }

  /** Save CSV text as a file; the byte order mark helps spreadsheets read UTF-8. */
  function download(csv, name) {
    const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast('报表已导出。', { kind: 'success' });
  }

  const onChange = debounce((e) => {
    const k = e.detail?.kinds;
    if (!k || k.has('t') || k.has('m') || k.has('c') || k.has('a')) refresh();
  }, 500);
  app.replica.addEventListener('change', onChange);

  document.title = '报表 - 客服工单系统';
  paintToolbar();
  refresh();

  return () => {
    onChange.cancel();
    app.replica.removeEventListener('change', onChange);
    destroyCharts();
    document.title = '客服工单系统';
  };
}

function minutes(ms) {
  return ms === null || ms === undefined ? '' : Math.round(ms / 60000);
}

function ratioCell(v) {
  return v === null || v === undefined ? '' : Math.round(v * 1000) / 10 + '%';
}
