import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { setQuery } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { navigate } from '../ui/router.js';
import { vehicleName, vehicleDescription, contactName, formatEconomy, formatDecimal, formatDuration } from '../core/format.js';
import { formatDate, relativeDays, addDays, diffDays, lastMonths, monthShort, formatTime } from '../core/dates.js';
import { OWNERSHIP, statusMeta, issueOverdue } from '../core/status.js';
import { reminderState, renewalState, describeSchedule } from '../core/reminders.js';
import { docTotals } from '../core/totals.js';
import { fuelDerivedAll, fuelSummary } from '../core/fuel.js';
import { costLines, monthlyCosts, sumBy } from '../core/costs.js';
import { activeAssignment } from '../core/actions.js';
import { pill, statusPill } from '../ui/components.js';
import { columnChart } from '../ui/chart.js';
import { formatMoneyShort } from '../core/money.js';
import {
  money,
  dash,
  dateCell,
  vehicleThumb,
  vehicleStatusPill,
  meterText,
  meterUnitLabel,
  contactCell,
  vendorCell,
  detailHeader,
  kvList,
  sectionCard,
  miniEmpty,
  attachmentsPanel,
  commentsPanel,
  viewTabs,
  simpleTable,
  emptyPage,
  moreMenuButton,
  deletedNotice,
  operatorOf,
  dueText,
  sourceLink,
} from './common.js';
import { confirmArchive } from './vehicles.js';
import { openMeterDialog } from './meters.js';
import { openExpenseDialog } from './expenses.js';
import { openRenewalDialog } from './renewals.js';
import { openAssignmentDialog } from './assignments.js';
import { recallsCard } from './recalls.js';

