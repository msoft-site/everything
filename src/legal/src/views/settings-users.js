/**
 * Firm users: the lawyers and staff whose time, tasks, and matters the app
 * tracks. A firm user can be linked to a Local username so the app knows
 * who is signed in.
 */
import '../styles/settings.css';
import { h, uniqueId } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, meId } from '../app.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { field, textInput, select, moneyInput, checkbox, avatar, pill, card } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { USER_ROLES } from '../core/settings.js';
import { PALETTE, colorFor } from '../core/format.js';
import { formatMoney } from '../core/money.js';

export const roleLabel = (id) => USER_ROLES.find((r) => r.id === id)?.label || '员工';

/** How many records point at a firm user (so deleting them would orphan data). */
export function userReferences(store, id) {
  let n = 0;
  for (const m of store.all('matters')) if (m.responsibleId === id || m.originatingId === id || m.staffId === id) n++;
  for (const a of store.all('activities')) if (a.userId === id) n++;
  for (const t of store.all('tasks')) if (t.assigneeId === id || t.completedBy === id) n++;
  for (const e of store.all('events')) if ((e.attendeeIds || []).includes(id)) n++;
  for (const b of store.all('bills')) if ((b.lines || []).some((l) => l.userId === id)) n++;
  for (const x of store.all('notes')) if (x.authorId === id) n++;
  for (const x of store.all('communications')) if (x.fromUserId === id || x.toUserId === id) n++;
  for (const x of store.all('documents')) if (x.authorId === id) n++;
  // Who recorded money in or out is part of the trust and payment audit trail.
  for (const x of store.all('payments')) if (x.recordedBy === id) n++;
  for (const x of store.all('transactions')) if (x.recordedBy === id) n++;
  return n;
}

function colorPicker(value) {
  const name = uniqueId('color');
  return h(
    'div.swatches',
    { role: 'radiogroup', 'aria-label': '日程颜色' },
    PALETTE.map((c, i) =>
      h('label.swatch', { title: `颜色 ${i + 1}` }, h('input', { type: 'radio', name, value: c, checked: c === value }), h('span', { style: { background: c } }), h('span.sr-only', `颜色 ${i + 1}`)),
    ),
  );
}

export function openUserDialog(user = null) {
  const color = colorPicker(user?.color || PALETTE[app.store.all('users').length % PALETTE.length]);
  return formDialog({
    title: user ? '编辑律所用户' : '添加律所用户',
    body: h(
      'div.stack',
      h(
        'div.grid-2',
        field('姓名', textInput({ name: 'name', value: user?.name || '', autofocus: true }), { required: true }),
        field('电子邮箱', textInput({ name: 'email', type: 'email', value: user?.email || '' })),
      ),
      h(
        'div.grid-2',
        field('角色', select({ name: 'role', value: user?.role || 'lawyer', options: USER_ROLES.map((r) => ({ value: r.id, label: r.label })) })),
        field('小时费率', moneyInput({ name: 'rate', cents: user?.rateCents || 0 }), { hint: '用于新建工时记录，除非案件单独设置了费率。' }),
        field('月度可计费目标（小时）', textInput({ name: 'targetHours', type: 'number', min: '0', step: '1', value: String(user?.targetHours ?? ''), cls: 'num' })),
        field('本地用户名', textInput({ name: 'puterUsername', value: user?.puterUsername || '', placeholder: '选填', autocapitalize: 'off', spellcheck: 'false' }), {
          hint: '将此人员关联到其登录账户。',
        }),
      ),
      h('fieldset.field', h('legend', '颜色'), color),
      checkbox({ name: 'active', label: '在职（可分配案件与任务）', checked: user ? user.active !== false : true }),
    ),
    submitLabel: user ? '保存更改' : '添加用户',
    onSubmit: (fd, form) => {
      const username = String(fd.get('puterUsername') || '')
        .trim()
        .replace(/^@/, '');
      const clash = username && app.store.all('users').find((u) => u.id !== user?.id && u.puterUsername?.toLowerCase() === username.toLowerCase());
      if (clash) {
        const el = form.querySelector('[name=puterUsername]');
        el.setAttribute('aria-invalid', 'true');
        el.focus();
        toast(`${clash.name} 已关联到用户名 ${username}。`, { type: 'error' });
        return false;
      }
      const rate = form.querySelector('[name=rate]').cents;
      const target = Number(fd.get('targetHours')) || 0;
      const negative = rate < 0 ? 'rate' : target < 0 ? 'targetHours' : null;
      if (negative) {
        const el = form.querySelector(`[name=${negative}]`);
        el.setAttribute('aria-invalid', 'true');
        el.focus();
        toast(negative === 'rate' ? '小时费率不能为负数。' : '月度目标不能为负数。', { type: 'error' });
        return false;
      }
      const rec = app.store.put('users', {
        ...(user || {}),
        name: String(fd.get('name')).trim(),
        email: String(fd.get('email') || '').trim(),
        role: fd.get('role'),
        rateCents: rate,
        targetHours: target,
        puterUsername: username,
        color: fd.get(color.querySelector('input').name) || user?.color || colorFor(String(fd.get('name'))),
        active: !!fd.get('active'),
      });
      toast(user ? '用户已更新' : `已添加 ${rec.name}`);
      return rec;
    },
  });
}

