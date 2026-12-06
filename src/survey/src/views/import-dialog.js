/**
 * Import: paste questions from anywhere (parsed by model/text-import.js with
 * a live preview), or open a survey file exported from the surveys list.
 * Resolves with a new, unsaved survey (always a fresh id, so an import can
 * never overwrite an existing survey), or null.
 */
import '../styles/create.css';
import { h, replace, debounce } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openDialog } from '../lib/ui.js';
import { plural } from '../lib/format.js';
import { makeSurvey, normalizeSurvey, questionCount } from '../model/survey.js';
import { surveyId } from '../lib/ids.js';
import { parseQuestions, toSurveyPages } from '../model/text-import.js';
import { surveyOutline } from './templates-dialog.js';

const MAX_FILE = 5 * 1024 * 1024;

const EXAMPLE = `你是如何了解到我们的？
- 搜索引擎
- 朋友推荐
- 社交媒体
- 其他（请注明）

* 你对我们的服务有多满意？
a) 非常满意
b) 满意
c) 一般
d) 不满意

你使用过哪些功能？（可多选）
[ ] 统计报表
[ ] 链接分享
[ ] 填答提醒

还有其他意见或建议吗？`;

/** A survey from an exported file's JSON, or an error message. */
export function surveyFromFile(data) {
  if (!data || typeof data !== 'object') return { error: '该文件不包含有效的问卷数据。' };
  const raw = data.format === 'puter-survey' ? data.survey : data;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.pages)) return { error: '该文件不包含有效的问卷数据。' };
  const survey = normalizeSurvey({ ...raw, id: surveyId() });
  if (!questionCount(survey) && !survey.pages.some((p) => p.questions.length)) return { error: '该问卷文件中没有题目。' };
  return { survey };
}

