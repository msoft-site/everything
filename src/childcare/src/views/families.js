/** Families: every parent, guardian, and approved pickup, with their children and app access. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, chips, searchBox, dataTable, emptyState, field, textInput, textarea, select, pill } from '../ui/components.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { app, isManager } from '../app.js';
import { personName, matches, telHref, pluralize } from '../core/format.js';
import { RELATIONS, sortByName, newPin } from '../core/people.js';
import { guardianAvatar, childAvatar, rememberSort, saveSort } from './common.js';
import { inviteGuardian } from './invite.js';

const FILTERS = [
  { id: 'all', label: '全部', match: () => true },
  { id: 'parents', label: '家长与监护人', match: (g) => !isPickupOnly(g) },
  { id: 'pickup', label: '授权接送人', match: (g) => isPickupOnly(g) },
  { id: 'app', label: '已使用应用', match: (g) => !!g.memberUuid },
  { id: 'noapp', label: '未邀请', match: (g) => !g.memberUuid && !isPickupOnly(g) },
];

const isPickupOnly = (g) => !!g.pickupOnly;

export function render(ctx) {
  const store = app.store;
  let filter = FILTERS.some((f) => f.id === ctx.query.show) ? ctx.query.show : 'all';
  let q = '';
  let sort = rememberSort('families', { id: 'name', dir: 'asc' });

  const body = ctx.live(() => {
    const all = store.all('guardians');
    const active = new Set(store.all('students').filter((s) => s.status !== 'inactive' && s.status !== 'graduated').map((s) => s.id));
    const list = all.filter((g) => FILTERS.find((f) => f.id === filter).match(g) && matches(`${personName(g)} ${g.email || ''} ${g.phone || ''} ${(g.studentIds || []).map((id) => personName(store.get('students', id))).join(' ')}`, q));
    if (!all.length) return emptyState({ icon: 'users', title: '暂无家长记录', text: '可在幼儿档案的“家长”标签页添加家长和监护人，或直接在此添加。', actions: [h('button.btn.primary', { type: 'button', onClick: () => openGuardianForm() }, '添加家长')] });
    const kids = (g) => (g.studentIds || []).map((id) => store.get('students', id)).filter(Boolean);
    return [
      h(
        'div.toolbar',
        chips({ label: '筛选', items: FILTERS.map((f) => ({ id: f.id, label: f.label, count: all.filter(f.match).length })), selected: filter, onSelect: (v) => ((filter = v), body.redraw()) }),
        h('span.grow'),
        searchBox({ value: q, placeholder: '搜索家长姓名、电话或幼儿', onInput: (v) => ((q = v), body.redraw()) }),
      ),
      dataTable({
        columns: [
          { id: 'name', label: '姓名', render: (g) => h('button.person-link.plain-btn', { type: 'button', onClick: () => openGuardianForm({ guardian: g }) }, guardianAvatar(g, { size: 'sm' }), h('span.person-text', h('span.person-name', personName(g)), h('span.person-sub', g.relation || ''))), sort: (g) => personName(g).toLowerCase() },
          { id: 'kids', label: '关联幼儿', render: (g) => h('span.kid-links', kids(g).map((s) => h('a.person-link', { href: `#/children/${s.id}?tab=family` }, childAvatar(s, { size: 'xs' }), h('span', s.preferredName || s.firstName), !active.has(s.id) ? h('span.subtle.small', '（已离园）') : null))), sort: (g) => personName(kids(g)[0]) },
          { id: 'phone', label: '电话', render: (g) => (g.phone ? h('a', { href: telHref(g.phone) }, g.phone) : h('span.subtle', '-')) },
          { id: 'email', label: '邮箱', render: (g) => (g.email ? h('a.truncate', { href: `mailto:${g.email}` }, g.email) : h('span.subtle', '-')), cls: 'truncate-cell' },
          { id: 'roles', label: '权限', render: (g) => h('span.flags', g.canPickup ? h('span.flag', '可接送') : null, g.emergency ? h('span.flag', '紧急联系人') : null, g.billing ? h('span.flag', '接收账单') : null) },
          {
            id: 'app',
            label: '家长端',
            render: (g) => (isPickupOnly(g) ? h('span.subtle', '-') : g.memberUuid ? pill('已加入', 'success') : isManager() ? h('button.btn.sm', { type: 'button', onClick: () => inviteGuardian(g) }, icon('send', 14), '邀请') : pill('未邀请', 'plain')),
            sort: (g) => (g.memberUuid ? 0 : 1),
          },
        ],
        rows: list,
        sort,
        onSort: (s) => ((sort = s), saveSort('families', s), body.redraw()),
        caption: '家长通讯录',
        mobile: (g) => h('button.list-item.plain-btn', { type: 'button', onClick: () => openGuardianForm({ guardian: g }) }, guardianAvatar(g), h('span.grow', h('span.title', personName(g)), h('span.meta', [g.relation, kids(g).map((s) => s.firstName).join('、')].filter(Boolean).join(' · '))), g.memberUuid ? pill('已加入', 'success') : null),
        empty: emptyState({ icon: 'search', title: '未找到匹配的家长', compact: true }),
      }),
      h('p.subtle.small.list-foot', `共 ${list.length} 人`),
    ];
  }, ['guardians', 'students']);

  return h('div.page', pageHeader({ title: '家长通讯录', actions: [h('button.btn.primary', { type: 'button', onClick: () => openGuardianForm() }, icon('user-plus', 16), '添加家长')] }), body);
}

/**
 * Add or edit a family member or approved pickup.
 * opts: { guardian, studentIds, relation, pickupOnly }
 */
