/**
 * Team sign-in: let colleagues work in the same firm with their own Puter
 * accounts. Turning it on deploys the firm server in the owner's account
 * (team.js). Owners and admins invite people with single-use links, change
 * roles, and remove members.
 */
import '../styles/settings.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { card, select, textInput, field, spinner, pill, emptyState } from '../ui/components.js';
import { formatDate, toISODate } from '../core/dates.js';
import * as teamModule from '../team.js';

// team.js is already part of the main bundle, so import it directly.
const team = async () => teamModule;

/** Link the signed-in account to one firm user record. */
function whoAmI() {
  const users = app.store.all('users').filter((u) => u.active !== false);
  if (!app.user || !users.length) return null;
  const username = app.user.username;
  const linked = users.find((u) => u.puterUsername?.toLowerCase() === username.toLowerCase());
  const sel = select({ name: 'me', value: linked?.id || '', 'aria-label': '您的律所用户', options: [{ value: '', label: '未关联' }, ...users.map((u) => ({ value: u.id, label: u.name }))] });
  sel.addEventListener('change', () => {
    for (const u of app.store.all('users')) if (u.puterUsername?.toLowerCase() === username.toLowerCase() && u.id !== sel.value) app.store.patch('users', u.id, { puterUsername: '' });
    if (sel.value) app.store.patch('users', sel.value, { puterUsername: username });
    toast(sel.value ? `您已关联为本律所的 ${app.store.get('users', sel.value).name}` : '已取消关联');
  });
  return card({
    title: '您在此律所中的身份',
    body: h('div.stack', h('p.subtle', `选择代表您自己（${username}）的律所用户。新建工时记录、任务与计时器将默认归属该用户。`), field('您的律所用户', sel)),
  });
}

function copyButton(text) {
  return h(
    'button.btn',
    {
      type: 'button',
      onClick: async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast('链接已复制');
        } catch {
          toast('请从上方输入框手动复制链接。', { type: 'info' });
        }
      },
    },
    icon('copy', 15),
    '复制链接',
  );
}

async function enableFlow() {
  const ok = await confirmDialog({
    title: '开启团队协作登录？',
    message:
      '这将在您的本地账户中部署一个小型律所服务器，并将您律所的记录与文档复制到其中。随后您邀请的所有成员均可使用各自账户共同处理同一份数据。数据保存在您的账户中，存储费用由您承担。',
    confirmLabel: '开启团队协作登录',
  });
  if (!ok) return;
  const status = h('p', { role: 'status', 'aria-live': 'polite' }, '正在启动');
  const dlg = openDialog({ title: '正在配置律所服务器', body: h('div.row.nowrap', spinner(20), status) });
  // Setup cannot stop halfway, and edits made meanwhile would not reach the
  // new server, so the dialog stays open until it is done.
  dlg.dialog.querySelector('.dialog-head .icon-btn')?.remove();
  const hold = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  dlg.dialog.addEventListener('cancel', hold, true);
  dlg.dialog.addEventListener('mouseup', hold, true);
  try {
    const t = await team();
    const res = await t.enableTeam({ store: app.store, onProgress: (text) => (status.textContent = text) });
    const ws = { ...(app.workspaces || { joined: [] }), own: res.own, current: 'own' };
    await t.saveWorkspaces(globalThis.puter.kv, ws);
    dlg.close();
    // The page reloads next, so this must be read before, not as a toast.
    if (res.skipped.length) await skippedNotice(res.skipped);
    toast('团队协作登录已开启，正在重新加载。');
    setTimeout(() => location.reload(), 1200);
  } catch (err) {
    dlg.close();
    toast(err?.message || '无法开启团队协作登录。', { type: 'error', duration: 9000 });
  }
}

function skippedNotice(names) {
  return new Promise((resolve) => {
    openDialog({
      title: `有 ${names.length} 个文档未能复制`,
      body: h(
        'div.stack',
        h('p', '以下文件仍保存在本地存储中，但未能复制到共享律所。共享律所不支持超过 8 MB 的单文件；请前往“文档”页面重新上传其他文件。'),
        h(
          'ul.bullets',
          names.map((n) => h('li', n)),
        ),
      ),
      footer: ({ close }) => [h('button.btn.primary', { type: 'button', onClick: () => close() }, '确定')],
      onClose: resolve,
    });
  });
}

