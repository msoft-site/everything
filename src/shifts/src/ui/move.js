/**
 * Moving a shift: the one write behind dragging a chip across the week
 * grid, the "Move shift" dialog that gives keyboards and phones the same
 * reach, and the shared checks and feedback both go through.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { addDays, formatDate, formatTimeRange } from '../lib/time.js';
import { evaluateMove } from '../core/scheduling.js';
import { openModal } from './modal.js';
import { toast, undoToast } from './toast.js';
import { employeeSelect, field, switchControl } from './components.js';

/** Who a target assignee id names, for messages. */
function assigneeLabel(state, assigneeId) {
  if (!assigneeId) return '空缺班次';
  return state.employees.find((e) => e.id === assigneeId)?.name ?? '已离职员工';
}

/** The context evaluateMove needs, straight off the live state. */
export function moveContext(state) {
  return {
    shifts: state.shifts,
    employees: state.employees,
    availability: state.availability,
    attendance: state.attendance,
  };
}

/**
 * Runs a proposed move or copy: refuses a true overlap, goes ahead with
 * anything softer and reports it, and hands back an undo either way.
 * Returns true when something was written.
 */
export async function applyMove(ctx, shift, target, { copy = false } = {}) {
  const { store } = ctx;
  const state = store.state;
  const verdict = evaluateMove(shift, target, moveContext(state), { copy });
  if (verdict.blocked) {
    toast(verdict.blocked, 'error');
    return false;
  }
  if (!verdict.changed) return false;

  try {
    const { undo } = copy
      ? await store.copyShift(shift.id, target)
      : await store.moveShift(shift.id, target);
    const where = `${formatDate(target.date)} · ${assigneeLabel(state, target.assigneeId)}`;
    // The warnings are whole sentences already, so the lead-in gets the
    // full stop the join can't add for it.
    undoToast(
      [`${copy ? '已复制到' : '已移动到'} ${where}。`, ...verdict.warnings].join(' '),
      undo
    );
    return true;
  } catch (err) {
    toast(err.message, 'error');
    return false;
  }
}

/**
 * Move or reassign one shift without dragging: the keyboard path from a
 * focused chip (M, or the context menu) and the only path on a phone,
 * where the week grid is a day list. Both halves of a drag are here as
 * plain fields, day and person, plus the copy that a modified drop makes.
 */
export function openMoveDialog(ctx, { shift }) {
  const { store } = ctx;
  const state = store.state;

  const dateInput = el('input', { class: 'input', type: 'date', value: shift.date });
  // Archived people are not offered here for the same reason the shift
  // editor leaves them out: they are off the rota. A shift already held
  // by one keeps them listed so the dialog cannot silently unassign it.
  const assignable = state.employees.filter((e) => e.active);
  const current = state.employees.find((e) => e.id === shift.assigneeId);
  if (current && !current.active) assignable.push(current);
  const assigneeSelect = employeeSelect(assignable, shift.assigneeId ?? '', {
    emptyLabel: '空缺班次（未分配）',
  });
  if (shift.assigneeId && !current) {
    assigneeSelect.appendChild(
      el('option', { value: shift.assigneeId, selected: true }, '已离职员工')
    );
  }

  let copy = false;
  const notesBox = el('div', { style: { display: 'contents' } });
  const submit = el('button', { class: 'btn btn-primary' }, icon('move', 15), '移动班次');

  const target = () => ({ date: dateInput.value, assigneeId: assigneeSelect.value || null });

  function refresh() {
    notesBox.replaceChildren();
    submit.replaceChildren(icon(copy ? 'copy' : 'move', 15), copy ? '复制班次' : '移动班次');
    const verdict = evaluateMove(shift, target(), moveContext(state), { copy });
    submit.disabled = Boolean(verdict.blocked) || !verdict.changed;
    if (verdict.blocked) {
      notesBox.appendChild(
        el('div', { class: 'form-error' }, icon('circle-alert', 15), verdict.blocked)
      );
      return;
    }
    if (!verdict.changed) {
      notesBox.appendChild(
        el(
          'div',
          { class: 'form-note is-info' },
          icon('info', 15),
          '当前班次已处于该位置。'
        )
      );
      return;
    }
    for (const warning of verdict.warnings) {
      notesBox.appendChild(el('div', { class: 'form-note' }, icon('warning', 15), warning));
    }
    if (verdict.warnings.length === 0) {
      notesBox.appendChild(
        el('div', { class: 'form-note is-ok' }, icon('circle-check', 15), '无时间冲突。')
      );
    }
  }

  dateInput.addEventListener('change', refresh);
  assigneeSelect.addEventListener('change', refresh);
  refresh();

  submit.addEventListener('click', async () => {
    submit.disabled = true;
    const moved = await applyMove(ctx, shift, target(), { copy });
    if (moved) {
      modal.close();
      return;
    }
    // applyMove already said what went wrong in a toast; keep the dialog
    // open so the target can be corrected rather than re-opened.
    submit.disabled = false;
    refresh();
  });

  const modal = openModal({
    title: '移动班次',
    content: [
      el(
        'p',
        { class: 'share-copy' },
        `${formatDate(shift.date)} · ${formatTimeRange(shift.start, shift.end)} · ${
          shift.role || '无岗位'
        } · ${assigneeLabel(state, shift.assigneeId)}`
      ),
      el(
        'div',
        { class: 'form-grid' },
        el(
          'div',
          { class: 'span-2' },
          field('日期', dateInput),
          el(
            'div',
            { class: 'preset-row', style: { marginTop: '8px' } },
            [
              { label: '前一天', delta: -1 },
              { label: '后一天', delta: 1 },
              { label: '下周同天', delta: 7 },
            ].map((p) =>
              el(
                'button',
                {
                  class: 'btn btn-sm',
                  onClick: () => {
                    dateInput.value = addDays(dateInput.value || shift.date, p.delta);
                    refresh();
                  },
                },
                p.label
              )
            )
          )
        ),
        el('div', { class: 'span-2' }, field('分配给', assigneeSelect))
      ),
      el(
        'div',
        { class: 'repeat-section' },
        el(
          'div',
          { class: 'repeat-head' },
          el('label', {}, '保留原班次（复制）'),
          switchControl(
            false,
            (checked) => {
              copy = checked;
              refresh();
            },
            '复制而非移动'
          )
        )
      ),
      notesBox,
    ],
    footer: [
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      submit,
    ],
  });

  return modal;
}
