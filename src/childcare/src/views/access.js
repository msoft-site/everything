/** Settings > Staff and family access: the school server, who has access, and invitations. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { select, field, card, pill } from '../ui/components.js';
import { confirmDialog, openDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import * as team from '../team.js';
import { personName } from '../core/format.js';
import { sortByName } from '../core/people.js';
import { formatDate, toISODate } from '../core/dates.js';
import { inviteStaff } from './invite.js';

const ROLE_LABEL = { owner: '园长', admin: '管理员', staff: '教职工', parent: '家长' };

export function accessCard() {
  if (app.demo)
    return card({
      title: '教职工与家长访问权限',
      body: h('p.subtle', '使用您自己的账号登录后，教职工和家长可使用各自账号登录：老师可在任意设备上记录照护动态，家长可查看自己孩子的每日情况、与园所沟通并查看账单。演示模式暂不支持此功能。'),
    });

  const t = app.team;
  if (!t) return enableCard();

  const manage = t.role === 'owner' || t.role === 'admin';
  const body = h('div.stack');
  body.append(h('p.subtle', t.role === 'owner' ? '教职工和家长可通过各自账号登录，经由您的园所服务访问本园数据。' : `您当前以${ROLE_LABEL[t.role] || '成员'}身份登录 ${t.school || '本园所'}。`));

  if (!manage) {
    body.append(
      h(
        'div.row',
        h(
          'button.btn',
          {
            type: 'button',
            onClick: async () => {
              if (await confirmDialog({ title: `退出 ${t.school || '本园所'}？`, message: '退出后如需重新加入，需要园长重新发送邀请。', confirmLabel: '确认退出', danger: true })) team.leaveWorkspace(t.url);
            },
          },
          icon('log-out', 16),
          '退出本园所',
        ),
      ),
    );
    return card({ title: '我的访问权限', body });
  }

  const list = h('div.stack', h('p.subtle', '正在加载成员列表...'));
  body.append(h('div.row', h('button.btn.primary', { type: 'button', onClick: inviteStaffDialog }, icon('user-plus', 16), '邀请教职工'), h('a.btn', { href: '#/families?show=noapp' }, icon('users', 16), '邀请家长')), list);

  async function refresh() {
    try {
      const [{ owner, members }, { invites }] = await Promise.all([team.call(t.url, 'members'), team.call(t.url, 'invites')]);
      const store = app.store;
      const profile = (m) => (m.guardianId ? personName(store.get('guardians', m.guardianId)) : m.staffId ? personName(store.get('staff', m.staffId)) : '');
      const staffish = members.filter((m) => m.role !== 'parent');
      const families = members.filter((m) => m.role === 'parent');
      const row = (m) =>
        h(
          'li',
          h(
            'div.list-item',
            icon(m.role === 'parent' ? 'users' : 'id-card', 18),
            h('div.grow', h('div.title', profile(m) || m.username || '未知成员'), h('div.meta', `${m.username || ''} · 加入于 ${formatDate(toISODate(new Date(m.joinedAt)))}`)),
            m.role !== 'parent' && t.role === 'owner'
              ? select({
                  value: m.role,
                  cls: 'sm',
                  'aria-label': `${m.username} 的角色`,
                  options: [
                    { value: 'staff', label: '教职工' },
                    { value: 'admin', label: '管理员' },
                  ],
                  onChange: async (e) => {
                    const sel = e.target;
                    try {
                      await team.call(t.url, 'setRole', { uuid: m.uuid, role: sel.value });
                      m.role = sel.value;
                      toast('角色已更新');
                    } catch (err) {
                      // Show the role they still have.
                      sel.value = m.role;
                      toast(err.message, { type: 'error' });
                    }
                  },
                })
              : pill(ROLE_LABEL[m.role] || m.role, 'plain'),
            h(
              'button.icon-btn.sm',
              {
                type: 'button',
                'aria-label': `移除 ${m.username}`,
                title: '移除访问权限',
                onClick: async () => {
                  if (!(await confirmDialog({ title: `移除 ${profile(m) || m.username}？`, message: '对方将立即失去本园所的访问权限。', confirmLabel: '移除权限', danger: true }))) return;
                  try {
                    await team.call(t.url, 'removeMember', { uuid: m.uuid });
                    toast('已移除访问权限');
                    app.store.sync({ only: ['staff', 'guardians'] });
                    refresh();
                  } catch (err) {
                    toast(err.message, { type: 'error' });
                  }
                },
              },
              icon('user-x', 16),
            ),
          ),
        );
      list.replaceChildren(
        ...[
          h('div', h('div.section-title', '教职工'), h('ul.list.bordered-list', owner ? h('li', h('div.list-item', icon('shield', 18), h('div.grow', h('div.title', owner.username), h('div.meta', '园长')))) : null, staffish.map(row))),
          h('div', h('div.section-title', `家长（${families.length}）`), families.length ? h('ul.list.bordered-list', families.map(row)) : h('p.subtle', '暂未有家长加入，可前往“家长通讯录”页面发送邀请。')),
          invites.length
            ? h(
                'div',
                h('div.section-title', '待接受的邀请'),
                h(
                  'ul.list.bordered-list',
                  invites.map((i) =>
                    h(
                      'li',
                      h(
                        'div.list-item',
                        icon('mail', 18),
                        h('div.grow', h('div.title', i.label || ROLE_LABEL[i.role]), h('div.meta', `${ROLE_LABEL[i.role]} · 有效期至 ${formatDate(toISODate(new Date(i.expiresAt)))}`)),
                        h(
                          'button.btn.sm.ghost',
                          {
                            type: 'button',
                            'aria-label': `撤销对 ${i.label || ROLE_LABEL[i.role]} 的邀请`,
                            onClick: async () => {
                              await team.call(t.url, 'revokeInvite', { id: i.id }).catch((err) => toast(err.message, { type: 'error' }));
                              refresh();
                            },
                          },
                          '撤销',
                        ),
                      ),
                    ),
                  ),
                ),
              )
            : null,
        ].filter(Boolean),
      );
    } catch (err) {
      list.replaceChildren(h('p.notice.danger', icon('alert', 16), h('span', err.message || '无法加载成员列表。')));
    }
  }
  refresh();

  function inviteStaffDialog() {
    const staff = sortByName(app.store.all('staff').filter((m) => m.active !== false && !m.memberUuid));
    if (!staff.length) return toast('请先在“教职工”页面添加成员。', { type: 'info' });
    const who = select({ options: staff.map((m) => ({ value: m.id, label: personName(m) })), value: staff[0].id });
    const role = select({ options: [{ value: 'staff', label: '教职工：班级、幼儿、家长通讯录与家园消息' }, ...(t.role === 'owner' ? [{ value: 'admin', label: '管理员：全部权限（含账单与系统设置）' }] : [])], value: 'staff' });
    openDialog({
      title: '邀请教职工',
      size: 'narrow',
      body: h('div.stack', field('教职工', who), field('权限角色', role)),
      footer: ({ close }) => [h('button.btn', { type: 'button', onClick: () => close() }, '取消'), h('button.btn.primary', { type: 'button', onClick: () => (close(), inviteStaff(app.store.get('staff', who.value), role.value).then(refresh)) }, '生成邀请链接')],
    });
  }

  return card({ title: '教职工与家长访问权限', actions: pill('已开启', 'success'), body });
}

function enableCard() {
  const btn = h('button.btn.primary', { type: 'button' }, icon('key', 16), '开启教职工与家长访问权限');
  btn.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '开启教职工与家长访问权限？',
      message: '系统将在您的本地存储中创建一个轻量服务，用于向您邀请的成员共享本园所数据。您的记录和照片将复制到该服务中并保留在您的账户内，过程可能需要约一分钟。',
      confirmLabel: '确认开启',
    });
    if (!ok) return;
    btn.disabled = true;
    // A blocking dialog: nothing may change while the data is copied.
    const progress = h('p', { role: 'status', 'aria-live': 'polite' }, '正在初始化...');
    const dlg = h('dialog.dialog.narrow', { 'aria-label': '正在开启教职工与家长访问权限' }, h('div.dialog-body', { style: { padding: '24px' } }, h('div.row', icon('loader', 20, 'spin'), h('strong', '正在配置园所共享服务')), h('p.subtle', { style: { margin: '8px 0' } }, '请保持此页面打开，可能需要约一分钟。'), progress));
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    document.body.append(dlg);
    dlg.showModal();
    try {
      await app.store.flush();
      const { own, skipped } = await team.enableTeam({ store: app.store, onProgress: (text) => (progress.textContent = text) });
      const ws = { ...app.workspaces, own, current: 'own' };
      await team.saveWorkspaces(globalThis.puter.kv, ws);
      progress.textContent = skipped.length ? `配置完成。有 ${skipped.length} 个文件因体积过大未复制。正在重新加载...` : '配置完成，正在重新加载...';
      setTimeout(() => {
        location.hash = '#/settings/access';
        location.reload();
      }, skipped.length ? 4000 : 800);
    } catch (err) {
      dlg.close();
      dlg.remove();
      btn.disabled = false;
      toast(err.message || '无法开启访问权限。', { type: 'error', duration: 9000 });
    }
  });
  return card({
    title: '教职工与家长访问权限',
    body: h(
      'div.stack',
      h('p', '让老师和家长使用各自的免费账号登录使用。'),
      h(
        'ul.welcome-points',
        [
          ['id-card', '教职工可在任意手机或平板上办理幼儿签到、记录照护动态并与家长沟通。'],
          ['users', '家长仅能查看自己孩子的动态、您分享的照片、家园消息、园所日历和费用账单。'],
          ['shield', '所有数据均保留在您的本地账户中，您可随时移除任何成员的访问权限。'],
        ].map(([ic, text]) => h('li', icon(ic), h('span', text))),
      ),
      h('div.row', btn),
    ),
  });
}
