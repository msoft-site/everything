import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

/** Signed-out intro page - the app's front door on the open web. */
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
    el('img.auth-logo', { src: './icons/icon-192.png', width: 88, height: 88, alt: '收银系统徽标' }),
    el('h1.auth-title', {}, '收银系统'),
    el('p.auth-sub', {}, '专为中小门店打造的轻快收银台。集商品目录、收银结账、小票打印与经营报表于一体。'),
    el('div.auth-features', {},
      feature('cart', '触控优先设计，数秒内完成开单收银'),
      feature('badgePercent', '折扣与税费精确计算至分'),
      feature('chart', '跨设备随时查看小票与日结报表')
    ),
    cta,
    el('p.auth-note', {}, '免费 • 无广告 • 本地驱动')
  );

  function feature(ic, text) {
    return el('div.auth-feature', { html: icon(ic, 20, 1.8) }, el('span', {}, text));
  }
}
