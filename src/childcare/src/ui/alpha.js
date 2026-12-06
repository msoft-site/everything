/**
 * First-run notice that the app is an early alpha. Shown once per browser,
 * dismissable, and never blocks the interface.
 */
import { h } from './dom.js';
import { icon } from './icons.js';

const KEY = 'childcare.alphaNoticeSeen';

export function showAlphaNotice() {
  try {
    if (localStorage.getItem(KEY)) return;
  } catch {
    return;
  }
  const dismiss = () => {
    try {
      localStorage.setItem(KEY, new Date().toISOString());
    } catch {}
    node.remove();
  };
  const node = h(
    'aside.alpha-notice',
    { role: 'region', 'aria-label': '早期测试版提示' },
    h('span.icon-wrap', icon('warning', 20)),
    h(
      'div.grow',
      h('h2', '早期测试版'),
      h(
        'p',
        '幼托管理目前处于早期开发阶段，功能可能随时调整，数据存在丢失风险，请勿用于正式的幼儿档案或账单管理。',
      ),
      h('div.row', h('button.btn.sm.primary', { type: 'button', onClick: dismiss }, '知道了')),
    ),
  );
  document.body.append(node);
}