const TABS = [
  { id: 'overview', label: '概览' },
  { id: 'service', label: '维保' },
  { id: 'inspections', label: '点检' },
  { id: 'work-orders', label: '工单' },
  { id: 'issues', label: '故障' },
  { id: 'reminders', label: '提醒' },
  { id: 'fuel', label: '油耗' },
  { id: 'meters', label: '里程' },
  { id: 'expenses', label: '费用' },
  { id: 'assignments', label: '分配' },
  { id: 'files', label: '文件' },
];

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('vehicles', id)) return emptyPage('未找到该车辆', '可能已被删除或链接已失效。');
  let tab = TABS.some((t) => t.id === ctx.query.tab) ? ctx.query.tab : 'overview';
  const v = () => store.get('vehicles', id);

  const tabsHolder = ctx.live(() => viewTabs(TABS.map((t) => ({ ...t, count: countFor(t.id) })), tab, select, '车辆详情分区'), ['issues', 'workOrders', 'reminders', 'renewals']);
  const body = h('div.tab-panel', { role: 'tabpanel' });
  const header = ctx.live(() => drawHeader(), ['vehicles', 'contacts', 'settings', 'assignments']);

  function select(t) {
    tab = t;
    setQuery({ tab: t === 'overview' ? '' : t });
    tabsHolder.redraw();
    drawBody();
    tabsHolder.querySelector(`#tab-${t}`)?.focus();
  }

  function countFor(t) {
    if (t === 'issues') return store.all('issues').filter((i) => i.vehicleId === id && i.status === 'open').length || null;
    if (t === 'work-orders') return store.all('workOrders').filter((w) => w.vehicleId === id && w.status !== 'completed' && w.status !== 'cancelled').length || null;
    return null;
  }


  function drawHeader() {
    const veh = v();
    // Deleted while open: say so, and drop the tabs and their content.
    tabsHolder.hidden = !veh;
    if (!veh) return (body.replaceChildren(), deletedNotice('车辆', { href: '#/vehicles', label: '返回车辆列表' }));
    const editable = canEdit('vehicles');
    return detailHeader({
      back: { label: '车辆列表', href: '#/vehicles' },
      thumb: vehicleThumb(veh, 'lg'),
      title: vehicleName(veh),
      sub: [veh.type, vehicleDescription(veh), veh.vin, veh.plate].filter(Boolean).join(' · '),
      meta: [
        veh.meter != null ? h('button.link-btn.meter-link', { type: 'button', onClick: () => select('meters') }, icon('gauge', 14), meterText(veh.meter, veh)) : h('span.subtle', '暂无里程读数'),
        vehicleStatusPill(veh.status, { dot: true }),
        veh.groupId ? h('span.row.gap-4', icon('layers', 14), lookup.groupName(veh.groupId)) : null,
        operatorOf(veh) ? h('span.row.gap-4', icon('user', 14), contactCell(operatorOf(veh))) : h('span.subtle.row.gap-4', icon('user', 14), '未分配'),
        veh.archived ? pill('已归档', 'gray') : null,
        ...(veh.labels || []).map((l) => h('span.mini-tag', l)),
      ],
      actions: [
        editable ? h('a.btn', { href: `#/vehicles/${id}/edit` }, icon('pencil', 15), '编辑') : null,
        h('button.btn.primary', { type: 'button', onClick: (e) => addMenu(e.currentTarget) }, icon('plus', 16), '新增', icon('chevron-down', 15)),
        editable
          ? moreMenuButton([
              { label: veh.archived ? '恢复车辆' : '归档车辆', icon: veh.archived ? 'unarchive' : 'archive', run: async () => (await confirmArchive(veh)) && (store.patch('vehicles', id, { archived: !veh.archived }), toast(veh.archived ? '车辆已恢复' : '车辆已归档')) },
              { label: '删除车辆', icon: 'trash', danger: true, run: () => deleteVehicle(veh) },
            ])
          : null,
      ],
    });
  }

  function addMenu(anchor) {
    const items = [
      { coll: 'fuel', label: '油耗/充电记录', icon: 'fuel', run: () => navigate(`/fuel/new?vehicle=${id}`) },
      { coll: 'inspections', label: '开始点检', icon: 'clipboard-check', run: () => navigate(`/inspections/start?vehicle=${id}`) },
      { coll: 'issues', label: '故障问题', icon: 'warning', run: () => navigate(`/issues/new?vehicle=${id}`) },
      { coll: 'meters', label: '里程读数', icon: 'gauge', run: () => openMeterDialog({ vehicleId: id }) },
      { coll: 'workOrders', label: '维修工单', icon: 'clipboard', run: () => navigate(`/work-orders/new?vehicle=${id}`) },
      { coll: 'serviceEntries', label: '维保记录', icon: 'wrench', run: () => navigate(`/service/new?vehicle=${id}`) },
      { coll: 'reminders', label: '维保提醒', icon: 'bell', run: () => navigate(`/reminders/new?vehicle=${id}`) },
      { coll: 'renewals', label: '续期提醒', icon: 'calendar-clock', run: () => openRenewalDialog({ kind: 'vehicle', vehicleId: id }) },
      { coll: 'expenses', label: '费用记录', icon: 'receipt', run: () => openExpenseDialog({ vehicleId: id }) },
      { coll: 'assignments', label: '车辆分配', icon: 'user-plus', run: () => openAssignmentDialog({ vehicleId: id }) },
    ].filter((i) => canEdit(i.coll));
    openMenu(anchor, items, { label: '为此车辆添加', align: 'end' });
  }

  async function deleteVehicle(veh) {
    const related = ['fuel', 'meters', 'issues', 'serviceEntries', 'workOrders', 'inspections', 'reminders', 'renewals', 'expenses', 'assignments'];
    const counts = related.map((c) => [c, store.all(c).filter((r) => r.vehicleId === id).length]).filter(([, n]) => n);
    const total = counts.reduce((s, [, n]) => s + n, 0);
    const ok = await confirmDialog({
      title: '删除此车辆？',
      message: total ? `${vehicleName(veh)} 及其关联的 ${total} 条记录（油耗、维保、故障、点检等）将被永久删除。如需保留历史记录，请改用归档。` : `将永久删除 ${vehicleName(veh)}。`,
      confirmLabel: '永久删除',
      danger: true,
    });
    if (!ok) return;
    for (const [c] of counts) store.bulkRemove(c, store.all(c).filter((r) => r.vehicleId === id).map((r) => r.id));
    store.bulkRemove('comments', store.all('comments').filter((r) => r.parentType === 'vehicles' && r.parentId === id).map((r) => r.id));
    // Programs list their vehicles; a deleted one would stay as a bare id.
    for (const p of store.all('servicePrograms')) if ((p.vehicleIds || []).includes(id)) store.patch('servicePrograms', p.id, { vehicleIds: p.vehicleIds.filter((x) => x !== id) });
    store.remove('vehicles', id);
    toast('车辆已删除');
    navigate('/vehicles');
  }

  // ---- Tab bodies ----------------------------------------------------------------

  function drawBody() {
    const map = { overview, service, inspections, 'work-orders': workOrders, issues, reminders, fuel, meters, expenses, assignments, files };
    body.setAttribute('aria-labelledby', `tab-${tab}`);
    body.replaceChildren(map[tab]());
  }

  function overview() {
    const veh = v();
    const s = app.settings();
    const today = app.today();
    const left = h(
      'div.col',
      sectionCard(
        '基本信息',
        kvList([
          ['名称', vehicleName(veh)],
          ['里程', veh.meter != null ? `${meterText(veh.meter, veh)}${veh.meterDate ? `（${formatDate(veh.meterDate)}）` : ''}` : null],
          ['状态', vehicleStatusPill(veh.status)],
          ['分组', lookup.groupName(veh.groupId)],
          ['驾驶员', operatorOf(veh) ? contactCell(operatorOf(veh)) : null],
          ['类型', veh.type],
          ['燃料类型', veh.fuelType],
          ['车架号或序列号', veh.vin ? h('span.mono', veh.vin) : null],
          ['车牌号', veh.plate],
          ['年份', veh.year],
          ['品牌', veh.make],
          ['型号', veh.model],
          ['款型', veh.trim],
          ['注册地区', veh.registrationState],
          ['颜色', veh.color],
          ['所有权', OWNERSHIP.find((o) => o.id === veh.ownership)?.label],
        ]),
      ),
      sectionCard(
        '生命周期与采购',
        kvList([
          ['投运时间', veh.inServiceDate ? `${formatDate(veh.inServiceDate)}${veh.inServiceMeter != null ? `（${meterText(veh.inServiceMeter, veh)}）` : ''}` : null],
          ['车龄', veh.inServiceDate ? `${formatDecimal(diffDays(veh.inServiceDate, today) / 365.25, 1)} 年` : null],
          ['预计寿命', [veh.estServiceLifeMonths ? `${veh.estServiceLifeMonths} 个月` : '', veh.estServiceLifeMeter ? meterText(veh.estServiceLifeMeter, veh) : ''].filter(Boolean).join(' 或 ')],
          ['剩余寿命', lifeRemaining(veh, today)],
          ['预计残值', veh.estResaleValue != null ? money(veh.estResaleValue) : null],
          ['购车日期', veh.purchase?.date ? `${formatDate(veh.purchase.date)}${veh.purchase.vendorName ? ` · ${veh.purchase.vendorName}` : ''}` : veh.purchase?.vendorName],
          ['购车价格', veh.purchase?.price != null ? money(veh.purchase.price) : null],
          ['贷款或租赁', veh.purchase?.monthlyPayment ? `每月 ${money(veh.purchase.monthlyPayment)}${veh.purchase.endDate ? `（至 ${formatDate(veh.purchase.endDate)}）` : ''}` : null],
          ['停运日期', veh.outOfServiceDate ? formatDate(veh.outOfServiceDate) : null],
        ]),
      ),
      specsCard(veh),
      veh.notes ? sectionCard('备注', h('p.pre-wrap', veh.notes)) : null,
    );

    // Right column: what needs doing and what it costs.
    const issues = store.all('issues').filter((i) => i.vehicleId === id && i.status === 'open');
    const overdueIssues = issues.filter((i) => issueOverdue(i, today, veh));
    const rems = store.all('reminders').filter((r) => r.vehicleId === id && !r.archived).map((r) => ({ r, st: reminderState(r, veh, today, s) }));
    const remOver = rems.filter((x) => x.st.status === 'overdue');
    const remSoon = rems.filter((x) => x.st.status === 'due_soon');
    const rens = store.all('renewals').filter((r) => r.kind === 'vehicle' && r.vehicleId === id && !r.done).map((r) => ({ r, st: renewalState(r, today, s) }));
    const wos = store.all('workOrders').filter((w) => w.vehicleId === id && w.status !== 'completed' && w.status !== 'cancelled');
    const lines = costLines({ fuel: store.all('fuel').filter((f) => f.vehicleId === id), serviceEntries: store.all('serviceEntries').filter((e) => e.vehicleId === id), expenses: store.all('expenses').filter((e) => e.vehicleId === id) });
    const months = lastMonths(today, 6);
    const series = monthlyCosts(lines, months);
    const yearStart = `${today.slice(0, 4)}-01-01`;

    const right = h(
      'div.col',
      sectionCard(
        '未解决故障',
        h(
          'div',
          h('div.metric-pair', metric('未解决', issues.length, issues.length ? 'orange' : null, () => select('issues')), metric('已逾期', overdueIssues.length, overdueIssues.length ? 'red' : null, () => select('issues'))),
          issues.length
            ? h(
                'ul.widget-list',
                issues.slice(0, 4).map((i) => h('li', h('a.widget-row', { href: `#/issues/${i.id}` }, statusPill('priority', i.priority), h('span.grow.truncate', `#${i.number} ${i.summary}`), h('span.subtle.nowrap', relativeDays(i.reportedDate, today))))),
              )
            : null,
        ),
        { actions: canEdit('issues') ? h('a.btn.sm.ghost', { href: `#/issues/new?vehicle=${id}` }, icon('plus', 15), '上报故障') : null },
      ),
      sectionCard(
        '维保提醒',
        h(
          'div',
          h('div.metric-pair', metric('已逾期', remOver.length, remOver.length ? 'red' : null, () => select('reminders')), metric('即将到期', remSoon.length, remSoon.length ? 'orange' : null, () => select('reminders'))),
          rems.length
            ? h(
                'ul.widget-list',
                rems
                  .sort((a, b) => order(a.st) - order(b.st))
                  .slice(0, 5)
                  .map(({ r, st }) => h('li', h('a.widget-row', { href: `#/reminders/${r.id}` }, statusPill('reminder', st.status), h('span.grow.truncate', lookup.taskName(r.taskId) || '维保'), h('span.subtle.nowrap', dueText(st, veh, today))))),
              )
            : miniEmpty('暂无维保提醒。'),
        ),
        { actions: canEdit('reminders') ? h('a.btn.sm.ghost', { href: `#/reminders/new?vehicle=${id}` }, icon('plus', 15), '新增') : null },
      ),
      sectionCard(
        '证件续期',
        rens.length
          ? h(
              'ul.widget-list',
              rens.sort((a, b) => String(a.r.dueDate).localeCompare(String(b.r.dueDate))).map(({ r, st }) => h('li', h('div.widget-row', statusPill('reminder', st.status), h('span.grow.truncate', r.type), h('span.subtle.nowrap', r.dueDate ? `${formatDate(r.dueDate)}，${relativeDays(r.dueDate, today)}` : '')))),
            )
          : miniEmpty('暂无在跟踪的行驶证、保险或年检续期事项。'),
        { actions: canEdit('renewals') ? h('button.btn.sm.ghost', { type: 'button', onClick: () => openRenewalDialog({ kind: 'vehicle', vehicleId: id }) }, icon('plus', 15), '新增') : null },
      ),
      sectionCard(
        '进行中工单',
        wos.length
          ? h('ul.widget-list', wos.map((w) => h('li', h('a.widget-row', { href: `#/work-orders/${w.id}` }, statusPill('workOrder', w.status), h('span.grow.truncate', `工单 #${w.number}`), h('span.money.nowrap', money(docTotals(w).total))))))
          : miniEmpty('暂无进行中的工单。'),
        { actions: canEdit('workOrders') ? h('a.btn.sm.ghost', { href: `#/work-orders/new?vehicle=${id}` }, icon('plus', 15), '新增') : null },
      ),
      recallsCard(id),
      sectionCard(
        '运营成本',
        h(
          'div',
          h('div.metric-row', metric('近30天', money(sumBy(lines, addDays(today, -30), today))), metric('今年累计', money(sumBy(lines, yearStart, today))), metric(`单位成本 (/${meterUnitLabel(veh)})`, costPerMeter(lines, veh, yearStart, today))),
          columnChart({
            title: '月度成本',
            categories: months.map((m, i) => ({ label: monthShort(m).split(' ')[0], full: monthShort(m), values: [series.fuel[i], series.service[i], series.other[i]] })),
            series: [
              { name: '油电费用', color: 'var(--series-1)' },
              { name: '维保费用', color: 'var(--series-2)' },
              { name: '其他费用', color: 'var(--series-3)' },
            ],
            stacked: true,
            height: 190,
            format: (c) => money(c),
            short: (c) => formatMoneyShort(c),
          }),
        ),
      ),
    );
    return h('div.two-col', left, right);
  }

  function costPerMeter(lines, veh, from, to) {
    const readings = store.all('meters').filter((m) => m.vehicleId === veh.id && !m.void && m.date >= from && m.date <= to).map((m) => Number(m.value));
    const before = store.all('meters').filter((m) => m.vehicleId === veh.id && !m.void && m.date < from).map((m) => Number(m.value));
    const start = before.length ? Math.max(...before) : readings.length ? Math.min(...readings) : null;
    const end = readings.length ? Math.max(...readings) : null;
    const dist = start != null && end != null ? end - start : 0;
    if (!(dist > 0)) return '-';
    return money(Math.round(sumBy(lines, from, to) / dist));
  }

  function specsCard(veh) {
    const sp = veh.specs || {};
    const pairs = [
      ['油箱/电池容量', sp.fuelCapacity ? `${sp.fuelCapacity} ${app.settings().units.volume === 'L' ? 'L' : 'gal'}` : null],
      ['发动机', sp.engine],
      ['变速箱', sp.transmission],
      ['机油容量', sp.oilCapacity],
      ['轮胎规格', sp.tireSize],
      ['整备质量', sp.curbWeight],
      ['总质量 (GVWR)', sp.gvwr],
      ['牵引质量', sp.towing],
    ].filter(([, val]) => val);
    return pairs.length ? sectionCard('技术规格', kvList(pairs)) : null;
  }

  function service() {
    const rows = store.all('serviceEntries').filter((e) => e.vehicleId === id);
    return listCard('维保记录', canEdit('serviceEntries') ? h('a.btn.sm', { href: `#/service/new?vehicle=${id}` }, icon('plus', 15), '新增维保记录') : null, simpleTable({
      rows,
      caption: '维保记录',
      defaultSort: { id: 'date', dir: 'desc' },
      rowHref: (e) => `#/service/${e.id}`,
      empty: '暂无维保记录。',
      columns: [
        { id: 'date', label: '完成日期', render: (e) => dateCell(e.date), sort: (e) => e.date },
        { id: 'tasks', label: '维保内容', render: (e) => h('span.truncate', (e.lineItems || []).map((li) => lookup.taskName(li.taskId) || li.description).filter(Boolean).join('、') || '-') },
        { id: 'meter', label: '里程', align: 'r', render: (e) => meterText(e.meter, v()) || dash(), sort: (e) => Number(e.meter) || null },
        { id: 'vendor', label: '供应商', render: (e) => vendorCell(e.vendorId) },
        { id: 'total', label: '总计', align: 'r', render: (e) => h('span.money', money(docTotals(e).total)), sort: (e) => docTotals(e).total },
      ],
    }));
  }

  function inspections() {
    const rows = store.all('inspections').filter((e) => e.vehicleId === id);
    return listCard('巡检记录', canEdit('inspections') ? h('a.btn.sm', { href: `#/inspections/start?vehicle=${id}` }, icon('clipboard-check', 15), '开始点检') : null, simpleTable({
      rows,
      caption: '巡检记录',
      defaultSort: { id: 'date', dir: 'desc' },
      rowHref: (e) => `#/inspections/${e.id}`,
      empty: '暂无巡检记录。',
      columns: [
        { id: 'date', label: '提交时间', render: (e) => h('span.nowrap', `${formatDate(e.date)}${e.startedAt ? ` ${localTime(e.startedAt)}` : ''}`), sort: (e) => e.submittedAt || e.date },
        { id: 'form', label: '点检表单', render: (e) => e.formName },
        { id: 'by', label: '点检人', render: (e) => e.by || dash() },
        { id: 'duration', label: '耗时', render: (e) => (e.startedAt && e.submittedAt ? formatDuration((new Date(e.submittedAt) - new Date(e.startedAt)) / 1000) : dash()) },
        { id: 'failed', label: '结果', render: (e) => (e.failed ? pill(`${e.failed} 项不合格`, 'red') : pill('合格', 'green')), sort: (e) => e.failed },
      ],
    }));
  }

  function workOrders() {
    const rows = store.all('workOrders').filter((e) => e.vehicleId === id);
    return listCard('维修工单', canEdit('workOrders') ? h('a.btn.sm', { href: `#/work-orders/new?vehicle=${id}` }, icon('plus', 15), '新建工单') : null, simpleTable({
      rows,
      caption: '维修工单',
      defaultSort: { id: 'number', dir: 'desc' },
      rowHref: (e) => `#/work-orders/${e.id}`,
      empty: '暂无维修工单。',
      columns: [
        { id: 'number', label: '工单号', render: (w) => `#${w.number}`, sort: (w) => w.number },
        { id: 'status', label: '状态', render: (w) => statusPill('workOrder', w.status), sort: (w) => w.status },
        { id: 'issued', label: '开单日期', render: (w) => dateCell(w.issueDate), sort: (w) => w.issueDate },
        { id: 'assignee', label: '指派给', render: (w) => (w.assigneeId ? contactCell(w.assigneeId) : dash()) },
        { id: 'total', label: '总计', align: 'r', render: (w) => h('span.money', money(docTotals(w).total)), sort: (w) => docTotals(w).total },
      ],
    }));
  }

  function issues() {
    const today = app.today();
    const rows = store.all('issues').filter((e) => e.vehicleId === id);
    return listCard('故障问题', canEdit('issues') ? h('a.btn.sm', { href: `#/issues/new?vehicle=${id}` }, icon('plus', 15), '上报故障') : null, simpleTable({
      rows,
      caption: '故障问题',
      defaultSort: { id: 'number', dir: 'desc' },
      rowHref: (e) => `#/issues/${e.id}`,
      empty: '暂无故障记录。',
      columns: [
        { id: 'number', label: '故障', render: (i) => h('span', h('strong', `#${i.number}`), ` ${i.summary}`), sort: (i) => i.number },
        { id: 'priority', label: '优先级', render: (i) => statusPill('priority', i.priority) },
        { id: 'status', label: '状态', render: (i) => (issueOverdue(i, today, v()) ? pill('已逾期', 'red') : statusPill('issue', i.status)), sort: (i) => i.status },
        { id: 'reported', label: '上报日期', render: (i) => dateCell(i.reportedDate), sort: (i) => i.reportedDate },
      ],
    }));
  }

  function reminders() {
    const veh = v();
    const today = app.today();
    const s = app.settings();
    const rows = store.all('reminders').filter((r) => r.vehicleId === id && !r.archived).map((r) => ({ ...r, _st: reminderState(r, veh, today, s) }));
    const rens = store.all('renewals').filter((r) => r.kind === 'vehicle' && r.vehicleId === id).map((r) => ({ ...r, _st: renewalState(r, today, s) }));
    return h(
      'div.stack',
      listCard('维保提醒', canEdit('reminders') ? h('a.btn.sm', { href: `#/reminders/new?vehicle=${id}` }, icon('plus', 15), '新增维保提醒') : null, simpleTable({
        rows,
        caption: '维保提醒',
        defaultSort: { id: 'status', dir: 'asc' },
        rowHref: (r) => `#/reminders/${r.id}`,
        empty: '暂无维保提醒。请手动添加，或为车辆应用维保方案。',
        columns: [
          { id: 'task', label: '维保项目', render: (r) => lookup.taskName(r.taskId) || dash(), sort: (r) => lookup.taskName(r.taskId) },
          { id: 'status', label: '状态', render: (r) => statusPill('reminder', r._st.status), sort: (r) => order(r._st) },
          { id: 'schedule', label: '周期', render: (r) => describeSchedule(r, veh.meterUnit) },
          { id: 'due', label: '下次到期', render: (r) => dueText(r._st, veh, today) || dash() },
          { id: 'last', label: '上次完成', render: (r) => (r.lastDate ? `${formatDate(r.lastDate)}${r.lastMeter != null ? `，${meterText(r.lastMeter, veh)}` : ''}` : dash()), sort: (r) => r.lastDate },
        ],
      })),
      listCard('续期提醒', canEdit('renewals') ? h('button.btn.sm', { type: 'button', onClick: () => openRenewalDialog({ kind: 'vehicle', vehicleId: id }) }, icon('plus', 15), '新增续期') : null, simpleTable({
        rows: rens,
        caption: '续期提醒',
        defaultSort: { id: 'due', dir: 'asc' },
        empty: '暂无续期提醒。',
        columns: [
          { id: 'type', label: '续期类型', render: (r) => h('button.link-btn', { type: 'button', onClick: () => openRenewalDialog(r) }, r.type), sort: (r) => r.type },
          { id: 'status', label: '状态', render: (r) => (r.done ? pill('已完成', 'green') : statusPill('reminder', r._st.status)) },
          { id: 'due', label: '到期日', render: (r) => (r.dueDate ? `${formatDate(r.dueDate)}（${relativeDays(r.dueDate, today)}）` : dash()), sort: (r) => r.dueDate },
        ],
      })),
    );
  }

  function fuel() {
    const veh = v();
    const s = app.settings();
    const rows = store.all('fuel').filter((f) => f.vehicleId === id);
    const charge = veh.fuelType === 'Electric' || veh.fuelType === '纯电动';
    const volUnit = charge ? 'kWh' : s.units.volume;
    const unitOf = (f) => (f.kind === 'charge' ? 'kWh' : s.units.volume);
    // Fill-ups and charging are measured separately (plug-in hybrids have both).
    const derived = fuelDerivedAll(rows, () => veh, s.units.volume);
    const main = rows.filter((f) => (f.kind === 'charge') === charge);
    const sum = fuelSummary(main, derived, { meterUnit: veh.meterUnit || s.units.distance, volumeUnit: volUnit });
    return h(
      'div.stack',
      h('div.metric-row.card.pad', metric('总费用', money(rows.reduce((a, f) => a + (Number(f.total) || 0), 0))), metric(charge ? '总电量' : '总油量', `${formatDecimal(sum.volume, 1)} ${volUnit}`), metric('平均能效', sum.avgEconomy ? formatEconomy(sum.avgEconomy, veh.meterUnit || s.units.distance, volUnit) : '-'), metric('平均单价', sum.avgPrice ? `${money(Math.round(sum.avgPrice * 100))}/${volUnit}` : '-')),
      listCard('油耗/充电记录', canEdit('fuel') ? h('a.btn.sm', { href: `#/fuel/new?vehicle=${id}` }, icon('plus', 15), '新增记录') : null, simpleTable({
        rows,
        caption: '油耗/充电记录',
        defaultSort: { id: 'date', dir: 'desc' },
        rowHref: (f) => `#/fuel/${f.id}`,
        empty: '暂无油耗或充电记录。',
        columns: [
          { id: 'date', label: '日期', render: (f) => dateCell(f.date), sort: (f) => `${f.date} ${f.time || ''}` },
          { id: 'meter', label: '里程', align: 'r', render: (f) => meterText(f.meter, veh) || dash(), sort: (f) => Number(f.meter) || null },
          { id: 'usage', label: '区间里程', align: 'r', render: (f) => (derived.get(f.id)?.usage != null ? meterText(derived.get(f.id).usage, veh) : dash()) },
          { id: 'volume', label: '数量', align: 'r', render: (f) => (f.volume != null && f.volume !== '' ? `${formatDecimal(f.volume, 3)} ${unitOf(f)}${f.partial ? '（未加满）' : ''}` : dash()), sort: (f) => Number(f.volume) },
          { id: 'total', label: '总金额', align: 'r', render: (f) => h('span.money', money(f.total)), sort: (f) => Number(f.total) },
          { id: 'economy', label: '能效', align: 'r', render: (f) => (derived.get(f.id)?.economy ? formatEconomy(derived.get(f.id).economy, veh.meterUnit || s.units.distance, unitOf(f)) : dash()) },
        ],
      })),
    );
  }

  function meters() {
    const veh = v();
    const rows = store.all('meters').filter((m) => m.vehicleId === id);
    return listCard('里程记录', canEdit('meters') ? h('button.btn.sm', { type: 'button', onClick: () => openMeterDialog({ vehicleId: id }) }, icon('plus', 15), '新增读数') : null, simpleTable({
      rows,
      caption: '里程记录',
      defaultSort: { id: 'date', dir: 'desc' },
      empty: '暂无里程读数。',
      columns: [
        { id: 'date', label: '日期', render: (m) => dateCell(m.date), sort: (m) => `${m.date}${String(m.value).padStart(12, '0')}` },
        { id: 'value', label: '读数', align: 'r', render: (m) => h(`span.num${m.void ? '.struck' : ''}`, meterText(m.value, veh)), sort: (m) => Number(m.value) },
        { id: 'source', label: '来源', render: (m) => sourceLink(m) },
        { id: 'note', label: '备注', render: (m) => (m.void ? pill('已作废', 'gray') : m.note || '') },
        canEdit('meters') ? { id: 'edit', label: '', render: (m) => (!m.source ? h('button.link-btn', { type: 'button', onClick: () => openMeterDialog(m) }, '编辑') : '') } : null,
      ].filter(Boolean),
    }));
  }

  function expenses() {
    const rows = store.all('expenses').filter((e) => e.vehicleId === id);
    return listCard('费用记录', canEdit('expenses') ? h('button.btn.sm', { type: 'button', onClick: () => openExpenseDialog({ vehicleId: id }) }, icon('plus', 15), '新增费用') : null, simpleTable({
      rows,
      caption: '费用记录',
      defaultSort: { id: 'date', dir: 'desc' },
      empty: '暂无其他费用记录。',
      columns: [
        { id: 'date', label: '日期', render: (e) => h('button.link-btn', { type: 'button', onClick: () => openExpenseDialog(e) }, formatDate(e.date)), sort: (e) => e.date },
        { id: 'type', label: '类型', render: (e) => e.type, sort: (e) => e.type },
        { id: 'vendor', label: '供应商', render: (e) => vendorCell(e.vendorId) },
        { id: 'notes', label: '备注', render: (e) => e.notes || '' },
        { id: 'amount', label: '金额', align: 'r', render: (e) => h('span.money', money(e.amount)), sort: (e) => Number(e.amount) },
      ],
    }));
  }

  function assignments() {
    const today = app.today();
    const rows = store.all('assignments').filter((a) => a.vehicleId === id);
    const active = activeAssignment(store, id, today);
    return listCard('车辆分配', canEdit('assignments') ? h('button.btn.sm', { type: 'button', onClick: () => openAssignmentDialog({ vehicleId: id }) }, icon('user-plus', 15), '分配驾驶员') : null, simpleTable({
      rows,
      caption: '车辆分配',
      defaultSort: { id: 'start', dir: 'desc' },
      empty: '该车辆暂无分配记录。',
      columns: [
        { id: 'contact', label: '驾驶员', render: (a) => contactCell(a.contactId), sort: (a) => contactName(lookup.contact(a.contactId)) },
        { id: 'start', label: '开始日期', render: (a) => dateCell(a.start), sort: (a) => a.start },
        { id: 'end', label: '结束日期', render: (a) => (a.end ? formatDate(a.end) : active?.id === a.id ? pill('当前', 'green') : dash()), sort: (a) => a.end || '9999' },
        { id: 'notes', label: '备注', render: (a) => a.notes || '' },
        canEdit('assignments') ? { id: 'edit', label: '', render: (a) => h('button.link-btn', { type: 'button', onClick: () => openAssignmentDialog(a) }, '编辑') } : null,
      ].filter(Boolean),
    }));
  }

  // Built once: the panels keep themselves up to date while the page is open.
  let filesNode = null;
  function files() {
    filesNode ||= h('div.two-col', h('div.col', attachmentsPanel('vehicles', id)), h('div.col', commentsPanel('vehicles', id)));
    return filesNode;
  }

  drawBody();
  const redrawBody = () => {
    // Files and comments keep themselves up to date.
    if (!v() || tab === 'files') return;
    const focus = document.activeElement;
    const keep = body.contains(focus) && focus.matches('textarea, input');
    if (!keep) drawBody();
  };
  let t = null;
  ctx.onDispose(
    store.subscribe((c) => {
      if (c.has('sync') && c.size === 1) return;
      clearTimeout(t);
      t = setTimeout(redrawBody, 40);
    }),
  );

  return { node: h('div.page.detail-page', header, tabsHolder, body), title: vehicleName(v()) };
}

