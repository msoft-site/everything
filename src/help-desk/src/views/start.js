/**
 * Screens shown before the workspace: sign in, create your first help desk,
 * and join one from an invite link.
 */
import { h, clear, uid } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toastError } from '../ui/toast.js';
import { REPO_URL } from './shell.js';

function frame(root, ...content) {
  clear(root);
  const card = h('div.start-card', h('img.start-logo', { src: './icon-192.png', alt: '', width: 48, height: 48 }), ...content);
  root.append(
    h('main.start', { id: 'main' },
      card,
      h('p.start-foot',
        '免费开源。',
        h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, '源代码'),
        ' · 技术支持：',
        h('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener' }, 'Puter'))),
  );
  return card;
}

export function signInScreen(root, { onSignIn }) {
  const btn = h('button.btn.btn-primary.btn-lg.btn-block', {
    type: 'button',
    onclick: async () => {
      btn.disabled = true;
      try {
        await onSignIn();
      } catch (e) {
        toastError(e, '登录未完成，请重试。');
      } finally {
        btn.disabled = false;
      }
    },
  }, '登录');
  frame(root,
    h('h1', '客服工单系统'),
    h('p.start-lead', '以团队协作方式高效响应客户请求，集共享收件箱、帮助中心与数据报表于一体。您的数据保存在本地存储中。'),
    h('ul.start-points',
      h('li', icon('inbox', { size: 16 }), '支持公开回复与内部备注的工单协作'),
      h('li', icon('book-open', { size: 16 }), '供客户自助查询答案的帮助中心'),
      h('li', icon('chart-column', { size: 16 }), '自定义视图、快捷宏、自动化与报表')),
    btn);
  btn.focus();
}

export function createDeskScreen(root, { user, onCreate, onCancel = null }) {
  const nameId = uid('desk-name');
  const agentId = uid('agent-name');
  const err = h('p.field-error', { role: 'alert' });
  const name = h(`input#${nameId}.input`, { required: true, maxlength: 80, placeholder: '星云科技客户支持', autocomplete: 'organization' });
  const agent = h(`input#${agentId}.input`, { required: true, maxlength: 80, value: user?.username || '', autocomplete: 'name' });
  const submit = h('button.btn.btn-primary.btn-lg.btn-block', { type: 'submit' }, '创建服务台');
  const form = h('form.stack', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (!name.value.trim()) {
        err.textContent = '请为服务台填写名称';
        name.setAttribute('aria-invalid', 'true');
        name.focus();
        return;
      }
      submit.disabled = true;
      submit.textContent = '正在创建';
      try {
        await onCreate({ name: name.value.trim(), agentName: agent.value.trim() || user?.username || '所有者' });
      } catch (e2) {
        err.textContent = e2?.message || '无法创建服务台';
        submit.disabled = false;
        submit.textContent = '创建服务台';
      }
    },
  },
  h('div.field', h('label.field-label', { for: nameId }, '服务台名称'), name, h('p.field-hint', '通常填写您的公司或团队名称，客户将在帮助中心和邮件中看到此名称。')),
  h('div.field', h('label.field-label', { for: agentId }, '您的姓名'), agent),
  err,
  submit,
  onCancel ? h('button.btn.btn-ghost.btn-block', { type: 'button', onclick: onCancel }, '取消') : null);
  frame(root,
    h('h1', '创建您的服务台'),
    h('p.start-lead', '创建后即可立即使用，随时可以邀请团队成员或开启对外帮助中心。'),
    form,
    h('p.start-note', icon('info', { size: 14 }), '要加入已有团队？请直接打开管理员发给您的邀请链接。'));
  name.focus();
}

export function joinScreen(root, { user, server, desk, invite = null, onJoin, onCancel }) {
  const nameId = uid('agent-name');
  const err = h('p.field-error', { role: 'alert' });
  const agent = h(`input#${nameId}.input`, { required: true, maxlength: 80, value: user?.username || '', autocomplete: 'name' });
  const submit = h('button.btn.btn-primary.btn-lg.btn-block', { type: 'submit' }, '加入服务台');
  const form = h('form.stack', {
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      try {
        await onJoin({ name: agent.value.trim() });
      } catch (e2) {
        err.textContent = e2?.message || '无法加入';
        submit.disabled = false;
      }
    },
  },
  h('div.field', h('label.field-label', { for: nameId }, '您的姓名'), agent, h('p.field-hint', '将展示给团队成员，并显示在您发给客户的回复中。')),
  err, submit,
  h('button.btn.btn-ghost.btn-block', { type: 'button', onclick: onCancel }, '暂不加入'));
  const role = invite?.role === 'admin' ? '管理员' : '客服人员';
  frame(root,
    h('h1', invite?.name ? `加入 ${invite.name}` : '您收到了一份邀请'),
    h('p.start-lead', invite?.by
      ? `${invite.by} 邀请您以${role}身份加入，共同回复与整理客户请求。`
      : `以${role}身份加入此服务台，共同处理和整理客户请求。`),
    invite ? null : h('p.start-meta', icon('server', { size: 14 }), h('span.mono', `${server} / ${desk}`)),
    form);
  agent.focus();
}

export function errorScreen(root, { title, message, action = null }) {
  frame(root, h('h1', title), h('p.start-lead', message), action);
}

export function loadingScreen(root, text = '正在加载您的服务台') {
  clear(root);
  root.append(h('div.boot', { role: 'status' }, h('img', { src: './icon-192.png', alt: '', width: 48, height: 48 }), h('p', text)));
}
