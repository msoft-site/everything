/**
 * Admin: the rules that shape how work flows. Macros (saved replies and
 * actions), shared views, triggers, custom ticket fields and service level
 * targets. Each section is a list with an editor; editors are deep-linked
 * (#/admin/<section>/<id> or /new) so the browser's back button works.
 */
import './admin-rules.css';
import { h, clear, uid, debounce, announce, composing } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openMenu } from '../ui/popover.js';
import { confirmDialog } from '../ui/dialog.js';
import { selectField, emptyState } from '../ui/components.js';
import { createEditor } from '../ui/editor.js';
import { toast, toastError } from '../ui/toast.js';
import { go } from '../ui/router.js';
import { guardUnsaved } from './admin-common.js';
import { SYSTEM_VIEWS, DEFAULT_COLUMNS, DEFAULT_SLA, inView, renderPlaceholders } from '../shared/rules.js';
import { PRIORITIES, PRIORITY_LABEL, FIELD_TYPES } from '../shared/model.js';
import { escapeHtml, sanitizeHtml } from '../shared/html.js';
import { app } from '../app.js';
import { COLUMNS, GROUPS } from './ticket-table.js';
import { conditionBuilder, actionBuilder, placeholderButton, customFields, names } from './rules-builders.js';
import {
  newId, describeConditions, describeActions, describeTrigger, validateMacro, validateView, validateTrigger,
  validateField, optionValue, move, duplicateTitle, splitMinutes, joinMinutes, formatMinutes,
} from './rules-logic.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ------------------------------------------------------------- pieces */

function head(title, desc, ...actions) {
  return h('header.ar-head',
    h('div.ar-head-text', h('h1#admin-title.ar-title', title), desc ? h('p.ar-desc', desc) : null),
    actions.length ? h('div.ar-head-actions', actions) : null);
}

function switchInput({ checked, label, onChange, id = uid('sw') }) {
  return h(`input#${id}.switch`, { type: 'checkbox', role: 'switch', checked: !!checked, 'aria-label': label, onchange: (e) => onChange(e.target.checked) });
}

function moreButton(label, items) {
  const btn = h('button.icon-btn', { type: 'button', 'aria-label': label, title: '更多操作', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openMenu(btn, items(), { align: 'end', label }) }, icon('ellipsis', { size: 18 }));
  return btn;
}

function searchBox(placeholder, onInput) {
  const id = uid('q');
  const input = h(`input#${id}.input`, { type: 'search', placeholder, autocomplete: 'off', oninput: debounce(() => onInput(input.value.trim().toLowerCase()), 80) });
  return h('div.search-input.ar-search', h('label.sr-only', { for: id }, placeholder), icon('search', { size: 14 }), input);
}

function callout(glyph, ...content) {
  return h('div.ar-callout', icon(glyph, { size: 16 }), h('div', content));
}

async function saveKind(kind, list, message, { undo = null } = {}) {
  try {
    await app.saveConfig(kind, list);
    if (message) {
      toast(message, {
        kind: 'success',
        action: undo ? { label: '撤销', run: () => app.saveConfig(kind, undo).then(() => toast('已恢复。')).catch(toastError) } : null,
      });
    }
    return true;
  } catch (e) {
    toastError(e);
    return false;
  }
}

/**
 * Change a settings list, one change at a time per kind, each applied to
 * the list as the last save left it. Quick toggles, moves and deletes would
 * otherwise each start from the same old copy and undo one another.
 */
const pending = {};
function editList(kind, edit, message, opts) {
  const run = () => saveKind(kind, edit(app.replica.cfg[kind] || []), message, opts);
  pending[kind] = (pending[kind] || Promise.resolve()).then(run, run);
  return pending[kind];
}

function byId(list, id, d) {
  const i = list.findIndex((x) => x.id === id);
  return i === -1 ? list : move(list, i, d);
}

/**
 * An editor page: sticky bar with back, title and save; a body for fields.
 * `getDraft()` compared with its value at `ready()` drives the unsaved state.
 */
function editorFrame(root, { backTo, backLabel, title, isNew, getDraft, onSave, extra = null }) {
  let baseline = null;
  const error = h('div.ar-error', { role: 'alert', hidden: true });
  const status = h('span.ar-dirty', { 'aria-live': 'polite' });
  const save = h('button.btn.btn-primary', { type: 'submit', form: undefined }, isNew ? '创建' : '保存');
  const cancel = h('button.btn', { type: 'button', onclick: () => leave() }, '取消');
  const body = h('div.ar-editor-body');
  const form = h('form.ar-editor', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      await submit();
    },
    oninput: () => refresh(),
    onchange: () => refresh(),
  },
  h('div.ar-editor-bar',
    h('button.icon-btn', { type: 'button', 'aria-label': `返回${backLabel}`, title: `返回${backLabel}`, onclick: () => leave() }, icon('arrow-left', { size: 18 })),
    h('div.ar-editor-title', h('span.ar-crumb', backLabel), h('h1#admin-title', title)),
    status, extra, cancel, save),
  error,
  body);
  root.append(form);

  function changed() {
    return baseline !== null && JSON.stringify(getDraft()) !== baseline;
  }

  // Leaving with unsaved changes asks first, however the agent leaves. The
  // guard retires itself once the editor is gone.
  const unguard = guardUnsaved(() => {
    if (!form.isConnected) {
      unguard();
      return false;
    }
    return changed();
  });

  function refresh() {
    status.textContent = !isNew && changed() ? '有未保存的更改' : '';
    save.disabled = !isNew && !changed();
  }

  function leave() {
    go(backTo);
  }

  async function submit() {
    error.hidden = true;
    save.disabled = true;
    const label = save.textContent;
    save.textContent = '正在保存';
    try {
      const before = location.hash;
      const problem = await onSave();
      // A save that moved on succeeded: what is on screen is now saved.
      if (!problem && location.hash !== before) baseline = JSON.stringify(getDraft());
      if (problem) {
        error.hidden = false;
        clear(error);
        error.append(icon('triangle-alert', { size: 16 }), h('span', problem));
        // The error box is an alert: screen readers read it once as it appears.
        error.scrollIntoView({ block: 'nearest' });
      }
    } finally {
      save.textContent = label;
      if (form.isConnected) refresh();
    }
  }

  return {
    body,
    refresh,
    form,
    /** Call once the editor is built: what counts as "no changes". */
    ready() {
      baseline = JSON.stringify(getDraft());
      refresh();
    },
  };
}

function textField(labelText, value, { onInput, hint = null, placeholder = '', maxlength = 120, required = false } = {}) {
  const id = uid('tf');
  const input = h(`input#${id}.input`, { type: 'text', value: value || '', placeholder, maxlength, required, 'aria-required': required ? 'true' : undefined, oninput: (e) => onInput(e.target.value) });
  return { el: h('div.field', h('label.field-label', { for: id }, labelText, required ? h('span.ar-req', { 'aria-hidden': 'true' }, '*') : null), input, hint ? h('p.field-hint', hint) : null), input };
}