export function openGuardianForm({ guardian = null, studentIds = [], relation = '母亲', pickupOnly = false } = {}) {
  const store = app.store;
  const g = structuredClone(guardian || { firstName: '', lastName: '', relation, phone: '', email: '', studentIds, canPickup: true, emergency: !pickupOnly, primary: false, billing: !pickupOnly, pickupOnly });
  const taken = () => [...store.all('guardians'), ...store.all('staff')].map((x) => x.pin);
  if (!g.pin) g.pin = newPin(taken());
  if (!guardian && !g.lastName && studentIds[0] && !pickupOnly) g.lastName = store.get('students', studentIds[0])?.lastName || '';
  const kids = new Set(g.studentIds || []);
  // Which children a family member who uses the app sees is the director's
  // or an admin's call; the school server keeps the list as it is for staff.
  const kidsLocked = !!guardian?.memberUuid && !isManager();
  const inp = (k, opts = {}) => {
    const i = textInput({ value: g[k] || '', ...opts });
    i.addEventListener('input', () => (g[k] = i.value));
    return i;
  };
  const rel = select({ options: RELATIONS, value: RELATIONS.includes(g.relation) ? g.relation : '其他' });
  rel.addEventListener('change', () => (g.relation = rel.value));
  const flag = (k, label, hint) => {
    const c = h('input', { type: 'checkbox', checked: !!g[k], onChange: () => (g[k] = c.checked) });
    return h('label.check', c, h('span', label, hint ? h('span.hint', ` ${hint}`) : null));
  };
  const kidList = h(
    'div.kid-check-list',
    sortByName(store.all('students').filter((s) => s.status !== 'graduated' && s.status !== 'inactive')).map((s) => {
      const c = h('input', { type: 'checkbox', checked: kids.has(s.id), disabled: kidsLocked || null, onChange: () => (c.checked ? kids.add(s.id) : kids.delete(s.id)) });
      return h('label.check', c, childAvatar(s, { size: 'xs' }), h('span', personName(s)));
    }),
  );
  const pinOut = h('strong.pin', g.pin);
  const first = inp('firstName', { required: true });

  openDialog({
    title: guardian ? personName(guardian) : pickupOnly ? '添加授权接送人' : '添加家长',
    size: 'wide',
    body: h(
      'div.stack',
      h('div.form-grid', field('名字', first, { required: true }), field('姓氏', inp('lastName')), field('与幼儿关系', rel), field('电话', inp('phone', { type: 'tel' })), field('邮箱', inp('email', { type: 'email' }), { span2: true, hint: '用于发送家长端邀请链接。' })),
      h('div.field', h('span.field-label', '关联幼儿'), kidList, kidsLocked ? h('span.hint', `${personName(guardian)} 已开通家长端，仅园长或管理员可修改其关联的幼儿。`) : null),
      h('div.check-grid', flag('canPickup', '允许接送'), flag('emergency', '紧急联系人'), !g.pickupOnly ? flag('primary', '主要联系人') : null, !g.pickupOnly ? flag('billing', '接收费用账单') : null),
      h('div.field', h('span.field-label', '签到台 PIN 码'), h('div.row', pinOut, h('button.btn.sm.ghost', { type: 'button', onClick: () => ((g.pin = newPin(taken())), (pinOut.textContent = g.pin)) }, icon('refresh', 14), '重新生成')), h('span.hint', '用于在自助签到台为幼儿签到和签退。')),
      field('备注', (() => {
        const t = textarea({ value: g.notes || '', rows: 2, placeholder: '监护说明、常用语言、方便联系时段等' });
        t.addEventListener('input', () => (g.notes = t.value));
        return t;
      })()),
    ),
    footer: ({ close }) => [
      guardian && !kidsLocked
        ? h(
            'button.btn.ghost.danger-text',
            {
              type: 'button',
              onClick: async () => {
                if (!(await confirmDialog({ title: `移除 ${personName(guardian)}？`, message: '将从所有关联幼儿中移除此人。若其已开通家长端，请同时在“系统设置”中移除其访问权限。', confirmLabel: '确认移除', danger: true }))) return;
                store.remove('guardians', guardian.id);
                toast(`已移除 ${personName(guardian)}`);
                close();
              },
            },
            icon('trash', 16),
            '移除',
          )
        : null,
      guardian && !guardian.memberUuid && !guardian.pickupOnly && isManager() ? h('button.btn', { type: 'button', onClick: () => inviteGuardian(guardian) }, icon('send', 16), '邀请加入应用') : null,
      h('span.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            if (!g.firstName.trim()) {
              first.setAttribute('aria-invalid', 'true');
              first.focus();
              return;
            }
            const saved = store.put('guardians', { ...g, firstName: g.firstName.trim(), lastName: (g.lastName || '').trim(), email: (g.email || '').trim(), phone: (g.phone || '').trim(), studentIds: [...kids] });
            toast(guardian ? '修改已保存' : `已添加 ${personName(saved)}`);
            close();
          },
        },
        guardian ? '保存' : '添加',
      ),
    ],
  });
}

