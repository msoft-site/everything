/** Intro page shown before sign-in. */

import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

export function authView({ onSignedIn }) {
  const cta = el('button.btn.btn-primary.auth-cta', {
    onclick: async () => {
      cta.disabled = true;
      cta.textContent = '正在加载本地工作区…';
      try {
        await puter.auth.signIn();
        onSignedIn();
      } catch {
        cta.disabled = false;
        cta.textContent = '登录';
      }
    },
  }, '登录');

  return el('div.auth-view', {},
    el('img.auth-logo', { src: './icons/icon-192.png', width: 88, height: 88, alt: '工时统计徽标' }),
    el('h1.auth-title', {}, '工时统计'),
    el('p.auth-sub', {}, '告别繁琐的工时表。随时随地按客户、项目或任务追踪可计费工时。'),
    el('div.auth-features', {},
      feature('timer', '一键计时，刷新页面不中断，也支持快速手动补录'),
      feature('banknote', '按客户、项目或单条记录设置费率，支持计费向上取整'),
      feature('cloud', '数据保存在您自己的本地存储中，私密安全')
    ),
    cta,
    el('p.auth-note', {}, '免费使用', el('span.dot-sep'), '无广告', el('span.dot-sep'), '本地离线可用')
  );

  function feature(ic, text) {
    return el('div.auth-feature', { html: icon(ic, 20, 1.8) }, el('span', {}, text));
  }
}
