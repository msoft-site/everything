import { h, modKey, domId } from '../lib/dom.js';
import { openDialog } from '../lib/ui.js';

export const SHORTCUTS = [
  {
    group: '全局',
    items: [
      [['?'], '显示键盘快捷键'],
      [['Esc'], '关闭菜单或对话框'],
    ],
  },
  {
    group: '问卷列表',
    items: [
      [['/'], '搜索问卷'],
      [['N'], '创建问卷'],
    ],
  },
  {
    group: '问卷编辑器',
    items: [
      [[modKey(), 'Z'], '撤销'],
      [[modKey(), 'Shift', 'Z'], '重做'],
      [['A'], '添加题目'],
      [[modKey(), 'D'], '复制所选题目'],
      [['Alt', '↑'], '上移所选题目'],
      [['Alt', '↓'], '下移所选题目'],
      [['Delete'], '删除所选题目'],
      [['Shift', 'F10'], '所选题目的更多操作'],
      [['↑', '↓'], '选择上一题或下一题'],
      [['Enter'], '编辑所选题目'],
      [['Esc'], '完成编辑'],
      [[modKey(), 'Shift', 'P'], '预览问卷'],
    ],
  },
  {
    group: '选项列表',
    items: [
      [['Enter'], '在下方添加选项'],
      [['Backspace'], '删除空白选项'],
    ],
  },
  {
    group: '统计结果',
    items: [
      [['J'], '下一份答卷'],
      [['K'], '上一份答卷'],
    ],
  },
];

// Shortcuts of one key without Ctrl, Alt or Cmd (/, N, A, J, K, ?) can be
// turned off: speech input and stray key presses can set them off
// (WCAG 2.1.4).
let singleKeys = true;
export const singleKeysOn = () => singleKeys;
export function setSingleKeys(on) {
  singleKeys = on !== false;
}

/** The shortcuts list. `onSingleKeys(on)` keeps a change of the setting. */
export function shortcutsDialog({ onSingleKeys = null } = {}) {
  if (document.querySelector('dialog.shortcuts-dialog')) return;
  const id = domId('sw');
  const toggle = h(
    'div',
    { class: 'shortcuts-toggle' },
    h(
      'label',
      { class: 'switch', for: id },
      h('span', null, '单键快捷键'),
      h('input', {
        type: 'checkbox',
        role: 'switch',
        id,
        checked: singleKeys,
        'aria-describedby': `${id}-hint`,
        onchange: (e) => {
          setSingleKeys(e.target.checked);
          onSingleKeys && onSingleKeys(e.target.checked);
        },
      }),
    ),
    h('p', { class: 'field-hint', id: `${id}-hint` }, '单个按键触发的快捷键（如 / 或 N）。如果容易误触（例如使用语音输入时），可以将其关闭。'),
  );
  openDialog({
    title: '键盘快捷键',
    className: 'shortcuts-dialog',
    build: () =>
      h(
        'div',
        { class: 'shortcuts' },
        toggle,
        SHORTCUTS.map((g) =>
          h(
            'section',
            null,
            h('h3', null, g.group),
            h(
              'dl',
              null,
              g.items.map(([keys, what]) =>
                h('div', { class: 'shortcut' }, h('dt', null, what), h('dd', null, keys.map((k) => h('kbd', null, k)))),
              ),
            ),
          ),
        ),
      ),
  });
}