export function teamSection() {
  const wrap = h('div.stack');
  if (app.demo) {
    wrap.append(
      card({
        title: '团队协作登录',
        body: emptyState({ compact: true, icon: 'users', title: '示例律所中不可用', text: '请登录以创建您自己的律所并邀请同事协作。', headingLevel: 3 }),
      }),
    );
    return wrap;
  }
  if (!app.team && app.workspaces?.unverified) {
    wrap.append(
      card({
        title: '团队协作登录',
        body: h('div.notice.warning', { role: 'alert' }, icon('warning', 16), h('span', '由于服务未响应，无法检查团队协作状态。请刷新页面重试。')),
      }),
    );
    return wrap;
  }
  if (!app.team) {
    wrap.append(
      card({
        title: '团队协作登录',
        body: h(
          'div.stack',
          h('p', '与同事在同一律所中协作。每人使用各自的账户登录，共同查看与处理同一套案件、工时、账单和文档。'),
          h(
            'ul.bullets',
            h('li', '邀请链接为一次性链接，有效期 7 天。'),
            h('li', '管理员可以邀请和移除成员；普通成员可处理律所业务记录。'),
            h('li', '您的数据保存在您的本地账户中，您可以随时移除任何成员。'),
          ),
          h('div', h('button.btn.primary', { type: 'button', onClick: enableFlow }, icon('users', 16), '开启团队协作登录')),
        ),
      }),
    );
    const me = whoAmI();
    if (me) wrap.append(me);
    return wrap;
  }

  const url = app.team.url;
  const role = app.team.role;
  const canManage = role === 'owner' || role === 'admin';
  if (!canManage) {
    wrap.append(
      card({
        title: '您的成员身份',
        body: h(
          'div.stack',
          h('p', `您是 ${app.team.business || app.settings().firm.name || '此律所'} 的成员。律所所有者或管理员负责管理成员访问权限。`),
          h(
            'div',
            h(
              'button.btn.danger',
              {
                type: 'button',
                onClick: async () => {
                  if (!(await confirmDialog({ title: '离开此律所？', message: '离开后您将失去对此律所记录的访问权限，除非他人再次邀请您。', confirmLabel: '离开律所', danger: true })))
                    return;
                  try {
                    await (await team()).leaveWorkspace(url);
                  } catch (err) {
                    toast(err?.message || '无法离开该律所，请重试。', { type: 'error' });
                  }
                },
              },
              icon('log-out', 16),
              '离开律所',
            ),
          ),
        ),
      }),
    );
    const me = whoAmI();
    if (me) wrap.append(me);
    return wrap;
  }

  // ---- Owner and admins ----
  const membersBody = h('div', h('div.row', spinner(18), h('span.subtle', '正在加载成员')));
  const invitesBody = h('div');
  const linkOut = h('div.invite-link', { hidden: true });

  async function load() {
    const t = await team();
    try {
      const [{ owner, members }, { invites }] = await Promise.all([t.call(url, 'members'), t.call(url, 'invites')]);
      drawMembers(owner, members, t);
      drawInvites(invites, t);
    } catch (err) {
      membersBody.replaceChildren(h('div.notice.danger', icon('alert', 16), h('span', err?.message || '无法加载成员列表。')));
    }
  }

  function firmUserFor(username) {
    return app.store.all('users').find((u) => u.puterUsername?.toLowerCase() === String(username).toLowerCase());
  }

  function linkSelect(username) {
    const users = app.store.all('users').filter((u) => u.active !== false);
    const cur = firmUserFor(username);
    const sel = select({
      name: 'link',
      value: cur?.id || '',
      'aria-label': `${username} 对应的律所用户`,
      options: [{ value: '', label: '未关联' }, ...users.map((u) => ({ value: u.id, label: u.name }))],
    });
    sel.addEventListener('change', () => {
      for (const u of app.store.all('users')) if (u.puterUsername?.toLowerCase() === username.toLowerCase() && u.id !== sel.value) app.store.patch('users', u.id, { puterUsername: '' });
      if (sel.value) app.store.patch('users', sel.value, { puterUsername: username });
      toast(sel.value ? `已将 ${username} 关联至 ${app.store.get('users', sel.value).name}` : `已取消 ${username} 的关联`);
    });
    return sel;
  }

  function drawMembers(owner, members, t) {
    const rows = [owner ? { uuid: owner.uuid, username: owner.username, role: 'owner' } : null, ...members.sort((a, b) => String(a.username).localeCompare(String(b.username)))].filter(Boolean);
    membersBody.replaceChildren(
      h(
        'div.table-scroll',
        { tabindex: '0', role: 'region', 'aria-label': '成员列表' },
        h(
          'table.table-plain.settings-table',
          h('caption.sr-only', '律所成员'),
          h(
            'thead',
            h(
              'tr',
              h('th', { scope: 'col' }, '账户'),
              h('th', { scope: 'col' }, '角色'),
              h('th', { scope: 'col' }, '律所用户'),
              h('th', { scope: 'col' }, '加入时间'),
              h('th', { scope: 'col' }, h('span.sr-only', '操作')),
            ),
          ),
          h(
            'tbody',
            rows.map((m) => {
              const isOwner = m.role === 'owner';
              const isMe = m.username === app.user?.username;
              // Only the owner changes or removes admins, admins included themselves.
              const locked = role !== 'owner' && (m.role === 'admin' || isMe);
              let roleCell;
              if (isOwner) roleCell = pill('所有者', 'accent');
              else {
                const sel = select({
                  name: 'role',
                  value: m.role,
                  disabled: locked || null,
                  'aria-label': `${m.username} 的角色`,
                  options: [
                    { value: 'member', label: '成员' },
                    { value: 'admin', label: '管理员' },
                  ],
                });
                sel.addEventListener('change', async () => {
                  try {
                    await t.call(url, 'setRole', { uuid: m.uuid, role: sel.value });
                    m.role = sel.value;
                    toast(`${m.username} 现已成为${sel.value === 'admin' ? '管理员' : '成员'}`);
                  } catch (err) {
                    toast(err.message, { type: 'error' });
                    sel.value = m.role;
                  }
                });
                roleCell = sel;
              }
              return h(
                'tr',
                h('td', h('span.mono', m.username), isMe ? h('span.subtle', '（我）') : null),
                h('td', roleCell),
                h('td', linkSelect(m.username)),
                h('td', m.joinedAt ? formatDate(toISODate(new Date(m.joinedAt))) : ''),
                h(
                  'td.r',
                  isOwner || locked || isMe
                    ? null
                    : h(
                        'button.btn.sm.ghost.danger-text',
                        {
                          type: 'button',
                          onClick: async () => {
                            if (
                              !(await confirmDialog({
                                title: `移除 ${m.username}？`,
                                message: '移除后对方将立即失去访问权限，但其过往工作记录将保留在律所中。',
                                confirmLabel: '移除',
                                danger: true,
                              }))
                            )
                              return;
                            try {
                              await t.call(url, 'removeMember', { uuid: m.uuid });
                              toast(`已移除 ${m.username}`);
                              load();
                            } catch (err) {
                              toast(err.message, { type: 'error' });
                            }
                          },
                        },
                        '移除',
                      ),
                ),
              );
            }),
          ),
        ),
      ),
    );
  }

  function drawInvites(invites, t) {
    invitesBody.replaceChildren(
      invites.length
        ? h(
            'ul.list.invite-list',
            invites.map((iv) =>
              h(
                'li.invite-item',
                icon('link', 16),
                h(
                  'span.grow',
                  h('strong', iv.label || '邀请'),
                  h('span.subtle', ` · ${iv.role === 'admin' ? '管理员' : '成员'} · 过期时间 ${formatDate(toISODate(new Date(iv.expiresAt)))} · 创建人 ${iv.createdByName || '未知'}`),
                ),
                // Only the owner can call off an invitation to become an admin.
                iv.role === 'admin' && role !== 'owner'
                  ? null
                  : h(
                      'button.btn.sm.ghost',
                      {
                        type: 'button',
                        onClick: async () => {
                          try {
                            await t.call(url, 'revokeInvite', { id: iv.id });
                            toast('已撤销邀请');
                            load();
                          } catch (err) {
                            toast(err.message, { type: 'error' });
                          }
                        },
                      },
                      '撤销',
                    ),
              ),
            ),
          )
        : h('p.subtle', '暂无有效邀请。'),
    );
  }

  const roleSel = select({
    name: 'inviteRole',
    value: 'member',
    // Only the owner can bring in more admins.
    options: [{ value: 'member', label: '成员' }, ...(role === 'owner' ? [{ value: 'admin', label: '管理员' }] : [])],
  });
  const label = textInput({ name: 'inviteLabel', placeholder: '受邀人备注（选填）' });
  const createBtn = h(
    'button.btn.primary',
    {
      type: 'button',
      onClick: async () => {
        createBtn.disabled = true;
        try {
          const t = await team();
          const res = await t.call(url, 'invite', { role: roleSel.value, label: label.value.trim() });
          const link = t.inviteLink(url, res.token);
          const input = h('input.input.mono', { type: 'text', readonly: true, value: link, 'aria-label': '邀请链接' });
          linkOut.replaceChildren(
            h('p.small', h('strong', '请将此链接发送给您的同事。'), '该链接仅限使用一次，7 天后过期，且关闭后不会再次显示。'),
            h('div.row.nowrap', input, copyButton(link)),
          );
          linkOut.hidden = false;
          input.select();
          label.value = '';
          load();
        } catch (err) {
          toast(err?.message || '无法创建邀请链接。', { type: 'error' });
        } finally {
          createBtn.disabled = false;
        }
      },
    },
    icon('user-plus', 16),
    '生成邀请链接',
  );

  wrap.append(
    card({
      title: '成员',
      actions: h('button.btn.sm.ghost', { type: 'button', onClick: load }, icon('refresh', 15), '刷新'),
      body: h('div.stack', h('p.subtle', '将每位成员关联到其律所用户，以便准确归属其工时与任务。'), membersBody),
    }),
    card({
      title: '邀请成员',
      body: h('div.stack', h('div.grid-2', field('角色', roleSel), field('备注', label)), h('div', createBtn), linkOut, h('h3.small-head', '有效邀请'), invitesBody),
    }),
  );
  load();
  return wrap;
}
