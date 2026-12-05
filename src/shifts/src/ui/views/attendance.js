import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { downloadTextFile } from '../../lib/download.js';
import {
  addDays,
  formatElapsed,
  formatTime,
  formatHours,
  formatTimeRange,
  isOvernight,
  isoDate,
  isoToday,
  nowTime,
  parseISO,
  relativeDayLabel,
  startOfWeek,
} from '../../lib/time.js';
import { shiftBreakMinutes, shiftsOn } from '../../core/scheduling.js';
import {
  ATTENDANCE_STATUS,
  clockInRecord,
  clockOutRecord,
  elapsedMinutes,
  isInProgress,
  isRunningNow,
  lateMinutes,
  summarizeAttendance,
  workedMinutes,
} from '../../core/attendance.js';
import { timesheetCSV, timesheetRows } from '../../core/timesheet.js';
import { avatar, emptyState, field, liveText, segmented, showFormError, statCard } from '../components.js';
import { openModal } from '../modal.js';
import { toast, undoToast } from '../toast.js';

function openExportDialog(ctx) {
  const { store } = ctx;
  const today = isoToday();
  const monthStart = `${today.slice(0, 8)}01`;
  const endOfMonth = (() => {
    const d = parseISO(today);
    return isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  })();

  const fromInput = el('input', { class: 'input', type: 'date', value: startOfWeek(today) });
  const toInput = el('input', { class: 'input', type: 'date', value: addDays(startOfWeek(today), 6) });
  const preview = el('p', { class: 'export-preview' });
  const errorBox = el('div', { style: { display: 'contents' } });

  const PRESETS = [
    { label: '本周', from: startOfWeek(today), to: addDays(startOfWeek(today), 6) },
    { label: '上周', from: addDays(startOfWeek(today), -7), to: addDays(startOfWeek(today), -1) },
    { label: '本月 1 日至 15 日', from: monthStart, to: `${today.slice(0, 8)}15` },
    { label: '本月 16 日至月底', from: `${today.slice(0, 8)}16`, to: endOfMonth },
  ];

  const validRange = () =>
    Boolean(fromInput.value && toInput.value && toInput.value >= fromInput.value);

  function refreshPreview() {
    errorBox.replaceChildren();
    if (!validRange()) {
      preview.textContent = '请选择有效的日期范围。';
      return;
    }
    const rows = timesheetRows(store.state, fromInput.value, toInput.value);
    const people = new Set(rows.map((r) => r.employeeId)).size;
    preview.textContent =
      rows.length === 0
        ? '该日期范围内没有已分配的班次。'
        : `共 ${rows.length} 个班次，涉及 ${people} 名员工。`;
  }

  fromInput.addEventListener('change', refreshPreview);
  toInput.addEventListener('change', refreshPreview);
  refreshPreview();

  const modal = openModal({
    title: '导出工时表',
    content: [
      el(
        'div',
        { class: 'preset-row' },
        PRESETS.map((p) =>
          el(
            'button',
            {
              class: 'btn btn-sm',
              onClick: () => {
                fromInput.value = p.from;
                toInput.value = p.to;
                refreshPreview();
              },
            },
            p.label
          )
        )
      ),
      el('div', { class: 'form-grid keep-2col' }, field('开始日期', fromInput), field('结束日期', toInput)),
      preview,
      errorBox,
    ],
    footer: [
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      el(
        'button',
        {
          class: 'btn btn-primary',
          onClick: () => {
            const from = fromInput.value;
            const to = toInput.value;
            if (!validRange()) {
              showFormError(errorBox, '请选择有效的日期范围。');
              return;
            }
            if (timesheetRows(store.state, from, to).length === 0) {
              showFormError(errorBox, '该日期范围内没有已分配的班次。');
              return;
            }
            downloadTextFile(`timesheet-${from}_${to}.csv`, timesheetCSV(store.state, from, to), 'text/csv');
            toast('工时表已下载');
            modal.close();
          },
        },
        icon('download', 15),
        '下载 CSV'
      ),
    ],
  });
}