function editorSection(title, desc, ...body) {
  const id = uid('sec');
  return h('section.ar-section', { 'aria-labelledby': id },
    h('div.ar-section-head', h(`h2#${id}`, title), desc ? h('p.ar-section-desc', desc) : null),
    h('div.ar-section-body', body));
}

function activeRow(checked, onChange, labelText = '启用', desc = '') {
  const id = uid('act');
  return h('div.ar-toggle-row', h('div', h('label.field-label', { for: id }, labelText), desc ? h('p.field-hint', desc) : null), switchInput({ id, checked, label: labelText, onChange }));
}

/** A visible label for a select-like button that still reads its value. */
function selectBlock(text, btn) {
  const labelId = uid('lbl');
  const value = btn.querySelector('.value');
  if (value) {
    value.id ||= uid('val');
    btn.setAttribute('aria-labelledby', `${labelId} ${value.id}`);
  }
  return h('div.field', h(`span#${labelId}.field-label`, text), btn);
}

function notAdmin(root) {
  root.append(emptyState({ glyph: 'shield', title: '仅限管理员访问', text: '请联系此服务台的管理员更改这些设置。' }));
}

/* ------------------------------------------------------------- macros */

function macroSummary(m) {
  const acts = describeActions(m.actions, names(), customFields());
  if (m.comment?.html) acts.push(m.comment.public ? '添加公开回复' : '添加内部备注');
  return acts.join(' · ') || '暂未配置动作';
}

function macrosList(root) {
  const list = () => app.replica.cfg.macros || [];
  let q = '';
  const items = h('ul.ar-list', { 'aria-label': '快捷宏' });
  const count = h('p.ar-count');
  root.append(
    head('快捷宏', '预设的常用回复与工单动作，客服可一键应用到工单中。支持使用占位符自动填充个性化内容。',
      h('a.btn.btn-primary', { href: '#/admin/macros/new' }, icon('plus', { size: 15 }), '新建宏')),
    h('div.ar-toolbar', searchBox('搜索宏', (v) => { q = v; paint(); })),
    items, count,
  );
  function paint() {
    clear(items);
    const all = list();
    const shown = all.filter((m) => !q || `${m.title} ${m.desc || ''}`.toLowerCase().includes(q));
    count.textContent = all.length ? `显示 ${shown.length} / 共 ${all.length} 个宏` : '';
    if (!all.length) {
      items.append(h('li', emptyState({ glyph: 'zap', title: '暂无快捷宏', text: '为常用回复创建宏，例如询问更多细节或关闭已解决的请求。', action: h('a.btn.btn-primary', { href: '#/admin/macros/new' }, '创建宏') })));
      return;
    }
    if (!shown.length) items.append(h('li.ar-none', '没有匹配搜索条件的宏。'));
    for (const m of shown) {
      items.append(h(`li.ar-item${m.active === false ? '.inactive' : ''}`,
        h('a.ar-item-main', { href: `#/admin/macros/${m.id}` },
          h('span.ar-item-icon', icon(m.comment?.html ? (m.comment.public ? 'reply' : 'lock') : 'zap', { size: 16 })),
          h('span.ar-item-text', h('span.ar-item-title', m.title, m.active === false ? h('span.badge', '已停用') : null), h('span.ar-item-sub', m.desc || macroSummary(m)))),
        switchInput({ checked: m.active !== false, label: `启用${m.title}`, onChange: (on) => editList('macros', (l) => l.map((x) => (x.id === m.id ? { ...x, active: on } : x)), on ? `已启用“${m.title}”。` : `已停用“${m.title}”。`) }),
        moreButton(`${m.title} 的操作`, () => [
          { label: '编辑', icon: 'pencil', run: () => go(`/admin/macros/${m.id}`) },
          { label: '复制', icon: 'copy', run: () => duplicate(m) },
          { separator: true },
          { label: '删除', icon: 'trash', danger: true, run: () => remove(m) },
        ])));
    }
  }
  async function duplicate(m) {
    const copy = { ...clone(m), id: newId(), title: duplicateTitle(m.title, list()) };
    if (await editList('macros', (l) => [...l, copy], `已复制“${m.title}”。`)) go(`/admin/macros/${copy.id}`);
  }
  async function remove(m) {
    const ok = await confirmDialog({ title: `确定删除“${m.title}”吗？`, message: '删除后，客服将无法再应用此宏。', confirmLabel: '删除宏', danger: true });
    if (!ok) return;
    const before = clone(list());
    await editList('macros', (l) => l.filter((x) => x.id !== m.id), `已删除“${m.title}”。`, { undo: before });
  }
  const onChange = (e) => {
    if (!e.detail?.kinds || e.detail.kinds.has('c')) repaintKeepingFocus(root, paint);
  };
  app.replica.addEventListener('change', onChange);
  paint();
  return () => app.replica.removeEventListener('change', onChange);
}

function sampleData() {
  const t = [...app.replica.tickets.values()].find((x) => app.replica.users.get(x.requester)) || null;
  const requester = t ? app.replica.users.get(t.requester) : { name: '张明', email: 'zhangming@example.com' };
  return {
    ticket: t || { id: 1042, subject: '无法登录账户', status: 'open', priority: 'normal' },
    requester,
    agent: app.me || { name: '您' },
    desk: app.replica.meta || { name: '客服服务台' },
    link: app.helpCenterUrl() ? `${app.helpCenterUrl()}/requests/${t?.id || 1042}` : 'https://help.example.com/requests/1042',
  };
}

