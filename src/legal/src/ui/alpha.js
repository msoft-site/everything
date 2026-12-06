/**
 * First-run notice that the app is an early alpha. Shown once per browser,
 * easy to dismiss, and never blocks the interface.
 */
import { h } from './dom.js';
import { icon } from './icons.js';

const KEY = 'legal.alphaNoticeSeen';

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
    h('span.alpha-icon', icon('warning', 18)),
    h(
      'div.grow',
      h('h2', '早期测试版'),
      h('p', '本应用仍处于早期开发阶段，功能可能发生变化且数据存在丢失风险，请勿用于真实的客户案件、托管资金或正式账单开具。'),
      h('div.row', h('button.btn.sm.primary', { type: 'button', onClick: dismiss }, '我知道了')),
    ),
  );
  document.body.append(node);
}