/** Link a family member who is already on file (a sibling's parent) to this child. */
export function linkExisting(child) {
  const store = app.store;
  // Staff cannot add a child to a family member who uses the app (see openGuardianForm).
  const list = sortByName(store.all('guardians').filter((g) => !(g.studentIds || []).includes(child.id) && (!g.memberUuid || isManager())));
  if (!list.length) return toast('通讯录中暂无其他可关联的家长。', { type: 'info' });
  let q = '';
  const results = h('ul.list.link-list');
  const draw = () =>
    results.replaceChildren(
      ...list
        .filter((g) => matches(personName(g), q))
        .slice(0, 40)
        .map((g) =>
          h(
            'li',
            h(
              'button.list-item.plain-btn',
              {
                type: 'button',
                onClick: () => {
                  store.patch('guardians', g.id, { studentIds: [...(g.studentIds || []), child.id] });
                  toast(`已关联 ${personName(g)}`);
                  api.close();
                },
              },
              guardianAvatar(g),
              h('span.grow', h('span.title', personName(g)), h('span.meta', (g.studentIds || []).map((id) => personName(store.get('students', id))).join('、'))),
              icon('link', 16),
            ),
          ),
        ),
    );
  const api = openDialog({ title: '关联已有家长', body: h('div.stack', searchBox({ placeholder: '按姓名搜索', onInput: (v) => ((q = v), draw()) }), results) });
  draw();
}