function macroEditor(root, id) {
  const isNew = id === 'new';
  const existing = (app.replica.cfg.macros || []).find((m) => m.id === id);
  if (!isNew && !existing) {
    root.append(emptyState({ glyph: 'zap', title: '此宏已不存在', action: h('a.btn', { href: '#/admin/macros' }, '返回快捷宏') }));
    return null;
  }
  const original = existing ? clone(existing) : { id: newId(), title: '', desc: '', active: true, actions: [], comment: null };
  const draft = clone(original);
  // Most macros are replies, so a new one starts with the comment on.
  let commentOn = isNew || !!draft.comment?.html;
  let commentPublic = draft.comment ? draft.comment.public !== false : true;

  const frame = editorFrame(root, {
    backTo: '/admin/macros', backLabel: '快捷宏', title: isNew ? '新建宏' : original.title, isNew,
    getDraft: () => current(),
    onSave: async () => {
      const value = current();
      const problem = validateMacro(value);
      if (problem) return problem;
      const list = clone(app.replica.cfg.macros || []);
      const i = list.findIndex((m) => m.id === value.id);
      if (i === -1) list.push(value);
      else list[i] = value;
      if (await saveKind('macros', list, isNew ? `已创建“${value.title}”。` : `已保存“${value.title}”。`)) go('/admin/macros');
      return null;
    },
  });

  function current() {
    const html = commentOn ? editor.getHtml() : '';
    return { ...draft, title: draft.title.trim(), desc: (draft.desc || '').trim(), comment: html ? { html, public: commentPublic } : null };
  }

  const title = textField('名称', draft.title, { onInput: (v) => { draft.title = v; }, placeholder: '例如：询问更多详情', required: true });
  const desc = textField('说明', draft.desc, { onInput: (v) => { draft.desc = v; }, placeholder: '适用场景说明（可选）', maxlength: 300, hint: '帮助团队成员快速挑选合适的宏。' });
  const actions = actionBuilder({ kind: 'macro', value: draft.actions, onChange: (v) => { draft.actions = v; frame.refresh(); }, emptyText: '暂无动作。宏也可以仅用于插入回复内容。' });

  const preview = h('div.ar-preview-body.prose', { 'aria-live': 'polite' });
  let editor = null;
  editor = createEditor({ label: '宏回复内容', placeholder: '{{requester.first_name}}，您好：...', minHeight: 140, onChange: () => { if (!editor) return; paintPreview(); frame.refresh(); } });
  if (draft.comment?.html) editor.setHtml(draft.comment.html);
  const insertPh = placeholderButton(() => null, { onInsert: (code) => editor.insertHtml(escapeHtml(code)) });

  const modeName = uid('mode');
  const modeGroup = h('div.ar-segment', { role: 'radiogroup', 'aria-label': '回复类型' },
    [['public', 'reply', '公开回复'], ['internal', 'lock', '内部备注']].map(([v, ic, label]) => {
      const rid = uid('r');
      return h('label.ar-seg', { for: rid },
        h(`input#${rid}`, { type: 'radio', name: modeName, value: v, checked: (v === 'public') === commentPublic, onchange: () => { commentPublic = v === 'public'; commentWrap.classList.toggle('internal', !commentPublic); frame.refresh(); } }),
        icon(ic, { size: 14 }), label);
    }));
  const commentWrap = h(`div.ar-comment${commentPublic ? '' : '.internal'}`, h('div.ar-comment-tools', modeGroup, h('span.spacer'), insertPh), editor.el);
  const previewCard = h('aside.ar-preview', { 'aria-label': '预览' }, h('div.ar-preview-head', icon('eye', { size: 14 }), '示例工单预览'), preview);
  const commentBody = h('div.ar-comment-grid', commentWrap, previewCard);
  const commentSwitchId = uid('csw');
  const commentToggle = h('div.ar-toggle-row',
    h('div', h('label.field-label', { for: commentSwitchId }, '添加回复内容'), h('p.field-hint', '将自动填入回复框中，客服可在发送前继续编辑。')),
    switchInput({ id: commentSwitchId, checked: commentOn, label: '添加回复内容', onChange: (on) => { commentOn = on; commentBody.hidden = !on; frame.refresh(); if (on) editor.focus(); } }));
  commentBody.hidden = !commentOn;

  function paintPreview() {
    const html = editor.getHtml();
    clear(preview);
    if (!html) {
      preview.append(h('p.subtle', '此处将实时预览替换占位符后的回复效果。'));
      return;
    }
    preview.innerHTML = sanitizeHtml(renderPlaceholders(html, sampleData(), { escape: escapeHtml }));
  }
  frame.body.append(
    editorSection('基本信息', null, h('div.ar-grid-2', title.el, desc.el), activeRow(draft.active !== false, (on) => { draft.active = on; frame.refresh(); }, '启用', '停用的宏将对客服隐藏。')),
    editorSection('执行动作', '客服应用此宏时自动修改的工单字段，将在客服提交工单时生效。', actions.el),
    editorSection('回复内容', null, commentToggle, commentBody),
  );
  paintPreview();
  frame.ready();
  if (isNew) title.input.focus();
  return null;
}

/* -------------------------------------------------------------- views */

function viewCount(view) {
  const ctx = { me: app.me?.uuid, now: Date.now() };
  let n = 0;
  for (const t of app.replica.tickets.values()) if (inView({ ...view, special: null }, t, ctx)) n++;
  return n;
}

function viewsList(root) {
  const list = () => app.replica.cfg.views || [];
  const sys = h('ul.ar-list', { 'aria-label': '内置视图' });
  const shared = h('ul.ar-list', { 'aria-label': '共享视图' });
  root.append(
    head('视图', '所有客服在“视图”页面中可见的预设工单列表，内容随工单状态实时更新。',
      h('a.btn.btn-primary', { href: '#/admin/views/new' }, icon('plus', { size: 15 }), '新建视图')),
    h('h2.ar-subhead', '共享视图'), shared,
    h('h2.ar-subhead', '系统内置', h('span.ar-subhead-note', '始终可用。如需自定义，可将其复制为共享视图。')), sys,
  );
  function paint() {
    clear(sys);
    clear(shared);
    for (const v of SYSTEM_VIEWS) {
      sys.append(h('li.ar-item.readonly',
        h('a.ar-item-main', { href: `#/views/${v.id}` },
          h('span.ar-item-icon', icon('inbox', { size: 16 })),
          h('span.ar-item-text', h('span.ar-item-title', v.title, h('span.badge', '内置')), h('span.ar-item-sub', describeConditions(v.conditions, names())))),
        h('span.ar-item-count', { title: '当前符合此视图的工单数' }, String(viewCount(v))),
        moreButton(`${v.title} 的操作`, () => [
          { label: '打开视图', icon: 'external-link', run: () => go(`/views/${v.id}`) },
          { label: '复制为共享视图', icon: 'copy', run: () => duplicate({ ...v, columns: DEFAULT_COLUMNS, active: true, groupBy: null }) },
        ])));
    }
    const views = list();
    if (!views.length) {
      shared.append(h('li', emptyState({ glyph: 'inbox', title: '暂无共享视图', text: '为团队创建专属视图，例如紧急工单、各客服组队列或等待第三方处理的工单。', action: h('a.btn.btn-primary', { href: '#/admin/views/new' }, '创建视图') })));
    }
    views.forEach((v, i) => {
      shared.append(h(`li.ar-item${v.active === false ? '.inactive' : ''}`,
        reorder(i, views.length, v.title, (d) => editList('views', (l) => byId(l, v.id, d), null).then(() => announce(`已将${v.title}${d < 0 ? '上移' : '下移'}`))),
        h('a.ar-item-main', { href: `#/admin/views/${v.id}` },
          h('span.ar-item-icon', icon('layout-list', { size: 16 })),
          h('span.ar-item-text', h('span.ar-item-title', v.title, v.active === false ? h('span.badge', '已停用') : null), h('span.ar-item-sub', describeConditions(v.conditions, names(), customFields())))),
        h('span.ar-item-count', { title: '当前符合此视图的工单数' }, String(viewCount(v))),
        switchInput({ checked: v.active !== false, label: `启用${v.title}`, onChange: (on) => editList('views', (l) => l.map((x) => (x.id === v.id ? { ...x, active: on } : x)), on ? `已在视图列表中显示“${v.title}”。` : `已从视图列表中隐藏“${v.title}”。`) }),
        moreButton(`${v.title} 的操作`, () => [
          { label: '编辑', icon: 'pencil', run: () => go(`/admin/views/${v.id}`) },
          { label: '打开视图', icon: 'external-link', run: () => go(`/views/${v.id}`) },
          { label: '复制', icon: 'copy', run: () => duplicate(v) },
          { separator: true },
          { label: '删除', icon: 'trash', danger: true, run: () => remove(v) },
        ])));
    });
  }
  async function duplicate(v) {
    const copy = { ...clone(v), id: newId(), title: duplicateTitle(v.title, [...list(), ...SYSTEM_VIEWS]) };
    delete copy.special;
    if (await editList('views', (l) => [...l, copy], `已创建“${copy.title}”。`)) go(`/admin/views/${copy.id}`);
  }
  async function remove(v) {
    const ok = await confirmDialog({ title: `确定删除“${v.title}”吗？`, message: '删除后所有客服都将看不到此视图，但不会影响其中的工单。', confirmLabel: '删除视图', danger: true });
    if (!ok) return;
    const before = clone(list());
    await editList('views', (l) => l.filter((x) => x.id !== v.id), `已删除“${v.title}”。`, { undo: before });
  }
  const onChange = debounce(() => repaintKeepingFocus(root, paint), 200);
  app.replica.addEventListener('change', onChange);
  paint();
  return () => app.replica.removeEventListener('change', onChange);
}

