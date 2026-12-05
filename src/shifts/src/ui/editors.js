/** Modal editors for shifts, employees, and swap requests. */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openModal } from './modal.js';
import { openMoveDialog } from './move.js';
import { toast, undoToast } from './toast.js';
import {
  colorSwatches,
  employeeSelect,
  field,
  showFormError,
  suggestionList,
  switchControl,
} from './components.js';
import {
  availabilityStatus,
  findConflicts,
  shiftNetMinutes,
  suggestAssignees,
  timeOffOn,
  weeklyMinutes,
  AVAILABILITY,
} from '../core/scheduling.js';
import { evaluateSwap } from '../core/swaps.js';
import { hasRules, ruleViolations } from '../core/rules.js';
import { CURRENCIES } from '../core/payroll.js';
import { EMPLOYEE_COLORS, REPEAT_MAX_WEEKS } from '../core/store.js';
import { roleField } from './roles.js';
import {
  addDays,
  dayOfWeek,
  dayShort,
  formatDate,
  formatHours,
  formatTimeRange,
  isOvernight,
  isoToday,
  startOfWeek,
} from '../lib/time.js';

/** Monday-first order for day pickers; values are getDay() indices. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const AVAIL_LABEL = {
  [AVAILABILITY.AVAILABLE]: '',
  [AVAILABILITY.PARTIAL]: ' · 部分可用',
  [AVAILABILITY.UNAVAILABLE]: ' · 不可用',
};

function activeEmployees(state) {
  return state.employees.filter((e) => e.active);
}

function describeShift(state, shift) {
  const emp = state.employees.find((e) => e.id === shift.assigneeId);
  return `${formatDate(shift.date)} · ${formatTimeRange(shift.start, shift.end)} · ${
    shift.role || '无岗位'
  }${emp ? ` · ${emp.name}` : ''}`;
}

/* ------------------------------------------------------------------ */
/* Shift editor                                                        */
/* ------------------------------------------------------------------ */

