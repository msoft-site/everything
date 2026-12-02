/**
 * The ticket workspace: ticket properties on the left, the conversation and
 * reply composer in the middle, customer context and knowledge on the right,
 * and the submit bar along the bottom. Field edits collect until Submit, so
 * a change of status, assignee and a reply go out together. The same screen
 * creates new tickets.
 */
import './ticket.css';
import { h, clear, uid, debounce, announce, modKey, preserveFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openMenu, openPicker } from '../ui/popover.js';
import { openDialog, confirmDialog, promptDialog } from '../ui/dialog.js';
import { avatar, statusBadge, selectField, tagsInput, field, spinner } from '../ui/components.js';
import { createEditor } from '../ui/editor.js';
import { toast, toastError } from '../ui/toast.js';
import { relTime, fullDate, fileSize, localTimeIn, shortDate, localDay } from '../ui/format.js';
import { go } from '../ui/router.js';
import { bind } from '../ui/shortcuts.js';
import { STATUS_LABEL, PRIORITY_LABEL, TYPE_LABEL, CHANNEL_LABEL, isUnsolved, normEmail, LIMITS } from '../shared/model.js';
import { renderPlaceholders, slaStatus, shortDuration, SLA_METRIC_LABEL } from '../shared/rules.js';
import { sanitizeHtml, escapeHtml, htmlToText } from '../shared/html.js';
import { app, appBaseUrl } from '../app.js';
import { openBlob } from '../ui/files.js';
import {
  statusOptions, priorityOptions, typeOptions, assigneeOptions, assigneeValue, splitAssignee, assigneeLabel,
  agentOptions, userOption, fieldValueLabel, myGroup,
} from './options.js';
import { playQueue } from './views.js';
import { aiAssist, aiSummary } from './ai.js';

const AFTER_KEY = 'help-desk:after-submit';
const AFTER = { next: '视图中下一条工单', close: '关闭标签页', stay: '停留在当前工单' };

function afterSubmit() {
  try {
    return localStorage.getItem(AFTER_KEY) || 'stay';
  } catch {
    return 'stay';
  }
}

