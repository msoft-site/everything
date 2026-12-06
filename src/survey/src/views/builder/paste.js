/**
 * Paste a list of questions into the survey being built. The parser is the
 * one the import dialog uses (src/model/text-import.js); here every parsed
 * question lands at the current position, ignoring page breaks.
 */
import { h, replace, debounce } from '../../lib/dom.js';
import { openDialog } from '../../lib/ui.js';
import { TYPE_BY_ID } from '../../model/survey.js';
import { parseQuestions } from '../../model/text-import.js';

const EXAMPLE = `你是如何了解到我们的？
- 搜索引擎
- 朋友推荐
- 社交媒体

* 按 1 到 5 分评价，你对本次体验有多满意？

你认为我们在哪些方面还可以做得更好？`;

export function openPasteQuestions() {
  return openDialog({
    title: '粘贴题目',
    wide: true,
    build: (close) => {
      let found = [];
      const preview = h('ol', { class: 'paste-preview', 'aria-live': 'polite' });
      const count = h('p', { class: 'field-hint' });
      const ta = h('textarea', { class: 'textarea paste-input', rows: 14, placeholder: EXAMPLE, 'aria-label': '要粘贴的题目内容', autofocus: true });
      const add = h('button', { type: 'button', class: 'btn btn-primary', disabled: true, onclick: () => close(found) }, '添加题目');
      const update = () => {
        found = parseQuestions(ta.value).pages.flatMap((p) => p.questions);
        add.disabled = !found.length;
        add.textContent = found.length ? `添加 ${found.length} 道题目` : '添加题目';
        count.textContent = found.length ? '' : '粘贴后的题目将显示在这里。';
        replace(preview, found.map((q) => h('li', null, h('span', null, q.title || q.description || '说明文本'), h('span', { class: 'chip chip-plain' }, TYPE_BY_ID[q.type].label))));
      };
      ta.addEventListener('input', debounce(update, 150));
      update();
      return {
        body: h('div', { class: 'paste-layout' },
          h('div', { class: 'field' },
            h('p', { class: 'field-hint' }, '每段为一题，将选项写在题干下方（可带或不带项目符号）。行首加 * 表示必答题。'),
            ta),
          h('div', { class: 'field' }, h('span', { class: 'field-label' }, '将要添加的题目'), count, preview)),
        foot: [h('button', { type: 'button', class: 'btn', onclick: () => close() }, '取消'), add],
      };
    },
  });
}
