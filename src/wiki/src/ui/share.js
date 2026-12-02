/**
 * Sharing. A private page is shared by moving it (with its subpages) into a
 * shared space on the owner's collaboration server; then the owner invites
 * people with a link that grants a role, opens the space to anyone signed
 * in with the link, changes roles and removes people. This follows the
 * Whiteboard app's sharing flow.
 */
import { h } from '../lib/dom.js';
import { icon, pageIcon } from '../lib/icons.js';
import { getPage, displayTitle, childrenOf } from '../data/tree.js';
import { ROLE_LABELS } from '../data/space.js';
import { shareLink } from '../collab/protocol.js';
import { openDialog, confirmDialog } from './dialog.js';
import { personAvatar } from './avatar.js';

const INVITE_KEY = 'wiki:invites';

function savedInvites() {
  try {
    return JSON.parse(localStorage.getItem(INVITE_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveInvite(room, role, value) {
  const all = savedInvites();
  all[room] = { ...(all[room] || {}), [role]: value };
  try {
    localStorage.setItem(INVITE_KEY, JSON.stringify(all));
  } catch {
    /* not kept; a new link is made next time */
  }
}

function forgetInvites(room) {
  const all = savedInvites();
  delete all[room];
  try {
    localStorage.setItem(INVITE_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

export function openShare(app, anchor, space, pageId) {
  const body = h('div.share');
  const dlg = openDialog({ title: '共享', body, className: 'share-dialog' });
  if (space.kind === 'personal') renderPrivate(app, dlg, body, space, pageId);
  else renderShared(app, dlg, body, space, pageId);
}

function renderPrivate(app, dlg, body, space, pageId) {
  let page = getPage(space.tree, pageId);
  // A database row is shared with its database.
  if (page?.row && page.parent) {
    pageId = page.parent;
    page = getPage(space.tree, pageId);
  }
  if (!app.ws.canShare) {
    body.replaceChildren(h('div.share-intro', h('span.share-badge', icon('users', 20)), h('p', '共享需要登录账户。请登录后再邀请他人。')));
    return;
  }
  const status = h('p.share-progress', { role: 'status', 'aria-live': 'polite' });
  const go = h('button.btn.primary', { type: 'button' }, icon('users', 16), '共享此页面');
  go.addEventListener('click', async () => {
    go.disabled = true;
    dlg.error('');
    try {
      const shared = await app.ws.sharePage(pageId, (msg) => (status.textContent = msg));
      app.open(shared, pageId);
      app.toast(`「${displayTitle(page)}」已开启共享`, { kind: 'success' });
      renderShared(app, dlg, body, shared, pageId, { fresh: true });
    } catch (err) {
      go.disabled = false;
      status.textContent = '';
      dlg.error(err.message || '无法共享此页面，请重试。');
    }
  });
  const subpages = childrenOf(space.tree, pageId).length;
  body.replaceChildren(
    h('div.share-intro', h('span.share-badge', pageIcon(page, 22)), h('div', h('h3', displayTitle(page)), h('p', '私人页面：仅您自己可见。'))),
    h('p.share-text', `共享后，受邀成员可以查看、评论或编辑此页面${subpages ? `及其 ${subpages} 个子页面` : ''}。该页面将移至侧边栏的“共享”分组，并保存在您的本地账户中。`),
    h('div.share-actions', go),
    status,
  );
  go.focus();
}

async function renderShared(app, dlg, body, space, pageId, { fresh = false } = {}) {
  const page = getPage(space.tree, pageId);
  const root = childrenOf(space.tree)[0];
  const intro = h('div.share-intro', h('span.share-badge', pageIcon(root || page, 22)), h('div', h('h3', space.title || displayTitle(root)), h('p', space.canManage ? '由您共享。所有受邀成员均可查看其中的全部页面。' : `由 ${space.owner || '他人'} 共享。您的权限：${ROLE_LABELS[space.role] || '可查看'}。`)));
  if (!space.canManage) {
    const copy = h('button.btn', { type: 'button' }, icon('link', 16), '复制链接');
    copy.addEventListener('click', async () => {
      await navigator.clipboard?.writeText(shareLink(space.server, space.room, null, pageId)).catch(() => {});
      app.toast('链接已复制，拥有访问权限的人可直接打开。');
    });
    const leave = h('button.btn.ghost.danger', { type: 'button' }, icon('logOut', 16), '退出');
    leave.addEventListener('click', async () => {
      dlg.close();
      await app.leaveSpace(space);
    });
    body.replaceChildren(intro, h('div.share-actions', copy, leave));
    return;
  }
  // Invitation link
  const roleSel = h('select.field', { 'aria-label': '持有邀请链接的用户权限' }, ...['editor', 'commenter', 'viewer'].map((r) => h('option', { value: r }, ROLE_LABELS[r])));
  const linkField = h('input.field.link-field', { type: 'text', readOnly: true, 'aria-label': '邀请链接', placeholder: '创建链接以邀请他人' });
  const copy = h('button.btn.primary', { type: 'button' }, icon('link', 16), '复制邀请链接');
  const reset = h('button.btn.small.ghost', { type: 'button' }, '重置链接');
  let grantAsked = false;
  const linkFor = async (role) => {
    const saved = savedInvites()[space.room]?.[role];
    if (saved?.token && saved.expires > Date.now() + 3600_000) {
      const res = await space.request('invite-status', { token: saved.token, role }).catch(() => null);
      if (res?.valid) return saved.token;
    }
    const res = await space.request('invite', { role });
    saveInvite(space.room, role, { token: res.token, expires: res.expires });
    return res.token;
  };
  const makeLink = async () => {
    linkField.value = '';
    const token = await linkFor(roleSel.value);
    linkField.value = shareLink(space.server, space.room, token, pageId);
    return linkField.value;
  };
  copy.addEventListener('click', async () => {
    copy.disabled = true;
    dlg.error('');
    try {
      const link = linkField.value || (await makeLink());
      // Live updates for the people you invite need a one-time permission.
      if (!grantAsked) {
        grantAsked = true;
        app.ws.collab?.grantEvents?.(space);
      }
      try {
        await navigator.clipboard.writeText(link);
        app.toast(`邀请链接已复制，打开链接的用户权限：${ROLE_LABELS[roleSel.value]}。`, { kind: 'success' });
      } catch {
        linkField.focus();
        linkField.select();
        app.toast('请复制已选中的链接。');
      }
    } catch (err) {
      dlg.error(err.message);
    } finally {
      copy.disabled = false;
    }
  });
  roleSel.addEventListener('change', () => (linkField.value = ''));
  reset.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: '重置邀请链接？', message: '此前发送的链接将全部失效，但已加入的成员仍保留其访问权限。', confirm: '重置链接', danger: true });
    if (!ok) return;
    await space.request('revoke-invites').catch((err) => dlg.error(err.message));
    forgetInvites(space.room);
    linkField.value = '';
    app.toast('邀请链接已重置');
  });
  // General access
  const access = h('select.field', { 'aria-label': '通用访问权限' }, h('option', { value: 'private' }, '仅受邀人员'), h('option', { value: 'link' }, '任何已登录且持有链接的人'));
  const linkRole = h('select.field', { 'aria-label': '持有链接者的权限' }, ...['viewer', 'commenter', 'editor'].map((r) => h('option', { value: r }, ROLE_LABELS[r])));
  const applySettings = async () => {
    try {
      const res = await space.request('settings', { visibility: access.value, linkRole: linkRole.value });
      space.settings = res.settings;
      linkRole.hidden = res.settings.visibility !== 'link';
      app.toast(res.settings.visibility === 'link' ? `任何已登录且持有链接的人：${ROLE_LABELS[res.settings.linkRole]}` : '仅受邀人员可打开此空间');
    } catch (err) {
      dlg.error(err.message);
    }
  };
  // Applied once the choice settles: arrowing through a closed select fires
  // a change per step on some systems.
  let settle = 0;
  const applySoon = () => {
    clearTimeout(settle);
    settle = setTimeout(applySettings, 700);
  };
  access.addEventListener('change', applySoon);
  linkRole.addEventListener('change', applySoon);
  access.addEventListener('blur', () => settle && (clearTimeout(settle), applySettings()));
  // People
  const people = h('ul.people', { 'aria-label': '有访问权限的人员' }, h('li.people-loading', '正在加载成员...'));
  const loadPeople = async () => {
    try {
      const { members, settings } = await space.request('members');
      access.value = settings.visibility;
      linkRole.value = settings.linkRole;
      linkRole.hidden = settings.visibility !== 'link';
      members.sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : (a.username || '').localeCompare(b.username || '')));
      people.replaceChildren(
        ...members.map((m) => {
          const me = m.uuid === app.user?.uuid;
          const label = `${m.username}${me ? '（我）' : ''}`;
          let control;
          if (m.role === 'owner') control = h('span.people-role', '所有者');
          else {
            control = h('select.field.small', { 'aria-label': `${m.username} 的权限` }, ...['editor', 'commenter', 'viewer'].map((r) => h('option', { value: r, selected: r === m.role }, ROLE_LABELS[r])), h('option', { value: 'removed' }, '移除'));
            let wait = 0;
            control.addEventListener('change', () => {
              clearTimeout(wait);
              wait = setTimeout(applyRole, 700);
            });
            const applyRole = async () => {
              if (control.value === m.role) return;
              if (control.value === 'removed') {
                const ok = await confirmDialog({ title: `移除 ${m.username}？`, message: '他们将立即失去此空间内所有页面的访问权限。', confirm: '移除', danger: true });
                if (!ok) {
                  control.value = m.role;
                  return;
                }
              }
              try {
                await space.request('role', { uuid: m.uuid, role: control.value });
                app.toast(control.value === 'removed' ? `已移除 ${m.username}` : `${m.username}：${ROLE_LABELS[control.value]}`);
                loadPeople();
              } catch (err) {
                dlg.error(err.message);
                control.value = m.role;
              }
            };
          }
          return h('li.person', personAvatar(m.username, { size: 30 }), h('span.person-name', label, m.via === 'link' ? h('span.person-via', '通过公开链接加入') : null), control);
        }),
      );
    } catch (err) {
      people.replaceChildren(h('li.picker-empty', err.message));
    }
  };
  const del = h('button.btn.small.ghost.danger', { type: 'button' }, icon('trash', 15), '删除共享空间');
  del.addEventListener('click', () => {
    dlg.close();
    app.deleteSharedSpace(space);
  });
  body.replaceChildren(
    intro,
    h('section.share-section', h('h3.share-label', '邀请成员'), h('p.share-text', '任何打开此链接并登录的用户都将以您选择的权限加入。链接有效期为 14 天。'), h('div.share-row', roleSel, copy), h('div.share-row', linkField, reset)),
    h('section.share-section', h('h3.share-label', '通用访问权限'), h('div.share-row', access, linkRole)),
    h('section.share-section', h('h3.share-label', '有访问权限的人员'), people),
    h('div.share-danger', del),
  );
  if (fresh) copy.focus();
  else roleSel.focus();
  loadPeople();
}