export function openShiftEditor(ctx, { shift = null, defaults = {} } = {}) {
  const { store } = ctx;
  const state = store.state;
  const editing = Boolean(shift);

  const values = {
    date: shift?.date ?? defaults.date ?? isoToday(),
    start: shift?.start ?? defaults.start ?? '09:00',
    end: shift?.end ?? defaults.end ?? '17:00',
    role: shift?.role ?? defaults.role ?? '',
    assigneeId: shift?.assigneeId ?? defaults.assigneeId ?? '',
    note: shift?.note ?? '',
    breakMinutes: shift?.breakMinutes || '',
  };

  const dateInput = el('input', { class: 'input', type: 'date', value: values.date });
  const startInput = el('input', { class: 'input', type: 'time', value: values.start });
  const endInput = el('input', { class: 'input', type: 'time', value: values.end });
  const breakInput = el('input', {
    class: 'input',
    type: 'number',
    min: '0',
    step: '5',
    value: values.breakMinutes,
    placeholder: '无',
  });
  const roleControl = roleField(store, values.role);

  const assignable = activeEmployees(state);
  const currentAssignee = state.employees.find((e) => e.id === values.assigneeId);
  if (editing && currentAssignee && !currentAssignee.active) assignable.push(currentAssignee);

  const describeAssignee = (emp) =>
    `${
      AVAIL_LABEL[
        availabilityStatus(
          { date: dateInput.value, start: startInput.value, end: endInput.value },
          state.availability[emp.id]
        )
      ]
    }${emp.active ? '' : ' · 已归档'}`;

  const assigneeSelect = employeeSelect(assignable, values.assigneeId, {
    emptyLabel: '空缺班次（未分配）',
    describe: describeAssignee,
  });
  if (values.assigneeId && !currentAssignee) {
    assigneeSelect.appendChild(
      el('option', { value: values.assigneeId, selected: true }, '已离职员工')
    );
  }

  const noteInput = el('textarea', { class: 'textarea', value: values.note, placeholder: '备注（选填）' });
  const warningsBox = el('div', { style: { display: 'contents' } });
  const suggestionsBox = el('div', { style: { display: 'contents' } });

  /** Top candidates for an unassigned shift, with one-tap assign. */
  function refreshSuggestions() {
    suggestionsBox.replaceChildren();
    const probe = currentShift();
    if (probe.assigneeId) return;
    const suggestions = suggestAssignees(probe, {
      employees: state.employees,
      shifts: state.shifts,
      availability: state.availability,
      rules: state.settings.rules,
    });
    if (suggestions.length === 0) return;
    suggestionsBox.appendChild(
      el(
        'div',
        { class: 'suggest-block' },
        el('label', {}, '推荐人选'),
        suggestionList(suggestions, (s) => {
          assigneeSelect.value = s.employee.id;
          refreshAssigneeLabels();
          refreshWarnings();
          refreshSuggestions();
        })
      )
    );
  }

  /* Repeat weekly (new shifts only): weekday toggles plus an inclusive
     end date; individual shift records are materialized on save. */
  let repeatOn = false;
  const repeatDays = new Set();
  /**
   * Until the user touches the weekday toggles, the selection is only a
   * default read off the shift's own date, so it has to keep following
   * that date. Once they pick days themselves it is their choice and
   * stays put.
   */
  let repeatDaysPicked = false;
  const untilInput = el('input', { class: 'input', type: 'date' });
  const repeatSummary = el('p', { class: 'export-preview', style: { margin: '0' } });
  const dayToggles = el(
    'div',
    { class: 'day-toggles', role: 'group', 'aria-label': '重复星期' },
    DAY_ORDER.map((d) =>
      el(
        'button',
        {
          type: 'button',
          class: 'day-toggle',
          dataset: { day: String(d) },
          'aria-pressed': 'false',
          onClick: (e) => {
            repeatDaysPicked = true;
            if (repeatDays.has(d)) repeatDays.delete(d);
            else repeatDays.add(d);
            e.currentTarget.setAttribute('aria-pressed', String(repeatDays.has(d)));
            refreshRepeatSummary();
          },
        },
        dayShort(d)
      )
    )
  );
  const repeatBody = el(
    'div',
    { class: 'repeat-body', style: { display: 'none' } },
    el('div', { class: 'field' }, el('label', {}, '重复星期'), dayToggles),
    field('结束日期（含当天）', untilInput),
    repeatSummary
  );

  /** Selects just the shift date's own weekday. No-op on a cleared date. */
  function seedRepeatDays() {
    const dow = dayOfWeek(dateInput.value);
    if (!Number.isInteger(dow)) return;
    repeatDays.clear();
    repeatDays.add(dow);
    for (const b of dayToggles.children) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.day) === dow));
    }
  }

  function syncRepeatBounds() {
    untilInput.min = dateInput.value;
    untilInput.max = addDays(dateInput.value, REPEAT_MAX_WEEKS * 7);
    if (!untilInput.value || untilInput.value < untilInput.min) {
      untilInput.value = addDays(dateInput.value, 28);
    }
    if (untilInput.value > untilInput.max) untilInput.value = untilInput.max;
  }

  function refreshRepeatSummary() {
    if (!repeatOn) return;
    if (repeatDays.size === 0) {
      repeatSummary.textContent = '请至少选择一个星期。';
      return;
    }
    if (!dateInput.value) {
      repeatSummary.textContent = '请先选择班次日期。';
      return;
    }
    if (!untilInput.value) {
      repeatSummary.textContent = '请选择结束日期。';
      return;
    }
    let count = 0;
    for (let day = dateInput.value; day <= untilInput.value; day = addDays(day, 1)) {
      if (repeatDays.has(dayOfWeek(day))) count += 1;
    }
    repeatSummary.textContent = `截至 ${formatDate(untilInput.value)} 共创建 ${count} 个班次，创建后可单独编辑或删除。`;
  }

  const repeatSection = editing
    ? null
    : el(
        'div',
        { class: 'repeat-section' },
        el(
          'div',
          { class: 'repeat-head' },
          el('label', {}, '按周重复'),
          switchControl(
            false,
            (checked) => {
              repeatOn = checked;
              repeatBody.style.display = checked ? '' : 'none';
              if (checked) {
                if (!repeatDaysPicked) seedRepeatDays();
                syncRepeatBounds();
                refreshRepeatSummary();
              }
            },
            '按周重复'
          )
        ),
        repeatBody
      );

  untilInput.addEventListener('change', refreshRepeatSummary);

  function currentShift() {
    return {
      id: shift?.id ?? '__new__',
      date: dateInput.value,
      start: startInput.value,
      end: endInput.value,
      role: roleControl.getValue(),
      assigneeId: assigneeSelect.value || null,
      note: noteInput.value,
      breakMinutes: breakInput.value,
    };
  }

  function refreshAssigneeLabels() {
    for (const option of assigneeSelect.options) {
      if (!option.value) continue;
      const emp = state.employees.find((e) => e.id === option.value);
      if (!emp) continue;
      option.textContent = `${emp.name}${describeAssignee(emp)}`;
    }
  }

  function refreshWarnings() {
    warningsBox.replaceChildren();
    const probe = currentShift();
    if (isOvernight(probe.start, probe.end)) {
      warningsBox.appendChild(
        el('div', { class: 'form-note is-info' }, icon('info', 15), '该班次将在次日结束（跨夜班）。')
      );
    }
    const notes = [];
    if (probe.assigneeId) {
      if (findConflicts(probe, state.shifts).length > 0) {
        notes.push('该员工当天已有时间重叠的班次。');
      }
      const record = state.availability[probe.assigneeId];
      const timeOff =
        timeOffOn(record, probe.date) ??
        (isOvernight(probe.start, probe.end) ? timeOffOn(record, addDays(probe.date, 1)) : null);
      if (timeOff) {
        notes.push(`该员工在该日期正在请假${timeOff.note ? `（${timeOff.note}）` : ''}。`);
      } else {
        const avail = availabilityStatus(probe, record);
        if (avail === AVAILABILITY.UNAVAILABLE) notes.push('该员工在该时段标记为不可用。');
        if (avail === AVAILABILITY.PARTIAL) notes.push('该班次仅部分符合其可用时间。');
      }
      const emp = state.employees.find((e) => e.id === probe.assigneeId);
      if (emp?.maxHours != null) {
        const others = state.shifts.filter((s) => s.id !== probe.id);
        const projected =
          weeklyMinutes(others, emp.id, startOfWeek(probe.date)) + shiftNetMinutes(probe);
        if (projected > emp.maxHours * 60) {
          notes.push(`排班后 ${emp.name} 本周工时将达 ${formatHours(projected)}，超过每周 ${emp.maxHours} 小时上限。`);
        }
      }
      for (const violation of ruleViolations(probe, probe.assigneeId, state.shifts, state.settings.rules, {
        name: emp?.name ?? '该员工',
      })) {
        notes.push(violation.message);
      }
    }
    if (editing && state.attendance[shift.id]) {
      const from = shift.assigneeId || null;
      const to = probe.assigneeId || null;
      if (to !== from || probe.date !== shift.date) {
        const emp = to ? state.employees.find((e) => e.id === to) : null;
        notes.push(
          to === from
            ? '该班次已有考勤记录。'
            : to
              ? `该班次已有的考勤记录将归属给 ${emp?.name ?? '新分配的员工'}。`
              : '取消分配后，该班次已有的考勤记录将从工时表中移除。'
        );
      }
    }
    for (const note of notes) {
      warningsBox.appendChild(el('div', { class: 'form-note' }, icon('warning', 15), note));
    }
  }

  for (const input of [dateInput, startInput, endInput, breakInput, assigneeSelect]) {
    input.addEventListener('change', () => {
      refreshAssigneeLabels();
      refreshWarnings();
      refreshSuggestions();
    });
  }
  roleControl.onChange(refreshSuggestions);
  dateInput.addEventListener('change', () => {
    if (!repeatOn) return;
    // Correcting the date after switching Repeat on used to leave the
    // weekday behind, so a shift moved to a Tuesday quietly went on
    // repeating every Thursday, and skipped its own day entirely.
    if (!repeatDaysPicked) seedRepeatDays();
    syncRepeatBounds();
    refreshRepeatSummary();
  });
  refreshWarnings();
  refreshSuggestions();

  const errorBox = el('div', { style: { display: 'contents' } });

  async function save(e) {
    errorBox.replaceChildren();
    const button = e.currentTarget;
    button.disabled = true;
    const data = currentShift();
    let message;
    try {
      if (editing) {
        await store.updateShift(shift.id, data);
        message = '班次已更新';
      } else if (repeatOn) {
        delete data.id;
        const before = new Set(state.shifts.map((s) => s.id));
        const { created, skipped } = await store.addRepeatingShifts(data, {
          weekdays: [...repeatDays],
          until: untilInput.value,
        });
        const parts = [`已创建 ${created} 个班次`];
        if (skipped > 0) parts.push(`已跳过 ${skipped} 个重复班次`);
        let flagged = 0;
        if (data.assigneeId && hasRules(state.settings.rules)) {
          for (const shift of state.shifts) {
            if (before.has(shift.id)) continue;
            if (ruleViolations(shift, shift.assigneeId, state.shifts, state.settings.rules).length > 0) {
              flagged += 1;
            }
          }
        }
        message = `${parts.join('，')}。${
          flagged > 0 ? ` 其中 ${flagged} 个班次需要注意工时限制。` : ''
        }`;
      } else {
        delete data.id;
        await store.addShift(data);
        message = '班次已添加';
      }
    } catch (err) {
      button.disabled = false;
      showFormError(errorBox, err.message);
      return;
    }
    modal.close();
    toast(message);
    store.ensureRole(data.role).catch((err) => console.error(err));
  }

  async function remove() {
    try {
      const undo = await store.deleteShift(shift.id);
      modal.close();
      undoToast('班次已删除', undo);
    } catch (err) {
      showFormError(errorBox, err.message);
    }
  }

  const modal = openModal({
    title: editing ? '编辑班次' : '新建班次',
    content: [
      el(
        'div',
        { class: 'form-grid' },
        el('div', { class: 'span-2' }, field('日期', dateInput)),
        field('开始时间', startInput),
        field('结束时间', endInput),
        el('div', { class: 'field' }, el('label', { for: roleControl.id }, '岗位 / 标签'), roleControl.element),
        field('无薪休息（分钟）', breakInput),
        el('div', { class: 'span-2' }, field('分配给', assigneeSelect)),
        el('div', { class: 'span-2' }, field('备注', noteInput))
      ),
      editing
        ? el(
            'button',
            {
              class: 'btn btn-block',
              onClick: () => {
                modal.close();
                openMoveDialog(ctx, { shift });
              },
            },
            icon('move', 15),
            '移动或复制至其他日期/员工'
          )
        : null,
      suggestionsBox,
      repeatSection,
      warningsBox,
      errorBox,
    ],
    footer: [
      editing
        ? el(
            'button',
            {
              class: 'btn btn-danger btn-icon',
              'aria-label': '删除班次',
              title: '删除班次',
              onClick: remove,
            },
            icon('trash', 16)
          )
        : null,
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      el('button', { class: 'btn btn-primary', onClick: save }, editing ? '保存更改' : '添加班次'),
    ],
  });
}

