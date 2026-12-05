/**
 * Reports: the app's own numbers over any date range, next to the same
 * range before it. Tables rather than charts, because tables suit both
 * the screen and the printout, and every one of them exports as CSV.
 */
import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { downloadTextFile } from '../../lib/download.js';
import {
  addDays,
  formatDate,
  formatHours,
  isoDate,
  isoToday,
  parseISO,
  startOfMonth,
  startOfWeek,
} from '../../lib/time.js';
import { buildReport, previousRange, reportCSV } from '../../core/reports.js';
import { formatMoney } from '../../core/payroll.js';
import { badge, emptyState, field, statCard } from '../components.js';
import { toast } from '../toast.js';

/** The pay-period presets the timesheet export offers, plus longer ones. */
function presets(today) {
  const week = startOfWeek(today);
  const monthStart = startOfMonth(today);
  const lastMonthStart = `${addDays(monthStart, -1).slice(0, 8)}01`;
  const endOfLastMonth = addDays(monthStart, -1);
  const monthEnd = (() => {
    const d = parseISO(today);
    return isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  })();
  return [
    { label: '本周', from: week, to: addDays(week, 6) },
    { label: '上周', from: addDays(week, -7), to: addDays(week, -1) },
    { label: '1日至15日', from: monthStart, to: `${monthStart.slice(0, 8)}15` },
    { label: '16日至月底', from: `${monthStart.slice(0, 8)}16`, to: monthEnd },
    { label: '本月', from: monthStart, to: monthEnd },
    { label: '上月', from: lastMonthStart, to: endOfLastMonth },
    { label: '近 90 天', from: addDays(today, -89), to: today },
  ];
}

/**
 * How this period compares with the one before it. `empty` says the
 * previous period holds nothing at all, where a difference the size of
 * the whole figure would read as a trend rather than a starting point.
 */
function delta(current, previous, format, { goodWhenDown = false, empty = false } = {}) {
  if (previous === null || previous === undefined) return null;
  if (empty) return el('span', { class: 'report-delta' }, '上一周期无数据');
  const difference = current - previous;
  if (Math.abs(difference) < 0.005) {
    return el('span', { class: 'report-delta' }, '与上一周期持平');
  }
  const up = difference > 0;
  const good = goodWhenDown ? !up : up;
  return el(
    'span',
    { class: `report-delta ${good ? 'is-up' : 'is-down'}` },
    up ? '▲' : '▼',
    ` ${format(Math.abs(difference))}，较上一周期`
  );
}

function table(headers, rows, { align = [] } = {}) {
  return el(
    'div',
    { class: 'report-scroll' },
    el(
      'table',
      { class: 'report-table' },
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          headers.map((h, i) =>
            el('th', { class: align[i] === 'right' ? 'is-right' : null, scope: 'col' }, h)
          )
        )
      ),
      el(
        'tbody',
        {},
        rows.map((cells) =>
          el(
            'tr',
            {},
            cells.map((cell, i) =>
              el('td', { class: align[i] === 'right' ? 'is-right tnum' : null }, cell)
            )
          )
        )
      )
    )
  );
}

function section(title, node, { onExport = null, note = null } = {}) {
  return el(
    'div',
    { class: 'report-section' },
    el(
      'div',
      { class: 'report-section-head' },
      el('h2', { class: 'section-title' }, title),
      note ? el('span', { class: 'report-note' }, note) : null,
      el('span', { class: 'grow' }),
      onExport
        ? el(
            'button',
            {
              class: 'btn btn-sm print-hidden',
              'aria-label': `将「${title}」导出为 CSV`,
              title: '将此表导出为 CSV',
              onClick: onExport,
            },
            icon('download', 14),
            'CSV'
          )
        : null
    ),
    node
  );
}

