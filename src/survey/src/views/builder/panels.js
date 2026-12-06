/**
 * The builder's side panels: Build (question types and starter questions),
 * Style (theme), Logic (overview of every rule) and Options (survey-wide
 * settings and closing screens).
 *
 * Panels redraw after edits made elsewhere (undo, canvas). Their own edits
 * use origin 'panel' (theme, toggles) or 'input' (typing), which they skip,
 * so a color picker or text field is never torn down while in use.
 */
import { h, replace, domId } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { toastError } from '../../lib/ui.js';
import {
  QUESTION_TYPES,
  THEME_PRESETS,
  FONTS,
  ANSWER_PRESETS,
  LOGIC_TYPES,
  makeQuestion,
  makeChoice,
  allQuestions,
} from '../../model/survey.js';
import * as edit from '../../model/edit.js';
import { isAnswerable, questionNumbers, OTHER_ID, NONE_ID } from '../../shared/runtime.js';
import { readableOn, safeHttpUrl } from '../../respond/render.js';

const preset = (id) => ANSWER_PRESETS.find((p) => p.id === id).items;
const choices = (labels) => labels.map((l) => makeChoice(l));

/** Ready-made questions people add all the time. */
export const STARTERS = [
  { label: '姓名', make: () => makeQuestion('text', { title: '请问您的姓名是？' }) },
  { label: '电子邮箱', make: () => makeQuestion('text', { title: '请问您的电子邮箱是？', validation: { kind: 'email', min: '', max: '', message: '' } }) },
  { label: '联系方式', make: () => makeQuestion('contact', { title: '我们该如何联系您？' }) },
  { label: '年龄段', make: () => makeQuestion('single', { title: '您的年龄段是？', choices: choices(preset('age')) }) },
  { label: '整体满意度', make: () => makeQuestion('rating', { title: '总体而言，您有多满意？', minLabel: '非常不满意', maxLabel: '非常满意' }) },
  { label: '推荐意愿', make: () => makeQuestion('nps', { title: '您有多大可能向朋友或同事推荐我们？' }) },
  { label: '易用性', make: () => makeQuestion('single', { title: '您觉得使用起来是否方便？', choices: choices(preset('easy5')) }) },
  { label: '使用频率', make: () => makeQuestion('single', { title: '您多久使用一次？', choices: choices(['每天', '每周几次', '大约每周一次', '每月几次', '更少']) }) },
  {
    label: '了解渠道',
    make: () => makeQuestion('single', {
      title: '您是如何了解到我们的？',
      choices: choices(['搜索引擎', '社交媒体', '朋友或同事推荐', '广告', '线下活动']),
      other: { enabled: true, label: '其他渠道（请注明）' },
    }),
  },
  {
    label: '多项评分',
    make: () => makeQuestion('matrix', {
      title: '您如何评价以下各项？',
      rows: choices(['产品质量', '性价比', '客户支持']),
      columns: preset('quality5').map((l, i) => ({ ...makeChoice(l), weight: i + 1 })),
    }),
  },
  { label: '开放反馈', make: () => makeQuestion('textarea', { title: '还有其他意见或建议想告诉我们吗？' }) },
  {
    label: '知情同意',
    // Saying no ends the survey there: nobody answers without agreeing.
    make: () => {
      const options = choices(['是的，我同意参与', '不，我不同意']);
      return makeQuestion('single', { title: '您是否同意参与本次问卷调查？', required: true, choices: options, logic: { [options[1].id]: { type: 'end' } } });
    },
  },
];

/* ---- Small builders ---- */

function section(title, ...children) {
  const id = domId('sec');
  return h('section', { class: 'panel-sec', 'aria-labelledby': id }, h('h3', { id }, title), children);
}

function switchRow(label, checked, onChange, fk, hint) {
  const id = domId('sw');
  return h('label', { class: 'switch', for: id },
    h('span', null, label, hint ? h('span', { class: 'field-hint block' }, hint) : null),
    h('input', { type: 'checkbox', role: 'switch', id, checked, 'data-fk': fk, onchange: (e) => onChange(e.target.checked) }));
}

function seg(label, value, options, onPick, fk) {
  return h('div', { class: 'field' }, h('span', { class: 'field-label', id: `${fk}-l` }, label),
    h('div', { class: 'seg', role: 'radiogroup', 'aria-labelledby': `${fk}-l` },
      options.map(([v, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), 'data-fk': `${fk}:${v}`, onclick: () => onPick(v) }, l))));
}

