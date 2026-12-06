/**
 * Draft a survey with AI: describe the goal, optionally steer length,
 * audience and tone, review an outline of the draft, then create it. Every
 * state has a way out: generation can be cancelled, errors offer a retry,
 * and a hung request times out instead of spinning forever.
 */
import '../styles/create.css';
import { h, replace, announce } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openDialog } from '../lib/ui.js';
import { plural } from '../lib/format.js';
import { questionCount } from '../model/survey.js';
import { generateSurvey } from '../model/ai.js';
import { surveyOutline } from './templates-dialog.js';

const TIMEOUT_MS = 90_000;

function errorMessage(err) {
  if (err && err.name === 'AbortError') return '';
  const msg = String((err && (err.message || err.error || err.code)) || '');
  if (/insufficient|funds|credit|quota|limit/i.test(msg)) return '当前账户的 AI 额度已用完，请稍后再试。';
  if (/network|fetch|connection|offline/i.test(msg)) return '无法连接到 AI 服务，请检查网络连接后重试。';
  if (/JSON|survey|usable|empty/i.test(msg)) return 'AI 返回的内容无法解析为问卷，请重试或补充更多细节。';
  return '起草问卷时出现问题，请重试。';
}

export function openAiDialog(app, prompt = '') {
  const ai = app && app.backend ? app.backend.ai : null;
  let controller = null;

  return openDialog({
    title: '用 AI 起草问卷',
    className: 'ai-dialog',
    build: (close) => {
      if (!ai) {
        return {
          body: h(
            'div',
            { class: 'ai-unavailable' },
            h('div', { class: 'empty-icon' }, icon('sparkles', { size: 22 })),
            h('p', null, '使用 AI 起草问卷需要登录账号。登录后即可描述你的调研目标，由 AI 自动生成初稿。'),
            h('p', { class: 'muted' }, '你也可以先从模板开始，或直接导入已有题目。'),
          ),
          foot: h('button', { type: 'button', class: 'btn btn-primary', autofocus: true, onclick: () => close(null) }, '关闭'),
        };
      }

      let result = null;
      const goal = h('textarea', {
        class: 'textarea',
        id: 'ai-goal',
        rows: '4',
        maxlength: '2000',
        placeholder: '例如：了解客户对我们新推出的配送服务的满意度，以及哪些改进能促使他们更频繁下单。',
        required: true,
      });
      goal.value = prompt || '';
      const count = h(
        'select',
        { class: 'select', id: 'ai-count' },
        h('option', { value: '0' }, '由 AI 决定'),
        [5, 10, 15, 20].map((n) => h('option', { value: String(n) }, `约 ${n} 题`)),
      );
      const audience = h('input', { class: 'input', id: 'ai-audience', maxlength: '200', placeholder: '客户、员工、学生…' });
      const tone = h(
        'select',
        { class: 'select', id: 'ai-tone' },
        [
          ['neutral', '中性客观'],
          ['friendly', '友好亲切'],
          ['formal', '正式严谨'],
          ['playful', '轻松活泼'],
        ].map(([v, label]) => h('option', { value: v }, label)),
      );
      const formError = h('p', { class: 'ai-field-error', role: 'alert' });
      const form = h(
        'form',
        { class: 'ai-form', onsubmit: (e) => (e.preventDefault(), generate()) },
        h('div', { class: 'field' }, h('label', { for: 'ai-goal' }, '你想了解什么？'), goal, formError),
        h(
          'div',
          { class: 'ai-row' },
          h('div', { class: 'field' }, h('label', { for: 'ai-count' }, '题目数量'), count),
          h('div', { class: 'field' }, h('label', { for: 'ai-audience' }, '受众对象（选填）'), audience),
          h('div', { class: 'field' }, h('label', { for: 'ai-tone' }, '语气风格'), tone),
        ),
        h('p', { class: 'field-hint' }, 'AI 生成的初稿可能存在偏差。在发布分享前，你可以自由编辑每一道题目。'),
      );
      const body = h('div', { class: 'ai-body' });
      const foot = h('div', { class: 'ai-foot' });

      function showForm() {
        result = null;
        replace(body, form);
        replace(
          foot,
          h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, '取消'),
          h('button', { type: 'button', class: 'btn btn-primary', onclick: () => form.requestSubmit() }, icon('sparkles', { size: 14 }), '生成'),
        );
        requestAnimationFrame(() => goal.focus());
      }

      async function generate() {
        const text = goal.value.trim();
        if (text.length < 4) {
          formError.textContent = '请更详细地描述你的调研目标。';
          goal.setAttribute('aria-invalid', 'true');
          goal.focus();
          return;
        }
        formError.textContent = '';
        goal.removeAttribute('aria-invalid');
        controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), TIMEOUT_MS);
        replace(
          body,
          h('div', { class: 'ai-loading', role: 'status' }, h('div', { class: 'spinner' }), h('p', null, '正在为你起草问卷…'), h('p', { class: 'muted' }, '通常需要 10 至 30 秒。')),
        );
        const stop = h('button', { type: 'button', class: 'btn', onclick: () => controller && controller.abort() }, '停止');
        replace(foot, stop);
        // Generate is gone with the old footer: keep focus in the dialog.
        stop.focus();
        const signal = controller.signal;
        try {
          const request = generateSurvey(ai, text, { questions: Number(count.value), audience: audience.value.trim(), tone: tone.value === 'neutral' ? '' : tone.value }, { signal });
          request.catch(() => {});
          // Race the abort too: Stop and the timeout must work even if the SDK
          // ignores the signal and keeps waiting.
          const aborted = new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason || new DOMException('Aborted', 'AbortError')), { once: true });
          });
          result = await Promise.race([request, aborted]);
          showResult();
        } catch (err) {
          const timedOut = signal.aborted && signal.reason && signal.reason.name === 'TimeoutError';
          if (signal.aborted && !timedOut) {
            showForm();
            announce('已停止生成');
            return;
          }
          showError(timedOut ? 'AI 响应超时，请重试。' : errorMessage(err));
        } finally {
          clearTimeout(timer);
          controller = null;
        }
      }

      function showError(message) {
        replace(
          body,
          h('div', { class: 'banner banner-error', role: 'alert' }, icon('alert'), h('span', { class: 'grow' }, message)),
          form,
        );
        const retry = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => form.requestSubmit() }, icon('refresh', { size: 14 }), '重试');
        replace(foot, h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, '取消'), retry);
        retry.focus();
      }

      function showResult() {
        const n = questionCount(result);
        replace(
          body,
          h(
            'div',
            { class: 'ai-result' },
            h('div', { class: 'ai-result-head' }, h('h3', { tabindex: '-1' }, result.title), h('p', { class: 'muted' }, `${plural(n, '道题')} · ${plural(result.pages.length, '页')}`)),
            result.description ? h('p', { class: 'tpl-intro' }, result.description) : null,
            h('div', { class: 'ai-outline scroll' }, surveyOutline(result)),
          ),
        );
        replace(
          foot,
          h('button', { type: 'button', class: 'btn', onclick: showForm }, '修改需求'),
          h('button', { type: 'button', class: 'btn', onclick: () => generate() }, icon('refresh', { size: 14 }), '重新生成'),
          h('button', { type: 'button', class: 'btn btn-primary', onclick: () => close(result) }, '创建问卷'),
        );
        body.querySelector('h3').focus();
        announce(`初稿已就绪，共 ${plural(n, '道题')}`);
      }

      showForm();
      return { body, foot };
    },
  }).then((v) => {
    // Closing the dialog mid-request (Escape) abandons the request.
    if (controller) controller.abort();
    return v || null;
  });
}
