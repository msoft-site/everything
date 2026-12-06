/** Rooms: classrooms with capacity, required ratio, and who is in each one right now. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, emptyState, field, textInput, pill } from '../ui/components.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { navigate } from '../ui/router.js';
import { app, isManager } from '../app.js';
import { pluralize } from '../core/format.js';
import { ROOM_COLORS, sortRooms } from '../core/people.js';
import { attendanceName, roomRatios } from '../core/attendance.js';

export function render(ctx) {
  const store = app.store;
  const day = app.today();
  store.open([attendanceName(day)]);
  const body = ctx.live(() => {
    const rooms = sortRooms(store.all('rooms'));
    if (!rooms.length) return emptyState({ icon: 'door-open', title: '添加第一个班级', text: '班级即园所的各个教室。设置人数上限和合规师幼比后，系统将自动为您实时监测师幼比。', actions: [h('button.btn.primary', { type: 'button', onClick: () => openRoomForm() }, '添加班级')] });
    const ratios = roomRatios(rooms, store.all(attendanceName(day)));
    const enrolled = store.all('students').filter((s) => s.status === 'active');
    return h(
      'div.room-grid',
      ratios.rows.map((r) => {
        const count = enrolled.filter((s) => s.roomId === r.room.id).length;
        const full = r.room.capacity && count >= r.room.capacity;
        return h(
          'a.room-card',
          { href: `#/rooms/${r.room.id}`, style: { '--room': r.room.color || '#55606e' } },
          h('div.room-card-head', h('h2', r.room.name), r.room.ageRange ? h('span.subtle.small', r.room.ageRange) : null),
          h(
            'dl.room-facts',
            h('div', h('dt', '在册人数'), h('dd', String(count), r.room.capacity ? h('span.subtle', ` / ${r.room.capacity}`) : null)),
            h('div', h('dt', '当前在园'), h('dd', String(r.students))),
            h('div', h('dt', '在岗教职工'), h('dd', String(r.staff))),
            h('div', h('dt', '师幼比'), h('dd', r.room.ratio ? `1:${r.room.ratio}` : '-')),
          ),
          h('div.room-card-foot', r.ok ? pill(r.students ? '师幼比达标' : '暂无幼儿', r.students ? 'success' : 'plain') : pill(r.staff ? `需增配 ${r.needed - r.staff} 名老师` : '暂无在岗老师', 'danger'), full ? pill('已满员', 'warning') : r.room.capacity ? h('span.subtle.small', `余 ${r.room.capacity - count} 个学位`) : null),
        );
      }),
    );
  }, ['rooms', 'students', 'attendance']);
  return h('div.page', pageHeader({ title: '班级教室', actions: isManager() ? [h('button.btn.primary', { type: 'button', onClick: () => openRoomForm() }, icon('plus', 16), '添加班级')] : null }), body);
}

export function openRoomForm(room = null) {
  const store = app.store;
  const r = structuredClone(room || { name: '', ageRange: '', capacity: '', ratio: '', color: ROOM_COLORS[store.all('rooms').length % ROOM_COLORS.length], order: store.all('rooms').length });
  const inp = (k, opts = {}) => {
    const i = textInput({ value: r[k] ?? '', ...opts });
    i.addEventListener('input', () => (r[k] = i.value));
    return i;
  };
  const name = inp('name', { required: true, placeholder: '例如：托小班' });
  const colors = h(
    'div.color-pick',
    { role: 'radiogroup', 'aria-label': '颜色' },
    ROOM_COLORS.map((c) => {
      const b = h('button.color-swatch', { type: 'button', role: 'radio', 'aria-checked': String(r.color === c), 'aria-label': c, style: { '--c': c } });
      b.addEventListener('click', () => {
        r.color = c;
        for (const x of colors.children) x.setAttribute('aria-checked', String(x === b));
      });
      return b;
    }),
  );
  openDialog({
    title: room ? `编辑 ${room.name}` : '添加班级',
    body: h(
      'div.stack',
      h('div.form-grid', field('班级名称', name, { required: true }), field('适龄范围', inp('ageRange', { placeholder: '例如：1-2 岁' })), field('核定容量', inp('capacity', { type: 'number', min: '0', inputmode: 'numeric' }), { hint: '本班最多可招收的在册幼儿数' }), field('每位老师照护幼儿数', inp('ratio', { type: 'number', min: '0', inputmode: 'numeric', placeholder: '6' }), { hint: '按备案标准填写，例如 1:6 则填 6' })),
      h('div.field', h('span.field-label', '标识颜色'), colors),
    ),
    footer: ({ close }) => [
      room
        ? h(
            'button.btn.ghost.danger-text',
            {
              type: 'button',
              onClick: async () => {
                const kids = store.all('students').filter((s) => s.roomId === room.id && s.status === 'active').length;
                if (!(await confirmDialog({ title: `删除 ${room.name}？`, message: kids ? `该班级当前有 ${kids} 名在册幼儿，删除后这些幼儿将处于未分班状态，直到您重新分班。` : '该班级将被永久删除。', confirmLabel: '删除班级', danger: true }))) return;
                store.remove('rooms', room.id);
                close();
                navigate('/rooms');
              },
            },
            icon('trash', 16),
            '删除',
          )
        : null,
      h('span.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            if (!String(r.name).trim()) return name.focus();
            // Whole, non-negative numbers: a ratio of -2 read as "Needs -3 more staff".
            const count = (v) => Math.max(0, Math.round(Number(v) || 0));
            store.put('rooms', { ...r, name: r.name.trim(), capacity: count(r.capacity), ratio: count(r.ratio) });
            toast(room ? '班级已保存' : `已添加 ${r.name.trim()}`);
            close();
          },
        },
        room ? '保存' : '添加班级',
      ),
    ],
  });
}