function textField(label, value, fk, onValue, { multiline = false, placeholder = '', maxlength = 300 } = {}) {
  const id = domId('tf');
  const control = multiline
    ? h('textarea', { class: 'textarea', id, rows: 3, maxlength, placeholder, 'data-fk': fk, oninput: (e) => onValue(e.target.value) })
    : h('input', { class: 'input', id, value, maxlength, placeholder, 'data-fk': fk, oninput: (e) => onValue(e.target.value) });
  if (multiline) control.value = value;
  return h('div', { class: 'field' }, h('label', { for: id }, label), control);
}

/**
 * The thank-you redirect, saying right away when the text is not a link
 * respondents can be sent to (one without https://, or with a space), which
 * would otherwise be dropped without a word.
 */
function redirectField(value, onValue) {
  const field = textField('提交后跳转至（选填）', value, 'ty-redirect', (v) => {
    onValue(v);
    check(v);
  }, { placeholder: 'https://example.com', maxlength: 2000 });
  const input = field.querySelector('input');
  const hint = h('p', { class: 'field-hint', id: domId('hint') }, '链接必须以 https:// 或 http:// 开头。');
  input.setAttribute('aria-describedby', hint.id);
  const check = (v) => {
    const bad = !!v.trim() && !safeHttpUrl(v);
    input.setAttribute('aria-invalid', String(bad));
    hint.classList.toggle('field-error', bad);
    hint.textContent = bad ? '这不是有效的完整链接，填答者不会被跳转。请以 https:// 开头。' : '链接必须以 https:// 或 http:// 开头。';
  };
  check(value || '');
  field.append(hint);
  return field;
}

/* ---- Contrast (WCAG relative luminance) ---- */

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((v) => v / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((acc, c, i) => acc + c * [0.2126, 0.7152, 0.0722][i], 0);
}

export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/* ---- Logo: downscale uploads so the survey stays small ---- */

