import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { setQuery } from '../ui/router.js';
import { toCSV, downloadText } from '../core/csv.js';
import { addDays, formatDate } from '../core/dates.js';
import { COLLECTIONS } from '../core/schema.js';
import { barList } from '../ui/chart.js';
import { REPORTS } from './report-defs.js';
import { simpleTable, sortRows, emptyPage, money } from './common.js';

const PRESETS = [
  { id: '30', label: '近 30 天', range: (t) => ({ from: addDays(t, -29), to: t }) },
  { id: '90', label: '近 90 天', range: (t) => ({ from: addDays(t, -89), to: t }) },
  { id: 'ytd', label: '今年', range: (t) => ({ from: `${t.slice(0, 4)}-01-01`, to: t }) },
  { id: 'lastyear', label: '去年', range: (t) => ({ from: `${Number(t.slice(0, 4)) - 1}-01-01`, to: `${Number(t.slice(0, 4)) - 1}-12-31` }) },
  { id: '365', label: '近 12 个月', range: (t) => ({ from: addDays(t, -364), to: t }) },
  { id: 'all', label: '全部时间', range: () => ({ from: null, to: null }) },
  { id: 'custom', label: '自定义', range: null },
];

export function render(ctx) {
  const def = REPORTS[ctx.params.id];
  if (!def) return emptyPage('未找到报表', '请从报表列表中选择一项。');
  const store = app.store;
  const today = app.today();
  const st = {
    preset: PRESETS.some((p) => p.id === ctx.query.range) ? ctx.query.range : '90',
    from: ctx.query.from || addDays(today, -89),
    to: ctx.query.to || today,
    group: ctx.query.group || '',
    type: ctx.query.type || '',
  };
  const preset = h('select.select.sm', { 'aria-label': '日期范围' }, PRESETS.map((p) => h('option', { value: p.id }, p.label)));
  preset.value = st.preset;
  const from = h('input.input.sm', { type: 'date', value: st.from, 'aria-label': '开始日期' });
  const to = h('input.input.sm', { type: 'date', value: st.to, 'aria-label': '结束日期' });
  const custom = h('span.row.gap-4', from, h('span.subtle', '至'), to);
  const group = h('select.select.sm', { 'aria-label': '车辆分组' }, h('option', { value: '' }, '全部分组'), (app.settings().groups || []).map((g) => h('option', { value: g.id }, g.name)));
  group.value = st.group;
  // Types renamed or removed in settings stay on older vehicles.
  const types = [...new Set([...app.settings().vehicleTypes, ...store.all('vehicles').map((v) => v.type).filter(Boolean)])];
  const type = h('select.select.sm', { 'aria-label': '车辆类型' }, h('option', { value: '' }, '全部类型'), types.map((t) => h('option', { value: t }, t)));
  type.value = st.type;
  // A link to a group or type that no longer exists shows "All", so it
  // must not quietly filter by it either.
  st.group = group.value;
  st.type = type.value;

  const range = () => (st.preset === 'custom' ? { from: st.from || null, to: st.to || null } : PRESETS.find((p) => p.id === st.preset).range(today));
  const sync = () => {
    st.preset = preset.value;
    st.from = from.value;
    st.to = to.value;
    st.group = group.value;
    st.type = type.value;
    custom.hidden = st.preset !== 'custom';
    setQuery({ range: st.preset, from: st.preset === 'custom' ? st.from : '', to: st.preset === 'custom' ? st.to : '', group: st.group, type: st.type });
    printRange.textContent = rangeText();
    body.redraw();
  };
  for (const el of [preset, from, to, group, type]) el.addEventListener('change', sync);
  custom.hidden = st.preset !== 'custom';

  let lastRows = [];
  const data = () => {
    const out = Object.fromEntries(COLLECTIONS.map((c) => [c, store.all(c)]));
    out.vehicles = out.vehicles.filter((v) => !v.archived && (!st.group || v.groupId === st.group) && (!st.type || v.type === st.type));
    return out;
  };
  const columns = def.columns(lookup);
  // While printing, the table shows every row instead of its first page.
  let printing = false;
  // The person's sort survives redraws (live updates, filter changes) and
  // orders the CSV export too.
  let sort = def.sort || null;
  const body = ctx.live(() => {
    const d = data();
    const r = range();
    let rows = def.run(d, r, today);
    // Hide vehicles with nothing in range so the table stays focused.
    const hasData = (row) => Object.entries(row).some(([k, v]) => !['id', 'vehicle', 'unit'].includes(k) && typeof v === 'number' && v);
    if (!def.noVehicles) rows = rows.filter(hasData);
    lastRows = rows;
    const totals = def.totals ? def.totals(rows) : [];
    const chart = def.chart ? def.chart([...rows]) : null;
    const extra = def.extra ? def.extra(d, r) : null;
    return h(
      'div.stack',
      totals.length ? h('div.metric-row.card', totals.map(([label, value]) => h('div.metric', h('span.metric-label', label), h('span.metric-value', value)))) : null,
      chart?.length ? h('section.card.panel', h('div.card-head', h('h2.grow', '排名概览')), h('div.card-body', barList(chart, { format: (v, row) => row.text ?? money(v) }))) : null,
      extra?.length ? h('section.card.panel', h('div.card-head', h('h2.grow', '高频不合格项')), h('div.card-body', barList(extra.map((x) => ({ label: x.label, value: x.count })), { format: (v) => `${v} 次`, color: 'var(--danger)' }))) : null,
      h('section.card.panel', h('div.card-head', h('h2.grow', '明细数据'), h('span.subtle', `共 ${rows.length} 行`)), h('div.card-body.flush', simpleTable({ rows, columns, caption: def.title, defaultSort: sort, onSort: (x) => (sort = x), pageSize: printing ? Math.max(rows.length, 1) : 50, empty: '所选时间段和筛选条件下暂无数据。' }))),
    );
  }, ['vehicles', 'fuel', 'serviceEntries', 'expenses', 'meters', 'issues', 'inspections', 'reminders', 'renewals', 'parts', 'settings']);

  const exportCSV = () => {
    const cols = columns.filter((c) => c.csv || c.sort);
    downloadText(`${ctx.params.id}-report-${today}.csv`, toCSV([cols.map((c) => c.label), ...sortRows(lastRows, columns, sort).map((r) => cols.map((c) => (c.csv ? c.csv(r) : c.sort(r)) ?? ''))]));
  };
  const rangeText = () => {
    const r = range();
    const when = def.lifetime || (!r.from && !r.to) ? '全部时间' : !r.to ? `${formatDate(r.from)} 起` : !r.from ? `截至 ${formatDate(r.to)}` : `${formatDate(r.from)} 至 ${formatDate(r.to)}`;
    // The filter menus are hidden on paper, so the printout names them.
    return [when, ...(def.noVehicles ? [] : [st.group ? lookup.groupName(st.group) : '', st.type])].filter(Boolean).join(' · ');
  };
  const printRange = h('span.print-only.subtle', rangeText());
  const beforePrint = () => ((printing = true), body.redraw());
  const afterPrint = () => ((printing = false), body.redraw());
  window.addEventListener('beforeprint', beforePrint);
  window.addEventListener('afterprint', afterPrint);
  ctx.onDispose(() => {
    window.removeEventListener('beforeprint', beforePrint);
    window.removeEventListener('afterprint', afterPrint);
  });
  return {
    node: h(
      'div.page.report-page',
      h(
        'header.page-header',
        h('div.titles', h('nav.crumbs', { 'aria-label': '面包屑导航' }, h('a', { href: '#/reports' }, '统计报表'), icon('chevron-right', 14), h('span', def.title)), h('h1', def.title), h('div.subtitle', def.description)),
        h('div.actions', h('button.btn', { type: 'button', onClick: () => print() }, icon('printer', 15), '打印'), h('button.btn', { type: 'button', onClick: exportCSV }, icon('download', 15), '导出 CSV')),
      ),
      h('div.report-controls.card', def.lifetime ? h('span.subtle', '涵盖全部时间') : h('span.row.gap-4', icon('calendar', 15), preset, custom), def.noVehicles ? null : group, def.noVehicles ? null : type, printRange),
      body,
    ),
    title: def.title,
  };
}
