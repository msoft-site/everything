/** Admin sections: Team (agents, invitations, team access) and Groups. */
import { avatar, selectField, spinner, emptyState } from '../ui/components.js';
import { openMenu, openPicker } from '../ui/popover.js';
import { openDialog, confirmDialog, promptDialog } from '../ui/dialog.js';
import { toast, toastError } from '../ui/toast.js';
import { relTime, fullDate, plural } from '../ui/format.js';
import { go } from '../ui/router.js';
import { ROLE_LABEL } from '../shared/model.js';
import { randomId } from '../shared/ids.js';
import { app } from '../app.js';
import { sdk } from '../client/puter.js';
import { LOCAL, request } from '../client/api.js';
import { deployServer, findOwnServer, fetchBundle, updateServer } from '../client/deploy.js';
import { saveServer, rememberDesk, forgetDesk } from '../client/userdoc.js';
import { goOnline, STEPS, friendlyError } from './admin-online.js';
import { h, clear, uid, icon, sectionHead, panel, copyField, copyText, callout } from './admin-common.js';

/** The app's address without query or fragment (Puter may add session parameters to the query). */
export const appBase = () => `${location.origin}${location.pathname}`;
const inviteLink = (code) => `${appBase()}#/join/${app.server}/${app.api.desk}/${code}`;

function groupNames(ids) {
  const groups = app.replica.cfg.groups || [];
  return (ids || []).map((id) => groups.find((g) => g.id === id)?.name).filter(Boolean);
}

async function updateMember(uuid, body) {
  const res = await app.api.post(`/members/${uuid}`, body);
  app.replica.setMembers({ ...app.replica.members, [uuid]: res.member });
  return res.member;
}

/* ---------------------------------------------------------------- Team */