/**
 * Repaint a list and keep keyboard focus on the button that was used: its
 * replacement has the same name. A move button that cannot move any further
 * (now first or last) hands focus to the opposite one.
 */
function repaintKeepingFocus(root, paint) {
  const was = document.activeElement;
  const label = was && root.contains(was) ? was.getAttribute('aria-label') : null;
  paint();
  if (!label || was.isConnected) return;
  const find = (l) => [...root.querySelectorAll('button[aria-label]')].find((e) => e.getAttribute('aria-label') === l && !e.disabled);
  (find(label) || find(label.replace(/^(上移|下移) /, (m, d) => (d === '上移' ? '下移 ' : '上移 '))))?.focus();
}

/** Focus the control with `data-focus` key after a repaint, the same way. */
function focusOn(root, key) {
  if (!key) return;
  const find = (k) => root.querySelector(`[data-focus="${k}"]`);
  let el = find(key);
  if (el?.disabled) el = find(key.replace(/^([ud])-/, (m, d) => (d === 'u' ? 'd-' : 'u-')));
  el?.focus();
}

function reorder(i, n, title, onMove) {
  return h('div.ar-reorder',
    h('button.icon-btn.sm', { type: 'button', disabled: i === 0, 'aria-label': `上移 ${title}`, title: '上移', onclick: () => onMove(-1) }, icon('arrow-up', { size: 14 })),
    h('button.icon-btn.sm', { type: 'button', disabled: i === n - 1, 'aria-label': `下移 ${title}`, title: '下移', onclick: () => onMove(1) }, icon('arrow-down', { size: 14 })));
}

function columnsChooser(value, onChange) {
  let cols = [...value];
  const el = h('div.ar-columns');
  function paint(focusKey) {
    clear(el);
    const chosen = h('ol.ar-col-list', { 'aria-label': '已显示的列（按顺序）' });
    cols.forEach((c, i) => {
      const id = uid('col');
      chosen.append(h('li.ar-col.on',
        h(`input#${id}`, { type: 'checkbox', checked: true, dataset: { focus: `c-${c}` }, onchange: () => { cols = cols.filter((x) => x !== c); onChange(cols); paint(`c-${c}`); } }),
        h('label', { for: id }, COLUMNS[c]?.label || c),
        h('span.ar-col-moves',
          h('button.icon-btn.sm', { type: 'button', disabled: i === 0, 'aria-label': `上移 ${COLUMNS[c]?.label}`, dataset: { focus: `u-${c}` }, onclick: () => { cols = move(cols, i, -1); onChange(cols); paint(`u-${c}`); } }, icon('arrow-up', { size: 13 })),
          h('button.icon-btn.sm', { type: 'button', disabled: i === cols.length - 1, 'aria-label': `下移 ${COLUMNS[c]?.label}`, dataset: { focus: `d-${c}` }, onclick: () => { cols = move(cols, i, 1); onChange(cols); paint(`d-${c}`); } }, icon('arrow-down', { size: 13 })))));
    });
    const others = h('ul.ar-col-list.others', { 'aria-label': '隐藏的列' });
    for (const c of Object.keys(COLUMNS).filter((x) => !cols.includes(x))) {
      const id = uid('col');
      others.append(h('li.ar-col',
        h(`input#${id}`, { type: 'checkbox', checked: false, dataset: { focus: `c-${c}` }, onchange: () => { cols = [...cols, c]; onChange(cols); paint(`c-${c}`); } }),
        h('label', { for: id }, COLUMNS[c].label)));
    }
    el.append(h('div.ar-col-block', h('h3', '已显示列（按顺序）'), cols.length ? chosen : h('p.rb-empty', '请至少选择一列。')), h('div.ar-col-block', h('h3', '可选列'), others));
    focusOn(el, focusKey);
  }
  paint();
  return { el, get: () => cols };
}