/* ------------------------------------------------------------------ */
/* Employee editor                                                     */
/* ------------------------------------------------------------------ */

export function openEmployeeEditor(ctx, { employee = null } = {}) {
  const { store } = ctx;
  const editing = Boolean(employee);

  const nameInput = el('input', {
    class: 'input',
    type: 'text',
    value: employee?.name ?? '',
    placeholder: '员工姓名',
  });
  const roleControl = roleField(store, employee?.role ?? '', { allowEmpty: true });
  const targetInput = el('input', {
    class: 'input',
    type: 'number',
    min: '0',
    max: '168',
    step: '0.5',
    value: employee?.targetHours ?? '',
    placeholder: '选填',
  });
  const maxInput = el('input', {
    class: 'input',
    type: 'number',
    min: '0',
    max: '168',
    step: '0.5',
    value: employee?.maxHours ?? '',
    placeholder: '选填',
  });
  const rateInput = el('input', {
    class: 'input',
    type: 'number',
    min: '0',
    step: '0.5',
    value: employee?.hourlyRate ?? '',
    placeholder: '选填',
  });
  const emailInput = el('input', {
    class: 'input',
    type: 'email',
    autocomplete: 'off',
    value: employee?.email ?? '',
    placeholder: '选填',
  });
  const phoneInput = el('input', {
    class: 'input',
    type: 'tel',
    autocomplete: 'off',
    value: employee?.phone ?? '',
    placeholder: '选填',
  });

  /** "USD" -> "$", falling back to the code itself. */
  const currencySymbol = (code) => {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: code })
        .formatToParts(0)
        .find((p) => p.type === 'currency').value;
    } catch {
      return code;
    }
  };
  const savedCurrency = store.state.settings.currency ?? 'USD';
  const currencySelect = el(
    'select',
    { class: 'select', 'aria-label': '所有时薪的结算货币' },
    CURRENCIES.map((code) =>
      el(
        'option',
        { value: code, selected: code === savedCurrency },
        `${code}${currencySymbol(code) !== code ? ` (${currencySymbol(code)})` : ''}`
      )
    )
  );

  let color = employee?.color ?? EMPLOYEE_COLORS[store.state.employees.length % EMPLOYEE_COLORS.length];
  const swatches = colorSwatches(EMPLOYEE_COLORS, color, (c) => (color = c), { ariaLabel: '颜色' });

  const errorBox = el('div', { style: { display: 'contents' } });

  async function save(e) {
    errorBox.replaceChildren();
    const button = e.currentTarget;
    button.disabled = true;
    const data = {
      name: nameInput.value,
      role: roleControl.getValue(),
      color,
      targetHours: targetInput.value,
      maxHours: maxInput.value,
      hourlyRate: rateInput.value,
      email: emailInput.value,
      phone: phoneInput.value,
    };
    try {
      if (editing) await store.updateEmployee(employee.id, data);
      else await store.addEmployee(data);
    } catch (err) {
      button.disabled = false;
      showFormError(errorBox, err.message);
      return;
    }
    modal.close();
    toast(editing ? '员工信息已更新' : '员工已添加');
    Promise.all([
      store.ensureRole(data.role),
      currencySelect.value !== savedCurrency
        ? store.updateSettings({ currency: currencySelect.value })
        : null,
    ]).catch((err) => {
      console.error(err);
      toast('已保存，但岗位列表与货币设置未能更新。', 'error');
    });
  }

  async function archive() {
    try {
      const undo = await store.archiveEmployee(employee.id);
      modal.close();
      undoToast(`已归档 ${employee.name}`, undo);
    } catch (err) {
      showFormError(errorBox, err.message);
    }
  }

  async function restore() {
    try {
      await store.unarchiveEmployee(employee.id);
      modal.close();
      toast(`${employee.name} 已恢复在职`);
    } catch (err) {
      showFormError(errorBox, err.message);
    }
  }

  const modal = openModal({
    title: editing ? '编辑员工' : '添加员工',
    content: [
      field('姓名', nameInput),
      el('div', { class: 'field' }, el('label', { for: roleControl.id }, '岗位'), roleControl.element),
      el(
        'div',
        { class: 'form-grid keep-2col' },
        field('每周目标工时', targetInput),
        field('每周工时上限', maxInput)
      ),
      el(
        'div',
        { class: 'form-grid keep-2col' },
        field('时薪', rateInput),
        field('结算货币（全局）', currencySelect)
      ),
      el('div', { class: 'form-grid' }, field('邮箱', emailInput), field('电话', phoneInput)),
      el('div', { class: 'field' }, el('label', {}, '颜色'), swatches),
      errorBox,
    ],
    footer: [
      editing
        ? employee.active
          ? el(
              'button',
              {
                class: 'btn btn-icon',
                'aria-label': `归档 ${employee.name}`,
                title: '归档：保留历史记录，并释放未来班次',
                onClick: archive,
              },
              icon('archive', 16)
            )
          : el(
              'button',
              { class: 'btn', title: '恢复为可排班状态', onClick: restore },
              icon('archive-restore', 15),
              '恢复在职'
            )
        : null,
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      el('button', { class: 'btn btn-primary', onClick: save }, editing ? '保存更改' : '添加员工'),
    ],
  });
}