export function renderTeam(container) {
  const local = app.server === LOCAL;
  const isOwner = app.me?.role === 'owner';
  const accessEl = h('div');
  const membersEl = h('div');
  const invitesEl = h('div');
  const suggestEl = h('div');
  const inviteBtn = h('button.btn.btn-primary', { type: 'button', disabled: local, onclick: () => inviteDialog() }, icon('user-plus', { size: 15 }), '邀请客服');
  container.append(sectionHead('团队', '负责处理客户请求的客服成员及其各自权限。', inviteBtn), accessEl, membersEl, invitesEl, suggestEl);

  let invites = [];

  function paintAccess() {
    clear(accessEl);
    if (local) accessEl.append(onlinePanel());
    else if (isOwner) serverHealth(accessEl);
  }

  /* Members */
  function paintMembers() {
    clear(membersEl);
    const members = Object.values(app.replica.members).sort((a, b) => (b.role === 'owner') - (a.role === 'owner') || a.name.localeCompare(b.name));
    const table = h('table.table.members-table', { 'aria-label': '客服成员' },
      h('thead', h('tr', h('th', '姓名'), h('th.col-role', '角色'), h('th.col-groups', '客服组'), h('th.col-status', '状态'), h('th.col-actions', h('span.sr-only', '操作')))),
      h('tbody', members.map(memberRow)));
    const activeCount = members.filter((m) => m.active).length;
    membersEl.append(panel('客服成员', `${plural(activeCount, '位在职客服')}${members.length > activeCount ? `，${members.length - activeCount} 位已停用` : ''}。`, h('div.table-wrap', table)));
  }

  function memberRow(m) {
    const self = m.uuid === app.me?.uuid;
    const locked = m.role === 'owner' || self;
    const roleId = uid('role');
    const role = locked
      ? h('span.role-badge', { class: m.role }, ROLE_LABEL[m.role] || m.role)
      : selectField({
          id: roleId, value: m.role, label: `${m.name} 的角色`, search: false,
          options: [{ value: 'admin', label: '管理员', desc: '全部权限，包括系统管理' }, { value: 'agent', label: '客服', desc: '处理工单、客户与帮助文章' }],
          onChange: async (v, _o, prev) => {
            try {
              await updateMember(m.uuid, { role: v });
              toast(`${m.name} 现已设为${v === 'admin' ? '管理员' : '客服'}。`, { kind: 'success' });
            } catch (e) {
              toastError(e);
              role.setValue(prev);
            }
          },
        });
    const names = groupNames(m.groups);
    const groupsBtn = h('button.chip-btn', {
      type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': `${m.name} 所属客服组：${names.join('、') || '无'}`,
      onclick: () => openPicker(groupsBtn, {
        options: (app.replica.cfg.groups || []).map((g) => ({ value: g.id, label: g.name })),
        value: m.groups || [], multi: true, label: `${m.name} 的客服组`, search: (app.replica.cfg.groups || []).length > 7,
        emptyText: '暂无客服组',
        onPick: async (v) => {
          try {
            await updateMember(m.uuid, { groups: v });
          } catch (e) {
            toastError(e);
          }
        },
      }),
    }, names.length ? names.map((n) => h('span.chip.static', n)) : h('span.subtle', '无客服组'), icon('chevron-down', { size: 13 }));
    const more = locked ? null : h('button.icon-btn', {
      type: 'button', 'aria-label': `${m.name} 的更多操作`, 'aria-haspopup': 'menu', 'aria-expanded': 'false',
      onclick: () => openMenu(more, [
        m.active
          ? { label: '停用账户', icon: 'ban', desc: '保留历史记录，但无法再登录此服务台', run: () => setActive(m, false) }
          : { label: '重新启用', icon: 'circle-check', run: () => setActive(m, true) },
        { separator: true },
        { label: '移出团队', icon: 'trash', danger: true, run: () => remove(m) },
      ], { align: 'end', label: `${m.name} 的操作` }),
    }, icon('ellipsis', { size: 18 }));
    return h(`tr${m.active ? '' : '.inactive'}`,
      h('td', h('div.member-cell', avatar(m.name, { agent: true, username: self ? '' : null }), h('div.member-names', h('span.member-name', m.name, self ? h('span.subtle', '（您）') : null), h('span.member-user', m.username ? `@${m.username}` : '')))),
      h('td.col-role', role),
      h('td.col-groups', groupsBtn),
      h('td.col-status', m.active ? h('span.state.on', '已启用') : h('span.state', '已停用'), h('span.member-joined', { title: fullDate(m.joinedAt) }, `加入于 ${relTime(m.joinedAt)}`)),
      h('td.col-actions', more));
  }

  async function setActive(m, active) {
    try {
      await updateMember(m.uuid, { active });
      toast(active ? `${m.name} 已重新启用，可以继续处理工单。` : `${m.name} 已停用。`, { kind: 'success' });
    } catch (e) {
      toastError(e);
    }
  }

  async function remove(m) {
    const assigned = app.replica.ticketsFor((t) => t.assignee === m.uuid && ['new', 'open', 'pending', 'hold'].includes(t.status)).length;
    const ok = await confirmDialog({
      title: `确定移出 ${m.name} 吗？`,
      message: `${m.name} 将失去此服务台的访问权限。${assigned ? `分配给其名下的 ${plural(assigned, '个未解决工单')}将保持原样，直至重新指派。` : ''}您之后仍可再次邀请。`,
      confirmLabel: '移出',
      danger: true,
    });
    if (!ok) return;
    try {
      await app.api.del(`/members/${m.uuid}`);
      const { [m.uuid]: _gone, ...rest } = app.replica.members;
      app.replica.setMembers(rest);
      toast(`已移出 ${m.name}。`, { kind: 'success' });
    } catch (e) {
      toastError(e);
    }
  }

  /* Invitations */
  async function loadInvites() {
    if (local) return;
    try {
      const res = await app.api.get('/invites');
      invites = (res.invites || []).sort((a, b) => b.at - a.at);
    } catch {
      invites = [];
    }
    paintInvites();
  }

  function paintInvites() {
    clear(invitesEl);
    if (local) return;
    const body = invites.length
      ? h('ul.invite-list', invites.map((inv) => h('li.invite',
          h('span.invite-icon', icon('mail', { size: 16 })),
          h('div.grow', h('div', h('strong', inv.note || '邀请链接'), h('span.muted', ` · ${ROLE_LABEL[inv.role] || inv.role}`)), h('div.invite-meta', `由 ${inv.byName || app.memberName(inv.by)} 创建于 ${relTime(inv.at)} · ${relTime(inv.expiresAt)}过期`)),
          h('button.btn.btn-sm', { type: 'button', onclick: () => copyText(inviteLink(inv.code), '邀请链接') }, icon('copy', { size: 13 }), '复制链接'),
          h('button.btn.btn-sm.btn-ghost', { type: 'button', 'aria-label': `撤销邀请 ${inv.note || ''}`, onclick: () => revoke(inv) }, '撤销'))))
      : h('p.muted', '暂无待接受的邀请。每个邀请链接仅限使用一次，7 天后自动失效。');
    invitesEl.append(panel('待接受邀请', null, body));
  }

  async function revoke(inv) {
    try {
      await app.api.del(`/invites/${inv.code}`);
      invites = invites.filter((x) => x.code !== inv.code);
      paintInvites();
      toast('邀请已撤销。');
    } catch (e) {
      toastError(e);
    }
  }

  function inviteDialog(prefill = '') {
    const noteId = uid('note');
    let role = 'agent';
    const note = h(`input#${noteId}.input`, { value: prefill, maxlength: 120, placeholder: '例如：林洁，账单团队' });
    const roles = h('div.role-choice', { role: 'radiogroup', 'aria-label': '角色' },
      [['agent', '客服', '处理工单、客户与帮助文章'], ['admin', '管理员', '拥有客服全部权限及系统管理权限']].map(([v, label, desc]) =>
        h('label.role-option', h('input', { type: 'radio', name: 'invite-role', value: v, checked: v === role, onchange: () => { role = v; } }), h('span', h('strong', label), h('span.muted', desc)))));
    const result = h('div');
    let created = null;
    const dlg = openDialog({
      title: '邀请客服',
      description: '生成一个一次性邀请链接并发送给您的同事，对方登录后即可立即加入。',
      body: h('div.stack', h('div.field', h('label.field-label', { for: noteId }, '受邀人备注', h('span.subtle', '（可选）')), note), h('div.field', h('span.field-label', '角色'), roles), result),
      actions: [
        { label: '关闭' },
        {
          label: '生成链接', primary: true,
          run: async () => {
            if (created) {
              await copyText(inviteLink(created.code), '邀请链接');
              return true;
            }
            try {
              const res = await app.api.post('/invites', { role, note: note.value.trim() });
              created = res.invite;
              invites.unshift(created);
              paintInvites();
              clear(result);
              result.append(callout('success', 'circle-check', h('strong', '链接已生成。'), '请发送给您的同事，此链接仅限使用一次，7 天后失效。'), copyField(inviteLink(created.code), { label: '邀请链接' }));
              const btn = dlg.el.querySelector('.dialog-foot .btn-primary');
              if (btn) btn.textContent = '复制链接';
              result.querySelector('input')?.select();
              return false;
            } catch (e) {
              toastError(e);
              return false;
            }
          },
        },
      ],
    });
  }

  /* Puter team suggestions */
  async function loadSuggestions() {
    clear(suggestEl);
    if (local) return;
    const p = sdk();
    if (!p?.teams?.list) return;
    let team = null;
    try {
      [team] = await p.teams.list();
    } catch {
      return;
    }
    if (!team || !team.directoryEnabled) return;
    let people = [];
    try {
      people = await p.teams.listDirectory(team.uid);
    } catch {
      return;
    }
    const known = new Set(Object.keys(app.replica.members));
    const candidates = (people || []).filter((x) => x && !known.has(x.uuid)).slice(0, 50);
    if (!candidates.length) return;
    suggestEl.append(panel(`来自您的团队${team.name ? `：${team.name}` : ''}`, '尚未加入此服务台的团队成员。为他们生成邀请链接并发送即可加入。',
      h('ul.suggest-list', candidates.map((x) => h('li.suggest',
        avatar(x.username, { username: x.username }),
        h('span.grow', h('strong', `@${x.username}`)),
        h('button.btn.btn-sm', { type: 'button', onclick: () => inviteDialog(x.username) }, icon('user-plus', { size: 13 }), '邀请'))))));
  }

  /* Team access (going online) */
  function onlinePanel() {
    const stepsEl = h('ol.online-steps', { 'aria-live': 'polite' });
    const errEl = h('div');
    const start = h('button.btn.btn-primary', { type: 'button', disabled: !isOwner, onclick: () => run() }, icon('cloud', { size: 15 }), '开启团队访问');
    const intro = h('div.online-intro',
      h('div.online-icon', icon('server', { size: 22 })),
      h('div.grow',
        h('h2', '此服务台目前仅在您的个人账户中运行'),
        h('p', '如需邀请客服成员、发布帮助中心以及向客户发送邮件，请开启团队访问。系统将在您的存储空间中启动一个轻量服务器，数据始终保存在您自己的账户中，按实际用量计费。'),
        isOwner ? null : h('p.muted', '仅所有者可以开启团队访问。')),
      start);
    const box = h('section.online-panel', { 'aria-label': '团队访问' }, intro, stepsEl, errEl);
    const STEP_STATE_LABEL = { pending: '待处理', active: '进行中', done: '已完成', skipped: '已跳过', error: '失败' };
    async function run() {
      start.disabled = true;
      start.textContent = '正在处理';
      clear(errEl);
      const state = {};
      const paint = () => {
        clear(stepsEl);
        for (const s of STEPS) {
          const st = state[s.id] || { state: 'pending' };
          stepsEl.append(h(`li.online-step.${st.state}`,
            h('span.step-mark', st.state === 'done' ? icon('check', { size: 13 }) : st.state === 'active' ? h('span.spinner') : st.state === 'error' ? icon('x', { size: 13 }) : st.state === 'skipped' ? icon('minus', { size: 13 }) : null),
            h('span.step-label', s.label), st.detail ? h('span.step-detail', st.detail) : null,
            h('span.sr-only', ` ${STEP_STATE_LABEL[st.state] || st.state}`)));
        }
      };
      paint();
      const deps = {
        kv: sdk().kv,
        request,
        deployServer,
        findOwnServer,
        saveServer: async (s) => {
          await saveServer(s);
          app.doc.server = s;
        },
        rememberDesk,
        forgetDesk,
      };
      try {
        const res = await goOnline(deps, {
          desk: app.api.desk,
          deskName: app.replica.meta?.name,
          known: app.doc?.server || null,
          appUrl: appBase(),
          onStep: (id, s, detail) => {
            state[id] = { state: s, detail };
            paint();
          },
        });
        const desk = app.api.desk;
        delete app.doc.desks[`local/${desk}`];
        app.doc.desks[`${res.server}/${desk}`] = { server: res.server, desk, name: app.replica.meta?.name, role: 'owner', at: Date.now() };
        app.doc.last = `${res.server}/${desk}`;
        toast('团队访问已开启，您现在可以邀请客服成员并发布帮助中心了。', { kind: 'success', title: '已上线' });
        app.emit('switch', { server: res.server, desk });
        // Land back on Team, ready to invite, once the desk reopens.
        go('/admin/team', { replace: true });
      } catch (e) {
        errEl.append(callout('error', 'triangle-alert', h('strong', '无法开启团队访问。'), friendlyError(e)));
        start.disabled = false;
        start.textContent = '重试';
      }
    }
    return box;
  }

  async function serverHealth(el) {
    let health = null;
    let bundle = null;
    try {
      [health, bundle] = await Promise.all([request(app.server, 'GET', '/health', { retries: 0 }), fetchBundle()]);
    } catch {
      return;
    }
    if (!health?.ok || !bundle || health.build === bundle.build) return;
    if (Number(health.builtAt) > bundle.builtAt) return;
    const btn = h('button.btn.btn-sm', {
      type: 'button',
      onclick: async () => {
        btn.disabled = true;
        btn.textContent = '正在更新';
        const server = app.doc?.server?.name === app.server ? app.doc.server : { name: app.server, path: null };
        const build = await updateServer(server, health);
        if (build) {
          toast('服务器已更新至最新版本。', { kind: 'success' });
          await saveServer({ ...server, build }).catch(() => {});
          clear(el);
        } else {
          btn.disabled = false;
          btn.textContent = '更新服务器';
          toastError({ message: '更新未能完成，请稍后重试。' });
        }
      },
    }, '更新服务器');
    el.append(callout('info', 'refresh-cw', h('strong', '有可用的服务器更新。'), '更新将为所有客服带来最新修复，大约需要一分钟。', btn));
  }

  const onChange = (e) => {
    const k = e.detail?.kinds;
    if (!k || k.has('m') || k.has('c')) paintMembers();
  };
  app.replica.addEventListener('change', onChange);
  paintAccess();
  paintMembers();
  if (!local) {
    invitesEl.append(panel('待接受邀请', null, h('div.admin-loading', spinner('正在加载邀请'))));
    loadInvites();
    loadSuggestions();
  }
  return () => app.replica.removeEventListener('change', onChange);
}

