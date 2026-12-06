/** Invitation links for families and staff (needs staff and family access turned on). */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { navigate } from '../ui/router.js';
import { app, isManager } from '../app.js';
import { personName } from '../core/format.js';
import { call, inviteLink } from '../team.js';

/** Whether invitations can be created right now; explains why not otherwise. */
function ready() {
  if (app.demo) {
    toast('登录后开启教职工与家长访问权限即可发送邀请。', { type: 'info' });
    return false;
  }
  if (!isManager()) {
    toast('仅园长或管理员可以邀请成员。', { type: 'error' });
    return false;
  }
  if (!app.team?.url) {
    openDialog({
      title: '开启教职工与家长访问权限',
      size: 'narrow',
      body: h('p', '家长和教职工可通过各自账号登录，经由您本地账户中的轻量服务访问园所数据。请先在设置中开启一次，随后即可在此发送邀请。'),
      footer: ({ close }) => [h('button.btn', { type: 'button', onClick: () => close() }, '暂不开启'), h('button.btn.primary', { type: 'button', onClick: () => (close(), navigate('/settings/access')) }, '前往设置')],
    });
    return false;
  }
  return true;
}

/** Create an invitation and show the link. who: { role, guardianId?, staffId?, name, email? } */
export async function invite({ role, guardianId, staffId, name, email }) {
  if (!ready()) return;
  let res;
  try {
    res = await call(app.team.url, 'invite', { role, guardianId, staffId, label: name });
  } catch (err) {
    toast(err.message || '无法创建邀请链接。', { type: 'error' });
    return;
  }
  const link = inviteLink(app.team.url, res.token);
  const school = app.settings().school.name || '本园所';
  const subject = role === 'parent' ? `邀请加入${school}家园共育平台` : `邀请加入${school}团队`;
  const bodyText = role === 'parent' ? `您好，${name}：\n\n您现在可以随时查看孩子在${school}的每日动态，包括照片、餐饮、午睡、家园消息和费用账单。请打开下方链接并使用免费账号登录：\n\n${link}\n\n该链接仅限使用一次，14 天内有效。` : `您好，${name}：\n\n这是您加入${school}幼托管理系统的邀请链接。请打开下方链接并使用免费账号登录：\n\n${link}\n\n该链接仅限使用一次，14 天内有效。`;
  const field = h('input.input', { value: link, readonly: true, 'aria-label': '邀请链接', onFocus: (e) => e.target.select() });
  // Without clipboard access (blocked, or an insecure page), select the link to copy by hand.
  const copy = () =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(link))
      .then(
        () => toast('链接已复制'),
        () => {
          field.focus();
          field.select();
          toast('请按 Ctrl+C（Mac 为 ⌘C）复制链接。', { type: 'info' });
        },
      );
  openDialog({
    title: `邀请 ${name}`,
    body: h(
      'div.stack',
      h('p', role === 'parent' ? `请将此链接发送给 ${name}，登录后仅可查看自己孩子的档案与动态。` : `请将此链接发送给 ${name}，对方将以${role === 'admin' ? '管理员' : '教职工'}身份加入。`),
      h('div.row', field, h('button.btn', { type: 'button', onClick: copy }, icon('copy', 16), '复制')),
      h('p.subtle.small', '该链接仅可使用一次，有效期 14 天。任何持有链接的人均可使用，请仅发送给本人。'),
    ),
    footer: ({ close }) => [
      email ? h('a.btn', { href: `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}` }, icon('mail', 16), '发送邮件') : null,
      h('span.spacer'),
      h('button.btn.primary', { type: 'button', onClick: () => close() }, '完成'),
    ],
  });
}

export const inviteGuardian = (g) => invite({ role: 'parent', guardianId: g.id, name: personName(g), email: g.email });
export const inviteStaff = (m, role = 'staff') => invite({ role, staffId: m.id, name: personName(m), email: m.email });