function viewEditor(root, id) {
  const isNew = id === 'new';
  const existing = (app.replica.cfg.views || []).find((v) => v.id === id);
  if (!isNew && !existing) {
    root.append(emptyState({ glyph: 'layout-list', title: '此视图已不存在', action: h('a.btn', { href: '#/admin/views' }, '返回视图列表') }));
    return null;
  }
  const original = existing ? clone(existing) : {
    id: newId(), title: '', active: true,
    conditions: { all: [{ field: 'status', op: 'less_than', value: 'solved' }], any: [] },
    columns: [...DEFAULT_COLUMNS], sort: { field: 'updatedAt', dir: 'desc' }, groupBy: null,
  };
  const draft = clone(original);
  const openBtn = !isNew ? h('a.btn.btn-ghost', { href: `#/views/${draft.id}` }, icon('external-link', { size: 14 }), '打开视图') : null;
  const frame = editorFrame(root, {
    backTo: '/admin/views', backLabel: '视图', title: isNew ? '新建视图' : original.title, isNew,
    getDraft: () => ({ ...draft, title: draft.title.trim() }),
    extra: openBtn,
    onSave: async () => {
      const value = { ...draft, title: draft.title.trim() };
      const problem = validateView(value);
      if (problem) return problem;
      if (!value.columns.includes(value.sort.field) && !['updatedAt', 'createdAt'].includes(value.sort.field)) value.sort = { field: 'updatedAt', dir: value.sort.dir };
      const list = clone(app.replica.cfg.views || []);
      const i = list.findIndex((v) => v.id === value.id);
      if (i === -1) list.push(value);
      else list[i] = value;
      if (await saveKind('views', list, null)) {
        toast(isNew ? `已创建“${value.title}”。` : `已保存“${value.title}”。`, { kind: 'success', action: { label: '打开视图', run: () => go(`/views/${value.id}`) } });
        go('/admin/views');
      }
      return null;
    },
  });
  const title = textField('名称', draft.title, { onInput: (v) => { draft.title = v; }, placeholder: '例如：紧急且未分配', required: true });
  const countEl = h('p.ar-live', { role: 'status', 'aria-live': 'polite' });
  const paintCount = debounce(() => {
    const n = viewCount(draft);
    clear(countEl);
    countEl.append(icon('inbox', { size: 15 }), h('span', '当前有 ', h('strong', String(n)), ' 个工单符合条件'));
  }, 120);
  const conds = conditionBuilder({ kind: 'view', value: draft.conditions, onChange: (v) => { draft.conditions = v; paintCount(); frame.refresh(); } });
  const cols = columnsChooser(draft.columns, (v) => { draft.columns = v; frame.refresh(); });

  const sortOpts = () => Object.entries(COLUMNS).map(([k, c]) => ({ value: k, label: c.label }));
  const sortField = selectField({ value: draft.sort.field, options: sortOpts, label: '排序字段', onChange: (v) => { draft.sort = { ...draft.sort, field: v }; frame.refresh(); } });
  const sortDir = selectField({ value: draft.sort.dir, options: [{ value: 'desc', label: '最新或最高优先' }, { value: 'asc', label: '最早或最低优先' }], label: '排序方向', search: false, onChange: (v) => { draft.sort = { ...draft.sort, dir: v }; frame.refresh(); } });
  const groupBy = selectField({ value: draft.groupBy || '', options: [{ value: '', label: '不分组' }, ...Object.entries(GROUPS).map(([k, g]) => ({ value: k, label: g.label }))], label: '分组方式', search: false, onChange: (v) => { draft.groupBy = v || null; frame.refresh(); } });

  frame.body.append(
    editorSection('基本信息', null, title.el, activeRow(draft.active !== false, (on) => { draft.active = on; frame.refresh(); }, '在视图列表中显示', '停用的视图将对客服隐藏，但会保留在此处。')),
    editorSection('筛选条件', '定义哪些工单会出现在此视图中。已拦截和已删除的工单不会出现。', countEl, conds.el),
    editorSection('列表布局', '设置工单表格的默认显示方式，客服仍可在个人界面调整排序与分组。',
      cols.el,
      h('div.ar-grid-3', selectBlock('排序字段', sortField), selectBlock('排序方向', sortDir), selectBlock('分组方式', groupBy))),
  );
  paintCount();
  frame.ready();
  if (isNew) title.input.focus();
  return null;
}

/* ----------------------------------------------------------- triggers */

function triggersList(root) {
  const list = () => app.replica.cfg.triggers || [];
  const items = h('ol.ar-list.numbered', { 'aria-label': '按执行顺序排列的触发器' });
  root.append(
    head('触发器', null, h('a.btn.btn-primary', { href: '#/admin/triggers/new' }, icon('plus', { size: 15 }), '新建触发器')),
    callout('workflow',
      h('p', h('strong', '触发器会自动处理工单。'), '每当工单被创建或更新时，系统会按从上到下的顺序检查所有已启用的触发器。条件匹配时即自动执行相应动作，如设置优先级、分配客服组或向请求人发送邮件。'),
      h('p.subtle', '每次工单更新期间，每个触发器最多运行一次；排在后面的触发器可以看到前面触发器所做的修改，因此排列顺序非常重要。')),
    items,
  );
  function paint() {
    clear(items);
    const triggers = list();
    if (!triggers.length) {
      items.append(h('li', emptyState({ glyph: 'workflow', title: '暂无触发器', text: '没有触发器时，系统不会自动发送通知邮件。创建一个触发器以确认新请求或将回复发送给客户。', action: h('a.btn.btn-primary', { href: '#/admin/triggers/new' }, '创建触发器') })));
      return;
    }
    triggers.forEach((t, i) => {
      items.append(h(`li.ar-item${t.active === false ? '.inactive' : ''}`,
        h('span.ar-order', { 'aria-hidden': 'true' }, String(i + 1)),
        reorder(i, triggers.length, t.title, (d) => editList('triggers', (l) => byId(l, t.id, d), null).then(() => announce(`已将${t.title}${d < 0 ? '上移' : '下移'}`))),
        h('a.ar-item-main', { href: `#/admin/triggers/${t.id}` },
          h('span.ar-item-text', h('span.ar-item-title', t.title, t.active === false ? h('span.badge', '已停用') : null), h('span.ar-item-sub', describeTrigger(t, names(), customFields())))),
        switchInput({ checked: t.active !== false, label: `启用${t.title}`, onChange: (on) => editList('triggers', (l) => l.map((x) => (x.id === t.id ? { ...x, active: on } : x)), on ? `已开启“${t.title}”。` : `已关闭“${t.title}”。`) }),
        moreButton(`${t.title} 的操作`, () => [
          { label: '编辑', icon: 'pencil', run: () => go(`/admin/triggers/${t.id}`) },
          { label: '复制', icon: 'copy', desc: '复制的新触发器默认处于关闭状态', run: () => duplicate(t) },
          { separator: true },
          { label: '删除', icon: 'trash', danger: true, run: () => remove(t) },
        ])));
    });
  }
  async function duplicate(t) {
    const copy = { ...clone(t), id: newId(), title: duplicateTitle(t.title, list()), active: false };
    if (await editList('triggers', (l) => [...l, copy], `已复制“${t.title}”，副本默认处于关闭状态。`)) go(`/admin/triggers/${copy.id}`);
  }
  async function remove(t) {
    const ok = await confirmDialog({ title: `确定删除“${t.title}”吗？`, message: '删除后该触发器将不再对后续更新生效，已有工单不受影响。', confirmLabel: '删除触发器', danger: true });
    if (!ok) return;
    const before = clone(list());
    await editList('triggers', (l) => l.filter((x) => x.id !== t.id), `已删除“${t.title}”。`, { undo: before });
  }
  const onChange = (e) => {
    if (!e.detail?.kinds || e.detail.kinds.has('c') || e.detail.kinds.has('m')) repaintKeepingFocus(root, paint);
  };
  app.replica.addEventListener('change', onChange);
  paint();
  return () => app.replica.removeEventListener('change', onChange);
}