/* -------------------------------------------------------------- Groups */

export function renderGroups(container) {
  const listEl = h('div');
  const addBtn = h('button.btn.btn-primary', { type: 'button', onclick: () => addGroup() }, icon('plus', { size: 15 }), '添加客服组');
  container.append(sectionHead('客服组', '使用客服组将工单分派给合适的团队，例如账单组或技术支持组。工单可分配给客服组，客服可在首页查看所属组的工作。', addBtn), listEl);

  const groups = () => app.replica.cfg.groups || [];
  const membersOf = (gid) => app.replica.agents({ includeInactive: true }).filter((m) => (m.groups || []).includes(gid));

  function paint() {
    clear(listEl);
    if (!groups().length) {
      listEl.append(emptyState({ glyph: 'users-round', title: '暂无客服组', text: '创建客服组以组织客服成员并高效分派工单。', action: h('button.btn', { type: 'button', onclick: () => addGroup() }, '添加客服组') }));
      return;
    }
    const open = (gid) => app.replica.ticketsFor((t) => t.group === gid && ['new', 'open', 'pending', 'hold'].includes(t.status)).length;
    listEl.append(h('ul.group-list', groups().map((g) => {
      const members = membersOf(g.id);
      const more = h('button.icon-btn', {
        type: 'button', 'aria-label': `${g.name} 的更多操作`, 'aria-haspopup': 'menu', 'aria-expanded': 'false',
        onclick: () => openMenu(more, [
          { label: '重命名', icon: 'pencil', run: () => rename(g) },
          { label: '编辑说明', icon: 'file-text', run: () => describe(g) },
          { separator: true },
          { label: '删除客服组', icon: 'trash', danger: true, run: () => remove(g) },
        ], { align: 'end', label: `${g.name} 的操作` }),
      }, icon('ellipsis', { size: 18 }));
      const editMembers = h('button.btn.btn-sm', {
        type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false',
        onclick: () => openPicker(editMembers, {
          options: app.replica.agents().map((a) => ({ value: a.uuid, label: a.name, keywords: a.username, icon: avatar(a.name, { size: 'sm', agent: true }) })),
          value: members.map((m) => m.uuid), multi: true, label: `${g.name} 的客服成员`, placeholder: '搜索客服',
          onPick: (v, opt) => toggleMember(g, opt.value, v.includes(opt.value)),
        }),
      }, icon('user-plus', { size: 13 }), '客服成员');
      return h('li.group-card',
        h('div.group-main',
          h('div.group-title', h('h2', g.name), h('span.muted', `${plural(members.length, '位客服')} · ${plural(open(g.id), '个未解决工单')}`)),
          g.desc ? h('p.muted.group-desc', g.desc) : null,
          h('div.group-avatars', members.length ? members.slice(0, 8).map((m) => avatar(m.name, { size: 'sm', agent: true, title: m.name })) : h('span.subtle', '暂无成员'), members.length > 8 ? h('span.muted', `+${members.length - 8}`) : null)),
        h('div.group-actions', editMembers, more));
    })));
  }

  async function toggleMember(g, uuid, on) {
    const m = app.replica.members[uuid];
    if (!m) return;
    const next = on ? [...new Set([...(m.groups || []), g.id])] : (m.groups || []).filter((x) => x !== g.id);
    try {
      await updateMember(uuid, { groups: next });
    } catch (e) {
      toastError(e);
    }
  }

  async function addGroup() {
    const name = await promptDialog({ title: '添加客服组', label: '客服组名称', placeholder: '例如：账单支持', confirmLabel: '添加', validate: (v) => (!v ? '请输入客服组名称' : groups().some((g) => g.name.toLowerCase() === v.toLowerCase()) ? '已存在同名的客服组' : null) });
    if (!name) return;
    try {
      await app.saveConfig('groups', [...groups(), { id: randomId(8), name, desc: '' }]);
      toast(`已添加客服组“${name}”。`, { kind: 'success' });
    } catch (e) {
      toastError(e);
    }
  }

  async function rename(g) {
    const name = await promptDialog({ title: '重命名客服组', label: '客服组名称', value: g.name, validate: (v) => (!v ? '请输入客服组名称' : groups().some((x) => x.id !== g.id && x.name.toLowerCase() === v.toLowerCase()) ? '已存在同名的客服组' : null) });
    if (!name || name === g.name) return;
    try {
      await app.saveConfig('groups', groups().map((x) => (x.id === g.id ? { ...x, name } : x)));
    } catch (e) {
      toastError(e);
    }
  }

  async function describe(g) {
    const desc = await promptDialog({ title: `编辑“${g.name}”说明`, label: '说明', value: g.desc || '', validate: () => null });
    if (desc === null) return;
    try {
      await app.saveConfig('groups', groups().map((x) => (x.id === g.id ? { ...x, desc } : x)));
    } catch (e) {
      toastError(e);
    }
  }

  async function remove(g) {
    const tickets = app.replica.ticketsFor((t) => t.group === g.id).length;
    const ok = await confirmDialog({
      title: `确定删除“${g.name}”吗？`,
      message: `${tickets ? `该组下的 ${plural(tickets, '个工单')}将保持原样，直至重新分配。` : ''}组内客服不会被移出服务台。`,
      confirmLabel: '删除客服组',
      danger: true,
    });
    if (!ok) return;
    try {
      await app.saveConfig('groups', groups().filter((x) => x.id !== g.id));
      for (const m of membersOf(g.id)) await updateMember(m.uuid, { groups: (m.groups || []).filter((x) => x !== g.id) }).catch(() => {});
      toast(`已删除客服组“${g.name}”。`);
    } catch (e) {
      toastError(e);
    }
  }

  const onChange = (e) => {
    const k = e.detail?.kinds;
    if (!k || k.has('m') || k.has('c')) paint();
  };
  app.replica.addEventListener('change', onChange);
  paint();
  return () => app.replica.removeEventListener('change', onChange);
}

export { go };