async function logoDataUrl(file) {
  if (file.type === 'image/svg+xml') {
    if (file.size > 120_000) throw new Error('svg too large');
    const text = await file.text();
    return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(text)))}`;
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 480 / bitmap.width, 160 / bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  let url = canvas.toDataURL('image/png');
  if (url.length > 150_000) url = canvas.toDataURL('image/webp', 0.85);
  if (url.length > 150_000) url = canvas.toDataURL('image/jpeg', 0.8);
  if (url.length > 190_000) throw new Error('too large');
  return url;
}

/* ---- Panels ---- */

function buildPanel({ actions }) {
  const types = h('div', { class: 'type-grid' }, QUESTION_TYPES.map((t) => {
    const b = h('button', { type: 'button', class: 'type-item', draggable: 'true', title: t.hint, onclick: () => actions.addQuestion(t.type) },
      h('span', { class: 'type-icon' }, icon(t.icon, { size: 16 })), h('span', { class: 'type-label' }, t.label));
    b.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/x-qtype', t.type);
      e.dataTransfer.effectAllowed = 'copy';
    });
    return b;
  }));
  return [
    section('添加题目',
      h('p', { class: 'field-hint' }, '点击即可添加至所选题目之后，或直接拖拽到页面中。'),
      types),
    section('常用预设题',
      h('p', { class: 'field-hint' }, '常见调研题目，添加后可自由编辑。'),
      h('div', { class: 'starter-list' }, STARTERS.map((s) => h('button', { type: 'button', class: 'starter-q', onclick: () => actions.insertQuestion(s.make()) }, icon('plus', { size: 14 }), s.label)))),
    section('批量粘贴题目',
      h('p', { class: 'field-hint' }, '一次性将文本格式的题目和选项列表转为问卷题目。'),
      h('button', { type: 'button', class: 'btn btn-sm', onclick: () => actions.pasteQuestions() }, icon('clipboard', { size: 14 }), '粘贴题目列表')),
  ];
}

function stylePanel({ session, focus }) {
  const s = session.survey;
  const t = s.theme;
  // Color pickers coalesce and skip redraws while dragging; everything
  // else redraws so the panel shows the new state.
  const setTheme = (p, coalesce) => session.apply((x) => edit.setTheme(x, p), coalesce ? { origin: 'panel', coalesce } : {});

  const presets = h('div', { class: 'preset-grid', role: 'radiogroup', 'aria-label': '主题预设' }, THEME_PRESETS.map((p) =>
    h('button', {
      type: 'button',
      role: 'radio',
      class: 'preset',
      'aria-checked': String(t.preset === p.id),
      'data-fk': `preset:${p.id}`,
      style: { '--p-bg': p.background, '--p-surface': p.surface, '--p-accent': p.accent, '--p-text': p.text },
      onclick: () => session.apply((x) => edit.setTheme(x, { preset: p.id, accent: p.accent, background: p.background, surface: p.surface, text: p.text, font: p.font })),
    }, h('span', { class: 'preset-swatch', 'aria-hidden': 'true' }, h('span', { class: 'preset-card' }, h('span', { class: 'preset-line' }), h('span', { class: 'preset-dot' }))), h('span', { class: 'preset-name' }, p.name))));

  const colorRow = (key, label) => {
    const id = domId('c');
    return h('div', { class: 'color-row' },
      h('label', { for: id }, label),
      h('input', { type: 'color', id, value: t[key], 'data-fk': `color:${key}`, oninput: (e) => setTheme({ [key]: e.target.value, preset: 'custom' }, `color:${key}`), onchange: () => rerender() }),
      h('code', null, t[key]));
  };
  const textOnSurface = contrast(t.text, t.surface);
  const textOnBg = contrast(t.text, t.background);
  const accentOnSurface = contrast(t.accent, t.surface);
  const warnings = [];
  if (textOnSurface < 4.5) warnings.push(`题目区域的文字对比度较低（${textOnSurface.toFixed(1)}:1，建议达到 4.5:1）。`);
  if (textOnBg < 4.5) warnings.push(`背景区域的文字对比度较低（${textOnBg.toFixed(1)}:1）。`);
  if (accentOnSurface < 3) warnings.push(`强调色在题目区域不够清晰（${accentOnSurface.toFixed(1)}:1，建议达到 3:1）。`);

  // Opened from the Upload button, never focused itself: focus stays on the
  // button through the redraw, and the page does not scroll to the input.
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml',
    hidden: true,
    onchange: async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        setTheme({ logo: await logoDataUrl(file) });
      } catch (err) {
        // Pictures of any size are scaled down; only an SVG has a limit.
        toastError(
          String(err && err.message) === 'svg too large'
            ? '该 SVG 文件过大（超过 120 KB），请尝试更简洁的 SVG 或使用 PNG / JPEG。'
            : '无法使用该图片，请尝试 PNG、JPEG、WebP 或 SVG 文件。',
        );
      }
    },
  });
  let rerender = () => {};
  const node = h('div', null,
    section('主题', presets),
    section('配色',
      colorRow('accent', '强调色'),
      colorRow('background', '背景色'),
      colorRow('surface', '题目卡片色'),
      colorRow('text', '文字色'),
      h('div', { class: 'contrast-preview', style: { background: t.surface, color: t.text, borderColor: t.background } },
        h('span', null, '示例文字'), h('span', { class: 'contrast-btn', style: { background: t.accent, color: readableOn(t.accent) } }, '按钮')),
      warnings.length ? h('div', { class: 'banner banner-warn small', role: 'note' }, icon('alert', { size: 14 }), h('div', null, warnings.map((w) => h('p', null, w)))) : null),
    section('字体与外观',
      h('div', { class: 'field' }, h('label', { for: 'font-sel' }, '字体'),
        h('select', { class: 'select', id: 'font-sel', 'data-fk': 'font', onchange: (e) => setTheme({ font: e.target.value }) },
          FONTS.map((f) => h('option', { value: f.id, selected: f.id === t.font }, f.label)))),
      seg('圆角风格', t.radius, [['sharp', '直角'], ['soft', '柔和'], ['round', '圆润']], (v) => setTheme({ radius: v }), 'radius'),
      seg('选项样式', t.answerStyle, [['classic', '经典'], ['tiles', '卡片']], (v) => setTheme({ answerStyle: v }), 'answers')),
    section('徽标',
      t.logo ? h('div', { class: `logo-preview logo-${t.logoAlign}` }, h('img', { src: t.logo, alt: '当前徽标' })) : h('p', { class: 'field-hint' }, '显示在问卷标题上方，支持 PNG、JPEG、WebP 或 SVG。'),
      h('div', { class: 'field-row' },
        fileInput,
        h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'logo-upload', onclick: () => fileInput.click() }, icon('upload', { size: 14 }), t.logo ? '替换' : '上传徽标'),
        t.logo ? h('button', { type: 'button', class: 'btn btn-sm btn-ghost btn-danger', onclick: () => {
          setTheme({ logo: '' });
          // This button goes with the logo: on to uploading another.
          requestAnimationFrame(() => document.querySelector('[data-fk="logo-upload"]')?.focus());
        } }, '移除') : null),
      t.logo ? seg('对齐方式', t.logoAlign, [['left', '左对齐'], ['center', '居中'], ['right', '右对齐']], (v) => setTheme({ logoAlign: v }), 'logo-align') : null),
  );
  if (focus === 'logo') requestAnimationFrame(() => node.querySelector('[data-fk="logo-upload"]')?.focus());
  return { node, setRerender: (fn) => (rerender = fn) };
}

function logicPanel({ session, actions }) {
  const s = session.survey;
  const numbers = questionNumbers(s);
  const all = allQuestions(s);
  const pageOptions = (pi, value) => [
    h('option', { value: '', selected: !value }, pi < s.pages.length - 1 ? '下一页（默认）' : '结束问卷（默认）'),
    ...s.pages.map((p, i) => (i > pi ? h('option', { value: `page:${p.id}`, selected: value === `page:${p.id}` }, `第 ${i + 1} 页${p.title ? `：${p.title.slice(0, 30)}` : ''}`) : null)),
    // The last page ends the survey anyway: one "End of survey" is enough,
    // unless this one is already chosen.
    pi < s.pages.length - 1 || value === 'end' ? h('option', { value: 'end', selected: value === 'end' }, '结束问卷（提交）') : null,
    h('option', { value: 'disqualify', selected: value === 'disqualify' }, '不符合条件（终止）'),
  ];
  const pagesSec = section('页面跳转逻辑',
    h('p', { class: 'field-hint' }, '设置每页完成后的跳转目标。若本页触发了题目跳转逻辑，则以题目逻辑为准。'),
    s.pages.map((p, pi) => {
      const v = !p.logic ? '' : p.logic.type === 'page' ? `page:${p.logic.pageId}` : p.logic.type;
      const id = domId('pl');
      return h('div', { class: 'field' },
        h('label', { for: id }, `完成第 ${pi + 1} 页后${p.title ? `：${p.title}` : ''}`),
        h('select', { class: 'select select-sm', id, 'data-fk': `pl:${p.id}`, onchange: (e) => {
          const val = e.target.value;
          const logic = !val ? null : val.startsWith('page:') ? { type: 'page', pageId: val.slice(5) } : { type: val };
          session.apply((x) => edit.updatePage(x, p.id, { logic }));
        } }, pageOptions(pi, v)));
    }));
  const rules = all.filter((q) => q.logic || q.display);
  const label = (q, cid) => {
    if (cid === OTHER_ID) return (q.other && q.other.label) || '其他';
    if (cid === NONE_ID) return (q.none && q.none.label) || '以上都不是';
    const c = (q.choices || []).find((x) => x.id === cid);
    return c ? c.label : '已删除的选项';
  };
  const target = (t) => (t.type === 'end' ? '结束问卷' : t.type === 'disqualify' ? '不符合条件（终止）' : `第 ${s.pages.findIndex((p) => p.id === t.pageId) + 1} 页`);
  const rulesSec = section('题目逻辑规则',
    rules.length
      ? h('ul', { class: 'rule-list' }, rules.map((q) => h('li', null,
          h('button', { type: 'button', class: 'rule-q', onclick: () => actions.edit(q.id, q.logic ? 'logic' : 'options') },
            h('strong', null, isAnswerable(q) ? `Q${numbers[q.id]}` : '文本'), ` ${q.title || '未命名'}`),
          q.logic ? h('ul', null, Object.entries(q.logic).map(([cid, t]) => h('li', null, `选择“${label(q, cid)}”时跳转至${target(t)}`))) : null,
          q.display ? h('p', { class: 'field-hint' }, '已设置显示条件') : null)))
      : h('p', { class: 'field-hint' }, '暂无规则。打开单选、多选或下拉题的“逻辑”标签页可设置跳转规则，或在任意题目的“选项”中添加显示条件。'),
    h('div', { class: 'field-hint' }, (() => {
      const n = all.filter((q) => LOGIC_TYPES.includes(q.type)).length;
      return `当前有 ${n} 道题目支持设置跳转逻辑。`;
    })()));
  const shuffleSec = section('题目顺序',
    s.pages.map((p, pi) => switchRow(`随机排列第 ${pi + 1} 页的题目`, p.randomize, (v) => session.apply((x) => edit.updatePage(x, p.id, { randomize: v }), { origin: 'panel' }), `rnd:${p.id}`)));
  return [pagesSec, rulesSec, shuffleSec];
}

function optionsPanel({ session }) {
  const o = session.survey.options;
  const setOpt = (p, opts = {}) => session.apply((x) => edit.setOptions(x, p), opts);
  const typed = (key) => ({ origin: 'input', coalesce: `opt:${key}` });
  return [
    section('呈现方式',
      seg('展示模式', o.format, [['classic', '整页展示'], ['focus', '逐题展示']], (v) => setOpt({ format: v }), 'format'),
      seg('进度条', o.progressBar, [['top', '顶部'], ['bottom', '底部'], ['off', '关闭']], (v) => setOpt({ progressBar: v }), 'progress')),
    section('显示设置',
      switchRow('显示题号', o.numbering, (v) => setOpt({ numbering: v }), 'numbering'),
      switchRow('用 * 标记必答题', o.requiredMark, (v) => setOpt({ requiredMark: v }), 'requiredMark'),
      switchRow('显示页面标题', o.pageTitles, (v) => setOpt({ pageTitles: v }), 'pageTitles'),
      switchRow('允许填答者返回上一页', o.allowBack, (v) => setOpt({ allowBack: v }), 'allowBack')),
    section('按钮文案',
      h('div', { class: 'grid3' },
        textField('上一步', o.buttons.prev, 'btn-prev', (v) => setOpt({ buttons: { ...session.survey.options.buttons, prev: v } }, typed('prev')), { maxlength: 40 }),
        textField('下一步', o.buttons.next, 'btn-next', (v) => setOpt({ buttons: { ...session.survey.options.buttons, next: v } }, typed('next')), { maxlength: 40 }),
        textField('提交', o.buttons.done, 'btn-done', (v) => setOpt({ buttons: { ...session.survey.options.buttons, done: v } }, typed('done')), { maxlength: 40 }))),
    section('感谢页',
      textField('标题', o.thankYou.title, 'ty-title', (v) => setOpt({ thankYou: { ...session.survey.options.thankYou, title: v } }, typed('tyt'))),
      textField('正文说明', o.thankYou.message, 'ty-msg', (v) => setOpt({ thankYou: { ...session.survey.options.thankYou, message: v } }, typed('tym')), { multiline: true, maxlength: 3000 }),
      redirectField(o.thankYou.redirect, (v) => setOpt({ thankYou: { ...session.survey.options.thankYou, redirect: v.trim() } }, typed('tyr')))),
    section('不符合条件页',
      h('p', { class: 'field-hint' }, '当跳转逻辑判定填答者不符合条件时展示此页面。'),
      textField('标题', o.disqualify.title, 'dq-title', (v) => setOpt({ disqualify: { ...session.survey.options.disqualify, title: v } }, typed('dqt'))),
      textField('正文说明', o.disqualify.message, 'dq-msg', (v) => setOpt({ disqualify: { ...session.survey.options.disqualify, message: v } }, typed('dqm')), { multiline: true, maxlength: 3000 })),
    section('问卷已关闭提示',
      textField('问卷关闭时显示的提示语', o.closedMessage, 'closed-msg', (v) => setOpt({ closedMessage: v }, typed('closed')), { multiline: true, maxlength: 1000 })),
  ];
}

export const PANELS = [
  { id: 'build', label: '构建', icon: 'plus' },
  { id: 'style', label: '样式', icon: 'palette' },
  { id: 'logic', label: '逻辑', icon: 'logic' },
  { id: 'options', label: '设置', icon: 'settings' },
];

/**
 * A panel host: render(kind) draws the panel; refresh(change) redraws it
 * after outside edits, keeping focus on the same control.
 */
export function createPanelHost({ session, actions }) {
  const node = h('div', { class: 'panel-body scroll' });
  let kind = null;
  let focus = null;

  function draw() {
    const active = document.activeElement;
    const fk = active && node.contains(active) ? active.dataset.fk : null;
    let content;
    if (kind === 'build') content = buildPanel({ actions });
    else if (kind === 'style') {
      const r = stylePanel({ session, focus });
      r.setRerender(draw);
      content = r.node;
    } else if (kind === 'logic') content = logicPanel({ session, actions });
    else if (kind === 'options') content = optionsPanel({ session });
    focus = null;
    const scroll = node.scrollTop;
    replace(node, content);
    node.scrollTop = scroll;
    if (fk) node.querySelector(`[data-fk="${CSS.escape(fk)}"]`)?.focus();
  }

  return {
    node,
    get kind() {
      return kind;
    },
    show(k, focusTarget = null) {
      kind = k;
      focus = focusTarget;
      node.scrollTop = 0;
      draw();
    },
    refresh(change = {}) {
      if (!kind || kind === 'build') return;
      if (change.origin === 'input' || change.origin === 'panel') return;
      draw();
    },
  };
}