function triggerEditor(root, id) {
  const isNew = id === 'new';
  const existing = (app.replica.cfg.triggers || []).find((t) => t.id === id);
  if (!isNew && !existing) {
    root.append(emptyState({ glyph: 'workflow', title: '此触发器已不存在', action: h('a.btn', { href: '#/admin/triggers' }, '返回触发器列表') }));
    return null;
  }
  const original = existing ? clone(existing) : {
    id: newId(), title: '', active: true, event: 'created',
    conditions: { all: [{ field: 'actor', op: 'is', value: 'customer' }], any: [] },
    actions: [],
  };
  const draft = clone(original);
  const frame = editorFrame(root, {
    backTo: '/admin/triggers', backLabel: '触发器', title: isNew ? '新建触发器' : original.title, isNew,
    getDraft: () => ({ ...draft, title: draft.title.trim() }),
    onSave: async () => {
      const value = { ...draft, title: draft.title.trim() };
      const problem = validateTrigger(value);
      if (problem) return problem;
      const list = clone(app.replica.cfg.triggers || []);
      const i = list.findIndex((t) => t.id === value.id);
      if (i === -1) list.push(value);
      else list[i] = value;
      if (await saveKind('triggers', list, isNew ? `已创建“${value.title}”，将在列表上方触发器之后运行。` : `已保存“${value.title}”。`)) go('/admin/triggers');
      return null;
    },
  });
  const summary = h('p.ar-live.ar-summary', { role: 'status', 'aria-live': 'polite' });
  const paintSummary = debounce(() => {
    clear(summary);
    summary.append(icon('info', { size: 15 }), h('span', describeTrigger(draft, names(), customFields())));
  }, 120);
  const title = textField('名称', draft.title, { onInput: (v) => { draft.title = v; }, placeholder: '例如：客服回复时通知请求人', required: true });

  const evName = uid('ev');
  const events = h('div.ar-choices', { role: 'radiogroup', 'aria-label': '触发时机' },
    [['created', '工单创建时'], ['updated', '工单更新时'], ['any', '工单创建或更新时']].map(([v, label]) => {
      const rid = uid('r');
      return h('label.ar-choice', { for: rid }, h(`input#${rid}`, { type: 'radio', name: evName, value: v, checked: draft.event === v, onchange: () => { draft.event = v; paintSummary(); frame.refresh(); } }), h('span', label));
    }));
  const conds = conditionBuilder({ kind: 'trigger', value: draft.conditions, onChange: (v) => { draft.conditions = v; paintSummary(); frame.refresh(); } });
  const acts = actionBuilder({ kind: 'trigger', value: draft.actions, onChange: (v) => { draft.actions = v; paintSummary(); frame.refresh(); } });
  frame.body.append(
    editorSection('基本信息', null, title.el, activeRow(draft.active !== false, (on) => { draft.active = on; frame.refresh(); }, '启用', '停用的触发器将被跳过。')),
    editorSection('触发时机', null, events),
    editorSection('触发条件', '可使用“更新人”和“回复”条件，根据变更发起人及是否包含回复内容来触发动作。', conds.el),
    editorSection('执行动作', '满足条件时自动执行的操作。邮件动作将使用服务台的邮件设置。', acts.el),
    h('div.ar-summary-wrap', summary),
  );
  paintSummary();
  frame.ready();
  if (isNew) title.input.focus();
  return null;
}

/* ------------------------------------------------------------- fields */

const FIELD_TYPE_INFO = {
  text: ['text-cursor-input', '单行文本', '简短的单行文字'],
  textarea: ['file-text', '多行文本', '较长的说明或备注'],
  number: ['hash', '数字', '整数或小数'],
  date: ['calendar', '日期', '日历日期选择'],
  checkbox: ['square-check', '复选框', '是或否勾选'],
  dropdown: ['list', '下拉菜单', '从预设列表中单选'],
};

function fieldsList(root) {
  const list = () => app.replica.cfg.fields || [];
  const items = h('ul.ar-list', { 'aria-label': '工单字段' });
  root.append(
    head('工单字段', '在工单中记录额外信息，例如套餐方案、产品名称或订单号。自定义字段会显示在工单属性面板中，并可用于视图、触发器和快捷宏。',
      h('a.btn.btn-primary', { href: '#/admin/fields/new' }, icon('plus', { size: 15 }), '新建字段')),
    items,
  );
  function paint() {
    clear(items);
    const fields = list();
    if (!fields.length) {
      items.append(h('li', emptyState({ glyph: 'text-cursor-input', title: '暂无自定义字段', text: '工单默认已包含状态、优先级、类型、负责人和标签。您可按需添加其他业务追踪字段。', action: h('a.btn.btn-primary', { href: '#/admin/fields/new' }, '创建字段') })));
      return;
    }
    fields.forEach((f, i) => {
      const [ic, typeLabel] = FIELD_TYPE_INFO[f.type] || FIELD_TYPE_INFO.text;
      items.append(h(`li.ar-item${f.active === false ? '.inactive' : ''}`,
        reorder(i, fields.length, f.title, (d) => editList('fields', (l) => byId(l, f.id, d), null).then(() => announce(`已将${f.title}${d < 0 ? '上移' : '下移'}`))),
        h('a.ar-item-main', { href: `#/admin/fields/${f.id}` },
          h('span.ar-item-icon', icon(ic, { size: 16 })),
          h('span.ar-item-text',
            h('span.ar-item-title', f.title, f.active === false ? h('span.badge', '已停用') : null),
            h('span.ar-item-sub', [typeLabel, f.type === 'dropdown' ? `${f.options?.length || 0} 个选项` : null, f.required ? '解决前必填' : null, f.portal ? '在帮助中心显示' : null].filter(Boolean).join(' · ')))),
        switchInput({ checked: f.active !== false, label: `启用${f.title}`, onChange: (on) => editList('fields', (l) => l.map((x) => (x.id === f.id ? { ...x, active: on } : x)), on ? `已在工单中显示“${f.title}”。` : `已从工单中隐藏“${f.title}”。`) }),
        moreButton(`${f.title} 的操作`, () => [
          { label: '编辑', icon: 'pencil', run: () => go(`/admin/fields/${f.id}`) },
          { separator: true },
          { label: '删除', icon: 'trash', danger: true, run: () => remove(f) },
        ])));
    });
  }
  async function remove(f) {
    // Rules keep their conditions and actions on a deleted field, and keep
    // matching the values stored on tickets, so say which ones use it.
    const key = `field:${f.id}`;
    const uses = (r) => [...(r.conditions?.all || []), ...(r.conditions?.any || []), ...(r.actions || [])].some((x) => x.field === key);
    const counts = [['个视图', 'views'], ['个宏', 'macros'], ['个触发器', 'triggers']]
      .map(([unit, kind]) => [unit, (app.replica.cfg[kind] || []).filter(uses).length])
      .filter(([, n]) => n);
    const using = counts.map(([unit, n]) => `${n} ${unit}`).join('、');
    const ok = await confirmDialog({
      title: `确定删除“${f.title}”吗？`,
      message: `工单中已保存的字段值仍会保留在数据中，但不再显示或可编辑。${using ? `目前仍有 ${using} 使用此字段，在您修改相关规则前它们仍会继续匹配已有数据。` : ''}如需保留历史值可见，建议改为停用字段。`,
      confirmLabel: '删除字段', danger: true,
    });
    if (!ok) return;
    const before = clone(list());
    await editList('fields', (l) => l.filter((x) => x.id !== f.id), `已删除“${f.title}”。`, { undo: before });
  }
  const onChange = (e) => {
    if (!e.detail?.kinds || e.detail.kinds.has('c')) repaintKeepingFocus(root, paint);
  };
  app.replica.addEventListener('change', onChange);
  paint();
  return () => app.replica.removeEventListener('change', onChange);
}