/* ------------------------------------------------------------------ */
/* Swap request editor                                                 */
/* ------------------------------------------------------------------ */

export function openSwapEditor(ctx, { shift = null } = {}) {
  const { store } = ctx;
  const state = store.state;
  const today = isoToday();

  const pendingShiftIds = new Set(
    state.swaps.filter((s) => s.status === 'pending').map((s) => s.shiftId)
  );
  const candidates = state.shifts
    .filter((s) => s.assigneeId && s.date >= today && !pendingShiftIds.has(s.id))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));

  // Same order the Swaps view reports these in, so the two never
  // disagree about which piece is actually missing.
  if (activeEmployees(state).length < 2) {
    toast('换班至少需要两名在职员工，请先添加其他成员。', 'error');
    return;
  }
  if (candidates.length === 0) {
    toast('暂无可申请换班的未来已分配班次。', 'error');
    return;
  }

  const shiftSelect = el(
    'select',
    { class: 'select' },
    candidates.map((s) =>
      el('option', { value: s.id, selected: shift?.id === s.id }, describeShift(state, s))
    )
  );

  const toSelect = el('select', { class: 'select' });
  const reasonInput = el('textarea', { class: 'textarea', placeholder: '换班原因（选填）' });
  const warningsBox = el('div', { style: { display: 'contents' } });

  function selectedShift() {
    return state.shifts.find((s) => s.id === shiftSelect.value);
  }

  function refreshTargets() {
    const current = selectedShift();
    const previous = toSelect.value;
    toSelect.replaceChildren();
    for (const emp of activeEmployees(state).filter((e) => e.id !== current.assigneeId)) {
      const status = availabilityStatus(current, state.availability[emp.id]);
      toSelect.appendChild(
        el('option', { value: emp.id, selected: emp.id === previous }, `${emp.name}${AVAIL_LABEL[status]}`)
      );
    }
  }

  function refreshWarnings() {
    warningsBox.replaceChildren();
    const current = selectedShift();
    if (!current || !toSelect.value) return;
    const { ok, warnings } = evaluateSwap({
      shift: current,
      toEmployeeId: toSelect.value,
      shifts: state.shifts,
      availability: state.availability,
      employees: state.employees,
      attendance: state.attendance,
      rules: state.settings.rules,
    });
    if (ok) {
      warningsBox.appendChild(
        el('div', { class: 'form-note is-ok' }, icon('circle-check', 15), '无时间冲突，可以顺畅换班。')
      );
    } else {
      for (const warning of warnings) {
        warningsBox.appendChild(el('div', { class: 'form-note' }, icon('warning', 15), warning));
      }
    }
  }

  shiftSelect.addEventListener('change', () => {
    refreshTargets();
    refreshWarnings();
  });
  toSelect.addEventListener('change', refreshWarnings);
  refreshTargets();
  refreshWarnings();

  const errorBox = el('div', { style: { display: 'contents' } });

  async function save(e) {
    errorBox.replaceChildren();
    const button = e.currentTarget;
    button.disabled = true;
    try {
      await store.requestSwap({
        shiftId: shiftSelect.value,
        toEmployeeId: toSelect.value,
        reason: reasonInput.value,
      });
      toast('换班申请已创建');
      modal.close();
    } catch (err) {
      button.disabled = false;
      showFormError(errorBox, err.message);
    }
  }

  const modal = openModal({
    title: '发起换班申请',
    content: [
      field('选择班次', shiftSelect),
      field('接班员工', toSelect),
      field('换班原因', reasonInput),
      warningsBox,
      errorBox,
    ],
    footer: [
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      el('button', { class: 'btn btn-primary', onClick: save }, '提交申请'),
    ],
  });
}