export function renderReports(ctx) {
  const { store, ui } = ctx;
  const state = store.state;
  const today = isoToday();
  const currency = state.settings.currency ?? 'USD';

  const range = ui.reportRange ?? {
    from: startOfMonth(today),
    to: today,
  };
  ui.reportRange = range;

  function setRange(from, to) {
    ui.reportRange = { from, to };
    ctx.refresh();
  }

  const valid = Boolean(range.from && range.to && range.to >= range.from);
  const report = valid ? buildReport(state, range.from, range.to) : null;
  const before = valid ? previousRange(range.from, range.to) : null;
  const previous = valid ? buildReport(state, before.from, before.to) : null;

  const fromInput = el('input', {
    class: 'input',
    type: 'date',
    value: range.from,
    'aria-label': '开始',
    dataset: { focusKey: 'reports:from' },
    onChange: (e) => setRange(e.target.value, range.to),
  });
  const toInput = el('input', {
    class: 'input',
    type: 'date',
    value: range.to,
    'aria-label': '结束',
    dataset: { focusKey: 'reports:to' },
    onChange: (e) => setRange(range.from, e.target.value),
  });

  const rangePicker = el(
    'div',
    { class: 'card report-range print-hidden' },
    el(
      'div',
      { class: 'preset-row' },
      presets(today).map((p) =>
        el(
          'button',
          {
            class: `btn btn-sm${p.from === range.from && p.to === range.to ? ' is-active' : ''}`,
            dataset: { focusKey: `reports:preset:${p.label}` },
            onClick: () => setRange(p.from, p.to),
          },
          p.label
        )
      )
    ),
    el('div', { class: 'form-grid keep-2col' }, field('开始', fromInput), field('结束', toInput))
  );

  if (!valid) {
    return el(
      'div',
      {},
      el(
        'div',
        { class: 'view-header' },
        el('div', {}, el('h1', {}, '报表'), el('p', { class: 'subtitle' }, '请选择有效的日期范围'))
      ),
      rangePicker,
      el('div', { class: 'card' }, emptyState({ iconName: 'chart', title: '日期范围颠倒了', message: '结束日期不能早于开始日期。' }))
    );
  }

  const download = (name, section) => () => {
    downloadTextFile(
      `${name}-${report.from}_${report.to}.csv`,
      reportCSV(report, section),
      'text/csv'
    );
    toast('表格已下载');
  };

  const hoursRows = report.people.map((p) => [
    el(
      'span',
      { class: 'report-name' },
      p.name,
      p.label ? badge(p.label) : null
    ),
    String(p.shifts),
    formatHours(p.scheduledHours * 60),
    p.workedHours === 0 && p.recorded === 0 ? '–' : formatHours(p.workedHours * 60),
    p.recorded === 0
      ? '–'
      : el(
          'span',
          { class: p.workedHours > p.scheduledHours ? 'hours-over' : null },
          `${p.workedHours >= p.scheduledHours ? '+' : ''}${
            Math.round((p.workedHours - p.scheduledHours) * 10) / 10
          } 小时`
        ),
  ]);

  const costRows = report.people
    .filter((p) => p.pay !== '')
    .map((p) => [
      el('span', { class: 'report-name' }, p.name, p.label ? badge(p.label) : null),
      formatHours(p.scheduledHours * 60),
      formatHours(p.workedHours * 60),
      formatMoney(p.pay, currency),
    ]);

  const roleRows = report.roles.map((r) => [
    r.role,
    String(r.shifts),
    formatHours(r.minutes),
    r.cost > 0 ? formatMoney(r.cost, currency) : '–',
  ]);

  const attendanceRows = report.people
    .filter((p) => p.recorded > 0 || p.notRecorded > 0)
    .map((p) => [
      el('span', { class: 'report-name' }, p.name, p.label ? badge(p.label) : null),
      String(p.recorded),
      String(p.late),
      String(p.absent),
      String(p.notRecorded),
      p.showUpRate === null ? '–' : `${Math.round(p.showUpRate * 100)}%`,
      p.lateMinutes > 0 ? `${p.lateMinutes} 分钟` : '–',
    ]);

  const coverageRows = report.coverage.byRole.map((g) => [
    g.role,
    String(g.days),
    String(g.missing),
  ]);

  const rangeLabel = `${formatDate(report.from)} – ${formatDate(report.to)} · ${report.days} 天`;
  const nothingBefore = previous.totals.shifts === 0 && previous.open.count === 0;

  return el(
    'div',
    {},
    el(
      'div',
      { class: 'view-header' },
      el(
        'div',
        {},
        el('h1', {}, '报表'),
        el(
          'p',
          { class: 'subtitle tnum' },
          rangeLabel,
          el(
            'span',
            { class: 'report-note' },
            ` · 对比 ${formatDate(before.from)} – ${formatDate(before.to)}`
          )
        )
      ),
      el(
        'div',
        { class: 'view-actions' },
        el(
          'button',
          {
            class: 'btn btn-icon',
            'aria-label': '打印此报表',
            title: '打印此报表',
            onClick: () => window.print(),
          },
          icon('printer', 16)
        )
      )
    ),
    rangePicker,
    el(
      'div',
      { class: 'stat-grid' },
      statCard({
        label: '排班工时',
        value: formatHours(report.totals.scheduledMinutes),
        sub: delta(
          report.totals.scheduledMinutes / 60,
          previous.totals.scheduledMinutes / 60,
          (n) => `${Math.round(n * 10) / 10} 小时`,
          { empty: nothingBefore }
        ),
        iconName: 'clock',
      }),
      statCard({
        label: '实际工时',
        value: report.totals.workedMinutes === 0 ? '–' : formatHours(report.totals.workedMinutes),
        sub: delta(
          report.totals.workedMinutes / 60,
          previous.totals.workedMinutes / 60,
          (n) => `${Math.round(n * 10) / 10} 小时`,
          { empty: nothingBefore }
        ),
        iconName: 'clipboard',
      }),
      report.totals.ratedCount > 0
        ? statCard({
            label: '薪酬',
            value: formatMoney(report.totals.pay, currency),
            sub: delta(report.totals.pay, previous.totals.pay, (n) => formatMoney(n, currency), {
              empty: nothingBefore,
            }),
            iconName: 'banknote',
          })
        : null,
      statCard({
        label: '出勤率',
        value: report.attendance.rate === null ? '–' : `${Math.round(report.attendance.rate * 100)}%`,
        sub:
          report.attendance.rate === null
            ? '暂无记录'
            : delta(
                report.attendance.rate * 100,
                previous.attendance.rate === null ? null : previous.attendance.rate * 100,
                (n) => `${Math.round(n)} 个百分点`
              ),
        iconName: 'users',
      }),
      statCard({
        label: '剩余空缺班次',
        value: String(report.open.count),
        sub: delta(report.open.count, previous.open.count, (n) => `${Math.round(n)}`, {
          goodWhenDown: true,
          empty: nothingBefore,
        }),
        iconName: 'calendar',
      })
    ),
    report.totals.shifts === 0 && report.open.count === 0
      ? el(
          'div',
          { class: 'card' },
          emptyState({
            iconName: 'chart',
            title: '此范围内没有数据',
            message: '这段日期内没有班次，请尝试其他范围。',
          })
        )
      : el(
          'div',
          {},
          section(
            '员工工时',
            hoursRows.length === 0
              ? el('p', { class: 'coverage-empty' }, '此范围内没有已分配的班次。')
              : table(
                  ['员工', '班次', '排班', '实际', '差异'],
                  hoursRows,
                  { align: [null, 'right', 'right', 'right', 'right'] }
                ),
            { onExport: download('hours', 'hours'), note: '排班工时与考勤记录对比' }
          ),
          section(
            '员工薪酬',
            costRows.length === 0
              ? el('p', { class: 'coverage-empty' }, '此范围内没有设置时薪的员工上班。')
              : table(['员工', '排班', '实际', '薪酬'], costRows, {
                  align: [null, 'right', 'right', 'right'],
                }),
            {
              onExport: download('pay', 'cost'),
              note: '有考勤记录的按实际工时计算，否则按排班工时；缺勤不计薪',
            }
          ),
          section(
            '岗位成本',
            roleRows.length === 0
              ? el('p', { class: 'coverage-empty' }, '此范围内没有已分配的班次。')
              : table(['岗位', '班次', '工时', '预计成本'], roleRows, {
                  align: [null, 'right', 'right', 'right'],
                }),
            {
              onExport: download('cost-by-role', 'roles'),
              note:
                report.totals.overtimeMinutes > 0
                  ? `按排班预估，其中含加班费用 ${formatMoney(
                      report.totals.overtimeCost,
                      currency
                    )}`
                  : '按排班预估，已扣除无薪休息',
            }
          ),
          section(
            '考勤',
            attendanceRows.length === 0
              ? el('p', { class: 'coverage-empty' }, '此范围内没有考勤记录。')
              : table(
                  ['员工', '已记录', '迟到', '缺勤', '未记录', '出勤率', '迟到时长'],
                  attendanceRows,
                  { align: [null, 'right', 'right', 'right', 'right', 'right', 'right'] }
                ),
            { onExport: download('attendance', 'attendance') }
          ),
          section(
            '人手缺口',
            coverageRows.length === 0
              ? el(
                  'p',
                  { class: 'coverage-empty' },
                  (state.settings.coverage ?? []).length === 0
                    ? '尚未设置人手要求，因此没有统计。'
                    : '此范围内每天都满足人手要求。'
                )
              : table(['岗位', '缺口天数', '缺口人数'], coverageRows, {
                  align: [null, 'right', 'right'],
                }),
            {
              onExport: coverageRows.length > 0 ? download('coverage-gaps', 'coverage') : null,
              note:
                report.open.count > 0
                  ? `${report.open.count} 个空缺班次（${formatHours(
                      report.open.minutes
                    )}）始终无人填补`
                  : '此范围内所有班次均已有人员',
            }
          )
        )
  );
}
