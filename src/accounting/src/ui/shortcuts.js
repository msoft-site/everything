/**
 * Keyboard shortcuts: Ctrl+Alt (Ctrl+Option on a Mac) plus a letter, matched
 * on the physical key (e.code) so they work on every keyboard layout and with
 * Option's dead keys on macOS.
 */
import { el } from './dom.js';
import { isMac } from './dom.js';
import { openDialog, topLayer } from './dialog.js';

const MOD = isMac ? 'Ctrl+Option' : 'Ctrl+Alt';

export const GLOBAL = [
  { id: 'newInvoice', code: 'KeyI', label: '新建发票' },
  { id: 'newPayment', code: 'KeyR', label: '登记收款' },
  { id: 'newEstimate', code: 'KeyE', label: '新建报价单' },
  { id: 'newExpense', code: 'KeyX', label: '登记费用' },
  { id: 'newCheck', code: 'KeyW', label: '开具支票' },
  { id: 'newBill', code: 'KeyB', label: '录入账单' },
  { id: 'newJournal', code: 'KeyJ', label: '新建记账凭证' },
  { id: 'customers', code: 'KeyC', label: '客户管理' },
  { id: 'vendors', code: 'KeyV', label: '供应商' },
  { id: 'accounts', code: 'KeyA', label: '会计科目表' },
  { id: 'items', code: 'KeyL', label: '商品与服务' },
  { id: 'banking', code: 'KeyK', label: '银行流水' },
  { id: 'reports', code: 'KeyP', label: '财务报表' },
  { id: 'home', code: 'KeyH', label: '首页' },
  { id: 'search', code: 'KeyF', label: '搜索交易记录' },
  { id: 'help', code: 'Slash', label: '显示快捷键指南' },
];

export const FORM = [
  { id: 'saveNew', code: 'KeyS', label: '保存并新建' },
  { id: 'saveClose', code: 'KeyD', label: '保存并关闭' },
  { id: 'print', code: 'KeyN', label: '打印' },
  { id: 'addLine', code: 'KeyG', label: '添加明细行' },
];

export function shortcutLabel(id) {
  const s = [...GLOBAL, ...FORM].find((x) => x.id === id);
  if (!s) return '';
  const key = s.code === 'Slash' ? '/' : s.code.replace('Key', '');
  return `${MOD}+${key}`;
}

const handlers = new Map();
const formHandlers = [];

export function onShortcut(id, fn) {
  handlers.set(id, fn);
}

/** A form registers its own handlers while it is open. Returns an unregister function. */
export function pushFormShortcuts(map) {
  formHandlers.push(map);
  return () => {
    const i = formHandlers.indexOf(map);
    if (i >= 0) formHandlers.splice(i, 1);
  };
}

function isTyping(e) {
  const t = e.target;
  return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

export function installShortcuts() {
  document.addEventListener('keydown', (e) => {
    // "/" focuses search, like most web apps, when not already typing.
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e) && !topLayer()) {
      e.preventDefault();
      handlers.get('search')?.();
      return;
    }
    if (e.key === '?' && !isTyping(e) && !topLayer()) {
      e.preventDefault();
      showHelp();
      return;
    }
    if (!(e.ctrlKey && e.altKey) || e.metaKey) return;
    // AltGr reports as Ctrl+Alt on Windows; it is a character, not a shortcut.
    if (e.getModifierState?.('AltGraph')) return;
    const form = formHandlers[formHandlers.length - 1];
    // A confirm or picker sitting on top of a form gets the keys, not the form.
    if (form?.layer && topLayer() !== form.layer) return;
    if (form) {
      const f = FORM.find((s) => s.code === e.code);
      if (f && form[f.id]) {
        e.preventDefault();
        form[f.id]();
        return;
      }
    }
    const g = GLOBAL.find((s) => s.code === e.code);
    // Over a form, keys that would change or search the page hidden behind it
    // are left alone: only "new ..." (another form on top) and the shortcut list.
    if (topLayer() && (!form || !g || !(g.id.startsWith('new') || g.id === 'help'))) return;
    if (g && handlers.has(g.id)) {
      e.preventDefault();
      handlers.get(g.id)();
    }
  });
  document.addEventListener('shortcuts:help', showHelp);
}

function table(caption, list) {
  return el('table.grid.shortcut-table', {},
    el('caption', {}, caption),
    el('tbody', {}, list.map((s) => el('tr', {}, el('td', {}, s.label), el('td.num', {}, el('kbd', {}, shortcutLabel(s.id)))))));
}

export function showHelp() {
  openDialog({
    title: '快捷键指南',
    wide: true,
    body: el('div.shortcut-grid', {},
      table('全局快捷键', GLOBAL),
      el('div', {},
        table('在单据表单中', FORM),
        el('table.grid.shortcut-table', {},
          el('caption', {}, '在日期输入框中'),
          el('tbody', {}, [
            ['后一天 / 前一天', '+  /  -'], ['今天', 'T'], ['本周首日 / 末日', 'W  /  K'],
            ['本月首日 / 末日', 'M  /  H'], ['本年首日 / 末日', 'Y  /  R'],
          ].map(([a, b]) => el('tr', {}, el('td', {}, a), el('td.num', {}, el('kbd', {}, b)))))),
        el('table.grid.shortcut-table', {},
          el('caption', {}, '其他'),
          el('tbody', {}, [['全局搜索', '/'], ['快捷键指南', '?'], ['关闭弹窗或表单', 'Esc']].map(([a, b]) => el('tr', {}, el('td', {}, a), el('td.num', {}, el('kbd', {}, b)))))))),
  });
}
