import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { dayName, formatDate, isValidTime, isoToday } from '../../lib/time.js';
import { defaultAvailability } from '../../core/scheduling.js';
import { avatar, emptyState, field, showFormError, switchControl } from '../components.js';
import { openModal } from '../modal.js';
import { toast, undoToast } from '../toast.js';

/** Week rows are shown Monday-first; data stays indexed 0 = Sunday. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function openTimeOffEditor(ctx, employee) {
  const { store } = ctx;
  const today = isoToday();
  const fromInput = el('input', { class: 'input', type: 'date', value: today });
  const toInput = el('input', { class: 'input', type: 'date', value: today });
  const noteInput = el('input', { class: 'input', type: 'text', placeholder: '例如：年假、预约就医' });
  const errorBox = el('div', { style: { display: 'contents' } });

  // Keep the range valid as dates change: moving "from" past "to" drags "to" along.
  fromInput.addEventListener('change', () => {
    if (toInput.value < fromInput.value) toInput.value = fromInput.value;
  });

  const modal = openModal({
    title: `为 ${employee.name} 添加请假`,
    content: [
      el('div', { class: 'form-grid keep-2col' }, field('开始日期', fromInput), field('结束日期', toInput)),
      field('备注', noteInput),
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
              await store.addTimeOff(employee.id, {
                from: fromInput.value,
                to: toInput.value,
                note: noteInput.value,
              });
              toast('请假记录已添加');
              modal.close();
            } catch (err) {
              button.disabled = false;
              showFormError(errorBox, err.message);
            }
          },
        },
        '添加请假'
      ),
    ],
  });
}

export function renderAvailability(ctx) {
  const { store, ui } = ctx;
  const state = store.state;
  const today = isoToday();
  // Archived people are off the rota, so the picker does not offer them.
  // Archiving keeps their availability and time off all the same (the
  // team list says as much) and their own page still links here, so the
  // one this view was opened for stays listed. Without them the picker
  // fell back to whoever happened to be first and quietly edited that
  // person instead: the address bar said Theo and every switch flipped
  // and time typed went to Ava.
  const roster = state.employees.filter((e) => e.active);
  const routed = state.employees.find((e) => e.id === ui.availabilityEmp);
  const employees = routed && !routed.active ? [...roster, routed] : roster;

  if (employees.length === 0) {
    return el(
      'div',
      {},
      el('div', { class: 'view-header' }, el('div', {}, el('h1', {}, '可用时间'))),
      el(
        'div',
        { class: 'card' },
        emptyState({
          iconName: 'clock',
          title: '暂无员工',
          message: '请先添加员工，再设置其每周可用时间。',
          actions: [el('button', { class: 'btn btn-primary', onClick: () => ctx.navigate('team') }, '前往团队')],
        })
      )
    );
  }

  const selectedId = employees.some((e) => e.id === ui.availabilityEmp)
    ? ui.availabilityEmp
    : employees[0].id;
  ui.availabilityEmp = selectedId;
  const selected = employees.find((e) => e.id === selectedId);
  const availability = state.availability[selectedId] ?? defaultAvailability();

  async function saveDay(dayIndex, patch) {
    const base = availability.days ?? defaultAvailability().days;
    const days = base.map((d, i) => (i === dayIndex ? { ...d, ...patch } : { ...d }));
    const day = days[dayIndex];
    // A cleared time input reports '', which would otherwise slip past the
    // order check below and persist a window the checks can't interpret.
    if (!day.off && (!isValidTime(day.start) || !isValidTime(day.end))) {
      toast('请填写完整的开始和结束时间。', 'error');
      ctx.refresh();
      return;
    }
    if (!day.off && day.start >= day.end) {
      toast('结束时间必须晚于开始时间。', 'error');
      ctx.refresh();
      return;
    }
    try {
      await store.setAvailability(selectedId, days);
      toast(`已更新 ${selected.name} 的可用时间`);
    } catch (err) {
      toast(err.message, 'error');
      ctx.refresh();
    }
  }

  const picker = el(
    'div',
    { class: 'emp-picker', role: 'group', 'aria-label': '选择员工' },
    employees.map((emp) =>
      el(
        'button',
        {
          class: 'emp-pill',
          'aria-pressed': String(emp.id === selectedId),
          dataset: { focusKey: `avail:emp:${emp.id}` },
          onClick: () => ctx.navigate(`availability/${emp.id}`),
        },
        avatar(emp, 'avatar-sm'),
        emp.active ? emp.name : `${emp.name} · 已归档`
      )
    )
  );

  const archivedNote = selected.active
    ? null
    : el(
        'div',
        { class: 'form-note is-info', style: { marginBottom: '10px' } },
        icon('info', 15),
        `${selected.name} 已归档，当前不会参与排班。此可用时间设置将保留至其恢复在职。`
      );

  const days = availability.days ?? defaultAvailability().days;
  const rows = el(
    'div',
    { class: 'card row-list' },
    DAY_ORDER.map((dayIndex) => {
      const day = days[dayIndex] ?? { off: false, start: '09:00', end: '17:00' };
      return el(
        'div',
        { class: 'avail-row' },
        el('span', { class: 'day' }, dayName(dayIndex)),
        switchControl(
          !day.off,
          (checked) => saveDay(dayIndex, { off: !checked }),
          `${dayName(dayIndex)}可用`,
          { focusKey: `avail:${dayIndex}:on` }
        ),
        day.off
          ? el('span', { class: 'off-note' }, '不可用')
          : el(
              'div',
              { class: 'times' },
              el('input', {
                class: 'input',
                type: 'time',
                value: day.start,
                'aria-label': `${dayName(dayIndex)}开始时间`,
                dataset: { focusKey: `avail:${dayIndex}:start` },
                onChange: (e) => saveDay(dayIndex, { start: e.target.value }),
              }),
              el('span', { class: 'sep' }, '至'),
              el('input', {
                class: 'input',
                type: 'time',
                value: day.end,
                'aria-label': `${dayName(dayIndex)}结束时间`,
                dataset: { focusKey: `avail:${dayIndex}:end` },
                onChange: (e) => saveDay(dayIndex, { end: e.target.value }),
              })
            )
      );
    })
  );

  const entries = [...(availability.exceptions ?? [])].sort((a, b) => b.from.localeCompare(a.from));
  const timeOff = el(
    'div',
    {},
    el(
      'div',
      { class: 'section-bar' },
      el('h2', { class: 'section-title' }, '请假记录'),
      el(
        'button',
        { class: 'btn btn-sm', onClick: () => openTimeOffEditor(ctx, selected) },
        icon('plus', 14),
        '添加请假'
      )
    ),
    entries.length === 0
      ? el(
          'div',
          { class: 'card' },
          emptyState({
            iconName: 'calendar',
            title: '暂无请假安排',
            message: `休假或外出安排将优先覆盖 ${selected.name} 的每周常规可用时间。`,
          })
        )
      : el(
          'div',
          { class: 'card row-list' },
          entries.map((entry) =>
            el(
              'div',
              { class: `item-row${entry.to < today ? ' row-muted' : ''}` },
              el(
                'div',
                { class: 'item-main' },
                el(
                  'div',
                  { class: 'item-title tnum' },
                  entry.from === entry.to ? formatDate(entry.from) : `${formatDate(entry.from)} – ${formatDate(entry.to)}`
                ),
                el('div', { class: 'item-sub' }, entry.note || '请假')
              ),
              el(
                'div',
                { class: 'item-actions' },
                entry.to < today ? el('span', { class: 'badge' }, '已过期') : null,
                el(
                  'button',
                  {
                    class: 'btn btn-ghost btn-sm btn-icon',
                    'aria-label': '删除请假记录',
                    title: '删除请假记录',
                    onClick: async () => {
                      try {
                        const undo = await store.removeTimeOff(selectedId, entry.id);
                        undoToast('请假记录已删除', undo);
                      } catch (err) {
                        toast(err.message, 'error');
                      }
                    },
                  },
                  icon('trash', 15)
                )
              )
            )
          )
        )
  );

  return el(
    'div',
    {},
    el(
      'div',
      { class: 'view-header' },
      el(
        'div',
        {},
        el('h1', {}, '可用时间'),
        el('p', { class: 'subtitle' }, '设置每位员工每周可排班的时段，修改将自动保存。')
      )
    ),
    picker,
    archivedNote,
    rows,
    timeOff
  );
}
