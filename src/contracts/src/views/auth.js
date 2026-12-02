import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

/** Signed-out intro page: what the app does, one button to continue. */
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
        cta.textContent = '进入工作区';
      }
    },
  }, '进入工作区');

  return el('div.auth-view', {},
    el('img.auth-logo', { src: './icon-192.png', width: 84, height: 84, alt: '合同管理图标' }),
    el('h1.auth-title', {}, '合同管理'),
    el('p.auth-sub', {}, '集中管理合同协议，提前把控续约节点，不错过每一项履约义务。'),
    el('div.auth-features', {},
      feature('calendar-clock', '清晰追踪续约日期与提前通知期，关键节点及时提醒'),
      feature('sparkle', '通过 AI 从合同文本中提炼履约义务，由您逐条确认'),
      feature('users', '将合同协议与扫描附件直接关联至对应合作方和联系人'),
      feature('cloud', '全部数据保存在您的本地存储中，不上传至第三方服务器')
    ),
    cta,
    el('p.auth-note', {}, '免费使用 · 无广告 · 本地优先存储')
  );

  function feature(ic, text) {
    return el('div.auth-feature', { html: icon(ic, 20, 1.8) }, el('span', {}, text));
  }
}
