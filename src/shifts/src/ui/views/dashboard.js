import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import {
  addDays,
  formatDate,
  formatDateLong,
  formatElapsed,
  formatHours,
  formatTime,
  formatTimeRange,
  isoToday,
  nowTime,
  relativeDayLabel,
  startOfWeek,
  weekDates,
} from '../../lib/time.js';
import {
  coverageGaps,
  hoursStatus,
  shiftNetMinutes,
  shiftsOn,
  suggestAssignees,
  weeklyMinutes,
} from '../../core/scheduling.js';
import { describeGap } from './schedule.js';
import { budgetStatus, formatMoney, laborCost } from '../../core/payroll.js';
import { costOptions } from '../cost.js';
import { pendingSwaps } from '../../core/swaps.js';
import {
  ATTENDANCE_STATUS,
  clockInRecord,
  clockOutRecord,
  elapsedMinutes,
  isInProgress,
  isRunningNow,
  summarizeAttendance,
} from '../../core/attendance.js';
import {
  attendanceBadge,
  avatar,
  badge,
  buttonize,
  emptyState,
  liveText,
  statCard,
  suggestionList,
  swapStatusBadge,
} from '../components.js';
import { openEmployeeEditor, openShiftEditor } from '../editors.js';
import { openModal } from '../modal.js';
import { buildSeedData } from '../../core/seed.js';
import { toast } from '../toast.js';

/**
 * Two-tap gap filling: the flagged requirement becomes a shift proposal
 * and the ranked candidates get a one-tap Assign that creates the shift
 * already staffed. Adding it as an open shift stays available.
 */
function openFillGapDialog(ctx, gap) {
  const { store } = ctx;
  const state = store.state;
  const proposal = {
    date: gap.date,
    start: gap.requirement.start ?? '09:00',
    end: gap.requirement.end ?? '17:00',
    role: gap.requirement.role,
    assigneeId: null,
  };
  const suggestions = suggestAssignees(proposal, {
    employees: state.employees,
    shifts: state.shifts,
    availability: state.availability,
    rules: state.settings.rules,
  });

  // Every candidate offers the same submit, so disabling just the button
  // that was pressed left the rest of them live. A gap asking for one
  // person, and a connection slow enough that a dimmed button looks like
  // nothing happened, was two clicks away from two shifts. Lock the
  // whole dialog instead; dimming all of it at once is also the clearest
  // sign that the first click did land.
  let submitting = false;

  async function create(assigneeId, button) {
    if (submitting) return;
    submitting = true;
    const buttons = [...modal.body.querySelectorAll('button')];
    for (const b of buttons) b.disabled = true;
    try {
      await store.addShift({ ...proposal, assigneeId });
      const employee = state.employees.find((e) => e.id === assigneeId);
      toast(employee ? `已将班次分配给 ${employee.name}` : '已将空缺班次添加到排班表');
      modal.close();
    } catch (err) {
      submitting = false;
      for (const b of buttons) b.disabled = false;
      button.focus();
      toast(err.message, 'error');
    }
  }

  const modal = openModal({
    title: `填补：${describeGap(gap)}`,
    content: [
      el(
        'p',
        { class: 'share-copy' },
        `${formatDateLong(gap.date)} · ${formatTimeRange(proposal.start, proposal.end)} · ${proposal.role}`
      ),
      suggestions.length === 0
        ? el('p', { class: 'coverage-empty' }, '目前没有合适人选：所有人要么休假、已有排班，要么会超出每周工时上限。')
        : suggestionList(suggestions, (s, button) => create(s.employee.id, button)),
      el(
        'button',
        { class: 'btn btn-block', onClick: (e) => create(null, e.currentTarget) },
        icon('plus', 15),
        '改为添加为空缺班次'
      ),
    ],
  });
}

/**
 * Clock in or out for a shift that is happening today, from the page a
 * manager already has open. The status comes from how late the stamp is
 * (see clockInRecord); everything else is left to the Attendance view.
 */