function openGraceDialog(ctx) {
  const { store } = ctx;
  const input = el('input', {
    class: 'input',
    type: 'number',
    min: '0',
    max: '120',
    step: '1',
    value: store.state.settings.graceMinutes ?? '',
    placeholder: '无',
  });
  const errorBox = el('div', { style: { display: 'contents' } });

  const modal = openModal({
    title: '考勤设置',
    content: [
      el(
        'p',
        { class: 'share-copy' },
        '若员工在排班开始时间之后打卡上班，系统会自动标记为迟到。设置宽限期后，在此分钟数内（或提前）打卡仍计为正常出勤；手动修改的考勤状态不受影响。'
      ),
      field('迟到宽限期（分钟）', input),
      errorBox,
    ],
    footer: [
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      el(
        'button',
        {
          class: 'btn btn-primary',
          onClick: async (e) => {
            errorBox.replaceChildren();
            const button = e.currentTarget;
            button.disabled = true;
            try {
              await store.setGraceMinutes(input.value);
            } catch (err) {
              button.disabled = false;
              showFormError(errorBox, err.message);
              return;
            }
            modal.close();
            toast(input.value === '' ? '已关闭迟到宽限期' : `迟到宽限期已设为 ${input.value} 分钟`);
          },
        },
        '保存'
      ),
    ],
  });
}

const STATUS_OPTIONS = [
  { value: ATTENDANCE_STATUS.PRESENT, label: '正常' },
  { value: ATTENDANCE_STATUS.LATE, label: '迟到' },
  { value: ATTENDANCE_STATUS.ABSENT, label: '缺勤' },
];