async function deleteUser(u) {
  const refs = userReferences(app.store, u.id);
  if (refs) {
    toast(`${u.name} 正被 ${refs} 条记录引用，无法删除。请改为将其停用，以保留历史记录。`, { type: 'info', duration: 7000 });
    return;
  }
  const ok = await confirmDialog({
    title: `删除 ${u.name}？`,
    message: '该律所用户没有任何工时、案件或任务关联，因此可以彻底删除。',
    confirmLabel: '删除用户',
    danger: true,
  });
  if (!ok) return;
  app.store.remove('users', u.id);
  toast(`已删除 ${u.name}`, { action: { label: '撤销', run: () => app.store.restore('users', u) } });
}

export function usersSection(ctx) {
  const body = h('div');
  function draw() {
    const me = meId();
    const users = [...app.store.all('users')].sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name));
    body.replaceChildren(
      users.length
        ? h(
            'div.table-scroll',
            { tabindex: '0', role: 'region', 'aria-label': '律所用户' },
            h(
              'table.table-plain.settings-table',
              h('caption.sr-only', '律所用户'),
              h(
                'thead',
                h(
                  'tr',
                  h('th', { scope: 'col' }, '姓名'),
                  h('th', { scope: 'col' }, '角色'),
                  h('th.r', { scope: 'col' }, '费率'),
                  h('th.r', { scope: 'col' }, '目标'),
                  h('th', { scope: 'col' }, '关联账户'),
                  h('th', { scope: 'col' }, '状态'),
                  h('th', { scope: 'col' }, h('span.sr-only', '操作')),
                ),
              ),
              h(
                'tbody',
                users.map((u) =>
                  h(
                    `tr${u.active === false ? '.muted-row' : ''}`,
                    h(
                      'td',
                      h(
                        'span.user-chip',
                        avatar(u.name, { color: u.color || colorFor(u.id), size: 'sm' }),
                        h(
                          'span',
                          h('button.link-btn.user-name', { type: 'button', onClick: () => openUserDialog(u) }, u.name),
                          u.id === me ? h('span.subtle', '（我）') : null,
                          u.email ? h('span.block.subtle.small', u.email) : null,
                        ),
                      ),
                    ),
                    h('td', roleLabel(u.role)),
                    h('td.r.num', u.rateCents ? `${formatMoney(u.rateCents)}/时` : h('span.subtle', '默认')),
                    h('td.r.num', u.targetHours ? `${u.targetHours} 小时` : h('span.subtle', '无')),
                    h('td', u.puterUsername ? h('span.mono', u.puterUsername) : h('span.subtle', '未关联')),
                    h('td', u.active === false ? pill('已停用', 'neutral') : pill('在职', 'success')),
                    h(
                      'td.r',
                      h(
                        'button.icon-btn.sm',
                        {
                          type: 'button',
                          'aria-label': `${u.name} 的操作`,
                          onClick: (e) =>
                            openMenu(e.currentTarget, [
                              { label: '编辑', icon: 'pencil', run: () => openUserDialog(u) },
                              u.active === false
                                ? { label: '重新启用', icon: 'user-check', run: () => app.store.patch('users', u.id, { active: true }) }
                                : { label: '停用', icon: 'archive', run: () => app.store.patch('users', u.id, { active: false }) },
                              { separator: true },
                              { label: '删除', icon: 'trash', danger: true, run: () => deleteUser(u) },
                            ]),
                        },
                        icon('more', 16),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          )
        : h('p.subtle', '暂无律所用户。请添加需要追踪工时的律师与工作人员。'),
    );
  }
  draw();
  ctx.watch(['users', 'matters', 'activities'], draw);
  return card({
    title: '律所用户',
    actions: h('button.btn.primary.sm', { type: 'button', onClick: () => openUserDialog() }, icon('user-plus', 15), '添加用户'),
    body: h('div.stack', h('p.subtle', '负责记录工时、经办案件和接收任务的人员。已停用的用户将保留其历史记录，但不再显示在新任务的分配列表中。'), body),
  });
}
