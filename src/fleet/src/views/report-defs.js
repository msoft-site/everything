/** The standard reports: what each shows and how its table looks. */
import { h } from '../ui/dom.js';
import { app } from '../app.js';
import { vehicleName, formatDecimal, formatEconomy, METER_UNITS } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import * as R from '../core/reports.js';
import { money, vehicleCell, meterText, dash } from './common.js';

const vcol = { id: 'vehicle', label: '车辆', render: (r) => vehicleCell(r.vehicle, { sub: false }), sort: (r) => vehicleName(r.vehicle), csv: (r) => vehicleName(r.vehicle) };
const m = (id, label, get) => ({ id, label, align: 'r', render: (r) => h('span.money', money(get(r))), sort: get, csv: (r) => (get(r) / 100).toFixed(2) });
const n = (id, label, get, fmt = (x) => formatDecimal(x, 0)) => ({ id, label, align: 'r', render: (r) => (get(r) == null ? dash() : h('span.num', fmt(get(r)))), sort: get, csv: get });
const pct = (id, label, get) => n(id, label, get, (x) => `${formatDecimal(x * 100, 0)}%`);
const dist = () => app.settings().units.distance;
// Vehicles have their own meter (miles, kilometers or hours), so usage and
// cost per meter carry the vehicle's unit.
const usageCol = (id, label, get) => ({ id, label, align: 'r', render: (r) => (get(r) == null ? dash() : h('span.num', meterText(get(r), r.vehicle))), sort: get, csv: get });
const KM_PER_MI = 1.609344;
const inFleetUnit = (n, v) => {
  const from = v?.meterUnit || dist();
  const to = dist();
  return from === to ? n : from === 'km' && to === 'mi' ? n / KM_PER_MI : from === 'mi' && to === 'km' ? n * KM_PER_MI : n;
};
const perUnit = (cents, v) => `${money(cents)}/${METER_UNITS[v?.meterUnit || dist()]?.short || v?.meterUnit || dist()}`;

export const GROUPS = [
  { title: '成本分析', items: ['costs', 'tco', 'expenses'] },
  { title: '燃油与使用', items: ['fuel', 'utilization'] },
  { title: '维修与保养', items: ['service', 'tasks', 'compliance'] },
  { title: '点检与故障', items: ['inspections', 'issues'] },
  { title: '配件库存', items: ['inventory'] },
];

