/**
 * One person's page: the questions a manager actually asks about
 * somebody, answered in one place instead of across four views. Hours
 * this week and this month against their target, what they work next,
 * how their attendance has gone, when they are away, the swaps they are
 * part of, and a way to reach them.
 */
import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import {
  addDays,
  addMonths,
  daysInMonth,
  formatDate,
  formatDateLong,
  formatHours,
  formatMonth,
  formatTimeRange,
  isoToday,
  relativeDayLabel,
  startOfMonth,
  startOfWeek,
} from '../../lib/time.js';
import {
  hoursStatus,
  shiftNetMinutes,
  timeOffOn,
  weeklyMinutes,
} from '../../core/scheduling.js';
import { lateMinutes, summarizeAttendance, workedMinutes } from '../../core/attendance.js';
import { formatMoney } from '../../core/payroll.js';
import {
  attendanceBadge,
  avatar,
  badge,
  buttonize,
  emptyState,
  statCard,
  swapStatusBadge,
} from '../components.js';
import { openEmployeeEditor, openShiftEditor } from '../editors.js';
import { openCalendarExportDialog } from '../calendar-export.js';
import { confirmDialog } from '../modal.js';
import { toast, undoToast } from '../toast.js';

/** Sum of paid minutes for one person across an inclusive date range. */
function minutesBetween(shifts, employeeId, fromISO, toISO) {
  return shifts
    .filter((s) => s.assigneeId === employeeId && s.date >= fromISO && s.date <= toISO)
    .reduce((sum, s) => sum + shiftNetMinutes(s), 0);
}

/** "12h of 32h target" / "12h", with the status color the grid uses. */
function hoursLine(minutes, employee, { showTarget = true } = {}) {
  const status = hoursStatus(minutes, employee);
  return el(
    'span',
    { class: status !== 'ok' ? `hours-${status}` : null },
    formatHours(minutes),
    showTarget && employee.targetHours != null ? ` / 目标 ${employee.targetHours} 小时` : ''
  );
}

function contactLinks(employee) {
  const links = [];
  if (employee.email) {
    links.push(
      el(
        'a',
        { class: 'btn btn-sm', href: `mailto:${employee.email}` },
        icon('mail', 15),
        employee.email
      )
    );
  }
  if (employee.phone) {
    links.push(
      el('a', { class: 'btn btn-sm', href: `tel:${employee.phone}` }, icon('phone', 15), employee.phone),
      el(
        'a',
        {
          class: 'btn btn-sm',
          href: `sms:${employee.phone}`,
          'aria-label': `给 ${employee.name} 发短信`,
          title: `给 ${employee.name} 发短信`,
        },
        icon('message', 15),
        '短信'
      )
    );
  }
  return links;
}