export function openImportDialog() {
  let tab = 'paste';
  let fileSurvey = null;

  return openDialog({
    title: '导入题目',
    wide: true,
    className: 'import-dialog',
    build: (close) => {
      const tabs = h('div', { class: 'seg import-tabs', role: 'tablist', 'aria-label': '导入方式' });
      const panel = h('div', { class: 'import-panel', role: 'tabpanel' });
      const importBtn = h('button', { type: 'button', class: 'btn btn-primary', disabled: true }, '导入');

      /* ---- Paste ---- */
      const title = h('input', { class: 'input', id: 'imp-title', maxlength: '300', value: '导入的问卷' });
      const text = h('textarea', {
        class: 'textarea import-text',
        id: 'imp-text',
        spellcheck: 'false',
        placeholder: EXAMPLE,
        'aria-describedby': 'imp-help',
      });
      const preview = h('div', { class: 'import-preview scroll', 'aria-live': 'polite' });
      let parsed = { pages: [], count: 0 };

      const reparse = debounce(() => {
        parsed = parseQuestions(text.value);
        renderPastePreview();
      }, 150);
      text.addEventListener('input', reparse);

      function renderPastePreview() {
        if (!parsed.count) {
          replace(preview, h('div', { class: 'import-empty' }, icon('clipboard', { size: 20 }), h('p', null, '粘贴内容后，识别到的题目将显示在这里。')));
        } else {
          replace(
            preview,
            h('p', { class: 'import-count' }, `已识别 ${plural(parsed.count, '道题')}`, parsed.pages.length > 1 ? `，共 ${plural(parsed.pages.length, '页')}` : ''),
            surveyOutline({ pages: parsed.pages }),
          );
        }
        if (tab === 'paste') importBtn.disabled = !parsed.count;
      }

      const pasteView = h(
        'div',
        { class: 'import-paste' },
        h(
          'div',
          { class: 'import-input' },
          h('div', { class: 'field' }, h('label', { for: 'imp-title' }, '问卷标题'), title),
          h(
            'div',
            { class: 'field import-text-field' },
            h('label', { for: 'imp-text' }, '题目内容'),
            text,
            h(
              'p',
              { class: 'field-hint', id: 'imp-help' },
              '每道题目单独占一行，下方紧跟其选项；不同题目之间留一个空行。行首加 * 表示必答题，使用 --- 可分页。',
            ),
          ),
        ),
        h('div', { class: 'import-side' }, h('div', { class: 'field-label' }, '预览'), preview),
      );

      /* ---- File ---- */
      const fileInput = h('input', { type: 'file', accept: '.json,application/json', class: 'sr-only', id: 'imp-file' });
      const fileInfo = h('div', { class: 'import-file-info', 'aria-live': 'polite' });
      const drop = h(
        'label',
        { class: 'dropzone', for: 'imp-file' },
        icon('upload', { size: 22 }),
        h('strong', null, '选择问卷文件'),
        h('span', { class: 'muted' }, '或拖放到此处。支持从问卷列表导出的问卷文件（.json）。'),
      );

      async function readFile(file) {
        fileSurvey = null;
        importBtn.disabled = true;
        if (!file) return;
        if (file.size > MAX_FILE) return showFileError('该文件体积过大，不是有效的问卷文件。');
        let data;
        try {
          data = JSON.parse(await file.text());
        } catch {
          return showFileError('该文件不是有效的问卷文件。');
        }
        const r = surveyFromFile(data);
        if (r.error) return showFileError(r.error);
        fileSurvey = r.survey;
        replace(
          fileInfo,
          h(
            'div',
            { class: 'import-file-ok' },
            icon('ok', { size: 18 }),
            h('div', null, h('strong', null, fileSurvey.title), h('p', { class: 'muted' }, `${plural(questionCount(fileSurvey), '道题')} · ${plural(fileSurvey.pages.length, '页')} · 来自 ${file.name}`)),
          ),
        );
        if (tab === 'file') importBtn.disabled = false;
      }

      function showFileError(message) {
        replace(fileInfo, h('div', { class: 'banner banner-error', role: 'alert' }, icon('alert'), h('span', { class: 'grow' }, message)));
      }

      fileInput.addEventListener('change', () => readFile(fileInput.files[0]));
      drop.addEventListener('dragover', (e) => {
        e.preventDefault();
        drop.classList.add('over');
      });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.classList.remove('over');
        readFile(e.dataTransfer.files[0]);
      });
      const fileView = h('div', { class: 'import-file' }, fileInput, drop, fileInfo);

      /* ---- Tabs ---- */
      const TABS = [
        ['paste', '粘贴题目'],
        ['file', '问卷文件'],
      ];
      function renderTabs() {
        replace(
          tabs,
          TABS.map(([id, label]) =>
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                id: `imp-tab-${id}`,
                'aria-selected': String(tab === id),
                'aria-controls': 'imp-panel',
                tabindex: tab === id ? '0' : '-1',
                onclick: () => switchTo(id),
                onkeydown: (e) => {
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                  e.preventDefault();
                  switchTo(tab === 'paste' ? 'file' : 'paste');
                  tabs.querySelector('[aria-selected="true"]').focus();
                },
              },
              label,
            ),
          ),
        );
      }
      function switchTo(id) {
        tab = id;
        renderTabs();
        panel.id = 'imp-panel';
        panel.setAttribute('aria-labelledby', `imp-tab-${id}`);
        replace(panel, id === 'paste' ? pasteView : fileView);
        importBtn.disabled = id === 'paste' ? !parsed.count : !fileSurvey;
      }

      importBtn.addEventListener('click', () => {
        if (tab === 'file') {
          if (fileSurvey) close(fileSurvey);
          return;
        }
        parsed = parseQuestions(text.value);
        if (!parsed.count) return;
        const survey = normalizeSurvey(makeSurvey({ title: title.value.trim() || '导入的问卷', pages: toSurveyPages(parsed) }));
        close(survey);
      });

      switchTo('paste');
      renderPastePreview();
      requestAnimationFrame(() => text.focus());

      return {
        body: h('div', { class: 'import' }, tabs, panel),
        foot: [h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, '取消'), importBtn],
      };
    },
  }).then((v) => v || null);
}