function optionsEditor(value, onChange) {
  let opts = (value || []).map((o) => ({ ...o }));
  const el = h('div.ar-options');
  function emit() {
    onChange(opts.map((o) => ({ label: o.label, value: o.value || optionValue(o.label) })));
  }
  function paint(focusKey) {
    clear(el);
    const list = h('ol.ar-opt-list', { 'aria-label': '选项列表' });
    opts.forEach((o, i) => {
      const id = uid('opt');
      const stored = h('span.ar-opt-value.mono', { 'aria-hidden': 'true' }, o.value || optionValue(o.label) || '');
      const input = h(`input#${id}.input`, {
        type: 'text', value: o.label, maxlength: 100, placeholder: `选项 ${i + 1}`, dataset: { focus: `o-${i}` },
        oninput: (e) => {
          o.label = e.target.value;
          if (o.fresh) o.value = optionValue(o.label);
          stored.textContent = o.value || optionValue(o.label);
          emit();
        },
        onkeydown: (e) => {
          if (e.key === 'Enter' && !composing(e)) {
            e.preventDefault();
            opts.splice(i + 1, 0, { label: '', value: '', fresh: true });
            emit();
            paint(`o-${i + 1}`);
          }
        },
      });
      list.append(h('li.ar-opt',
        h('label.sr-only', { for: id }, `选项 ${i + 1}`), input, stored,
        h('span.ar-opt-tools',
          h('button.icon-btn.sm', { type: 'button', disabled: i === 0, 'aria-label': `上移选项 ${i + 1}`, dataset: { focus: `u-${i}` }, onclick: () => { opts = move(opts, i, -1); emit(); paint(`u-${i - 1}`); } }, icon('arrow-up', { size: 13 })),
          h('button.icon-btn.sm', { type: 'button', disabled: i === opts.length - 1, 'aria-label': `下移选项 ${i + 1}`, dataset: { focus: `d-${i}` }, onclick: () => { opts = move(opts, i, 1); emit(); paint(`d-${i + 1}`); } }, icon('arrow-down', { size: 13 })),
          h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除选项 ${i + 1}`, dataset: { focus: `r-${i}` }, onclick: () => { opts.splice(i, 1); emit(); paint(opts.length ? `r-${Math.min(i, opts.length - 1)}` : 'o-add'); } }, icon('x', { size: 14 })))));
    });
    el.append(opts.length ? list : h('p.rb-empty', '暂无选项。'),
      h('button.btn.btn-sm.rb-add', { type: 'button', dataset: { focus: 'o-add' }, onclick: () => { opts.push({ label: '', value: '', fresh: true }); emit(); paint(`o-${opts.length - 1}`); } }, icon('plus', { size: 14 }), '添加选项'),
      h('p.field-hint', '在选项框中按回车键可在下方快速新增一项。右侧显示的存储值用于视图和触发器匹配，重命名选项时存储值不会改变。'));
    focusOn(el, focusKey);
  }
  paint();
  return { el };
}

function fieldEditor(root, id) {
  const isNew = id === 'new';
  const existing = (app.replica.cfg.fields || []).find((f) => f.id === id);
  if (!isNew && !existing) {
    root.append(emptyState({ glyph: 'text-cursor-input', title: '此字段已不存在', action: h('a.btn', { href: '#/admin/fields' }, '返回工单字段') }));
    return null;
  }
  const original = existing ? clone(existing) : { id: newId(), title: '', type: 'dropdown', desc: '', active: true, portal: false, required: false, options: [] };
  if (!original.options) original.options = [];
  const draft = clone(original);
  const value = () => {
    const out = { ...draft, title: draft.title.trim(), desc: (draft.desc || '').trim() };
    if (out.type === 'dropdown') out.options = draft.options.filter((o) => String(o.label || '').trim()).map((o) => ({ label: o.label.trim(), value: o.value || optionValue(o.label) }));
    else delete out.options;
    return out;
  };
  const frame = editorFrame(root, {
    backTo: '/admin/fields', backLabel: '工单字段', title: isNew ? '新建工单字段' : original.title, isNew,
    getDraft: value,
    onSave: async () => {
      const v = value();
      const list = clone(app.replica.cfg.fields || []);
      const problem = validateField(v, list);
      if (problem) return problem;
      const i = list.findIndex((f) => f.id === v.id);
      if (i === -1) list.push(v);
      else list[i] = v;
      if (await saveKind('fields', list, isNew ? `已创建“${v.title}”。` : `已保存“${v.title}”。`)) go('/admin/fields');
      return null;
    },
  });
  const title = textField('名称', draft.title, { onInput: (v) => { draft.title = v; }, placeholder: '例如：套餐方案', maxlength: 80, required: true });
  const desc = textField('说明', draft.desc, { onInput: (v) => { draft.desc = v; }, placeholder: '显示在字段下方的提示说明（可选）', maxlength: 300 });

  const typeName = uid('type');
  const optionsWrap = h('div.ar-options-wrap');
  const typeCards = h('div.ar-types', { role: 'radiogroup', 'aria-label': '字段类型' },
    (isNew ? FIELD_TYPES : [original.type]).map((t) => {
      const [ic, label, hint] = FIELD_TYPE_INFO[t];
      const rid = uid('t');
      return h(`label.ar-type${isNew ? '' : '.fixed'}`, { for: rid },
        h(`input#${rid}`, { type: 'radio', name: typeName, value: t, checked: draft.type === t, onchange: () => { draft.type = t; paintOptions(); frame.refresh(); } }),
        h('span.ar-type-icon', icon(ic, { size: 18 })), h('span.ar-type-text', h('span.ar-type-label', label), h('span.ar-type-hint', hint)));
    }));
  function paintOptions() {
    clear(optionsWrap);
    if (draft.type !== 'dropdown') return;
    optionsWrap.append(editorSection('下拉选项', null, optionsEditor(draft.options, (v) => { draft.options = v; frame.refresh(); }).el));
  }
  const portalId = uid('p');
  const reqId = uid('rq');
  frame.body.append(
    editorSection('基本信息', null, h('div.ar-grid-2', title.el, desc.el), activeRow(draft.active !== false, (on) => { draft.active = on; frame.refresh(); }, '启用', '停用的字段会从工单中隐藏，但已有数据会保留。')),
    editorSection('字段类型', isNew ? null : '字段创建后无法更改类型，以确保已有数据保持有效。', typeCards),
    optionsWrap,
    editorSection('显示与校验', null,
      h('label.ar-check', { for: portalId }, h(`input#${portalId}`, { type: 'checkbox', checked: !!draft.portal, onchange: (e) => { draft.portal = e.target.checked; frame.refresh(); } }),
        h('span', h('span.ar-check-label', '允许客户在帮助中心查看并填写'), h('span.field-hint', '将显示在帮助中心的提交请求表单中。'))),
      h('label.ar-check', { for: reqId }, h(`input#${reqId}`, { type: 'checkbox', checked: !!draft.required, onchange: (e) => { draft.required = e.target.checked; frame.refresh(); } }),
        h('span', h('span.ar-check-label', '解决工单前必填'), h('span.field-hint', '客服将工单提交为“已解决”前必须填写此字段。')))),
  );
  paintOptions();
  frame.ready();
  if (isNew) title.input.focus();
  return null;
}

/* ---------------------------------------------------------------- SLA */

/** Extra hint under a target: days for long ones, or that it is off. */
function slaHint(minutes) {
  const text = formatMinutes(minutes);
  return /天|无目标/.test(text) ? text : '';
}

function slaSection(root) {
  const stored = app.replica.cfg.sla || DEFAULT_SLA;
  let original = clone({ enabled: stored.enabled !== false, targets: stored.targets || DEFAULT_SLA.targets });
  let draft = clone(original);
  const METRICS = [['first', '首次回复', '从提交请求到发出首次公开回复'], ['next', '后续回复', '从客户回复到客服再次答复'], ['resolve', '解决耗时', '从提交请求到标记为已解决']];
  const status = h('span.ar-dirty', { 'aria-live': 'polite' });
  const save = h('button.btn.btn-primary', { type: 'submit' }, '保存');
  const reset = h('button.btn', { type: 'button', onclick: () => { draft = clone({ enabled: true, targets: DEFAULT_SLA.targets }); enabled.checked = true; paint(); refresh(); announce('已重置为默认目标，点击保存以生效。'); } }, icon('rotate-ccw', { size: 14 }), '恢复默认');
  const table = h('div.ar-sla-wrap');
  const enabledId = uid('sla');
  const enabled = switchInput({ id: enabledId, checked: draft.enabled, label: '启用服务级别目标追踪', onChange: (on) => { draft.enabled = on; table.classList.toggle('off', !on); refresh(); } });
  const form = h('form.ar-sla-form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      save.disabled = true;
      if (await saveKind('sla', draft, '服务级别目标已保存。')) {
        original = clone(draft);
      }
      refresh();
    },
  },
  head('服务级别（SLA）', '按优先级设置响应与解决时限。工单上会实时显示距下一个目标的剩余时间，超时后将以红色高亮提醒。', reset, save),
  h('div.ar-toggle-row.card-like', h('div', h('label.field-label', { for: enabledId }, '启用服务级别目标追踪'), h('p.field-hint', '关闭后，工单与视图中将不再显示时限倒计时。')), enabled),
  table,
  callout('timer',
    h('p', h('strong', '计时暂停规则：'), '工单处于“待回复”（等待客户）或“暂停”（等待第三方）状态时，回复目标计时会暂停，重新开启后继续计时；解决耗时目标则会持续计时直至工单解决。'),
    h('p.subtle', '所有目标均按全天候自然时间计算。留空则表示不追踪该项指标。')),
  status);

  function refresh() {
    const dirty = !same(draft, original);
    save.disabled = !dirty;
    status.textContent = dirty ? '有未保存的更改' : '';
  }

  function paint() {
    clear(table);
    table.classList.toggle('off', !draft.enabled);
    const grid = h('table.ar-sla-table');
    grid.append(h('caption.sr-only', '各优先级目标时限（小时与分钟）'));
    grid.append(h('thead', h('tr', h('th', { scope: 'col' }, '优先级'), METRICS.map(([, label, hint]) => h('th', { scope: 'col' }, h('span', label), h('span.ar-th-hint', hint))))));
    const body = h('tbody');
    for (const p of [...PRIORITIES].reverse()) {
      const row = h('tr', h('th', { scope: 'row' }, h(`span.pri.${p}`, PRIORITY_LABEL[p])));
      for (const [m, label] of METRICS) {
        const cur = splitMinutes(draft.targets[p]?.[m]);
        const hid = uid('h');
        const mid = uid('m');
        const set = () => {
          draft.targets[p] = { ...draft.targets[p], [m]: joinMinutes(hIn.value, mIn.value) };
          out.textContent = slaHint(draft.targets[p][m]);
          refresh();
        };
        const hIn = h(`input#${hid}.input.ar-num`, { type: 'number', min: 0, max: 8760, step: 1, inputmode: 'numeric', value: cur.h, placeholder: '0', oninput: set });
        const mIn = h(`input#${mid}.input.ar-num`, { type: 'number', min: 0, max: 59, step: 5, inputmode: 'numeric', value: cur.m, placeholder: '0', oninput: set });
        const out = h('span.ar-sla-out', slaHint(draft.targets[p]?.[m]));
        row.append(h('td', { 'data-label': label },
          h('div.ar-hm',
            h('label.sr-only', { for: hid }, `${PRIORITY_LABEL[p]} ${label} 小时`), hIn, h('span.ar-unit', { 'aria-hidden': 'true' }, '时'),
            h('label.sr-only', { for: mid }, `${PRIORITY_LABEL[p]} ${label} 分钟`), mIn, h('span.ar-unit', { 'aria-hidden': 'true' }, '分')),
          out));
      }
      body.append(row);
    }
    grid.append(body);
    table.append(grid);
  }
  root.append(form);
  paint();
  refresh();
  // Leaving with unsaved targets asks first, like the other editors.
  return guardUnsaved(() => form.isConnected && !same(draft, original));
}

/* ------------------------------------------------------------ routing */

const SECTIONS = {
  macros: { list: macrosList, editor: macroEditor },
  views: { list: viewsList, editor: viewEditor },
  triggers: { list: triggersList, editor: triggerEditor },
  fields: { list: fieldsList, editor: fieldEditor },
  sla: { list: slaSection, editor: null },
};

/**
 * Render one of the rule sections into `container`. Returns a cleanup
 * function. `route.path` is ['admin', section, id?].
 */
export function renderSection(container, { section, route } = {}) {
  const def = SECTIONS[section];
  const root = h(`div.ar.ar-${section}`);
  container.append(root);
  if (!def) return null;
  if (!app.isAdmin) {
    notAdmin(root);
    return null;
  }
  const sub = route?.path?.[2] || null;
  const cleanup = sub && def.editor ? def.editor(root, sub) : def.list(root);
  return () => {
    if (typeof cleanup === 'function') cleanup();
  };
}

export const RULE_SECTIONS = Object.keys(SECTIONS);