export function renderEmployeeProfile(ctx, employeeId) {
  const { store, ui } = ctx;
  const state = store.state;
  const employee = state.employees.find((e) => e.id === employeeId);

  const backButton = el(
    'button',
    { class: 'btn btn-sm back-link', onClick: () => ctx.navigate('team') },
    icon('chevron-left', 15),
    '团队'
  );

  if (!employee) {
    return el(
      'div',
      {},
      el('div', { class: 'view-header' }, el('div', {}, backButton, el('h1', {}, '未找到'))),
      el(
        'div',
        { class: 'card' },
        emptyState({
          iconName: 'users',
          title: '该员工已不在记录中',
          message: '可能已被删除。其过往班次仍会在报表中以“已离职员工”显示。',
          actions: [
            el('button', { class: 'btn btn-primary', onClick: () => ctx.navigate('team') }, '返回团队'),
          ],
        })
      )
    );
  }

  // Names the browser tab and the history entry after the person, not
  // the list they came from (see render() in app.js).
  ui.pageTitle = employee.name;

  const today = isoToday();
  const weekStart = startOfWeek(today);
  const monthStart = startOfMonth(today);
  const monthEnd = addDays(addMonths(monthStart, 1), -1);

  const weekMinutes = weeklyMinutes(state.shifts, employee.id, weekStart);
  const monthMinutes = minutesBetween(state.shifts, employee.id, monthStart, monthEnd);
  // A monthly target only exists as a weekly one times the weeks in this
  // particular month, which is 4.4 in a 31-day month and 4 in February.
  const monthWeeks = daysInMonth(monthStart) / 7;
  const monthTargetHours =
    employee.targetHours != null ? Math.round(employee.targetHours * monthWeeks) : null;

  const mine = state.shifts.filter((s) => s.assigneeId === employee.id);
  const upcoming = mine
    .filter((s) => s.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
    .slice(0, 8);

  // Attendance over the last 30 days: enough to see a pattern without
  // turning the page into a log.
  const historyFrom = addDays(today, -29);
  const recent = mine
    .filter((s) => s.date >= historyFrom && s.date <= today && state.attendance[s.id])
    .map((s) => ({ shift: s, record: state.attendance[s.id] }))
    .sort((a, b) => b.shift.date.localeCompare(a.shift.date) || b.shift.start.localeCompare(a.shift.start));
  const attendance = summarizeAttendance(recent.map((r) => r.record));

  const timeOff = [...(state.availability[employee.id]?.exceptions ?? [])]
    .sort((a, b) => b.from.localeCompare(a.from))
    .filter((entry) => entry.to >= addDays(today, -60));

  const swaps = state.swaps
    .filter((s) => s.fromEmployeeId === employee.id || s.toEmployeeId === employee.id)
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    .slice(0, 6);

  const nameOf = (id) => state.employees.find((e) => e.id === id)?.name ?? '已离职员工';

  async function archive() {
    try {
      const undo = await store.archiveEmployee(employee.id);
      undoToast(`已归档 ${employee.name}`, undo);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function restore() {
    try {
      await store.unarchiveEmployee(employee.id);
      toast(`${employee.name} 已回到团队`);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /**
   * A handout for one person: the week grid filtered to them, which is
   * exactly what the print stylesheet already lays out. Printing this
   * page instead would hand over their attendance history too.
   */
  function printWeek() {
    ui.scheduleFilter = { roles: [], employees: [employee.id], openOnly: false, understaffedOnly: false };
    ui.scheduleSearch = '';
    ui.scheduleView = 'week';
    ui.scheduleWeekStart = weekStart;
    ctx.navigate('schedule');
    // The route change renders on the next task; print once it has.
    setTimeout(() => window.print(), 120);
  }

  const deletePermanently = async () => {
    const ok = await confirmDialog({
      title: `永久删除 ${employee.name}？`,
      message:
        '其可上班时间和休假记录将被删除，未来班次将变为空缺。过往班次仍保留在报表中，但会显示为“已离职员工”而不是其姓名。若仅归档则会保留全部数据。',
      confirmLabel: '永久删除',
      danger: true,
    });
    if (!ok) return;
    try {
      const undo = await store.deleteEmployee(employee.id);
      ctx.navigate('team');
      undoToast(`已删除 ${employee.name}`, undo);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const contacts = contactLinks(employee);

  return el(
    'div',
    {},
    el(
      'div',
      { class: 'view-header' },
      el(
        'div',
        {},
        backButton,
        el(
          'div',
          { class: 'profile-head' },
          avatar(employee, 'avatar-lg'),
          el(
            'div',
            {},
            el('h1', {}, employee.name),
            el(
              'p',
              { class: 'subtitle' },
              employee.role || '无岗位',
              employee.hourlyRate != null
                ? ` · ${formatMoney(employee.hourlyRate, state.settings.currency)}/小时`
                : '',
              employee.maxHours != null ? ` · 每周最多 ${employee.maxHours} 小时` : '',
              employee.active ? null : el('span', { class: 'badge', style: { marginLeft: '8px' } }, '已归档')
            )
          )
        )
      ),
      el(
        'div',
        { class: 'view-actions' },
        // Archived people are off the rota, and the store refuses to hand
        // them a shift; the Restore button at the end of this row is the
        // way back on. Offering Add shift here as well pre-selected them
        // in an editor that could only refuse to save.
        employee.active
          ? el(
              'button',
              {
                class: 'btn',
                onClick: () =>
                  openShiftEditor(ctx, {
                    defaults: { date: today, assigneeId: employee.id, role: employee.role },
                  }),
              },
              icon('plus', 15),
              '添加班次'
            )
          : null,
        el(
          'button',
          { class: 'btn', onClick: () => openEmployeeEditor(ctx, { employee }) },
          icon('pencil', 15),
          '编辑'
        ),
        el(
          'button',
          { class: 'btn', onClick: () => ctx.navigate(`availability/${employee.id}`) },
          icon('clock', 15),
          '可上班时间'
        ),
        el(
          'button',
          {
            class: 'btn btn-icon',
            'aria-label': `导出 ${employee.name} 的日历`,
            title: '导出到日历（.ics）',
            onClick: () => openCalendarExportDialog(ctx, { employeeId: employee.id }),
          },
          icon('calendar-check', 16)
        ),
        el(
          'button',
          {
            class: 'btn btn-icon',
            'aria-label': `打印 ${employee.name} 的本周排班`,
            title: '打印其本周排班作为发放材料',
            onClick: printWeek,
          },
          icon('printer', 16)
        ),
        employee.active
          ? el(
              'button',
              {
                class: 'btn btn-icon',
                'aria-label': `归档 ${employee.name}`,
                title: '归档：保留历史记录，释放未来班次',
                onClick: archive,
              },
              icon('archive', 16)
            )
          : el(
              'button',
              { class: 'btn', title: '让其重新参与排班', onClick: restore },
              icon('archive-restore', 15),
              '恢复'
            )
      )
    ),
    contacts.length > 0
      ? el('div', { class: 'profile-contact' }, contacts)
      : el(
          'div',
          { class: 'profile-contact' },
          el('span', { class: 'item-sub' }, '未登记电话或邮箱。'),
          el(
            'button',
            { class: 'btn btn-sm', onClick: () => openEmployeeEditor(ctx, { employee }) },
            icon('user-plus', 15),
            '添加联系方式'
          )
        ),
    el(
      'div',
      { class: 'stat-grid' },
      statCard({
        label: '本周',
        value: hoursLine(weekMinutes, employee, { showTarget: false }),
        sub:
          employee.targetHours != null
            ? `目标 ${employee.targetHours} 小时`
            : `${mine.filter((s) => s.date >= weekStart && s.date <= addDays(weekStart, 6)).length} 个班次`,
        iconName: 'clock',
        onClick: () => ctx.navigate('schedule'),
      }),
      statCard({
        label: formatMonth(monthStart),
        value: formatHours(monthMinutes),
        sub:
          monthTargetHours != null
            ? `按每周目标约为 ${monthTargetHours} 小时`
            : `${mine.filter((s) => s.date >= monthStart && s.date <= monthEnd).length} 个班次`,
        iconName: 'calendar',
      }),
      statCard({
        label: '考勤（近 30 天）',
        value: attendance.rate === null ? '暂无' : `${Math.round(attendance.rate * 100)}%`,
        sub: attendance.total
          ? `${attendance.late} 次迟到 · ${attendance.absent} 次缺勤`
          : '暂无记录',
        iconName: 'clipboard',
        onClick: () => ctx.navigate('attendance'),
      }),
      statCard({
        label: '即将到来的班次',
        value: String(mine.filter((s) => s.date >= today).length),
        sub: upcoming.length > 0 ? `下一个：${relativeDayLabel(upcoming[0].date, today)}` : '暂无排班',
        iconName: 'calendar-check',
      })
    ),
    el('h2', { class: 'section-title' }, '即将到来的班次'),
    el(
      'div',
      { class: 'card row-list' },
      upcoming.length === 0
        ? emptyState({
            iconName: 'calendar',
            title: '暂无排班',
            message: employee.active
              ? `${employee.name} 从今天起没有班次。`
              : `${employee.name} 已归档，因此没有排班。恢复后即可重新参与排班。`,
            actions: [
              employee.active
                ? el(
                    'button',
                    {
                      class: 'btn btn-primary',
                      onClick: () =>
                        openShiftEditor(ctx, {
                          defaults: { date: today, assigneeId: employee.id, role: employee.role },
                        }),
                    },
                    icon('plus', 16),
                    '添加班次'
                  )
                : el(
                    'button',
                    { class: 'btn btn-primary', onClick: restore },
                    icon('archive-restore', 16),
                    '恢复'
                  ),
            ],
          })
        : upcoming.map((shift) =>
            el(
              'div',
              { ...buttonize(() => openShiftEditor(ctx, { shift })), class: 'item-row is-clickable' },
              el(
                'div',
                { class: 'item-main' },
                el('div', { class: 'item-title' }, relativeDayLabel(shift.date, today)),
                el(
                  'div',
                  { class: 'item-sub tnum' },
                  `${formatTimeRange(shift.start, shift.end)} · ${shift.role || '无岗位'}${
                    shift.breakMinutes > 0 ? ` · 休息 ${shift.breakMinutes} 分钟` : ''
                  }`
                )
              ),
              el(
                'div',
                { class: 'item-actions' },
                timeOffOn(state.availability[employee.id], shift.date)
                  ? badge('休假', 'warning')
                  : null,
                el('span', { class: 'item-sub tnum' }, formatHours(shiftNetMinutes(shift)))
              )
            )
          )
    ),
    timeOff.length > 0
      ? el(
          'div',
          {},
          el('h2', { class: 'section-title' }, '休假'),
          el(
            'div',
            { class: 'card row-list' },
            timeOff.map((entry) =>
              el(
                'div',
                { class: 'item-row' },
                el(
                  'div',
                  { class: 'item-main' },
                  el(
                    'div',
                    { class: 'item-title' },
                    entry.from === entry.to
                      ? formatDateLong(entry.from)
                      : `${formatDate(entry.from)} – ${formatDate(entry.to)}`
                  ),
                  el('div', { class: 'item-sub' }, entry.note || '无备注')
                ),
                el(
                  'div',
                  { class: 'item-actions' },
                  entry.to < today ? badge('已结束') : badge(entry.from <= today ? '休假中' : '即将开始', 'warning')
                )
              )
            )
          )
        )
      : null,
    el('h2', { class: 'section-title' }, '近期考勤'),
    el(
      'div',
      { class: 'card row-list' },
      recent.length === 0
        ? emptyState({
            iconName: 'clipboard',
            title: '暂无考勤记录',
            message: '近 30 天内其班次没有考勤记录。',
          })
        : recent.slice(0, 10).map(({ shift, record }) => {
            const late = record.status === 'absent' ? 0 : lateMinutes(shift, record.clockIn);
            const worked =
              record.status === 'absent' ? null : workedMinutes(record.clockIn, record.clockOut);
            return el(
              'div',
              { class: 'item-row' },
              el(
                'div',
                { class: 'item-main' },
                el('div', { class: 'item-title' }, formatDate(shift.date)),
                el(
                  'div',
                  { class: 'item-sub tnum' },
                  `${formatTimeRange(shift.start, shift.end)} · ${shift.role || '无岗位'}${
                    late > 0 ? ` · 迟到 ${late} 分钟` : ''
                  }${worked === null ? '' : ` · 已工作 ${formatHours(Math.max(0, worked - (shift.breakMinutes ?? 0)))}`}`
                )
              ),
              el('div', { class: 'item-actions' }, attendanceBadge(record.status))
            );
          })
    ),
    swaps.length > 0
      ? el(
          'div',
          {},
          el('h2', { class: 'section-title' }, '换班记录'),
          el(
            'div',
            { class: 'card row-list' },
            swaps.map((swap) => {
              const snap = state.shifts.find((s) => s.id === swap.shiftId) ?? swap.shiftSnapshot;
              const outgoing = swap.fromEmployeeId === employee.id;
              return el(
                'div',
                { ...buttonize(() => ctx.navigate('swaps')), class: 'item-row is-clickable' },
                el(
                  'div',
                  { class: 'item-main' },
                  el(
                    'div',
                    { class: 'item-title' },
                    outgoing ? `转给 ${nameOf(swap.toEmployeeId)}` : `来自 ${nameOf(swap.fromEmployeeId)}`
                  ),
                  el(
                    'div',
                    { class: 'item-sub tnum' },
                    `${formatDate(snap.date)} · ${formatTimeRange(snap.start, snap.end)} · ${
                      snap.role || '无岗位'
                    }`
                  )
                ),
                el(
                  'div',
                  { class: 'item-actions' },
                  swapStatusBadge(swap.status)
                )
              );
            })
          )
        )
      : null,
    employee.active
      ? null
      : el(
          'div',
          { class: 'profile-danger' },
          el(
            'button',
            { class: 'btn btn-danger btn-sm', onClick: deletePermanently },
            icon('trash', 15),
            '永久删除'
          ),
          el(
            'span',
            { class: 'item-sub' },
            '归档会保留其历史记录；删除则会清除其可上班时间，并从过往班次中移除其姓名。'
          )
        )
  );
}
