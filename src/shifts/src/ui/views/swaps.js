import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { formatDate, formatTimeRange, isoToday } from '../../lib/time.js';
import { evaluateSwap, pendingSwaps, SWAP_STATUS } from '../../core/swaps.js';
import { avatar, emptyState, swapStatusBadge } from '../components.js';
import { openSwapEditor } from '../editors.js';
import { toast } from '../toast.js';

export function renderSwaps(ctx) {
  const { store } = ctx;
  const state = store.state;
  const employeeById = (id) => state.employees.find((e) => e.id === id);
  // Swap history outlives the people in it: deleting somebody keeps the
  // requests they were part of. "Former employee" is what the schedule,
  // the timesheet, and the reports call that person, and one word for it
  // beats three.
  const nameOf = (employee) => employee?.name ?? '已离职员工';

  const pending = pendingSwaps(state.swaps).sort((a, b) =>
    a.shiftSnapshot.date.localeCompare(b.shiftSnapshot.date)
  );
  const history = state.swaps
    .filter((s) => s.status !== SWAP_STATUS.PENDING)
    .sort((a, b) => String(b.resolvedAt).localeCompare(String(a.resolvedAt)));

  /**
   * What is still missing before a request can be made at all, matching
   * the checks openSwapEditor turns a request down on. Offering "New
   * request" as the empty state's one call to action was a dead end on
   * a new account: there is nothing to give away yet, so the button had
   * nothing to do but refuse. Name the missing piece and point at it.
   *
   * The last case has nowhere to point: every shift that could be given
   * away is already out for review, which the list on screen shows.
   */
  const today = isoToday();
  const pendingShiftIds = new Set(pending.map((s) => s.shiftId));
  const upcomingAssigned = state.shifts.filter((s) => s.assigneeId && s.date >= today);
  const blocker =
    state.employees.filter((e) => e.active).length < 2
      ? {
          message: '换班需要把班次从一人转给另一人，因此团队至少需要两名成员。',
          label: '前往团队',
          route: 'team',
        }
      : upcomingAssigned.length === 0
        ? {
            message: '换班需要一个已分配给某人的未来班次，请先安排班次。',
            label: '前往排班',
            route: 'schedule',
          }
        : upcomingAssigned.every((s) => pendingShiftIds.has(s.id))
          ? { message: '所有已分配的未来班次都已有待审核的申请。' }
          : null;

  async function act(action, successMessage) {
    try {
      await action();
      toast(successMessage);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function pendingCard(swap) {
    const from = employeeById(swap.fromEmployeeId);
    const to = employeeById(swap.toEmployeeId);
    const shift = state.shifts.find((s) => s.id === swap.shiftId);
    // Approving acts on the shift as it is now, so show the live details;
    // the snapshot only stands in when the shift has been deleted.
    const snap = shift ?? swap.shiftSnapshot;
    const evaluation = shift
      ? evaluateSwap({
          shift,
          toEmployeeId: swap.toEmployeeId,
          shifts: state.shifts,
          availability: state.availability,
          employees: state.employees,
          attendance: state.attendance,
          rules: state.settings.rules,
        })
      : { ok: false, warnings: ['此申请对应的班次已不存在。'] };

    return el(
      'div',
      { class: 'card swap-card' },
      el(
        'div',
        { class: 'swap-route' },
        el('span', { class: 'who' }, avatar(from, 'avatar-sm'), nameOf(from)),
        el('span', { class: 'arrow' }, icon('arrow-right', 15)),
        el('span', { class: 'who' }, avatar(to, 'avatar-sm'), nameOf(to)),
        el('span', { style: { flex: '1' } }),
        swapStatusBadge(swap.status)
      ),
      el(
        'div',
        { class: 'swap-shift' },
        `${formatDate(snap.date)} · ${formatTimeRange(snap.start, snap.end)} · ${snap.role || '无岗位'}`
      ),
      swap.reason ? el('div', { class: 'swap-reason' }, `“${swap.reason}”`) : null,
      evaluation.warnings.length
        ? el(
            'div',
            { class: 'swap-warnings' },
            evaluation.warnings.map((w) =>
              el('div', { class: 'swap-warning' }, icon('warning', 14), w)
            )
          )
        : null,
      el(
        'div',
        { class: 'swap-foot' },
        el('span', { class: 'swap-meta' }, '批准后将重新分配该班次。'),
        el(
          'div',
          { class: 'item-actions' },
          el(
            'button',
            { class: 'btn btn-sm', onClick: () => act(() => store.cancelSwap(swap.id), '申请已取消') },
            '取消申请'
          ),
          el(
            'button',
            {
              class: 'btn btn-sm btn-danger',
              onClick: () => act(() => store.declineSwap(swap.id), '申请已拒绝'),
            },
            '拒绝'
          ),
          el(
            'button',
            {
              class: 'btn btn-sm btn-primary',
              disabled: !shift,
              onClick: () => act(() => store.approveSwap(swap.id), '已批准换班并重新分配班次'),
            },
            icon('check', 14),
            '批准'
          )
        )
      )
    );
  }

  function historyRow(swap) {
    const from = employeeById(swap.fromEmployeeId);
    const to = employeeById(swap.toEmployeeId);
    const snap = swap.shiftSnapshot;
    return el(
      'div',
      { class: 'item-row' },
      avatar(from),
      el(
        'div',
        { class: 'item-main' },
        el('div', { class: 'item-title' }, `${nameOf(from)} → ${nameOf(to)}`),
        el(
          'div',
          { class: 'item-sub tnum' },
          `${formatDate(snap.date)} · ${formatTimeRange(snap.start, snap.end)} · ${snap.role || '无岗位'}`
        )
      ),
      el('div', { class: 'item-actions' }, swapStatusBadge(swap.status))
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
        el('h1', {}, '换班'),
        el('p', { class: 'subtitle' }, pending.length ? `${pending.length} 个待审核` : '没有待处理的申请')
      ),
      el(
        'div',
        { class: 'view-actions' },
        el(
          'button',
          {
            class: 'btn btn-primary',
            // The empty state below already refuses to offer a request it
            // knows cannot be made; this button sat right above it doing
            // the opposite, and pressing it only produced an error toast.
            disabled: Boolean(blocker),
            title: blocker?.message ?? null,
            onClick: () => openSwapEditor(ctx),
          },
          icon('plus', 16),
          '新建申请'
        )
      )
    ),
    pending.length === 0
      ? el(
          'div',
          { class: 'card', style: { marginBottom: '20px' } },
          emptyState({
            iconName: 'arrow-left-right',
            title: '没有待处理的申请',
            message:
              blocker?.message ??
              '有人需要转让班次时，请在此创建申请，审核通过后排班才会变更。',
            actions: blocker
              ? blocker.route
                ? [
                    el(
                      'button',
                      { class: 'btn btn-primary', onClick: () => ctx.navigate(blocker.route) },
                      blocker.label
                    ),
                  ]
                : []
              : [
                  el(
                    'button',
                    { class: 'btn btn-primary', onClick: () => openSwapEditor(ctx) },
                    icon('plus', 16),
                    '新建申请'
                  ),
                ],
          })
        )
      : el(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '4px' } },
          pending.map(pendingCard)
        ),
    history.length > 0
      ? el(
          'div',
          {},
          el('h2', { class: 'section-title' }, '历史记录'),
          el('div', { class: 'card row-list' }, history.slice(0, 20).map(historyRow))
        )
      : null
  );
}
