/** Settings > Team: let teammates sign in with their own accounts. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, reloadApp } from '../app.js';
import { select, field, textInput, emptyState } from '../ui/components.js';
import { confirmDialog, openDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import * as team from '../team.js';
import { formatDate, toISODate } from '../core/dates.js';

const ROLE_LABEL = { owner: '所有者', admin: '管理员', member: '成员', driver: '驾驶员' };
const ROLE_OPTIONS = [
  { value: 'driver', label: '驾驶员' },
  { value: 'member', label: '成员' },
  { value: 'admin', label: '管理员' },
];
const A = (r) => (r === 'admin' ? '管理员' : r === 'driver' ? '驾驶员' : '成员');

export function teamAccessCard() {
  const card = h('section.card', { 'aria-labelledby': 'team-access-title' });
  const head = (extra) => h('div.card-head', h('h2.grow#team-access-title', '团队协作'), extra || null);

  if (app.demo) {
    card.append(head(), h('div.card-body', h('p.muted', '在您自己的账户中，您可以邀请驾驶员、技师和管理员使用各自的账号登录并共同管理同一车队。演示模式不支持此功能。')));
    return card;
  }

  const t = app.team;
  if (!t) {
    const status = h('p.subtle', { 'aria-live': 'polite' });
    const btn = h('button.btn.primary', { type: 'button' }, icon('users', 16), '开启团队协作');
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: '开启团队协作？',
        message:
          '系统将在您的本地账户中创建一个小型团队服务器，用于与您邀请的成员共享此车队。您的车队数据将复制到该服务器并保留在您的账户中，此过程可能需要约一分钟。',
        confirmLabel: '开启',
      });
      if (!ok) return;
      btn.disabled = true;
      // A blocking dialog: nothing may change while the data is copied, or
      // the change would be left behind in the old storage.
      const progress = h('p', { role: 'status', 'aria-live': 'polite' }, '正在启动...');
      const dlg = h('dialog.dialog.narrow', { 'aria-label': '正在开启团队协作' }, h('div.dialog-body', { style: { padding: '24px' } }, h('div.row', icon('loader', 20, 'spin'), h('strong', '正在开启团队协作')), h('p.muted', { style: { margin: '8px 0' } }, '请保持此标签页打开，可能需要约一分钟。'), progress));
      dlg.addEventListener('cancel', (e) => e.preventDefault());
      document.body.append(dlg);
      dlg.showModal();
      try {
        await app.store.flush();
        const { own, skipped } = await team.enableTeam({ store: app.store, onProgress: (text) => (progress.textContent = text) });
        const ws = { ...app.workspaces, own, current: 'own' };
        await team.saveWorkspaces(globalThis.puter.kv, ws);
        app.workspaces = ws; // this device made the switch; it reloads below
        progress.textContent = skipped.length ? `完成。有 ${skipped.length} 个文件未复制：${skipped.slice(0, 3).join('、')}${skipped.length > 3 ? '...' : ''}。正在刷新...` : '完成，正在刷新...';
        setTimeout(() => {
          location.hash = '#/settings/team';
          reloadApp();
        }, skipped.length ? 4000 : 800);
      } catch (err) {
        dlg.close();
        dlg.remove();
        btn.disabled = false;
        status.textContent = '';
        toast(err.message || '无法开启团队协作。', { type: 'error', duration: 9000 });
      }
    });
    card.append(
      head(),
      h(
        'div.card-body.stack',
        h('p', '邀请驾驶员、技师和管理员使用各自的账号登录。团队成员共同维护车辆、点检和维保记录，所有更改会在各设备间实时同步。'),
        h('ul.welcome-points', [
          ['shield', '数据始终保存在您的本地账户中，您可随时移除任何成员。'],
          ['users', '管理员可管理团队与系统设置；普通成员可操作其余全部业务记录。'],
          ['clipboard-check', '驾驶员可查看车队，并提交点检、加油、里程读数和故障上报。'],
        ].map(([ic, text]) => h('li', icon(ic), h('span', text)))),
        h('div.row', btn),
        status,
      ),
    );
    return card;
  }

  const manage = t.role === 'owner' || t.role === 'admin';
  const body = h('div.card-body.stack');
  card.append(head(h('span.pill.success', '已开启')), body);
  body.append(h('p.muted', t.role === 'owner' ? '您邀请的成员可使用各自账号登录并在此车队中协作。' : `您当前以${A(t.role)}身份登录“${t.business || '此车队'}”。`));

  // Everyone but the owner can leave.
  const leaveBtn = () => {
    const btn = h(
      'button.btn',
      {
        type: 'button',
        onClick: async () => {
          if (!(await confirmDialog({ title: `退出“${t.business || '此车队'}”？`, message: '退出后需要新的邀请链接才能重新加入。', confirmLabel: '退出', danger: true }))) return;
          btn.disabled = true;
          team.leaveWorkspace(t.url).catch((err) => {
            btn.disabled = false;
            toast(`无法退出此车队。${err?.message || '请重试。'}`, { type: 'error' });
          });
        },
      },
      icon('log-out', 16),
      '退出此车队',
    );
    return btn;
  };

  if (!manage) {
    body.append(h('div.row', leaveBtn()));
    return card;
  }

  const list = h('div.stack', { style: { gap: '16px' } }, h('p.subtle', '正在加载团队成员...'));
  body.append(
    h('div.row', { style: { flexWrap: 'wrap' } }, h('button.btn.primary', { type: 'button', onClick: () => inviteDialog(refresh) }, icon('user-plus', 16), '邀请成员'), t.role !== 'owner' ? leaveBtn() : null),
    list,
  );

  async function refresh() {
    try {
      const [{ owner, members }, { invites }] = await Promise.all([team.call(t.url, 'members'), team.call(t.url, 'invites')]);
      list.replaceChildren(
        h(
          'div',
          h('div.section-title', { style: { marginBottom: '6px' } }, '团队成员'),
          h(
            'ul.list.bordered-list',
            owner ? h('li', h('div.list-item', icon('user', 18), h('div.grow', h('div.title', owner.username), h('div.meta', '所有者')))) : null,
            members.map((m) =>
              h(
                'li',
                h(
                  'div.list-item',
                  icon('user', 18),
                  h('div.grow', h('div.title', m.username || '未知用户', m.uuid === app.user?.uuid ? '（当前账号）' : ''), h('div.meta', `加入于 ${formatDate(toISODate(new Date(m.joinedAt)))}`)),
                  // Your own role and access are not changed from here (that
                  // would lock you out mid-click); use "Leave this fleet".
                  m.uuid === app.user?.uuid
                    ? h('span.subtle', ROLE_LABEL[m.role] || '')
                    : [
                        select({
                          value: m.role,
                          cls: 'sm',
                          'aria-label': `${m.username} 的角色`,
                          style: { width: 'auto' },
                          options: ROLE_OPTIONS,
                          onChange: async (e) => {
                            const sel = e.target;
                            sel.disabled = true;
                            try {
                              await team.call(t.url, 'setRole', { uuid: m.uuid, role: sel.value });
                              m.role = sel.value;
                              toast('角色已更新');
                            } catch (err) {
                              // Show the role they really have.
                              sel.value = m.role;
                              toast(err.message, { type: 'error' });
                            } finally {
                              sel.disabled = false;
                            }
                          },
                        }),
                        h(
                          'button.icon-btn.sm',
                          {
                            type: 'button',
                            'aria-label': `移除 ${m.username}`,
                            title: '从车队中移除',
                            onClick: async () => {
                              if (!(await confirmDialog({ title: `移除 ${m.username}？`, message: '移除后该成员将立即失去此车队的访问权限。', confirmLabel: '移除', danger: true }))) return;
                              try {
                                await team.call(t.url, 'removeMember', { uuid: m.uuid });
                                toast(`已移除 ${m.username}`);
                                refresh();
                              } catch (err) {
                                toast(err.message, { type: 'error' });
                              }
                            },
                          },
                          icon('x', 16),
                        ),
                      ],
                ),
              ),
            ),
          ),
          !members.length ? h('p.subtle', { style: { marginTop: '8px' } }, '暂未有其他成员加入，请邀请您的驾驶员和技师开始协作。') : null,
        ),
        invites.length
          ? h(
              'div',
              h('div.section-title', { style: { marginBottom: '6px' } }, '有效邀请'),
              h(
                'ul.list.bordered-list',
                invites.map((inv) =>
                  h(
                    'li',
                    h(
                      'div.list-item',
                      icon('link', 18),
                      h('div.grow', h('div.title', inv.label || '邀请链接'), h('div.meta', `${ROLE_LABEL[inv.role]} · 有效期至 ${formatDate(toISODate(new Date(inv.expiresAt)))}`)),
                      h(
                        'button.btn.sm.ghost',
                        {
                          type: 'button',
                          'aria-label': `撤销${inv.label ? `发给 ${inv.label} 的邀请` : '此邀请'}`,
                          onClick: async () => {
                            if (!(await confirmDialog({ title: '撤销此邀请？', message: `${inv.label ? `发给 ${inv.label} 的` : '此'}邀请链接将立即失效，您可随时重新生成。`, confirmLabel: '撤销', danger: true }))) return;
                            try {
                              await team.call(t.url, 'revokeInvite', { id: inv.id });
                              toast('邀请已撤销');
                              refresh();
                            } catch (err) {
                              toast(err.message, { type: 'error' });
                            }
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
      );
    } catch (err) {
      const retry = () => {
        list.replaceChildren(h('p.subtle', '正在加载团队成员...'));
        refresh();
      };
      list.replaceChildren(h('div.notice.danger', { role: 'alert' }, icon('alert'), h('span.grow', err.message), h('button.btn.sm', { type: 'button', onClick: retry }, '重试')));
    }
  }
  refresh();
  return card;
}

function inviteDialog(onDone) {
  const t = app.team;
  const label = textInput({ placeholder: '例如：张三，夜班驾驶员' });
  const role = select({ value: 'driver', options: [{ value: 'driver', label: '驾驶员（提交点检、加油、故障）' }, { value: 'member', label: '成员（管理全部业务记录）' }, { value: 'admin', label: '管理员（含团队与系统设置）' }] });
  const out = h('div');
  openDialog({
    title: '邀请成员',
    body: h(
      'div.stack',
      h('p.muted', '生成邀请链接并发送给受邀人。链接单次有效，有效期 7 天，受邀人可使用自己的账号登录加入。'),
      h('div.form-grid', field('受邀人备注', label, { hint: '仅车队所有者和管理员可见' }), field('角色', role)),
      out,
    ),
    footer: ({ close }) => {
      const create = h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: async () => {
            create.disabled = true;
            try {
              const res = await team.call(t.url, 'invite', { role: role.value, label: label.value.trim() });
              const link = team.inviteLink(t.url, res.token);
              const input = textInput({ value: link, readonly: true, 'aria-label': '邀请链接' });
              out.replaceChildren(
                h('div.notice.accent', icon('link'), h('span', '复制此链接并通过微信、短信或邮件发送给对方。')),
                h('div.row', { style: { marginTop: '10px' } }, h('div.grow', input), h('button.btn', { type: 'button', onClick: () => copy(link) }, icon('copy', 16), '复制')),
              );
              copy(link, true);
              create.textContent = '再生成一个';
              onDone?.();
            } catch (err) {
              toast(err.message, { type: 'error' });
            } finally {
              create.disabled = false;
            }
          },
        },
        icon('link', 16),
        '生成邀请链接',
      );
      return [h('button.btn', { type: 'button', onClick: () => close() }, '完成'), create];
    },
  });
}

async function copy(text, quiet = false) {
  try {
    await navigator.clipboard.writeText(text);
    toast(quiet ? '邀请链接已生成并复制' : '已复制');
  } catch {
    if (!quiet) toast('请选中链接后手动复制。', { type: 'error' });
  }
}

export { emptyState };
