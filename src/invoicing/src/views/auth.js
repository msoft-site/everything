import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { refocus } from '../ui/bits.js';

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
        cta.textContent = '使用 Puter 账户继续';
        refocus(cta);
      }
    },
  }, '使用 Puter 账户继续');

  return el('div.auth-view', {},
    el('img.auth-logo', { src: './icon-192.png', alt: '', 'aria-hidden': 'true' }),
    el('h1.auth-title', {}, '发票与报价单管理'),
    el('p.auth-sub', {}, '报价单、发票、定期账单、收款收据与在线支付链接，一切化繁为简。'),
    el('div.auth-features', {},
      feature('quote', '发送报价单，一键转为正式发票'),
      feature('repeat', '定期发票按计划自动生成草稿'),
      feature('link', '分享付款链接，方便客户立即付款')
    ),
    cta,
    el('p.auth-note', {}, '免费 · 无广告 · 数据安全保存在您的 ',
      el('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener' }, 'Puter'), ' 云端空间')
  );

  function feature(ic, text) {
    return el('div.auth-feature', { html: icon(ic, 18, 1.5) }, el('span', {}, text));
  }
}