export const REPORTS = {
  costs: {
    title: '运营成本报表',
    icon: 'cash',
    description: '按车辆统计燃油、维保及其他费用，以及单位里程成本。',
    run: (d, range) => R.costReport(d, range),
    columns: () => [vcol, m('fuel', '燃油费', (r) => r.fuel), m('service', '维保费', (r) => r.service), m('other', '其他费用', (r) => r.other), m('total', '合计', (r) => r.total), usageCol('distance', '行驶里程', (r) => r.distance || null), { id: 'cpm', label: '单位里程成本', align: 'r', render: (r) => (r.costPerMeter != null ? h('span.money', perUnit(r.costPerMeter, r.vehicle)) : dash()), sort: (r) => r.costPerMeter, csv: (r) => (r.costPerMeter != null ? (r.costPerMeter / 100).toFixed(2) : '') }],
    totals: (rows) => [['总成本', money(rows.reduce((a, r) => a + r.total, 0))], ['燃油费', money(rows.reduce((a, r) => a + r.fuel, 0))], ['维保费', money(rows.reduce((a, r) => a + r.service, 0))], ['其他费用', money(rows.reduce((a, r) => a + r.other, 0))]],
    chart: (rows) => rows.filter((r) => r.total).sort((a, b) => b.total - a.total).slice(0, 10).map((r) => ({ label: vehicleName(r.vehicle), value: r.total })),
    sort: { id: 'total', dir: 'desc' },
  },
  tco: {
    title: '全生命周期拥有成本 (TCO)',
    icon: 'calculator',
    description: '购置价加上全周期运营成本，减去预估残值，覆盖车辆完整生命周期。',
    lifetime: true,
    run: (d) => R.tcoReport(d),
    columns: () => [vcol, m('purchase', '购置价', (r) => r.purchase), m('operating', '运营成本', (r) => r.operating), m('resale', '预估残值', (r) => r.resale), m('total', '净成本', (r) => r.total), usageCol('driven', '累计里程', (r) => r.driven), { id: 'cpm', label: '单位里程成本', align: 'r', render: (r) => (r.costPerMeter != null ? h('span.money', perUnit(r.costPerMeter, r.vehicle)) : dash()), sort: (r) => r.costPerMeter, csv: (r) => (r.costPerMeter != null ? (r.costPerMeter / 100).toFixed(2) : '') }],
    totals: (rows) => [['净成本合计', money(rows.reduce((a, r) => a + r.total, 0))], ['运营成本', money(rows.reduce((a, r) => a + r.operating, 0))]],
    sort: { id: 'total', dir: 'desc' },
  },
  expenses: {
    title: '按类别统计费用',
    icon: 'receipt',
    description: '按保险、年检、路桥费等费用类别汇总支出。',
    run: (d, range) => R.expenseReport(d, range),
    columns: () => [{ id: 'type', label: '费用类别', render: (r) => r.type, sort: (r) => r.type, csv: (r) => r.type }, n('count', '记录数', (r) => r.count), n('vehicles', '涉及车辆', (r) => r.vehicles), m('total', '合计', (r) => r.total)],
    totals: (rows) => [['总计', money(rows.reduce((a, r) => a + r.total, 0))], ['记录数', String(rows.reduce((a, r) => a + r.count, 0))]],
    chart: (rows) => rows.sort((a, b) => b.total - a.total).map((r) => ({ label: r.type, value: r.total })),
    sort: { id: 'total', dir: 'desc' },
  },
  fuel: {
    title: '燃油与能耗汇总',
    icon: 'fuel',
    description: '按车辆统计加油/充电量、总花费、平均单价与平均油耗。',
    run: (d, range) => R.fuelReport(d, range, app.settings().units.volume),
    columns: () => [vcol, n('entries', '加注次数', (r) => r.entries), { id: 'volume', label: '加注总量', align: 'r', render: (r) => (r.volume ? h('span.num', `${formatDecimal(r.volume, 1)} ${r.unit}`) : dash()), sort: (r) => r.volume || null, csv: (r) => r.volume || '' }, m('cost', '总费用', (r) => r.cost), { id: 'price', label: '平均单价', align: 'r', render: (r) => (r.avgPrice ? `${money(Math.round(r.avgPrice * 100))}/${r.unit}` : dash()), sort: (r) => r.avgPrice, csv: (r) => r.avgPrice?.toFixed(3) ?? '' }, { id: 'economy', label: '油耗/能耗', align: 'r', render: (r) => (r.economy ? formatEconomy(r.economy, r.vehicle.meterUnit || dist(), r.unit) : dash()), sort: (r) => r.economy, csv: (r) => r.economy?.toFixed(2) ?? '' }, { id: 'cpm', label: '单位里程油费', align: 'r', render: (r) => (r.costPerMeter != null ? h('span.money', perUnit(r.costPerMeter, r.vehicle)) : dash()), sort: (r) => r.costPerMeter, csv: (r) => (r.costPerMeter != null ? (r.costPerMeter / 100).toFixed(2) : '') }],
    totals: (rows) => [['能源总费用', money(rows.reduce((a, r) => a + r.cost, 0))], ['加注次数', String(rows.reduce((a, r) => a + r.entries, 0))]],
    chart: (rows) => rows.filter((r) => r.cost).sort((a, b) => b.cost - a.cost).slice(0, 10).map((r) => ({ label: vehicleName(r.vehicle), value: r.cost })),
    sort: { id: 'cost', dir: 'desc' },
  },
  utilization: {
    title: '车辆使用率报表',
    icon: 'gauge',
    description: '根据里程表读数统计每辆车在选定周期内的行驶里程或运行时长。',
    run: (d, range) => R.utilizationReport(d, range),
    columns: () => [vcol, { id: 'usage', label: '周期用量', align: 'r', render: (r) => (r.usage ? meterText(r.usage, r.vehicle) : dash()), sort: (r) => r.usage, csv: (r) => r.usage }, { id: 'perDay', label: '日均用量', align: 'r', render: (r) => (r.perDay ? `${formatDecimal(r.perDay, 1)} ${METER_UNITS[r.vehicle.meterUnit || dist()]?.short || r.vehicle.meterUnit || dist()}` : dash()), sort: (r) => r.perDay, csv: (r) => r.perDay?.toFixed(1) ?? '' }, n('readings', '读数条数', (r) => r.readings)],
    // Bars compare distance in the fleet's unit, so kilometers and miles
    // line up; each still reads in its vehicle's own unit.
    chart: (rows) => rows.filter((r) => r.usage && r.vehicle.meterUnit !== 'hr').map((r) => ({ label: vehicleName(r.vehicle), value: inFleetUnit(r.usage, r.vehicle), text: meterText(r.usage, r.vehicle) })).sort((a, b) => b.value - a.value).slice(0, 10),
    sort: { id: 'usage', dir: 'desc' },
  },
  service: {
    title: '按车辆统计维保成本',
    icon: 'wrench',
    description: '按车辆统计维修与保养支出，拆分为工时费与配件费。',
    run: (d, range) => R.serviceReport(d, range),
    columns: () => [vcol, n('entries', '维保次数', (r) => r.entries), n('unscheduled', '非计划维修', (r) => r.unscheduled), m('labor', '工时费', (r) => r.labor), m('parts', '配件费', (r) => r.parts), m('total', '合计', (r) => r.total)],
    totals: (rows) => [['总计', money(rows.reduce((a, r) => a + r.total, 0))], ['工时费', money(rows.reduce((a, r) => a + r.labor, 0))], ['配件费', money(rows.reduce((a, r) => a + r.parts, 0))]],
    chart: (rows) => rows.filter((r) => r.total).sort((a, b) => b.total - a.total).slice(0, 10).map((r) => ({ label: vehicleName(r.vehicle), value: r.total })),
    sort: { id: 'total', dir: 'desc' },
  },
  tasks: {
    title: '按项目统计维保成本',
    icon: 'list-checks',
    description: '统计执行最频繁的保养与维修项目及其总花费。',
    run: (d, range) => R.taskReport(d, range),
    columns: (lookup) => [{ id: 'name', label: '维保项目', render: (r) => (r.taskId ? lookup.taskName(r.taskId) || '已删除项目' : r.name), sort: (r) => (r.taskId ? lookup.taskName(r.taskId) : r.name), csv: (r) => (r.taskId ? lookup.taskName(r.taskId) : r.name) }, n('count', '执行次数', (r) => r.count), n('vehicles', '涉及车辆', (r) => r.vehicles), m('labor', '工时费', (r) => r.labor), m('parts', '配件费', (r) => r.parts), m('total', '合计', (r) => r.total)],
    sort: { id: 'count', dir: 'desc' },
  },
  compliance: {
    title: '维保合规率报表',
    icon: 'shield-check',
    description: '统计每辆车当前已逾期与即将到期的提醒，以及按时完成维保的比例。',
    lifetime: true,
    run: (d, range, today) => R.complianceReport(d, today, app.settings()),
    columns: () => [vcol, n('reminders', '提醒总数', (r) => r.reminders), n('overdue', '已逾期', (r) => r.overdue), n('dueSoon', '即将到期', (r) => r.dueSoon), pct('onTime', '按时完成率', (r) => r.onTime), n('renewals', '证照逾期', (r) => r.renewalsOverdue)],
    totals: (rows) => [['已逾期提醒', String(rows.reduce((a, r) => a + r.overdue, 0))], ['即将到期', String(rows.reduce((a, r) => a + r.dueSoon, 0))]],
    sort: { id: 'overdue', dir: 'desc' },
  },
  inspections: {
    title: '点检汇总报表',
    icon: 'clipboard-check',
    description: '按车辆统计点检次数、不合格项数量及通过率，并列出最高频的不合格项。',
    run: (d, range) => R.inspectionReport(d, range).byVehicle,
    extra: (d, range) => R.inspectionReport(d, range).topFailures,
    columns: () => [vcol, n('submissions', '点检次数', (r) => r.submissions), n('withFailures', '含不合格点检', (r) => r.withFailures), n('failedItems', '不合格项数', (r) => r.failedItems), pct('passRate', '检查项通过率', (r) => r.passRate), { id: 'last', label: '最近点检', render: (r) => (r.last ? formatDate(r.last) : dash()), sort: (r) => r.last || '' }],
    totals: (rows) => [['点检总数', String(rows.reduce((a, r) => a + r.submissions, 0))], ['不合格项数', String(rows.reduce((a, r) => a + r.failedItems, 0))]],
    sort: { id: 'submissions', dir: 'desc' },
  },
  issues: {
    title: '故障汇总报表',
    icon: 'warning',
    description: '按车辆统计上报故障数、未解决故障数及平均修复耗时。',
    run: (d, range) => R.issueReport(d, range),
    columns: () => [vcol, n('reported', '上报总数', (r) => r.reported), n('critical', '高/紧急', (r) => r.critical), n('open', '待处理', (r) => r.open), n('resolved', '已解决', (r) => r.resolved), n('avgDays', '平均解决天数', (r) => r.avgDays, (x) => formatDecimal(x, 1))],
    totals: (rows) => [['上报总数', String(rows.reduce((a, r) => a + r.reported, 0))], ['待处理', String(rows.reduce((a, r) => a + r.open, 0))]],
    sort: { id: 'reported', dir: 'desc' },
  },
  inventory: {
    title: '配件库存估值报表',
    icon: 'boxes',
    description: '按配件分类统计现有库存数量、库存总值与低库存数量。',
    lifetime: true,
    noVehicles: true,
    run: (d) => R.inventoryReport(d.parts),
    columns: () => [{ id: 'category', label: '分类', render: (r) => r.category, sort: (r) => r.category, csv: (r) => r.category }, n('parts', '配件种类', (r) => r.parts), n('units', '库存总量', (r) => r.units, (x) => formatDecimal(x, 1)), n('low', '低库存数', (r) => r.low), m('value', '库存价值', (r) => r.value)],
    totals: (rows) => [['库存总值', money(rows.reduce((a, r) => a + r.value, 0))], ['低库存配件', String(rows.reduce((a, r) => a + r.low, 0))]],
    chart: (rows) => rows.sort((a, b) => b.value - a.value).map((r) => ({ label: r.category, value: r.value })),
    sort: { id: 'value', dir: 'desc' },
  },
};
