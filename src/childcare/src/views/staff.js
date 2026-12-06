/** Staff: who works here, where, whether they are in today, and expiring certifications. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, chips, searchBox, dataTable, emptyState, field, textInput, textarea, pill } from '../ui/components.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { navigate } from '../ui/router.js';
import { app, isManager } from '../app.js';
import { personName, matches, telHref, TEAM_COLORS } from '../core/format.js';
import { sortRooms, newPin } from '../core/people.js';
import { attendanceName, indexDay, statusOf, currentRoom } from '../core/attendance.js';
import { diffDays } from '../core/dates.js';
import { staffAvatar, roomDot, rememberSort, saveSort } from './common.js';
import { inviteStaff } from './invite.js';

export function render(ctx) {
  const store = app.store;
  const day = app.today();
  let filter = 'active';
  let q = '';
  let sort = rememberSort('staff', { id: 'name', dir: 'asc' });
  store.open([attendanceName(day)]);

  const body = ctx.live(() => {
    const all = store.all('staff');
    if (!all.length) return emptyState({ icon: 'id-card', title: '添加教职工团队', text: '添加主班老师和配班老师，随时掌握在岗情况、核算师幼比，并邀请他们使用应用。', actions: isManager() ? [h('button.btn.primary', { type: 'button', onClick: () => openStaffForm() }, '添加教职工')] : null });
    const idx = indexDay(store.all(attendanceName(day))).staff;
    const rows = all.filter((m) => (filter === 'active' ? m.active !== false : m.active === false) && matches(`${personName(m)} ${m.title || ''}`, q));
    const certState = (m) => {
      const soon = (m.certifications || []).filter((c) => c.expires).map((c) => diffDays(day, c.expires));
      const min = soon.length ? Math.min(...soon) : null;
      return min === null ? null : min < 0 ? pill('证书已过期', 'danger') : min <= 30 ? pill(`${min} 天后到期`, 'warning') : pill('有效', 'success');
    };
    return [
      h('div.toolbar', chips({ label: '状态筛选', items: [{ id: 'active', label: '在职', count: all.filter((m) => m.active !== false).length }, { id: 'former', label: '已离职', count: all.filter((m) => m.active === false).length }], selected: filter, onSelect: (v) => ((filter = v), body.redraw()) }), h('span.grow'), searchBox({ value: q, placeholder: '搜索教职工', onInput: (v) => ((q = v), body.redraw()) })),
      dataTable({
        columns: [
          { id: 'name', label: '姓名', render: (m) => h('a.person-link', { href: `#/staff/${m.id}` }, staffAvatar(m, { size: 'sm' }), h('span.person-text', h('span.person-name', personName(m)), h('span.person-sub', m.title || ''))), sort: (m) => personName(m).toLowerCase() },
          { id: 'rooms', label: '所属班级', render: (m) => ((m.roomIds || []).length ? h('span.kid-links', m.roomIds.map((r) => roomDot(store.get('rooms', r)))) : h('span.subtle', '机动岗')) },
          { id: 'today', label: '今日状态', render: (m) => (statusOf(idx.get(m.id)) === 'in' ? pill(`在${store.get('rooms', currentRoom(idx.get(m.id)))?.name || '园'}`, 'success') : statusOf(idx.get(m.id)) === 'out' ? pill('已签退', 'neutral') : pill('未到岗', 'plain')), sort: (m) => statusOf(idx.get(m.id)) },
          { id: 'certs', label: '资质证书', render: (m) => certState(m) || h('span.subtle', '暂无记录') },
          { id: 'phone', label: '电话', render: (m) => (m.phone ? h('a', { href: telHref(m.phone) }, m.phone) : h('span.subtle', '-')) },
          { id: 'app', label: '应用权限', render: (m) => (m.memberUuid ? pill('已加入', 'success') : isManager() ? h('button.btn.sm', { type: 'button', onClick: () => inviteStaff(m) }, icon('send', 14), '邀请') : pill('未邀请', 'plain')) },
        ],
        rows,
        sort,
        onSort: (s) => ((sort = s), saveSort('staff', s), body.redraw()),
        rowHref: (m) => `#/staff/${m.id}`,
        caption: '教职工列表',
        mobile: (m) => h('a.list-item', { href: `#/staff/${m.id}` }, staffAvatar(m), h('span.grow', h('span.title', personName(m)), h('span.meta', m.title || '')), statusOf(idx.get(m.id)) === 'in' ? pill('在岗', 'success') : null),
        empty: emptyState({ icon: 'search', title: '未找到匹配的教职工', compact: true }),
      }),
    ];
  }, ['staff', 'rooms', 'attendance']);

  return h('div.page', pageHeader({ title: '教职工', actions: isManager() ? [h('button.btn.primary', { type: 'button', onClick: () => openStaffForm() }, icon('plus', 16), '添加教职工')] : null }), body);
}

/** Add or edit a staff member. */
export function openStaffForm(member = null) {
  const store = app.store;
  const m = structuredClone(member || { firstName: '', lastName: '', title: '教师', email: '', phone: '', roomIds: [], hireDate: app.today(), certifications: [], color: TEAM_COLORS[store.all('staff').length % TEAM_COLORS.length], active: true });
  if (!m.pin) m.pin = newPin([...store.all('staff'), ...store.all('guardians')].map((x) => x.pin));
  const inp = (k, opts = {}) => {
    const i = textInput({ value: m[k] || '', ...opts });
    i.addEventListener('input', () => (m[k] = i.value));
    return i;
  };
  const rooms = new Set(m.roomIds || []);
  const first = inp('firstName', { required: true });
  const roomList = h(
    'div.check-grid',
    sortRooms(store.all('rooms')).map((r) => {
      const c = h('input', { type: 'checkbox', checked: rooms.has(r.id), onChange: () => (c.checked ? rooms.add(r.id) : rooms.delete(r.id)) });
      return h('label.check', c, roomDot(r));
    }),
  );
  openDialog({
    title: member ? `编辑 ${personName(member)}` : '添加教职工',
    size: 'wide',
    body: h(
      'div.stack',
      h('div.form-grid', field('名字', first, { required: true }), field('姓氏', inp('lastName')), field('岗位/职务', inp('title', { placeholder: '例如：主班老师' })), field('入职日期', inp('hireDate', { type: 'date' })), field('电话', inp('phone', { type: 'tel' })), field('邮箱', inp('email', { type: 'email' }))),
      h('div.field', h('span.field-label', '负责班级'), roomList, h('span.hint', '若全部不勾选，则为全园机动岗。')),
      field('备注', (() => {
        const t = textarea({ value: m.notes || '', rows: 2 });
        t.addEventListener('input', () => (m.notes = t.value));
        return t;
      })()),
    ),
    footer: ({ close }) => [
      member && member.active !== false ? h('button.btn.ghost', { type: 'button', onClick: async () => { if (await confirmDialog({ title: `将 ${personName(member)} 标记为离职？`, message: '标记后将不再出现在考勤签到与师幼比统计中，历史工时记录仍保留在报表内。', confirmLabel: '标记离职' })) { store.patch('staff', member.id, { active: false }); close(); } } }, icon('archive', 16), '标记离职') : null,
      member && member.active === false ? h('button.btn.ghost', { type: 'button', onClick: () => (store.patch('staff', member.id, { active: true }), close()) }, '恢复在职') : null,
      h('span.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            if (!m.firstName.trim()) return first.focus();
            const saved = store.put('staff', { ...m, firstName: m.firstName.trim(), lastName: (m.lastName || '').trim(), roomIds: [...rooms] });
            toast(member ? '修改已保存' : `已添加 ${personName(saved)}`);
            close();
            if (!member) navigate(`/staff/${saved.id}`);
          },
        },
        member ? '保存' : '添加教职工',
      ),
    ],
  });
}

