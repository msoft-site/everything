/** Settings > Team: let teammates sign in with their own accounts. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { select, field, textInput, emptyState } from '../ui/components.js';
import { confirmDialog, openDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import * as team from '../team.js';
import { formatDate } from '../core/dates.js';

const ROLE_LABEL = { owner: '所有者', admin: '管理员', member: '团队成员' };

export function teamAccessCard() {
  const card = h('section.card', { 'aria-labelledby': 'team-access-title' });
  const head = (extra) => h('div.card-head', h('h2.grow#team-access-title', '团队登录'), extra || null);

  if (app.demo) {
    card.append(head(), h('div.card-body', h('p.muted', '在您自己的账户中，可以邀请团队成员使用各自账户登录，共同管理同一批房产、租约与账簿。演示模式下暂不支持此功能。')));
    return card;
  }

  const t = app.team;
  if (!t) {
    const status = h('p.subtle', { 'aria-live': 'polite' });
    const btn = h('button.btn.primary', { type: 'button' }, icon('users', 16), '开启团队登录');
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: '开启团队登录？',
        message:
          '系统将在您的本地存储中创建一个小型服务器（Puter Worker），用于与受邀成员共享此业务。您的数据将复制到该服务器并保留在您的账户中，此过程可能需要约一分钟。',
        confirmLabel: '开启',
      });
      if (!ok) return;
      btn.disabled = true;
      // A blocking dialog: nothing may change while the data is copied, or
      // the change would be left behind in the old storage.
      const progress = h('p', { role: 'status', 'aria-live': 'polite' }, '正在启动...');
      const dlg = h('dialog.dialog.narrow', { 'aria-label': '正在开启团队登录' }, h('div.dialog-body', { style: { padding: '24px' } }, h('div.row', icon('loader', 20, 'spin'), h('strong', '正在开启团队登录')), h('p.muted', { style: { margin: '8px 0' } }, '请保持此标签页开启，可能需要约一分钟。'), progress));
      dlg.addEventListener('cancel', (e) => e.preventDefault());
      document.body.append(dlg);
      dlg.showModal();
      try {
        await app.store.flush();
        const { own, skipped } = await team.enableTeam({ store: app.store, onProgress: (text) => (progress.textContent = text) });
        const ws = { ...app.workspaces, own, current: 'own' };
        await team.saveWorkspaces(globalThis.puter.kv, ws);
        progress.textContent = skipped.length ? `已完成。有 ${skipped.length} 个文件过大未能复制：${skipped.slice(0, 3).join('、')}${skipped.length > 3 ? '...' : ''}。正在刷新页面...` : '已完成，正在刷新页面...';
        setTimeout(() => {
          location.hash = '#/settings/team';
          location.reload();
        }, skipped.length ? 4000 : 800);
      } catch (err) {
        dlg.close();
        dlg.remove();
        btn.disabled = false;
        status.textContent = '';
        toast(err.message || '无法开启团队登录。', { type: 'error', duration: 9000 });
      }
    });
    card.append(
      head(),
      h(
        'div.card-body.stack',
        h('p', '邀请您的物业经理、租赁专员与财务人员使用各自账户登录。所有人看到的房产、租户与账目均保持一致，更改会在设备间实时同步。'),
        h('ul.welcome-points', [
          ['shield', '您的数据始终保留在您的本地账户中，可随时移除任何成员。'],
          ['users', '管理员可邀请新成员并管理团队；团队成员可执行其他所有日常操作。'],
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
  body.append(h('p.muted', t.role === 'owner' ? '受邀人员可使用各自账户登录并在本业务中协作。' : `您当前以${ROLE_LABEL[t.role] === '管理员' ? '管理员' : '团队成员'}身份登录“${t.business || '当前公司'}”。`));

  if (!manage) {
    body.append(
      h(
        'div.row',
        h(
          'button.btn',
          {
            type: 'button',
            onClick: async () => {
              if (await confirmDialog({ title: `退出 ${t.business || '该公司'}？`, message: '退出后需重新获得邀请才能再次加入。', confirmLabel: '退出', danger: true })) team.leaveWorkspace(t.url);
            },
          },
          icon('log-out', 16),
          '退出该公司',
        ),
      ),
    );
    return card;
  }

  const list = h('div.stack', { style: { gap: '16px' } }, h('p.subtle', '正在加载团队成员...'));
  body.append(
    h('div.row', { style: { flexWrap: 'wrap' } }, h('button.btn.primary', { type: 'button', onClick: () => inviteDialog(refresh) }, icon('user-plus', 16), '邀请成员')),
    list,
  );

  async function refresh() {
    try {
      const [{ owner, members }, { invites }] = await Promise.all([team.call(t.url, 'members'), team.call(t.url, 'invites')]);
      list.replaceChildren(
        ...[
          h(
            'div',
            h('div.section-title', { style: { marginBottom: '6px' } }, '成员列表'),
            h(
              'ul.list.bordered-list',
              owner ? h('li', h('div.list-item', icon('user', 18), h('div.grow', h('div.title', owner.username), h('div.meta', '所有者')))) : null,
              members.map((m) =>
                h(
                  'li',
                  h(
                    'div.list-item',
                    icon('user', 18),
                    h('div.grow', h('div.title', m.username || '未知用户'), h('div.meta', `加入于 ${formatDate(new Date(m.joinedAt).toISOString())}`)),
                    select({
                      value: m.role,
                      cls: 'sm',
                      'aria-label': `${m.username} 的角色`,
                      style: { width: 'auto' },
                      options: [
                        { value: 'member', label: '团队成员' },
                        { value: 'admin', label: '管理员' },
                      ],
                      onChange: async (e) => {
                        try {
                          await team.call(t.url, 'setRole', { uuid: m.uuid, role: e.target.value });
                          toast('角色已更新');
                        } catch (err) {
                          toast(err.message, { type: 'error' });
                        }
                      },
                    }),
                    h(
                      'button.icon-btn.sm',
                      {
                        type: 'button',
                        'aria-label': `移除 ${m.username}`,
                        title: '从公司移除',
                        onClick: async () => {
                          if (!(await confirmDialog({ title: `移除 ${m.username}？`, message: '对方将立即失去该公司的访问权限。', confirmLabel: '移除', danger: true }))) return;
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
                  ),
                ),
              ),
            ),
            !members.length ? h('p.subtle', { style: { marginTop: '8px' } }, '暂无其他成员加入，邀请您的团队成员开始协作吧。') : null,
          ),
          invites.length
            ? h(
                'div',
                h('div.section-title', { style: { marginBottom: '6px' } }, '待接受的邀请'),
                h(
                  'ul.list.bordered-list',
                  invites.map((inv) =>
                    h(
                      'li',
                      h(
                        'div.list-item',
                        icon('link', 18),
                        h('div.grow', h('div.title', inv.label || '邀请链接'), h('div.meta', `${ROLE_LABEL[inv.role]} · ${formatDate(new Date(inv.expiresAt).toISOString())} 过期`)),
                        h(
                          'button.btn.sm.ghost',
                          {
                            type: 'button',
                            onClick: async () => {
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
        ].filter(Boolean),
      );
    } catch (err) {
      list.replaceChildren(h('div.notice.danger', icon('alert'), h('span', err.message)));
    }
  }
  refresh();
  return card;
}

function inviteDialog(onDone) {
  const t = app.team;
  const label = textInput({ placeholder: '例如：陈思雨（租赁专员）' });
  const role = select({ value: 'member', options: [{ value: 'member', label: '团队成员' }, { value: 'admin', label: '管理员（可管理团队）' }] });
  const out = h('div');
  openDialog({
    title: '邀请团队成员',
    body: h(
      'div.stack',
      h('p.muted', '创建一个邀请链接并发送给对方。该链接仅限使用一次，有效期 7 天。对方使用自己的账户登录后即可加入。'),
      h('div.form-grid', field('受邀人备注', label, { hint: '仅您自己可见' }), field('分配角色', role)),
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
                h('div.notice.accent', icon('link'), h('span', '复制此链接并通过短信或邮件发送给对方。')),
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
    if (!quiet) toast('请手动选中链接并复制。', { type: 'error' });
  }
}

export { emptyState };