export function mount(main, { id }) {
  const isNew = id === 'new';
  const ticketId = isNew ? null : Number(id);
  if (!isNew && !(ticketId > 0)) {
    go('/views', { replace: true });
    return null;
  }
  const draftKey = isNew ? 'new' : String(ticketId);
  const draft = app.drafts.get(draftKey) || {};
  const me = app.me;

  /* ------------------------------------------------------------ state */
  let ticket = isNew ? null : app.replica.tickets.get(ticketId) || null;
  let events = [];
  let loaded = false;
  let patch = { ...(draft.patch || {}) };
  let mode = draft.mode || 'public';
  let attachments = [...(draft.attachments || [])];
  let macroUsed = draft.macro || null;
  let filter = 'all';
  let pane = 'conversation';
  let submitting = false;
  let destroyed = false;
  let newSubject = draft.subject || '';
  let newRequester = draft.requester || null;
  let summary = null;

  const value = (f) => (f in patch ? patch[f] : ticket ? ticket[f] : f === 'status' ? 'new' : f === 'tags' || f === 'followers' || f === 'ccs' ? [] : f === 'fields' ? {} : null);

  /* ------------------------------------------------------------ frame */
  const props = h('aside.t-props', { 'aria-label': '工单属性' });
  const head = h('header.t-head');
  const presenceEl = h('div.t-presence', { role: 'status', 'aria-live': 'polite' });
  const banner = h('div.t-banner', { hidden: true, role: 'status' });
  const summaryEl = h('div.t-summary', { hidden: true });
  const eventsEl = h('div.t-events', { role: 'log', 'aria-label': '对话记录', tabindex: '0' });
  const composer = h('div.t-composer');
  const convo = h('section.t-convo', { 'aria-label': '对话记录' }, head, presenceEl, banner, summaryEl, eventsEl, composer);
  const context = h('aside.t-context', { 'aria-label': '客户与知识库' });
  const foot = h('footer.t-foot');
  const panes = h('div.t-panes', { role: 'tablist', 'aria-label': '工单分区' });
  const ws = h(`div.t-ws${isNew ? '.is-new' : ''}`, { 'data-pane': pane }, panes, props, convo, context, foot);
  main.append(ws);

  /* ------------------------------------------------------- composer */
  const editor = createEditor({
    label: isNew ? '问题描述' : '回复',
    placeholder: isNew ? '描述客户请求内容' : '撰写公开回复',
    onChange: () => saveDraft(),
    onSubmit: () => submit(),
    // While the writing assistant works, what would be sent is about to change.
    onBusy: () => paintSubmit(),
    // Mentions only make sense in internal notes, which only agents read.
    mentions: () => (mode === 'internal' ? app.replica.agents().filter((a) => a.uuid !== me?.uuid).map((a) => ({ name: a.name, handle: a.username || '' })) : []),
    extraTools: [
      { sep: true },
      { icon: 'paperclip', label: '添加附件', run: () => fileInput.click() },
      { icon: 'zap', label: '应用宏', run: () => pickMacro(macroBtn) },
      { icon: 'sparkles', label: '写作助手', run: () => openAiMenu() },
    ],
  });
  editor.onFiles = (files) => upload(files);
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { upload([...fileInput.files]); fileInput.value = ''; } });
  const attachList = h('ul.t-attachments', { 'aria-label': '附件' });
  const modeBtn = h('button.mode-btn', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openModeMenu() });
  const ccWrap = h('div.t-cc');
  const composerHead = h('div.t-composer-head', modeBtn, ccWrap);

  function paintMode() {
    clear(modeBtn);
    const internal = mode === 'internal';
    modeBtn.append(icon(internal ? 'lock' : 'reply', { size: 15 }), internal ? '内部备注' : '公开回复', icon('chevron-down', { size: 14 }));
    composer.classList.toggle('internal', internal);
    editor.content.dataset.placeholder = internal ? '添加内部备注（仅客服可见），输入 @姓名 可提及团队成员。' : isNew ? '描述客户请求内容' : '撰写公开回复';
    editor.content.setAttribute('aria-label', internal ? '内部备注' : isNew ? '问题描述' : '公开回复');
    paintCc();
    paintSubmit();
  }

  function setMode(m) {
    mode = m;
    paintMode();
    saveDraft();
  }

  function openModeMenu() {
    openMenu(modeBtn, [
      { label: '公开回复', icon: 'reply', checked: mode === 'public', desc: '请求人和抄送人将通过邮件收到此回复', shortcut: 'R', run: () => { setMode('public'); editor.focus(); } },
      { label: '内部备注', icon: 'lock', checked: mode === 'internal', desc: '仅客服人员可见', shortcut: 'N', run: () => { setMode('internal'); editor.focus(); } },
    ], { label: '回复类型' });
  }

  function paintCc() {
    clear(ccWrap);
    if (mode !== 'public') return;
    const requester = currentRequester();
    ccWrap.append(h('span.t-to-label', '收件人'), requester ? h('span.chip.static', avatar(requester.name, { size: 'sm' }), requester.name) : h('span.subtle', '选择请求人'));
    const ccs = value('ccs') || [];
    if (ccs.length || draft.showCc) {
      ccWrap.append(h('span.t-to-label', '抄送'), tagsInput({
        value: ccs,
        label: '抄送电子邮箱地址',
        normalize: (v) => normEmail(v),
        suggestions: () => [...app.replica.users.values()].map((u) => u.email).filter(Boolean).slice(0, 200),
        onChange: (v) => setField('ccs', v),
      }));
    } else {
      ccWrap.append(h('button.link-btn.t-cc-btn', { type: 'button', onclick: () => { draft.showCc = true; paintCc(); ccWrap.querySelector('input')?.focus(); } }, '抄送'));
    }
  }

  function paintAttachments() {
    clear(attachList);
    attachList.hidden = !attachments.length;
    for (const a of attachments) {
      attachList.append(h('li.att-chip', icon(a.uploading ? 'loader-circle' : 'paperclip', { size: 14, cls: a.uploading ? 'spin' : '' }), h('span.ellipsis', a.name), h('span.subtle', fileSize(a.size)),
        h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除 ${a.name}`, onclick: () => { attachments = attachments.filter((x) => x !== a); paintAttachments(); saveDraft(); } }, icon('x', { size: 13 }))));
    }
    paintSubmit();
  }

  async function upload(files) {
    for (const file of files) {
      if (file.size > LIMITS.attachment) {
        toastError({ message: `${file.name} 超过了 20 MB 大小限制` });
        continue;
      }
      if (attachments.length >= LIMITS.attachmentsPerComment) {
        toastError({ message: '单条消息最多可添加 10 个附件' });
        break;
      }
      const item = { name: file.name, size: file.size, type: file.type, uploading: true };
      attachments.push(item);
      paintAttachments();
      try {
        const res = await app.api.upload(file);
        Object.assign(item, res, { uploading: false });
        announce(`已添加附件 ${file.name}`);
      } catch (e) {
        attachments = attachments.filter((x) => x !== item);
        toastError(e);
      }
      paintAttachments();
      saveDraft();
    }
  }

  composer.append(composerHead, editor.el, attachList, fileInput);

  /* --------------------------------------------------------- submit */
  const submitMain = h('button.btn.btn-dark.submit-main', { type: 'button', onclick: () => submit() });
  const submitMenu = h('button.btn.btn-dark.submit-more', { type: 'button', 'aria-label': '以其他状态提交', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openSubmitMenu() }, icon('chevron-up', { size: 16 }));
  const afterBtn = h('button.btn.btn-ghost.after-btn', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openAfterMenu() });
  const macroBtn = h('button.select-btn.macro-btn', { type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', onclick: () => pickMacro(macroBtn) }, icon('zap', { size: 15 }), h('span.value', '应用宏'), icon('chevron-down', { size: 16 }));
  foot.append(macroBtn, h('span.spacer'), afterBtn, h('div.split', submitMain, submitMenu));
  // Restored after the submit bar exists: setting the content runs onChange,
  // which repaints it.
  if (draft.html) editor.setHtml(draft.html);

  function targetStatus() {
    const s = value('status');
    if (s === 'new' && (hasComment() || value('assignee'))) return 'open';
    return s;
  }

  function hasComment() {
    return !editor.isEmpty() || attachments.some((a) => !a.uploading);
  }

  function dirty() {
    return hasComment() || Object.keys(patch).length > 0 || (isNew && (newSubject || newRequester));
  }

  function paintSubmit() {
    const s = targetStatus();
    clear(submitMain);
    submitMain.append(h('span', '提交为 '), h('strong', STATUS_LABEL[s] || s));
    submitMain.disabled = submitting || editor.isBusy() || attachments.some((a) => a.uploading) || (!isNew && ticket?.status === 'closed');
    submitMenu.disabled = submitMain.disabled;
    clear(afterBtn);
    afterBtn.append(AFTER[afterSubmit()], icon('chevron-down', { size: 14 }));
    afterBtn.hidden = isNew;
  }

  function openSubmitMenu() {
    const list = statusOptions().filter((o) => o.value !== 'new' || isNew || ticket?.status === 'new');
    openMenu(submitMenu, list.map((o) => ({
      label: `提交为 ${o.label}`,
      icon: null,
      shortcut: { open: 'Alt+Shift+O', pending: 'Alt+Shift+P', hold: 'Alt+Shift+H', solved: 'Alt+Shift+S' }[o.value],
      run: () => submit(o.value),
    })), { label: '提交为', align: 'end', side: 'top', focusLast: true });
  }

  function openAfterMenu() {
    openMenu(afterBtn, Object.entries(AFTER).map(([k, label]) => ({
      label, checked: afterSubmit() === k,
      run: () => {
        try {
          localStorage.setItem(AFTER_KEY, k);
        } catch {
          /* ignore */
        }
        paintSubmit();
      },
    })), { label: '提交后操作', side: 'top' });
  }

  function commentPayload() {
    if (!hasComment()) return undefined;
    let html = editor.getHtml();
    if (mode === 'public' && me?.signature && !isNew) html += `<p></p>${me.signature}`;
    return {
      html,
      public: mode === 'public',
      attachments: attachments.filter((a) => !a.uploading && a.id).map(({ id: fid, name, size, type }) => ({ id: fid, name, size, type })),
    };
  }

  async function submit(status) {
    if (submitting) return;
    if (editor.isBusy()) {
      toast('请等待写作助手完成。');
      return;
    }
    if (attachments.some((a) => a.uploading)) {
      toast('请等待附件上传完成。');
      return;
    }
    const finalStatus = status || targetStatus();
    if (isNew) return create(finalStatus);
    if (!dirty() && finalStatus === ticket.status) {
      toast('没有可提交的更改。');
      return;
    }
    const required = (app.replica.cfg.fields || []).filter((f) => f.active && f.required && finalStatus === 'solved');
    const fields = value('fields') || {};
    const missing = required.filter((f) => fields[f.id] == null || fields[f.id] === '');
    if (missing.length) {
      toastError({ message: `解决工单前请先填写 ${missing.map((f) => f.title).join('、')}。` });
      return;
    }
    submitting = true;
    paintSubmit();
    const prevStatus = ticket?.status;
    const body = { patch: { ...patch, status: finalStatus }, comment: commentPayload(), macro: macroUsed };
    // Only the custom fields this agent changed: sending the rest from this
    // screen's copy would undo a teammate's edit made since.
    if (patch.fields) {
      const base = ticket.fields || {};
      body.patch.fields = Object.fromEntries(Object.entries(patch.fields).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(base[k] ?? null)));
    }
    // What this submit sends; fields changed while it saves stay changed.
    // The reply itself is locked meanwhile: text added to it now would stay
    // behind with the sent text and invite sending that a second time.
    const sent = { html: editor.content.innerHTML, patch: { ...patch }, attachments: [...attachments], macro: macroUsed };
    const typing = editor.content.contains(document.activeElement);
    editor.setBusy(true);
    try {
      const res = await app.updateTicket(ticketId, body);
      ticket = res.ticket || ticket;
      clearSubmitted(sent);
      const notified = (res.notified || []).filter((n) => n.ok);
      toast(`工单 #${ticketId} 已更新${finalStatus !== prevStatus ? `为${STATUS_LABEL[finalStatus]}` : ''}。${notified.length ? '已通知请求人。' : ''}`, { kind: 'success' });
      // The agent may have moved on while this was saving; leave them there.
      if (destroyed) return;
      await loadEvents();
      if (!destroyed) afterSubmitted();
    } catch (e) {
      toastError(e);
    } finally {
      submitting = false;
      editor.setBusy(false);
      if (!destroyed) {
        paintSubmit();
        if (typing && document.activeElement === document.body) editor.focus();
      }
    }
  }

  async function create(status) {
    const subject = newSubject.trim();
    if (!newRequester) {
      toastError({ message: '请先选择请求人。' });
      requesterBtn?.focus();
      return;
    }
    if (!subject) {
      toastError({ message: '请填写主题。' });
      subjectInput?.focus();
      return;
    }
    if (!hasComment()) {
      toastError({ message: '请填写请求描述。' });
      editor.focus();
      return;
    }
    submitting = true;
    paintSubmit();
    try {
      const { group, assignee } = { group: value('group'), assignee: value('assignee') };
      const res = await app.api.post('/tickets', {
        subject,
        requester: newRequester,
        comment: commentPayload(),
        status,
        priority: value('priority'),
        type: value('type'),
        assignee,
        group,
        tags: value('tags'),
        followers: value('followers'),
        ccs: value('ccs'),
        fields: value('fields'),
        via: patch.via || 'web',
        dueAt: value('dueAt'),
        problem: value('problem'),
      });
      app.replica.upsert('t', res.ticket);
      if (res.requester) app.replica.upsert('u', res.requester);
      app.drafts.delete('new');
      app.replaceTab('new', { id: String(res.ticket.id) });
      toast(`工单 #${res.ticket.id} 已创建。`, { kind: 'success' });
      if (!destroyed) go(`/tickets/${res.ticket.id}`, { replace: true });
    } catch (e) {
      toastError(e);
      submitting = false;
      paintSubmit();
    }
  }

  /** Clear what a submit sent, keeping whatever was added while it saved. */
  function clearSubmitted(sent) {
    if (destroyed) {
      clearComposer();
      return;
    }
    if (editor.content.innerHTML === sent.html) editor.clear();
    attachments = attachments.filter((a) => !sent.attachments.includes(a));
    for (const [k, v] of Object.entries(sent.patch)) if (JSON.stringify(patch[k]) === JSON.stringify(v)) delete patch[k];
    if (macroUsed === sent.macro) macroUsed = null;
    saveDraft();
    paintAttachments();
    paintProps();
    paintCc();
  }

  function clearComposer() {
    editor.clear();
    attachments = [];
    patch = {};
    macroUsed = null;
    app.drafts.delete(draftKey);
    paintAttachments();
    paintProps();
    paintCc();
  }

  function afterSubmitted() {
    const how = afterSubmit();
    if (how === 'close') {
      const next = app.closeTab(String(ticketId));
      go(next ? `/tickets/${next.id}` : app.lastListRoute);
    } else if (how === 'next') {
      nextInView(true);
    }
  }

  function nextInView(closeCurrent = false) {
    const ids = playQueue.ids;
    const i = ids.indexOf(ticketId);
    const remaining = ids.slice(i + 1).filter((x) => {
      const t = app.replica.tickets.get(x);
      return t && isUnsolved(t.status);
    });
    if (closeCurrent) app.closeTab(String(ticketId));
    if (remaining.length) go(`/tickets/${remaining[0]}`);
    else {
      toast('这已经是该视图中的最后一条工单了。');
      go(playQueue.viewId ? `/views/${playQueue.viewId}` : app.lastListRoute);
    }
  }

  /* --------------------------------------------------------- macros */
  function pickMacro(anchor) {
    const macros = (app.replica.cfg.macros || []).filter((m) => m.active !== false);
    if (!macros.length) {
      toast(app.isAdmin ? '暂无可用的宏，您可以在“管理”中创建。' : '暂无可用的宏。');
      return;
    }
    openPicker(anchor, {
      options: macros.map((m) => ({ value: m.id, label: m.title, desc: m.comment ? (m.comment.public ? '回复' : '备注') : '' })),
      label: '应用宏',
      placeholder: '搜索宏',
      search: true,
      onPick: (mid) => applyMacro(macros.find((m) => m.id === mid)),
    });
  }

  function applyMacro(m) {
    if (!m) return;
    const tagSet = new Set(value('tags') || []);
    for (const a of m.actions || []) {
      if (['status', 'priority', 'type', 'group'].includes(a.field)) setField(a.field, a.value || null, { quiet: true });
      else if (a.field === 'assignee') setField('assignee', a.value === 'me' ? me.uuid : a.value || null, { quiet: true });
      else if (a.field === 'add_tags') String(a.value).split(/[\s,]+/).filter(Boolean).forEach((t) => tagSet.add(t));
      else if (a.field === 'remove_tags') String(a.value).split(/[\s,]+/).forEach((t) => tagSet.delete(t));
      else if (a.field === 'set_tags') {
        tagSet.clear();
        String(a.value).split(/[\s,]+/).filter(Boolean).forEach((t) => tagSet.add(t));
      } else if (a.field === 'add_follower') {
        const f = new Set(value('followers') || []);
        f.add(a.value === 'me' ? me.uuid : a.value);
        setField('followers', [...f], { quiet: true });
      } else if (a.field?.startsWith('field:')) {
        setField('fields', { ...(value('fields') || {}), [a.field.slice(6)]: a.value }, { quiet: true });
      }
    }
    if ((m.actions || []).some((a) => a.field.endsWith('_tags'))) setField('tags', [...tagSet], { quiet: true });
    if (m.comment?.html) {
      const requester = currentRequester();
      const html = renderPlaceholders(m.comment.html, {
        ticket: ticket || { id: '', subject: newSubject },
        requester,
        agent: me,
        desk: app.replica.meta,
        link: '',
      }, { escape: escapeHtml });
      setMode(m.comment.public ? 'public' : 'internal');
      editor.insertHtml(html);
    }
    macroUsed = m.id;
    paintProps();
    saveDraft();
    toast(`已应用“${m.title}”，确认无误后即可提交。`);
  }

  /* --------------------------------------------------------- AI */
  function conversationText() {
    const requester = currentRequester();
    return events
      .filter((e) => e.kind === 'comment')
      .map((e) => `${e.by?.type === 'agent' ? `客服（${app.memberName(e.by.id) || e.by.name}）` : `客户（${requester?.name || '客户'}）`}${e.public ? '' : ' [内部备注]'}：${htmlToText(e.html)}`)
      .join('\n\n')
      .slice(-12000);
  }

  function openAiMenu() {
    aiAssist({
      anchor: composer.querySelector('[aria-label="写作助手"]') || composer,
      editor,
      subject: ticket?.subject || newSubject,
      conversation: conversationText,
      requester: currentRequester(),
      agent: me,
      articles: [...app.replica.articles.values()].filter((a) => a.status === 'published'),
      internal: mode === 'internal',
    });
  }

  /* ------------------------------------------------------ properties */
  let requesterBtn = null;
  let subjectInput = null;

  function currentRequester() {
    const rid = isNew ? newRequester : value('requester');
    return rid ? app.replica.users.get(rid) || null : null;
  }

  function setField(f, v, { quiet = false } = {}) {
    const base = ticket ? ticket[f] : undefined;
    const same = JSON.stringify(base ?? null) === JSON.stringify(v ?? null);
    if (same && !isNew) delete patch[f];
    else patch[f] = v;
    if (!quiet) {
      paintProps();
      saveDraft();
    }
    paintSubmit();
    paintHeadStatus();
  }

  function requesterPicker(anchor) {
    const recent = () => [...app.replica.users.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 30).map(userOption);
    openPicker(anchor, {
      options: recent(),
      label: '请求人',
      placeholder: '按姓名或邮箱搜索客户',
      value: isNew ? newRequester : value('requester'),
      loadOptions: async (q) => {
        if (!q) return recent();
        const ql = q.toLowerCase();
        return [...app.replica.users.values()].filter((u) => `${u.name} ${u.email || ''}`.toLowerCase().includes(ql)).slice(0, 50).map(userOption);
      },
      create: {
        label: '添加客户',
        run: (text) => newCustomerInline(text),
      },
      onPick: (v) => {
        if (isNew) {
          newRequester = v;
          saveDraft();
          paintProps();
          paintCc();
          paintContext();
          paintSubmit();
        } else setField('requester', v);
        paintContext();
        paintCc();
      },
    });
  }

  function newCustomerInline(text) {
    return new Promise((resolve) => {
      const nameId = uid('n');
      const emailId = uid('e');
      const isMail = /@/.test(text);
      const nameIn = h(`input#${nameId}.input`, { value: isMail ? '' : text, autocomplete: 'off' });
      const emailIn = h(`input#${emailId}.input`, { type: 'email', value: isMail ? text : '', autocomplete: 'off' });
      const err = h('p.field-error', { role: 'alert' });
      let created = null;
      openDialog({
        title: '添加客户',
        size: 'sm',
        body: h('div.stack', field('姓名', nameIn, { id: nameId }), field('电子邮箱', emailIn, { id: emailId }), err),
        actions: [
          { label: '取消' },
          {
            label: '添加', primary: true,
            run: async () => {
              try {
                const res = await app.api.post('/users', { name: nameIn.value.trim(), email: emailIn.value.trim() });
                app.replica.upsert('u', res.user);
                created = userOption(res.user);
                return true;
              } catch (e) {
                if (e.code === 'exists' && e.current) {
                  created = userOption(e.current);
                  return true;
                }
                err.textContent = e.message;
                return false;
              }
            },
          },
        ],
        onClose: () => resolve(created),
      });
    });
  }

  function paintProps() {
    clear(props);
    const closed = ticket?.status === 'closed';
    const requester = currentRequester();
    const reqId = uid('req');
    requesterBtn = h(`button#${reqId}.select-btn`, { type: 'button', disabled: closed, 'aria-haspopup': 'listbox', 'aria-expanded': 'false', onclick: () => requesterPicker(requesterBtn) },
      requester ? avatar(requester.name, { size: 'sm' }) : icon('user', { size: 15 }),
      h('span.value', requester ? requester.name : h('span.placeholder', '搜索或添加客户')),
      icon('chevron-down', { size: 16 }));
    props.append(field('请求人', requesterBtn, { id: reqId }));

    const asgId = uid('asg');
    const t = { group: value('group'), assignee: value('assignee') };
    const asg = selectField({
      id: asgId, value: assigneeValue(t), options: assigneeOptions, label: '负责人', disabled: closed,
      onChange: (v) => {
        const { group, assignee } = splitAssignee(v);
        setField('group', group, { quiet: true });
        setField('assignee', assignee);
      },
    });
    if (!assigneeOptions().some((o) => o.value === assigneeValue(t))) {
      asg.querySelector('.value').textContent = assigneeLabel(t);
    }
    const takeIt = t.assignee !== me?.uuid && !closed
      ? h('button.link-btn', { type: 'button', onclick: () => { setField('group', value('group') || myGroup(), { quiet: true }); setField('assignee', me.uuid); } }, '分配给我')
      : null;
    props.append(field('负责人', asg, { id: asgId, action: takeIt }));

    const followers = value('followers') || [];
    const folWrap = h('div.chips');
    for (const f of followers) {
      folWrap.append(h('span.chip', avatar(app.memberName(f), { size: 'sm', agent: true }), h('span.ellipsis', app.memberName(f)),
        closed ? null : h('button', { type: 'button', 'aria-label': `移除关注者 ${app.memberName(f)}`, onclick: () => setField('followers', followers.filter((x) => x !== f)) }, icon('x', { size: 12 }))));
    }
    const addFol = h('button.btn.btn-sm.btn-ghost', { type: 'button', disabled: closed, 'aria-haspopup': 'listbox', 'aria-expanded': 'false', onclick: () => openPicker(addFol, {
      options: agentOptions(), value: followers, multi: true, label: '关注者', placeholder: '搜索客服人员',
      onPick: (v) => setField('followers', v),
    }) }, icon('plus', { size: 14 }), '添加');
    folWrap.append(addFol);
    const followMe = !followers.includes(me?.uuid) && !closed ? h('button.link-btn', { type: 'button', onclick: () => setField('followers', [...followers, me.uuid]) }, '关注') : null;
    props.append(h('div.field', h('span.field-label', '关注者', followMe), folWrap));

    props.append(h('div.props-sep'));

    const tagsId = uid('tags');
    const allTags = () => [...new Set([...app.replica.tickets.values()].flatMap((x) => x.tags || []))].sort();
    const tagsEl = tagsInput({ id: tagsId, value: value('tags') || [], onChange: (v) => setField('tags', v, { quiet: true }), suggestions: allTags, label: '标签', placeholder: '添加标签' });
    if (closed) tagsEl.querySelector('input').disabled = true;
    props.append(field('标签', tagsEl, { id: tagsId }));

    const row = h('div.props-row');
    const typeId = uid('type');
    row.append(field('类型', selectField({ id: typeId, value: value('type'), options: typeOptions, onChange: (v) => setField('type', v), disabled: closed, label: '类型' }), { id: typeId }));
    const priId = uid('pri');
    row.append(field('优先级', selectField({ id: priId, value: value('priority'), options: priorityOptions, onChange: (v) => setField('priority', v), disabled: closed, label: '优先级' }), { id: priId }));
    props.append(row);

    if (value('type') === 'incident') {
      const probId = uid('prob');
      const problems = () => [{ value: null, label: '-' }, ...app.replica.ticketsFor((x) => x.type === 'problem' && x.id !== ticketId && !x.deleted).map((x) => ({ value: x.id, label: `#${x.id} ${x.subject}` }))];
      props.append(field('关联故障问题', selectField({ id: probId, value: value('problem'), options: problems, onChange: (v) => setField('problem', v), disabled: closed, label: '关联故障问题' }), { id: probId, hint: '解决该故障问题时，将自动关联处理其下属突发事件。' }));
    }
    if (value('type') === 'task') {
      const dueId = uid('due');
      const due = value('dueAt');
      props.append(field('截止日期', h(`input#${dueId}.input`, {
        // Saved as local noon on the chosen day, so shown as that local day.
        type: 'date', disabled: closed, value: due ? localDay(due) : '',
        onchange: (e) => setField('dueAt', e.target.value ? new Date(`${e.target.value}T12:00:00`).getTime() : null),
      }), { id: dueId }));
    }

    const defs = (app.replica.cfg.fields || []).filter((f) => f.active);
    if (defs.length) props.append(h('div.props-sep'));
    for (const def of defs) props.append(customField(def, closed));

    if (ticket?.problem && app.replica.tickets.get(ticket.problem)) {
      const p = app.replica.tickets.get(ticket.problem);
      props.append(h('p.props-note', icon('link', { size: 13 }), '关联的故障问题：', h('a', { href: `#/tickets/${p.id}` }, `#${p.id} ${p.subject}`)));
    }
    if (ticket?.type === 'problem') {
      const incidents = app.replica.ticketsFor((x) => x.problem === ticket.id);
      if (incidents.length) props.append(h('p.props-note', icon('link', { size: 13 }), `已关联 ${incidents.length} 个突发事件`));
    }
  }

  function customField(def, closed) {
    const fid = uid(`f-${def.id}`);
    const v = (value('fields') || {})[def.id];
    // Text fields do not repaint the panel, so build on the latest fields
    // rather than the ones this control was drawn with.
    // A cleared value is sent as null: JSON would drop undefined, and the
    // server would never hear that the field was emptied.
    const set = (nv) => setField('fields', { ...(value('fields') || {}), [def.id]: nv === '' || nv === undefined ? null : nv }, { quiet: def.type !== 'dropdown' && def.type !== 'checkbox' });
    let control;
    switch (def.type) {
      case 'dropdown':
        control = selectField({ id: fid, value: v ?? null, options: () => [{ value: null, label: '-' }, ...def.options.map((o) => ({ value: o.value, label: o.label }))], onChange: (nv) => set(nv), disabled: closed, label: def.title });
        break;
      case 'checkbox':
        control = h('label.checkbox', h(`input#${fid}`, { type: 'checkbox', checked: !!v, disabled: closed, onchange: (e) => set(e.target.checked || undefined) }), def.desc || '是');
        return h('div.field', h('span.field-label', def.title, def.required ? h('span.req', { 'aria-label': '必填' }, '*') : null), control);
      case 'textarea':
        control = h(`textarea#${fid}.textarea`, { rows: 3, disabled: closed, oninput: (e) => set(e.target.value) }, v || '');
        break;
      case 'number':
        control = h(`input#${fid}.input`, { type: 'number', value: v ?? '', disabled: closed, oninput: (e) => set(e.target.value === '' ? '' : Number(e.target.value)) });
        break;
      case 'date':
        control = h(`input#${fid}.input`, { type: 'date', value: v || '', disabled: closed, onchange: (e) => set(e.target.value) });
        break;
      default:
        control = h(`input#${fid}.input`, { type: 'text', value: v || '', disabled: closed, oninput: (e) => set(e.target.value) });
    }
    return field(h('span', def.title, def.required ? h('span.req', { 'aria-label': '（解决前必填）' }, ' *') : null), control, { id: fid, hint: def.type !== 'checkbox' ? def.desc || null : null });
  }

  /* ---------------------------------------------------------- header */
  const headStatus = h('span.t-head-status');
  function paintHeadStatus() {
    clear(headStatus);
    headStatus.append(statusBadge(isNew ? 'new' : value('status')));
    if (patch.status && ticket && patch.status !== ticket.status) headStatus.append(h('span.subtle.t-pending-change', `将变更为${STATUS_LABEL[patch.status]}`));
  }

  function paintHead() {
    clear(head);
    paintHeadStatus();
    if (isNew) {
      const sid = uid('subj');
      subjectInput = h(`input#${sid}.input.t-subject-input`, {
        value: newSubject, placeholder: '主题', maxlength: LIMITS.subject, 'aria-label': '主题',
        oninput: (e) => {
          newSubject = e.target.value;
          saveDraft();
        },
      });
      head.append(h('div.t-title-row', headStatus, subjectInput));
      return;
    }
    const subject = value('subject');
    const title = h('h1.t-subject', { tabindex: ticket?.status === 'closed' ? undefined : '0', title: ticket?.status === 'closed' ? undefined : '点击编辑主题', onclick: () => editSubject(), onkeydown: (e) => { if (e.key === 'Enter') editSubject(); } }, subject);
    const sla = ticket ? slaStatus(ticket, app.replica.cfg.sla) : null;
    const metaLine = h('div.t-meta',
      h('span.t-meta-item', icon(ticket.via === 'email' ? 'mail' : ticket.via === 'portal' ? 'globe' : ticket.via === 'phone' ? 'phone' : 'message-square', { size: 13 }), `渠道：${CHANNEL_LABEL[ticket.via] || ticket.via}`),
      h('span.t-meta-item', { title: fullDate(ticket.createdAt) }, `创建于 ${relTime(ticket.createdAt)}`),
      h('span.t-meta-item', `#${ticket.id}`),
      sla ? h(`span.sla${sla.breached ? '.breached' : sla.remaining < 3600000 ? '.soon' : ''}`, { title: `${SLA_METRIC_LABEL[sla.metric]}目标${sla.breached ? '已超时，原截止于' : '截止于'} ${fullDate(sla.dueAt)}` }, `${SLA_METRIC_LABEL[sla.metric]} ${sla.breached ? '已超时 ' : '剩余 '}${shortDuration(Math.abs(sla.remaining))}`) : null,
      ticket.csat ? h(`span.csat.${ticket.csat.score}`, icon(ticket.csat.score === 'good' ? 'thumbs-up' : 'thumbs-down', { size: 13 }), ticket.csat.score === 'good' ? '评价：满意' : '评价：不满意') : null,
      ticket.mergedInto ? h('span.t-meta-item', '已合并至 ', h('a', { href: `#/tickets/${ticket.mergedInto}` }, `#${ticket.mergedInto}`)) : null,
      ticket.deleted ? h('span.badge', { style: { background: 'var(--danger-soft)', color: 'var(--danger)' } }, '已删除') : null,
      ticket.spam ? h('span.badge', '垃圾工单') : null,
      ticket.unverified ? h('span.badge.unverified', {
        title: `通过帮助中心使用 ${app.replica.users.get(ticket.requester)?.email || '此客户的邮箱地址'} 提交，发件人身份未经验证。任何人都可能填写他人邮箱，在分享隐私信息前请注意核实。`,
      }, icon('triangle-alert', { size: 12 }), '发件人未验证') : null,
    );
    const filterBtn = h('button.icon-btn', { type: 'button', 'aria-label': '筛选对话记录', title: '筛选对话记录', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openMenu(filterBtn, [
      { heading: '显示内容' },
      { label: '全部记录', checked: filter === 'all', run: () => setFilter('all') },
      { label: '公开回复', checked: filter === 'public', run: () => setFilter('public') },
      { label: '内部备注', checked: filter === 'internal', run: () => setFilter('internal') },
      { label: '仅变更记录', checked: filter === 'events', run: () => setFilter('events') },
    ], { align: 'end' }) }, icon('list-filter', { size: 18 }));
    const aiBtn = h('button.icon-btn', { type: 'button', 'aria-label': '总结对话内容', title: '总结对话内容', onclick: () => summarize() }, icon('sparkles', { size: 18 }));
    const moreBtn = h('button.icon-btn', { type: 'button', 'aria-label': '更多工单操作', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openMoreMenu(moreBtn) }, icon('ellipsis-vertical', { size: 18 }));
    head.append(h('div.t-title-row', headStatus, title, h('div.t-head-actions', aiBtn, filterBtn, moreBtn)), metaLine);
  }

  async function editSubject() {
    if (ticket?.status === 'closed') return;
    const v = await promptDialog({ title: '编辑主题', label: '主题', value: value('subject') });
    if (!v || v === value('subject')) return;
    // setField drops the change again when it goes back to the saved subject.
    setField('subject', v);
    paintHead();
    toast(v === ticket.subject ? '已撤销主题修改。' : '主题已修改，提交后保存。');
  }

  function setFilter(f) {
    filter = f;
    paintEvents();
  }

  function openMoreMenu(anchor) {
    const items = [
      { label: '合并至其他工单', icon: 'git-merge', disabled: ticket.status === 'closed', run: mergeDialog },
      { label: '复制链接', icon: 'copy', run: () => { navigator.clipboard?.writeText(`${appBaseUrl()}#/tickets/${ticketId}`); toast('链接已复制。'); } },
      { label: '打印', icon: 'printer', run: () => window.print() },
    ];
    const portal = app.helpCenterUrl();
    if (portal) items.push({ label: '以请求人视角查看', icon: 'external-link', run: () => window.open(`${portal}/requests/${ticketId}?key=${ticket.key}`, '_blank', 'noopener') });
    items.push({ separator: true });
    if (ticket.deleted) items.push({ label: '恢复工单', icon: 'archive-restore', run: () => flag('restore') });
    else {
      items.push(ticket.spam ? { label: '非垃圾工单', icon: 'circle-check', run: () => flag('restore') } : { label: '标记为垃圾工单', icon: 'ban', run: () => flag('spam') });
      items.push({ label: '删除', icon: 'trash', danger: true, run: () => flag('delete') });
    }
    openMenu(anchor, items, { align: 'end', label: '工单操作' });
  }

  async function flag(action) {
    try {
      await app.ticketAction(ticketId, action);
      const verb = { delete: '已移至已删除工单', spam: '已标记为垃圾工单', restore: '已恢复' }[action];
      toast(`工单 #${ticketId} ${verb}。`, {
        kind: 'success',
        action: action !== 'restore' ? { label: '撤销', run: () => app.ticketAction(ticketId, 'restore') } : null,
      });
      if (action !== 'restore') {
        const next = app.closeTab(String(ticketId));
        go(next ? `/tickets/${next.id}` : app.lastListRoute);
      }
    } catch (e) {
      toastError(e);
    }
  }

  function mergeDialog() {
    const candidates = app.replica.ticketsFor((x) => x.id !== ticketId && x.status !== 'closed' && !x.deleted && !x.spam)
      .sort((a, b) => (b.requester === ticket.requester) - (a.requester === ticket.requester) || b.updatedAt - a.updatedAt);
    let target = null;
    const toOption = (x) => ({ value: x.id, label: `#${x.id} ${x.subject}`, desc: app.userName(x.requester) });
    const pickBtn = h('button.select-btn', { type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', onclick: () => openPicker(pickBtn, {
      options: candidates.slice(0, 300).map(toOption),
      // Typing searches every open ticket, not only the 300 listed first.
      loadOptions: async (q) => {
        const ql = q.toLowerCase().replace(/^#/, '');
        return (ql ? candidates.filter((x) => `${x.id} ${x.subject} ${app.userName(x.requester)}`.toLowerCase().includes(ql)) : candidates).slice(0, 300).map(toOption);
      },
      label: '要合并到的目标工单', placeholder: '按编号或主题搜索',
      onPick: (v, o) => {
        target = v;
        pickBtn.querySelector('.value').textContent = o.label;
      },
    }) }, h('span.value', h('span.placeholder', '选择目标工单')), icon('chevron-down', { size: 16 }));
    const pub = h('input', { type: 'checkbox', checked: true });
    openDialog({
      title: `合并工单 #${ticketId}`,
      description: '当前工单将被关闭，其标签将转移到所选的目标工单中，且两个工单都会添加合并说明备注。',
      body: h('div.stack', field('合并到', pickBtn), h('label.checkbox', pub, '允许请求人查看合并说明')),
      actions: [
        { label: '取消' },
        {
          label: '合并', primary: true,
          run: async () => {
            if (!target) {
              toastError({ message: '请选择要合并到的目标工单。' });
              return false;
            }
            try {
              const res = await app.api.post(`/tickets/${ticketId}/merge`, { into: target, public: pub.checked });
              app.replica.upsert('t', res.ticket);
              toast(`已合并至 #${target}。`, { kind: 'success' });
              app.closeTab(String(ticketId));
              go(`/tickets/${target}`);
              return true;
            } catch (e) {
              toastError(e);
              return false;
            }
          },
        },
      ],
    });
  }

  async function summarize() {
    if (!events.length) return;
    summaryEl.hidden = false;
    clear(summaryEl);
    summaryEl.append(h('div.t-summary-head', icon('sparkles', { size: 15 }), h('strong', '对话摘要'), h('span.spacer'), h('button.icon-btn.sm', { type: 'button', 'aria-label': '关闭摘要', onclick: () => { summaryEl.hidden = true; } }, icon('x', { size: 14 }))), h('div.t-summary-body', spinner('正在生成摘要')));
    try {
      summary = await aiSummary({ subject: ticket.subject, conversation: conversationText() });
      const body = summaryEl.querySelector('.t-summary-body');
      clear(body);
      body.append(h('p', summary));
      announce('摘要已生成');
    } catch (e) {
      summaryEl.querySelector('.t-summary-body').replaceChildren(h('p.muted', e?.message || '无法生成摘要。'));
    }
  }

  /* --------------------------------------------------------- events */
  async function loadEvents() {
    if (isNew) return;
    try {
      const res = await app.api.get(`/tickets/${ticketId}`);
      if (destroyed) return;
      events = res.events || [];
      if (res.ticket) {
        ticket = res.ticket;
        app.replica.upsert('t', res.ticket);
      }
      loaded = true;
      paintEvents();
    } catch (e) {
      if (destroyed) return;
      if (e.status === 404) {
        clear(eventsEl);
        eventsEl.append(h('div.empty', h('h2', '该工单已不存在'), h('p', '它可能已被永久删除。')));
        return;
      }
      toastError(e);
    }
  }

  const changeText = (c) => {
    const fmt = (f, v) => {
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '-';
      switch (f) {
        case 'status': return STATUS_LABEL[v] || v;
        case 'priority': return PRIORITY_LABEL[v] || v;
        case 'type': return TYPE_LABEL[v] || v;
        case 'assignee': return app.memberName(v);
        case 'group': return (app.replica.cfg.groups || []).find((g) => g.id === v)?.name || '已删除分组';
        case 'requester': return app.userName(v);
        case 'followers': return v.map((x) => app.memberName(x)).join('、');
        case 'tags': case 'ccs': return v.join('、');
        case 'deleted': return v ? '已删除' : '已恢复';
        case 'spam': return v ? '是' : '否';
        case 'dueAt': return shortDate(v);
        case 'problem': return `#${v}`;
        default:
          if (f.startsWith('field:')) {
            const def = (app.replica.cfg.fields || []).find((d) => d.id === f.slice(6));
            return def ? fieldValueLabel(def, v) : String(v);
          }
          return String(v);
      }
    };
    const label = c.field.startsWith('field:')
      ? (app.replica.cfg.fields || []).find((d) => d.id === c.field.slice(6))?.title || '字段'
      : { status: '状态', priority: '优先级', type: '类型', assignee: '负责人', group: '分组', requester: '请求人', tags: '标签', followers: '关注者', ccs: '抄送', subject: '主题', deleted: '回收站', spam: '垃圾工单', dueAt: '截止日期', problem: '故障问题' }[c.field] || c.field;
    return h('span.chg', h('span.chg-field', label), ' ', h('span.chg-from', fmt(c.field, c.from)), icon('chevron-right', { size: 12 }), h('span.chg-to', fmt(c.field, c.to)));
  };

  /** Profile pictures for agents (Local users); customers get initials. */
  function agentUsername(uuid) {
    if (uuid && uuid === me?.uuid) return '';
    const m = app.replica.members[uuid];
    return m?.username || null;
  }

  function authorName(e) {
    if (e.by?.type === 'agent' && e.by.id) return app.memberName(e.by.id) || e.by.name;
    if (e.by?.type === 'customer') return e.by.name || app.userName(ticket?.requester);
    return e.by?.name || '系统';
  }

  function attachmentChip(a) {
    return h('button.att-chip.att-file', {
      type: 'button',
      onclick: async () => {
        try {
          openBlob(await app.api.fileBlob(a.id), a.name);
        } catch (err) {
          toastError(err);
        }
      },
    }, icon('paperclip', { size: 14 }), h('span.ellipsis', a.name), h('span.subtle', fileSize(a.size)));
  }

  function eventEl(e) {
    if (e.kind === 'comment') {
      const agent = e.by?.type === 'agent';
      const name = authorName(e);
      return h(`article.ev.ev-comment${e.public ? '' : '.ev-internal'}${agent ? '.ev-agent' : '.ev-customer'}`, { 'aria-label': `来自 ${name} 的${e.public ? '消息' : '内部备注'}` },
        avatar(name, { agent, username: agent ? agentUsername(e.by.id) : null }),
        h('div.ev-main',
          h('div.ev-head', h('strong', name), agent ? null : h('span.ev-tag', '请求人'), e.public ? null : h('span.ev-note-tag', icon('lock', { size: 12 }), '内部备注'),
            e.via && e.via !== 'web' && !agent ? h('span.subtle', `来自${CHANNEL_LABEL[e.via] || e.via}`) : null,
            h('time.ev-time', { datetime: new Date(e.at).toISOString(), title: fullDate(e.at) }, relTime(e.at))),
          h('div.ev-body.prose', { html: sanitizeHtml(e.html) }),
          e.attachments?.length ? h('div.ev-atts', e.attachments.map(attachmentChip)) : null));
    }
    if (e.kind === 'rating') {
      return h('div.ev.ev-system', icon(e.score === 'good' ? 'thumbs-up' : 'thumbs-down', { size: 14 }),
        h('span', h('strong', authorName(e)), ` 将本次服务评价为“${e.score === 'good' ? '满意' : '不满意'}”`, e.comment ? `：“${e.comment}”` : ''),
        h('time.ev-time', { title: fullDate(e.at) }, relTime(e.at)));
    }
    if (e.kind === 'change' || e.kind === 'create') {
      const changes = (e.changes || []).filter((c) => c.field !== 'subject' || e.kind !== 'create');
      if (e.kind === 'create' && filter !== 'events') {
        return h('div.ev.ev-system', icon('circle-dot', { size: 14 }), h('span', h('strong', authorName(e)), ` 创建了此工单${e.via && e.via !== 'web' ? `（渠道：${CHANNEL_LABEL[e.via]}）` : ''}`), h('time.ev-time', { title: fullDate(e.at) }, relTime(e.at)));
      }
      if (!changes.length && !e.triggers?.length) return null;
      return h('div.ev.ev-system',
        icon(e.kind === 'create' ? 'circle-dot' : 'pencil', { size: 14 }),
        h('div.ev-changes',
          h('span', h('strong', authorName(e)), e.macro ? ' 应用了宏' : e.kind === 'create' ? ' 创建了此工单' : ' 更新了工单'),
          changes.map(changeText),
          e.triggers?.length ? h('span.chg.subtle', icon('workflow', { size: 12 }), e.triggers.map((x) => x.title).join('、')) : null),
        h('time.ev-time', { title: fullDate(e.at) }, relTime(e.at)));
    }
    return null;
  }

  // What the conversation shows now, so a reload that only brings new
  // events appends them instead of redrawing.
  let painted = null;

  function paintEvents() {
    const atBottom = eventsEl.scrollHeight - eventsEl.scrollTop - eventsEl.clientHeight < 80;
    const list = loaded && !isNew ? events.filter((e) => {
      if (filter === 'public') return e.kind === 'comment' && e.public;
      if (filter === 'internal') return e.kind === 'comment' && !e.public;
      if (filter === 'events') return e.kind !== 'comment';
      return true;
    }) : null;
    const sigs = list ? list.map((e) => JSON.stringify(e)) : null;
    // The conversation is a live region (role=log): appending announces just
    // the new messages, while a redraw would read the whole thread again.
    if (painted && list && painted.filter === filter && painted.sigs.length <= sigs.length && painted.sigs.every((x, i) => x === sigs[i])) {
      if (sigs.length > painted.sigs.length) {
        eventsEl.querySelector('.t-none')?.remove();
        painted.lastDay = appendEvents(list.slice(painted.sigs.length), painted.lastDay);
        painted.sigs = sigs;
        if (atBottom) eventsEl.scrollTop = eventsEl.scrollHeight;
      }
      return;
    }
    eventsEl.setAttribute('aria-live', 'off');
    clearTimeout(paintEvents.live);
    paintEvents.live = setTimeout(() => eventsEl.removeAttribute('aria-live'), 100);
    painted = null;
    clear(eventsEl);
    if (isNew) {
      eventsEl.append(h('div.t-new-hint', icon('info', { size: 15 }), h('p', '选择请求人、填写主题并描述请求内容。选择', h('strong', '公开回复'), '将向请求人发送消息，选择', h('strong', '内部备注'), '则仅做内部记录。')));
      return;
    }
    if (!loaded) {
      eventsEl.append(h('div.t-loading', spinner('正在加载对话记录')));
      return;
    }
    painted = { filter, sigs, lastDay: appendEvents(list, null) };
    if (!list.length) eventsEl.append(h('p.muted.t-none', '当前筛选条件下暂无内容。'));
    if (atBottom || !paintEvents.done) {
      eventsEl.scrollTop = eventsEl.scrollHeight;
      paintEvents.done = true;
    }
  }

  function appendEvents(list, lastDay) {
    for (const e of list) {
      const day = new Date(e.at).toDateString();
      if (day !== lastDay) {
        lastDay = day;
        eventsEl.append(h('div.ev-day', h('span', shortDate(e.at))));
      }
      const el = eventEl(e);
      if (el) eventsEl.append(el);
    }
    return lastDay;
  }

  /* -------------------------------------------------------- context */
  let contextTab = 'customer';
  /** Arrow keys, Home and End move between tabs (the ARIA tabs pattern). */
  function tabKeys(e, keys, currentKey, select) {
    const i = keys.indexOf(currentKey);
    const next = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: keys.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    select(keys[(next + keys.length) % keys.length]);
  }

  const ctxPanelId = uid('ctx-panel');
  function paintContext() {
    const refocus = context.querySelector('.ctx-tabs')?.contains(document.activeElement);
    clear(context);
    const tabs = [['customer', 'user', '客户'], ['knowledge', 'book-open', '知识库'], ['details', 'info', '工单详情']];
    const select = (k) => { contextTab = k; paintContext(); };
    const bar = h('div.ctx-tabs', {
      role: 'tablist', 'aria-label': '关联信息', 'aria-orientation': 'vertical',
      onkeydown: (e) => tabKeys(e, tabs.map((t) => t[0]), contextTab, select),
    }, tabs.map(([k, ic, label]) =>
      h('button.icon-btn', {
        type: 'button', role: 'tab', 'aria-selected': String(contextTab === k), 'aria-controls': ctxPanelId,
        tabindex: contextTab === k ? '0' : '-1', 'aria-label': label, title: label, onclick: () => select(k),
      }, icon(ic, { size: 18 }))));
    const body = h(`div#${ctxPanelId}.ctx-body`, { role: 'tabpanel', 'aria-label': tabs.find((t) => t[0] === contextTab)[2] });
    context.append(body, bar);
    if (contextTab === 'customer') paintCustomer(body);
    else if (contextTab === 'knowledge') paintKnowledge(body);
    else paintDetails(body);
    if (refocus) bar.querySelector('[aria-selected="true"]').focus();
  }

  function paintCustomer(body) {
    const u = currentRequester();
    if (!u) {
      body.append(h('div.ctx-empty', icon('user', { size: 20 }), h('p', '选择请求人后可查看其详细资料和历史工单。')));
      return;
    }
    const org = u.org ? app.replica.orgs.get(u.org) : null;
    const notesId = uid('notes');
    const notes = h(`textarea#${notesId}.textarea.ctx-notes`, { rows: 3, placeholder: '添加关于此客户的备注', maxlength: 4000 }, u.notes || '');
    notes.addEventListener('change', async () => {
      try {
        const res = await app.api.post(`/users/${u.id}`, { notes: notes.value });
        app.replica.upsert('u', res.user);
        toast('备注已保存。');
      } catch (e) {
        toastError(e);
      }
    });
    const local = localTimeIn(u.tz);
    body.append(
      h('div.ctx-card',
        h('div.ctx-person', avatar(u.name, { size: 'lg' }), h('div.grow', h('a.ctx-name', { href: `#/customers/${u.id}` }, u.name), org ? h('a.ctx-org', { href: `#/orgs/${org.id}` }, org.name) : null)),
        h('dl.ctx-dl',
          h('dt', '电子邮箱'), h('dd', u.email ? h('a', { href: `mailto:${u.email}` }, u.email) : h('span.subtle', '-')),
          u.phone ? [h('dt', '电话'), h('dd', h('a', { href: `tel:${u.phone}` }, u.phone))] : null,
          local ? [h('dt', '当地时间'), h('dd', local)] : null,
          u.locale ? [h('dt', '语言'), h('dd', u.locale)] : null,
          u.tags?.length ? [h('dt', '标签'), h('dd', h('div.chips', u.tags.map((t) => h('span.chip.static', t))))] : null),
        h('label.field-label', { for: notesId }, '备注'), notes),
    );
    const history = app.replica.ticketsFor((t) => t.requester === u.id && !t.deleted).sort((a, b) => b.updatedAt - a.updatedAt);
    body.append(h('div.ctx-section', h('h3', '历史工单', h('span.count', String(history.length))),
      h('ul.ctx-history', history.slice(0, 30).map((t) => h('li', h(`a.ctx-hist${t.id === ticketId ? '.current' : ''}`, { href: `#/tickets/${t.id}`, 'aria-current': t.id === ticketId ? 'page' : undefined },
        statusBadge(t.status, { compact: true }),
        h('span.grow', h('span.ellipsis.ctx-hist-subj', t.subject), h('span.subtle.ctx-hist-meta', `#${t.id} · ${relTime(t.updatedAt)}`))))))));
  }

  function paintKnowledge(body) {
    const qId = uid('kbq');
    const input = h(`input#${qId}.input`, { type: 'search', placeholder: '搜索文章', value: ticket?.subject || newSubject || '' });
    const results = h('ul.ctx-articles');
    const portal = app.helpCenterUrl();
    const run = () => {
      clear(results);
      const words = input.value.toLowerCase().split(/\s+/).filter((w) => w.length > 0);
      const scored = [...app.replica.articles.values()]
        .filter((a) => a.status === 'published')
        .map((a) => {
          const hay = `${a.title} ${a.excerpt || ''} ${(a.labels || []).join(' ')}`.toLowerCase();
          return { a, score: words.reduce((s, w) => s + (hay.includes(w) ? (a.title.toLowerCase().includes(w) ? 3 : 1) : 0), 0) };
        })
        .filter((x) => !words.length || x.score > 0)
        .sort((x, y) => y.score - x.score)
        .slice(0, 12);
      if (!scored.length) results.append(h('li.muted.ctx-none', app.replica.articles.size ? '无匹配文章。' : '暂无文章，请在知识库中撰写。'));
      for (const { a } of scored) {
        results.append(h('li.ctx-article',
          h('a', { href: `#/kb/articles/${a.id}` }, a.title),
          a.excerpt ? h('p.subtle', a.excerpt) : null,
          h('button.btn.btn-sm', {
            type: 'button',
            onclick: () => {
              const href = portal ? `${portal}/articles/${a.id}` : null;
              editor.insertHtml(href ? `<a href="${escapeHtml(href)}">${escapeHtml(a.title)}</a>&nbsp;` : `${escapeHtml(a.title)} `);
              if (!href) toast('开启帮助中心后即可向客户分享文章链接。');
            },
          }, icon('link', { size: 13 }), '插入链接')));
      }
    };
    input.addEventListener('input', debounce(run, 150));
    body.append(h('div.ctx-section', h('label.field-label', { for: qId }, '知识库'), h('div.search-input', icon('search', { size: 14 }), input), results));
    run();
  }

  function paintDetails(body) {
    if (isNew) {
      const viaId = uid('via');
      body.append(h('div.ctx-section', field('渠道', selectField({ id: viaId, value: patch.via || 'web', options: [['web', '客服坐席'], ['phone', '电话'], ['email', '邮件'], ['chat', '在线聊天']].map(([v, l]) => ({ value: v, label: l })), onChange: (v) => { patch.via = v; } }), { id: viaId, hint: '此请求的来源渠道。' })));
      return;
    }
    const t = ticket;
    const rows = [
      ['工单编号', `#${t.id}`],
      ['状态', STATUS_LABEL[t.status]],
      ['渠道', CHANNEL_LABEL[t.via] || t.via],
      ['创建时间', fullDate(t.createdAt)],
      ['更新时间', fullDate(t.updatedAt)],
      t.firstReplyAt ? ['首次回复', `${fullDate(t.firstReplyAt)}（${shortDuration(t.firstReplyAt - t.createdAt)}）`] : null,
      t.solvedAt ? ['解决时间', fullDate(t.solvedAt)] : null,
      t.closedAt ? ['关闭时间', fullDate(t.closedAt)] : null,
      t.submitter ? ['提交人', app.memberName(t.submitter)] : null,
      t.csat ? ['满意度', `${t.csat.score === 'good' ? '满意' : '不满意'}${t.csat.comment ? `：${t.csat.comment}` : ''}`] : null,
    ].filter(Boolean);
    body.append(h('div.ctx-section', h('h3', '工单详情'), h('dl.ctx-dl', rows.map(([k, v]) => [h('dt', k), h('dd', v)]))));
  }

  /* ------------------------------------------------------- presence */
  let presenceTimer = null;
  let typingUntil = 0;
  async function heartbeat(leave = false) {
    if (isNew || app.api.isLocal || Object.keys(app.replica.members).length < 2) return;
    try {
      const res = await app.api.post(`/tickets/${ticketId}/presence`, { typing: Date.now() < typingUntil, leave });
      if (destroyed || leave) return;
      const viewers = res.viewers || [];
      // The line is a live region: only touch it when it changes, or the
      // same "is also viewing" is announced again every heartbeat.
      const said = JSON.stringify(viewers.map((v) => [v.name, !!v.typing]));
      if (said === presenceEl.dataset.said) return;
      presenceEl.dataset.said = said;
      clear(presenceEl);
      if (viewers.length) {
        presenceEl.append(h('span.presence', viewers.map((v) => avatar(v.name, { size: 'sm', agent: true, title: v.name })),
          h('span', viewers.map((v) => `${v.name}${v.typing ? '正在输入' : ''}`).join('、'), viewers.some((v) => v.typing) ? '' : '也在查看此工单')));
      }
    } catch {
      /* best effort */
    }
  }
  editor.content.addEventListener('input', () => {
    const was = Date.now() < typingUntil;
    typingUntil = Date.now() + 8000;
    if (!was) heartbeat();
  });

  /* ----------------------------------------------------------- panes */
  // On phones one section shows at a time, chosen with these tabs.
  convo.id ||= uid('pane');
  props.id ||= uid('pane');
  context.id ||= uid('pane');
  const PANES = [['conversation', '对话', convo], ['details', '属性', props], ['customer', '客户', context]];
  panes.onkeydown = (e) => tabKeys(e, PANES.map((p) => p[0]), pane, (k) => {
    pane = k;
    ws.dataset.pane = k;
    paintPanes();
    panes.querySelector('[aria-selected="true"]').focus();
  });
  function paintPanes() {
    clear(panes);
    for (const [k, label, panel] of PANES) {
      panes.append(h('button.pane-tab', {
        type: 'button', role: 'tab', 'aria-selected': String(pane === k), 'aria-controls': panel.id, tabindex: pane === k ? '0' : '-1',
        onclick: () => { pane = k; ws.dataset.pane = k; paintPanes(); },
      }, label));
    }
  }

  /* ------------------------------------------------------ live data */
  const reloadEvents = debounce(loadEvents, 300);
  // Live updates repaint a side panel, but never under the agent's cursor:
  // while they type in it (customer notes, a custom field, tags), wait until
  // they leave the field so their text and focus are kept.
  function repaintPanel(panel, paint) {
    const typing = () => panel.contains(document.activeElement) && document.activeElement.matches('input, textarea, select, [contenteditable]');
    if (!typing()) {
      preserveFocus(panel, paint);
      return;
    }
    if (panel.dataset.stale) return;
    panel.dataset.stale = '1';
    panel.addEventListener('focusout', function later() {
      setTimeout(() => {
        if (destroyed || typing()) return;
        panel.removeEventListener('focusout', later);
        delete panel.dataset.stale;
        paint();
      }, 0);
    });
  }

  const onChange = (e) => {
    const { kinds, ids } = e.detail || {};
    if (isNew) {
      if (kinds?.has('u')) paintCc();
      return;
    }
    if (ids && !ids.t?.has(ticketId)) {
      // Another record changed: only this ticket's customer, their
      // organization, the desk's settings or its team affect the panels.
      const requester = currentRequester();
      const relevant = kinds.has('c') || kinds.has('m')
        || (requester && (ids.u?.has(requester.id) || (requester.org && ids.o?.has(requester.org))));
      if (relevant) {
        repaintPanel(props, paintProps);
        repaintPanel(context, paintContext);
      }
      return;
    }
    const next = app.replica.tickets.get(ticketId);
    if (!next) return;
    const byOther = next.updatedBy && next.updatedBy !== me?.uuid && (!ticket || next.updatedAt > ticket.updatedAt);
    const newCustomer = !ids || next.requester !== ticket?.requester;
    ticket = next;
    preserveFocus(head, paintHead);
    repaintPanel(props, paintProps);
    if (newCustomer) repaintPanel(context, paintContext);
    paintSubmit();
    if (byOther) {
      banner.hidden = false;
      clear(banner);
      banner.append(icon('info', { size: 15 }), h('span', `${app.memberName(next.updatedBy) || '其他成员'}在 ${relTime(next.updatedAt)} 更新了此工单。`), Object.keys(patch).length ? h('span.subtle', '您未保存的修改已保留。') : null,
        h('button.icon-btn.sm', { type: 'button', 'aria-label': '关闭', onclick: () => { banner.hidden = true; } }, icon('x', { size: 13 })));
      reloadEvents();
    } else if (next.updatedAt > (events[events.length - 1]?.at || 0) + 1000) reloadEvents();
  };
  app.replica.addEventListener('change', onChange);

  function saveDraft() {
    const html = editor.isEmpty() ? '' : editor.content.innerHTML;
    if (!html && !Object.keys(patch).length && !attachments.length && !(isNew && (newSubject || newRequester))) {
      app.drafts.delete(draftKey);
      return;
    }
    app.drafts.set(draftKey, { html, patch, mode, attachments: attachments.filter((a) => !a.uploading), macro: macroUsed, subject: newSubject, requester: newRequester, showCc: draft.showCc });
    paintSubmit();
  }

  /* ------------------------------------------------------- shortcuts */
  const unbind = bind('ticket', {
    r: () => { setMode('public'); editor.focus(); },
    n: () => { setMode('internal'); editor.focus(); },
    m: () => pickMacro(macroBtn),
    a: () => { if (!isNew) { setField('group', value('group') || myGroup(), { quiet: true }); setField('assignee', me.uuid); announce('已分配给您，提交后保存。'); } },
    'mod+enter': () => submit(),
    'alt+shift+o': () => submit('open'),
    'alt+shift+p': () => submit('pending'),
    'alt+shift+h': () => submit('hold'),
    'alt+shift+s': () => submit('solved'),
    'alt+j': () => nextInView(false),
  });

  /* ------------------------------------------------------------ init */
  if (!isNew && !ticket) {
    // Not in the local copy yet (a link from elsewhere): fetch it.
    clear(head);
    head.append(h('div.t-loading', spinner()));
  }
  if (isNew) {
    app.openTab({ id: 'new' });
    document.title = '新建工单 - 客服工单系统';
  } else document.title = `#${ticketId} ${ticket?.subject || ''} - 客服工单系统`;
  if (ticket || isNew) {
    paintHead();
    paintProps();
    paintContext();
  }
  paintPanes();
  paintMode();
  paintAttachments();
  paintEvents();
  paintSubmit();
  if (!isNew) {
    loadEvents().then(() => {
      if (destroyed) return;
      if (ticket) {
        // The agent may already be moving around the panels.
        preserveFocus(head, paintHead);
        repaintPanel(props, paintProps);
        repaintPanel(context, paintContext);
        document.title = `#${ticketId} ${ticket.subject} - 客服工单系统`;
      }
    });
    heartbeat();
    presenceTimer = setInterval(() => heartbeat(), 15000);
  }
  requestAnimationFrame(() => {
    if (isNew) (newRequester ? subjectInput : requesterBtn)?.focus();
  });

  return () => {
    destroyed = true;
    // Keep the draft only while its tab is open: creating the ticket, or
    // closing, deleting or merging it, has already let it go.
    if (app.tabs.some((t) => t.id === draftKey)) saveDraft();
    unbind();
    clearInterval(presenceTimer);
    heartbeat(true);
    app.replica.removeEventListener('change', onChange);
    document.title = '客服工单系统';
  };
}

export { modKey, confirmDialog };
