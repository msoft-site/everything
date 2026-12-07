/**
 * First-run notice that the app is an early alpha. Shown once per browser,
 * dismissable, and never blocks the interface.
 */
import { h } from './dom.js';
import { icon } from './icons.js';

const KEY = 'fieldservice.alphaNoticeSeen';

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
        '现场服务应用目前处于早期开发阶段。功能可能发生变动且数据存在丢失风险，请暂勿将其用于正式的商业记录。',
      ),
      h('div.row', h('button.btn.sm.primary', { type: 'button', onClick: dismiss }, '知道了')),
    ),
  );
  document.body.append(node);
}
