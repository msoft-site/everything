/**
 * "Fill open shifts": one proposal per open shift in the visible week,
 * reviewed as a list and written as a single undoable action.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { formatDate, formatTimeRange, weekDates } from '../lib/time.js';
import { fillAssignments, fillSummary, planFill } from '../core/fill.js';
import { openModal } from './modal.js';
import { avatar, emptyState } from './components.js';
import { toast, undoToast } from './toast.js';

/** "11 shifts filled, 3 left open, nobody free" */
export function describeFill({ filling, skipped, nobody }) {
  const parts = [];
  parts.push(`已填补 ${filling} 个班次`);
  if (nobody > 0) parts.push(`${nobody} 个保持空缺（无人空闲）`);
  if (skipped > 0) parts.push(`已跳过 ${skipped} 个`);
  return parts.join('，');
}

/**
 * The review list. Each row carries its own picker: the ranked
 * candidates for that shift plus "Leave open". Changing one row pins it
 * and re-derives every untouched row after it, so the totals below
 * always describe what the button will actually write.
 */
export function openFillDialog(ctx, weekStart) {
  const { store } = ctx;
  const dates = weekDates(weekStart);
  /** shiftId -> employee id, or null to leave the shift open. */
  const choices = {};

  const listBox = el('div', { style: { display: 'contents' } });
  const summaryLine = el('p', { class: 'export-preview' });
  const submit = el('button', { class: 'btn btn-primary' }, icon('user-plus', 15), '填补班次');
  const cancel = el('button', { class: 'btn' }, '取消');
  let plan = [];

  function row(entry) {
    const { shift, candidates, proposal } = entry;
    const select = el(
      'select',
      {
        class: 'select',
        'aria-label': `选择 ${formatDate(shift.date)} ${formatTimeRange(shift.start, shift.end)} 的值班员工`,
        dataset: { shiftId: shift.id },
        onChange: (e) => {
          choices[shift.id] = e.target.value || null;
          refresh({ focus: shift.id });
        },
      },
      candidates.map((c) =>
        el(
          'option',
          { value: c.employee.id, selected: proposal?.employee.id === c.employee.id },
          c.employee.name
        )
      ),
      el('option', { value: '', selected: !proposal }, '保持空缺')
    );
    if (candidates.length === 0) select.disabled = true;

    const why = entry.skipped
      ? '已手动设为保持空缺。'
      : entry.stale
        ? '在应用上方班次分配后，该员工已无空闲时间。'
        : proposal
          ? proposal.reasons.join(' · ')
          : '暂无合适人选：所有员工均休息、已有排班或将超出每周工时上限。';

    return el(
      'div',
      { class: `fill-row${proposal ? '' : ' is-open'}` },
      el(
        'div',
        { class: 'fill-shift' },
        el('div', { class: 'fill-when tnum' }, `${formatDate(shift.date)} · ${formatTimeRange(shift.start, shift.end)}`),
        el(
          'div',
          { class: 'fill-role' },
          shift.role || '无岗位',
          shift.breakMinutes > 0 ? ` · 休息 ${shift.breakMinutes} 分钟` : ''
        )
      ),
      el(
        'div',
        { class: 'fill-pick' },
        el(
          'div',
          { class: 'fill-pick-row' },
          proposal ? avatar(proposal.employee, 'avatar-sm') : icon('user', 15),
          select
        ),
        el('div', { class: 'fill-why' }, why)
      )
    );
  }

  function refresh({ focus = null } = {}) {
    plan = planFill(store.state, dates, { choices });
    const counts = fillSummary(plan);
    listBox.replaceChildren(el('div', { class: 'fill-list' }, plan.map(row)));
    if (focus) {
      for (const select of listBox.querySelectorAll('select')) {
        if (select.dataset.shiftId === focus) {
          select.focus();
          break;
        }
      }
    }
    summaryLine.textContent = `${describeFill(counts)}。点击下方按钮后才会保存更改。`;
    submit.disabled = counts.filling === 0;
    submit.replaceChildren(
      icon('user-plus', 15),
      counts.filling === 0 ? '无可填补班次' : `填补 ${counts.filling} 个班次`
    );
  }

  refresh();

  if (plan.length === 0) {
    const empty = openModal({
      title: '填补空缺班次',
      content: emptyState({
        iconName: 'calendar',
        title: '本周暂无空缺班次',
        message: '当前周的所有班次均已分配员工。',
      }),
      footer: [
        el('span', { class: 'grow' }),
        el('button', { class: 'btn btn-primary', onClick: () => empty.close() }, '关闭'),
      ],
    });
    return empty;
  }

  submit.addEventListener('click', async () => {
    const assignments = fillAssignments(plan);
    if (assignments.length === 0) return;
    // One press, one write: lock the whole dialog rather than the button
    // alone, so a slow connection cannot take a second press.
    const controls = [...modal.body.querySelectorAll('button, select'), submit, cancel];
    for (const c of controls) c.disabled = true;
    const counts = fillSummary(plan);
    try {
      const { undo } = await store.assignShifts(assignments);
      modal.close();
      undoToast(describeFill(counts), undo);
    } catch (err) {
      for (const c of controls) c.disabled = false;
      toast(err.message, 'error');
      refresh();
    }
  });

  const modal = openModal({
    title: '填补空缺班次',
    content: [
      el(
        'p',
        { class: 'share-copy' },
        `${formatDate(dates[0])} – ${formatDate(dates[6])}。系统已结合上方班次依次计算推荐方案，确保无人重复排班或超出工时上限。您可以随时调整人选或保留空缺。`
      ),
      listBox,
      summaryLine,
    ],
    footer: [
      el('span', { class: 'grow' }),
      cancel,
      submit,
    ],
  });
  cancel.addEventListener('click', () => modal.close());

  return modal;
}