function clockButton(ctx, shift, record) {
  const { store } = ctx;
  if (record?.status === ATTENDANCE_STATUS.ABSENT) return null;
  if (record?.clockIn && record?.clockOut) return null;
  const out = isInProgress(record);

  async function stamp() {
    const at = nowTime();
    const next = out
      ? clockOutRecord(record, at)
      : clockInRecord(shift, record, at, store.state.settings.graceMinutes ?? 0);
    try {
      await store.recordAttendance(shift.id, next);
      const name = store.state.employees.find((e) => e.id === shift.assigneeId)?.name ?? '班次';
      toast(
        out
          ? `${name} 已于 ${formatTime(at)} 下班打卡`
          : `${name} 已于 ${formatTime(at)} 上班打卡${next.status === ATTENDANCE_STATUS.LATE ? '（迟到）' : ''}`
      );
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return el(
    'button',
    { class: `btn btn-sm${out ? '' : ' btn-primary'}`, onClick: stamp },
    icon('clock', 15),
    out ? '下班打卡' : '上班打卡'
  );
}

function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
}

export function renderDashboard(ctx) {
  const { store } = ctx;
  const state = store.state;
  const today = isoToday();

  if (state.employees.length === 0 && state.shifts.length === 0) {
    return el(
      'div',
      {},
      el(
        'div',
        { class: 'view-header' },
        el('div', {}, el('h1', {}, '欢迎使用排班管理'), el('p', { class: 'subtitle' }, formatDateLong(today)))
      ),
      el(
        'div',
        { class: 'card' },
        emptyState({
          iconName: 'users',
          title: '还没有团队成员',
          message: '添加第一位员工即可开始排班，也可以先用示例数据体验。',
          actions: [
            el(
              'button',
              { class: 'btn btn-primary', onClick: () => openEmployeeEditor(ctx) },
              icon('user-plus', 16),
              '添加员工'
            ),
            el(
              'button',
              {
                class: 'btn',
                onClick: async (e) => {
                  const button = e.currentTarget;
                  button.disabled = true;
                  try {
                    await store.loadSampleData(buildSeedData());
                    toast('示例数据已载入，可随时通过顶部横幅清除。');
                  } catch (err) {
                    button.disabled = false;
                    toast(err.message, 'error');
                  }
                },
              },
              icon('sparkles', 15),
              '载入示例数据'
            ),
          ],
        })
      )
    );
  }

  const week = startOfWeek(today);
  const weekSet = new Set(weekDates(week));
  const todayShifts = shiftsOn(state.shifts, today);
  const pending = pendingSwaps(state.swaps);
  const weekMinutes = state.shifts
    .filter((s) => weekSet.has(s.date) && s.assigneeId)
    .reduce((sum, s) => sum + shiftNetMinutes(s), 0);

  // Last 7 calendar days including today, over assigned shifts only, the
  // same set the Attendance view, the timesheet, and the reports count.
  const shiftById = new Map(state.shifts.map((s) => [s.id, s]));
  const recentRecords = Object.entries(state.attendance)
    .map(([shiftId, record]) => ({ record, shift: shiftById.get(shiftId) }))
    .filter((r) => r.shift?.assigneeId && r.shift.date >= addDays(today, -6) && r.shift.date <= today)
    .map((r) => r.record);
  const attendance = summarizeAttendance(recentRecords);

  const employeeById = (id) => state.employees.find((e) => e.id === id);

  // Staffing gaps from today through the end of next week.
  const gapDates = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const gaps = coverageGaps(state.shifts, state.settings.coverage, gapDates).slice(0, 6);

  // Time off intersecting the current week.
  const weekEnd = addDays(week, 6);
  const away = state.employees
    .filter((e) => e.active)
    .flatMap((employee) =>
      (state.availability[employee.id]?.exceptions ?? [])
        .filter((x) => x.from <= weekEnd && week <= x.to)
        .map((entry) => ({ employee, entry }))
    );

  return el(
    'div',
    {},
    el(
      'div',
      { class: 'view-header' },
      el('div', {}, el('h1', {}, `${greeting()}`), el('p', { class: 'subtitle' }, formatDateLong(today))),
      el(
        'div',
        { class: 'view-actions' },
        el('button', { class: 'btn btn-primary', onClick: () => openShiftEditor(ctx) }, icon('plus', 16), '新建班次')
      )
    ),
    el(
      'div',
      { class: 'stat-grid' },
      statCard({
        label: '今日班次',
        value: String(todayShifts.length),
        sub: (() => {
          const open = todayShifts.filter((s) => !s.assigneeId).length;
          const running = state.shifts.filter(
            (s) => s.assigneeId && isRunningNow(s, state.attendance[s.id], today)
          ).length;
          return `${open} 个空缺${running ? ` · ${running} 个进行中` : ''}`;
        })(),
        iconName: 'calendar',
        onClick: () => ctx.navigate('schedule'),
      }),
      statCard({
        label: '本周已排班',
        value: formatHours(weekMinutes),
        sub: (() => {
          const active = state.employees.filter((e) => e.active);
          const over = active.filter(
            (e) => hoursStatus(weeklyMinutes(state.shifts, e.id, week), e) === 'over'
          ).length;
          return `${active.length} 名在职员工${over ? ` · ${over} 人超出工时上限` : ''}`;
        })(),
        iconName: 'clock',
        onClick: () => ctx.navigate('schedule'),
      }),
      (() => {
        const cost = laborCost(
          state.shifts,
          state.employees,
          weekDates(week),
          costOptions(state.settings)
        );
        if (cost.ratedCount === 0) return null;
        const budget = budgetStatus(cost.cost, state.settings.laborBudget);
        const currency = state.settings.currency;
        return statCard({
          label: '预计成本',
          value: formatMoney(cost.cost, currency),
          // The budget is the thing that makes the number mean
          // something, so it comes first when there is one.
          sub: budget.budget
            ? `${
                budget.over
                  ? `超出 ${formatMoney(budget.difference, currency)}`
                  : `剩余 ${formatMoney(-budget.difference, currency)}`
              }，预算 ${formatMoney(budget.budget, currency)}`
            : cost.ratedCount < cost.employeeCount
              ? `${cost.employeeCount} 人中有 ${cost.ratedCount} 人设置了时薪`
              : '本周，已扣除休息时间',
          iconName: 'banknote',
          onClick: () => ctx.navigate('schedule'),
        });
      })(),
      statCard({
        label: '待处理换班',
        value: String(pending.length),
        sub: pending.length ? '等待审核' : '全部处理完毕',
        iconName: 'arrow-left-right',
        onClick: () => ctx.navigate('swaps'),
      }),
      statCard({
        label: '考勤（近 7 天）',
        value: attendance.rate === null ? '暂无' : `${Math.round(attendance.rate * 100)}%`,
        sub: attendance.total ? `${attendance.late} 次迟到 · ${attendance.absent} 次缺勤` : '暂无记录',
        iconName: 'clipboard',
        onClick: () => ctx.navigate('attendance'),
      })
    ),
    el('h2', { class: 'section-title' }, '今天'),
    el(
      'div',
      { class: 'card row-list' },
      todayShifts.length === 0
        ? emptyState({ iconName: 'calendar', title: '今天没有排班', message: '享受清闲，或添加一个班次。' })
        : todayShifts.map((shift) => {
            const emp = employeeById(shift.assigneeId);
            const record = state.attendance[shift.id];
            const running = isInProgress(record);
            return el(
              'div',
              { class: 'item-row' },
              // The row holds two controls now, so the part that opens the
              // shift is a button of its own rather than the whole row:
              // a button inside a button is not a thing, and dropping the
              // row's own focus would have cost a keyboard user the shift.
              el(
                'button',
                { class: 'item-hit', onClick: () => openShiftEditor(ctx, { shift }) },
                avatar(emp),
                el(
                  'div',
                  { class: 'item-main' },
                  el(
                    'div',
                    { class: 'item-title' },
                    emp ? emp.name : shift.assigneeId ? '已离职员工' : '空缺班次'
                  ),
                  el(
                    'div',
                    { class: 'item-sub tnum' },
                    `${formatTimeRange(shift.start, shift.end)} · ${shift.role || '无岗位'}`
                  ),
                  running
                    ? el(
                        'span',
                        { class: 'live-pill' },
                        el('span', { class: 'live-dot' }),
                        '进行中 · ',
                        liveText(() => formatElapsed(elapsedMinutes(record.clockIn, nowTime()) ?? 0))
                      )
                    : null
                )
              ),
              el(
                'div',
                { class: 'item-actions' },
                shift.assigneeId ? clockButton(ctx, shift, record) : null,
                shift.assigneeId
                  ? attendanceBadge(record?.status)
                  : el('span', { class: 'badge badge-accent' }, '空缺')
              )
            );
          })
    ),
    gaps.length > 0
      ? el(
          'div',
          {},
          el('h2', { class: 'section-title' }, '人手缺口'),
          el(
            'div',
            { class: 'card row-list' },
            gaps.map((gap) =>
              el(
                'div',
                { class: 'item-row' },
                el(
                  'div',
                  { class: 'item-main' },
                  el('div', { class: 'item-title' }, `需要 ${describeGap(gap)}`),
                  el('div', { class: 'item-sub tnum' }, `${relativeDayLabel(gap.date, today)} · 已排 ${gap.scheduled} 人`)
                ),
                el(
                  'div',
                  { class: 'item-actions' },
                  el(
                    'button',
                    { class: 'btn btn-sm', onClick: () => openFillGapDialog(ctx, gap) },
                    icon('user-plus', 14),
                    '填补'
                  )
                )
              )
            )
          )
        )
      : null,
    away.length > 0
      ? el(
          'div',
          {},
          el('h2', { class: 'section-title' }, '本周休假'),
          el(
            'div',
            { class: 'card row-list' },
            away.map(({ employee, entry }) =>
              el(
                'div',
                { class: 'item-row' },
                avatar(employee),
                el(
                  'div',
                  { class: 'item-main' },
                  el('div', { class: 'item-title' }, employee.name),
                  el(
                    'div',
                    { class: 'item-sub tnum' },
                    `${entry.from === entry.to ? formatDate(entry.from) : `${formatDate(entry.from)} – ${formatDate(entry.to)}`}${entry.note ? ` · ${entry.note}` : ''}`
                  )
                ),
                el('div', { class: 'item-actions' }, badge('休假', 'warning'))
              )
            )
          )
        )
      : null,
    pending.length > 0
      ? el(
          'div',
          {},
          el('h2', { class: 'section-title' }, '待处理的换班申请'),
          el(
            'div',
            { class: 'card row-list' },
            pending.slice(0, 4).map((swap) => {
              const from = employeeById(swap.fromEmployeeId);
              const to = employeeById(swap.toEmployeeId);
              const snap = state.shifts.find((s) => s.id === swap.shiftId) ?? swap.shiftSnapshot;
              return el(
                'div',
                { ...buttonize(() => ctx.navigate('swaps')), class: 'item-row is-clickable' },
                avatar(from),
                el(
                  'div',
                  { class: 'item-main' },
                  el(
                    'div',
                    { class: 'item-title' },
                    // The same word the rest of the app uses for somebody
                    // who has been deleted.
                    `${from?.name ?? '已离职员工'} → ${to?.name ?? '已离职员工'}`
                  ),
                  el(
                    'div',
                    { class: 'item-sub tnum' },
                    `${formatDateLong(snap.date)} · ${formatTimeRange(snap.start, snap.end)} · ${snap.role || '无岗位'}`
                  )
                ),
                el('div', { class: 'item-actions' }, swapStatusBadge(swap.status))
              );
            })
          )
        )
      : null
  );
}