export function renderAttendance(ctx) {
  const { store, ui } = ctx;
  const state = store.state;
  const today = isoToday();
  const date = ui.attendanceDate ?? today;
  ui.attendanceDate = date;

  const employeeById = (id) => state.employees.find((e) => e.id === id);
  const dayShifts = shiftsOn(state.shifts, date).filter((s) => s.assigneeId);

  // Week summary for the week containing the selected date. Records on
  // shifts nobody holds any more (a worked shift that was unassigned
  // afterwards) are left out, the way the list below, the timesheet, and
  // the reports all leave them out: a count that includes a record none
  // of those pages can show is a number nobody can find.
  const weekStart = startOfWeek(date);
  const weekEnd = addDays(weekStart, 6);
  const shiftById = new Map(state.shifts.map((s) => [s.id, s]));
  const weekRecords = Object.entries(state.attendance)
    .map(([shiftId, record]) => ({ record, shift: shiftById.get(shiftId) }))
    .filter((r) => r.shift?.assigneeId && r.shift.date >= weekStart && r.shift.date <= weekEnd)
    .map((r) => r.record);
  const summary = summarizeAttendance(weekRecords);
  // Who is on the clock right now, whichever day is on screen: a night
  // shift clocked in before midnight is still running this morning, and a
  // clock-in nobody ever closed is not somebody on the floor.
  const onNow = state.shifts.filter(
    (s) => s.assigneeId && isRunningNow(s, state.attendance[s.id], today)
  );

  function setDate(next) {
    ui.attendanceDate = next;
    ctx.refresh();
  }

  async function save(shift, patch) {
    const existing = state.attendance[shift.id] ?? {
      status: ATTENDANCE_STATUS.PRESENT,
      clockIn: shift.start,
      clockOut: '',
    };
    const record = { ...existing, ...patch };
    if (patch.status === ATTENDANCE_STATUS.ABSENT) {
      record.clockIn = '';
      record.clockOut = '';
    } else if (patch.status && !record.clockIn) {
      record.clockIn = shift.start;
    }
    try {
      await store.recordAttendance(shift.id, record);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /**
   * One tap that stamps the clock. Clocking in sets the status from how
   * late the stamp is (see clockInRecord); the typed fields below are
   * still there for corrections and for filling in yesterday.
   */
  async function clock(shift, direction) {
    const at = nowTime();
    const existing = state.attendance[shift.id];
    const record =
      direction === 'in'
        ? clockInRecord(shift, existing, at, state.settings.graceMinutes ?? 0)
        : clockOutRecord(existing, at);
    try {
      await store.recordAttendance(shift.id, record);
      const name = employeeById(shift.assigneeId)?.name ?? '员工';
      toast(
        direction === 'in'
          ? `${name} 已于 ${formatTime(at)} 打卡上班${record.status === ATTENDANCE_STATUS.LATE ? '（迟到）' : ''}`
          : `${name} 已于 ${formatTime(at)} 打卡下班`
      );
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /** The clock control for a shift, or null where stamping makes no sense. */
  function clockButton(shift) {
    const record = state.attendance[shift.id];
    if (record?.status === ATTENDANCE_STATUS.ABSENT) return null;
    const canClockOut =
      isRunningNow(shift, record, today) && (shift.date === today || isOvernight(shift.start, shift.end));
    if (canClockOut) {
      return el(
        'button',
        {
          class: 'btn btn-sm',
          dataset: { focusKey: `att:${shift.id}:clock` },
          onClick: () => clock(shift, 'out'),
        },
        icon('clock', 15),
        '下班打卡'
      );
    }
    if (shift.date !== today) return null;
    if (record?.clockIn && record?.clockOut) return null;
    return el(
      'button',
      {
        class: 'btn btn-sm btn-primary',
        dataset: { focusKey: `att:${shift.id}:clock` },
        onClick: () => clock(shift, 'in'),
      },
      icon('clock', 15),
      '上班打卡'
    );
  }

  /** "值班中 · 2小时15分钟", ticking while the shift runs. */
  function livePill(shift) {
    const record = state.attendance[shift.id];
    if (!isRunningNow(shift, record, today)) return null;
    return el(
      'span',
      { class: 'live-pill', title: `打卡上班时间：${formatTime(record.clockIn)}` },
      el('span', { class: 'live-dot' }),
      '值班中 · ',
      liveText(() => formatElapsed(elapsedMinutes(record.clockIn, nowTime()) ?? 0))
    );
  }

  function row(shift) {
    const emp = employeeById(shift.assigneeId);
    const record = state.attendance[shift.id];
    const late = record && record.status !== ATTENDANCE_STATUS.ABSENT ? lateMinutes(shift, record.clockIn) : 0;
    // The same total the timesheet exports and pays on, shown where the
    // times are entered. A clock-out before the clock-in is read as the
    // next morning, which is right for a night shift and wildly wrong
    // for a 1:30 PM typed as 01:30. Off screen, that turned a seven-hour
    // day into nineteen paid hours with nothing to notice.
    const clocked =
      record && record.status !== ATTENDANCE_STATUS.ABSENT
        ? workedMinutes(record.clockIn, record.clockOut)
        : null;
    const worked = clocked === null ? null : Math.max(0, clocked - shiftBreakMinutes(shift));

    return el(
      'div',
      { class: 'att-row' },
      el(
        'div',
        { class: 'att-person' },
        avatar(emp),
        el(
          'div',
          { class: 'item-main' },
          el('div', { class: 'item-title' }, emp?.name ?? '已离职员工'),
          el(
            'div',
            { class: 'item-sub tnum' },
            `${formatTimeRange(shift.start, shift.end)} · ${shift.role || '无岗位'}${
              late > 0 ? ` · 迟到 ${late} 分钟` : ''
            }${worked === null ? '' : ` · 实干 ${formatHours(worked)}`}`
          ),
          livePill(shift)
        )
      ),
      el(
        'div',
        { class: 'att-controls' },
        clockButton(shift),
        segmented(STATUS_OPTIONS, record?.status, (value) => save(shift, { status: value }), {
          focusKeyPrefix: `att:${shift.id}`,
        }),
        record && record.status !== ATTENDANCE_STATUS.ABSENT
          ? el(
              'div',
              { class: 'att-times' },
              el('input', {
                class: 'input',
                type: 'time',
                value: record.clockIn ?? '',
                'aria-label': '上班打卡时间',
                dataset: { focusKey: `att:${shift.id}:in` },
                onChange: (e) => save(shift, { clockIn: e.target.value }),
              }),
              el('span', { class: 'sep' }, '至'),
              el('input', {
                class: 'input',
                type: 'time',
                value: record.clockOut ?? '',
                'aria-label': '下班打卡时间',
                dataset: { focusKey: `att:${shift.id}:out` },
                onChange: (e) => save(shift, { clockOut: e.target.value }),
              })
            )
          : null,
        record
          ? el(
              'button',
              {
                class: 'btn btn-ghost btn-sm btn-icon',
                'aria-label': '清除记录',
                title: '清除记录',
                onClick: async () => {
                  try {
                    const undo = await store.clearAttendance(shift.id);
                    if (undo) undoToast('考勤记录已清除', undo);
                  } catch (err) {
                    toast(err.message, 'error');
                  }
                },
              },
              icon('x', 14)
            )
          : null
      )
    );
  }

  return el(
    'div',
    {},
    el(
      'div',
      { class: 'view-header' },
      el(
        'div',
        {},
        el('h1', {}, '考勤记录'),
        el('p', { class: 'subtitle' }, relativeDayLabel(date, today))
      ),
      el(
        'div',
        { class: 'view-actions' },
        el(
          'button',
          { class: 'btn', onClick: () => ctx.navigate('reports') },
          icon('chart', 15),
          '统计报表'
        ),
        el(
          'button',
          { class: 'btn', onClick: () => openExportDialog(ctx) },
          icon('download', 15),
          '导出'
        ),
        el(
          'button',
          {
            class: 'btn btn-icon',
            'aria-label': '考勤设置',
            title: `迟到宽限期：${
              state.settings.graceMinutes ? `${state.settings.graceMinutes} 分钟` : '无'
            }`,
            onClick: () => openGraceDialog(ctx),
          },
          icon('sliders', 16)
        ),
        el(
          'div',
          { class: 'week-nav' },
          el(
            'button',
            {
              class: 'btn btn-icon',
              'aria-label': '前一天',
              dataset: { focusKey: 'att:prev' },
              onClick: () => setDate(addDays(date, -1)),
            },
            icon('chevron-left', 16)
          ),
          el('input', {
            class: 'input date-nav',
            type: 'date',
            value: date,
            'aria-label': '日期',
            dataset: { focusKey: 'att:date' },
            onChange: (e) => e.target.value && setDate(e.target.value),
          }),
          el(
            'button',
            {
              class: 'btn btn-icon',
              'aria-label': '后一天',
              dataset: { focusKey: 'att:next' },
              onClick: () => setDate(addDays(date, 1)),
            },
            icon('chevron-right', 16)
          ),
          date !== today
            ? el(
                'button',
                { class: 'btn', dataset: { focusKey: 'att:today' }, onClick: () => setDate(today) },
                '今天'
              )
            : null
        )
      )
    ),
    el(
      'div',
      { class: 'stat-grid' },
      statCard({
        label: '当前在岗',
        value: String(onNow.length),
        sub: onNow.length
          ? onNow
              .map((s) => employeeById(s.assigneeId)?.name ?? '已离职员工')
              .slice(0, 2)
              .join('、') + (onNow.length > 2 ? ` 等 ${onNow.length} 人` : '')
          : '暂无人员打卡',
        iconName: 'clock',
      }),
      statCard({ label: '本周已记录', value: String(summary.total), iconName: 'clipboard' }),
      statCard({ label: '正常出勤', value: String(summary.present), iconName: 'circle-check' }),
      statCard({ label: '迟到', value: String(summary.late), iconName: 'clock' }),
      statCard({
        label: '出勤率',
        value: summary.rate === null ? '暂无' : `${Math.round(summary.rate * 100)}%`,
        sub: `${summary.absent} 次缺勤`,
        iconName: 'users',
      })
    ),
    dayShifts.length === 0
      ? el(
          'div',
          { class: 'card' },
          emptyState({
            iconName: 'clipboard',
            title: '当天暂无已分配班次',
            message: '考勤按已分配的班次进行记录。请选择其他日期或先在排班表中添加班次。',
          })
        )
      : el('div', { class: 'card row-list' }, dayShifts.map(row))
  );
}