// ---- Helpers ----------------------------------------------------------------------

function listCard(title, action, content) {
  return h('section.card.panel', { 'aria-label': title }, h('div.card-head', h('h2.grow', title), action), h('div.card-body.flush', content));
}

export function metric(label, value, tone = null, onClick = null) {
  const tag = onClick ? 'button' : 'div';
  return h(`${tag}.metric${tone ? '.tone-' + tone : ''}`, { type: onClick ? 'button' : null, onClick }, h('span.metric-label', label), h('span.metric-value', String(value)));
}

const ORDER = { overdue: 0, due_soon: 1, snoozed: 2, upcoming: 3 };
function order(st) {
  return ORDER[st.status] ?? 9;
}

/** Clock time of a timestamp in the viewer's time zone (submissions store UTC). */
function localTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : formatTime(`${d.getHours()}:${d.getMinutes()}`);
}

function lifeRemaining(veh, today) {
  const out = [];
  if (veh.estServiceLifeMonths && veh.inServiceDate) {
    const left = Math.round(veh.estServiceLifeMonths - diffDays(veh.inServiceDate, today) / 30.44);
    out.push(left >= 0 ? `${left} 个月` : `已超 ${-left} 个月`);
  }
  if (veh.estServiceLifeMeter && veh.meter != null) {
    const left = veh.estServiceLifeMeter - (veh.meter - (veh.inServiceMeter || 0));
    out.push(left >= 0 ? `${meterText(left, veh)}` : `已超 ${meterText(-left, veh)}`);
  }
  return out.join(' 或 ');
}

export { statusMeta };
// Now in common.js, so other screens need not load this one to use them.
export { dueText, sourceLink };
