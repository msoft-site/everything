/**
 * Collect: publish the survey and manage its share links ("collectors").
 *
 * A survey can have several links, each with its own settings (open or
 * closed, close date, response limit, password, thank-you screen), so the
 * creator can tell audiences apart in the results. Every change goes to the
 * collector worker first and to the creator's own storage second: if the
 * worker call fails nothing changes locally, and the screen never claims a
 * setting respondents do not actually get.
 */
import '../styles/collect.css';
import { h, replace, announce, domId, scrollMotion } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openDialog, confirmDialog, toast, toastError } from '../lib/ui.js';
import { fmtDate, fmtDateTime, fmtNum, copyText, downloadText, downloadBlob, slugify } from '../lib/format.js';
import { qrSvg, qrPngBlob } from '../lib/qr.js';
import { labelOf } from '../data/collector-client.js';
import { publishSurvey, hasUnpublishedChanges, isPublished, syncStatus } from '../data/publish.js';
import {
  newCollector,
  nextLinkName,
  workerPayload,
  linkState,
  LINK_STATE,
  toLocalInput,
  validateSettings,
  embedSnippet,
  mailtoLink,
  lintSurvey,
  errorMessage,
} from './collect/logic.js';

export async function mount(container, ctx) {
  const { app, session, sid, frame } = ctx;
  const root = h('div', { class: 'collect scroll' });
  container.append(root);

  let collectors = {};
  let counts = {};
  let cfg = null;
  let selected = null;
  let busy = null; // { step, error } while creating the first link
  let formDirty = false;
  let alive = true;
  const cleanups = [];
  // Leaving this screen (another step, Home, Back) asks before dropping
  // unsaved link settings, as switching links does.
  cleanups.push(app.setLeaveGuard({ dirty: () => formDirty, title: '放弃更改？', message: '此链接的设置存在未保存的更改。' }));

  frame.setActions(
    h('button', {
      type: 'button',
      class: 'btn btn-ghost hide-narrow',
      onclick: async () => {
        const { openPreview } = await import('./preview.js');
        openPreview(session.survey);
      },
    }, icon('eye'), '预览'),
  );

  /* ---- Data ---- */

  const sorted = () => Object.values(collectors).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  async function link(c) {
    if (!cfg) cfg = await app.client.peek();
    if (!cfg) return '';
    return app.shareUrl(cfg.label || labelOf(cfg.name), c.id);
  }

  async function loadCounts() {
    if (!cfg) return;
    try {
      const stats = await app.client.stats();
      if (!alive) return;
      counts = stats.collectors || {};
      for (const el of root.querySelectorAll('[data-count]')) {
        const n = counts[el.dataset.count] || 0;
        el.textContent = el.dataset.long ? `${fmtNum(n)} 份答卷` : fmtNum(n);
      }
      for (const el of root.querySelectorAll('[data-state]')) {
        const c = collectors[el.dataset.state];
        if (c) paintChip(el, c);
      }
    } catch {
      /* counts stay unknown; the rest of the screen still works */
    }
  }

  /** Save a collector: worker first, then the creator's storage. */
  async function persist(next, prev) {
    await app.client.saveCollector(workerPayload(next, prev));
    await app.repo.saveCollector(sid, next);
    collectors = { ...collectors, [next.id]: next };
    await syncStatus(app, session, collectors).catch(() => {});
    frame.renderChip();
  }

  /* ---- Publishing ---- */

  /** If the survey has problems respondents would trip over, ask first. */
  function confirmLint() {
    const issues = lintSurvey(session.survey);
    if (!issues.length) return Promise.resolve(true);
    return openDialog({
      title: '部分题目需要注意',
      build: (close) => ({
        body: h(
          'div',
          { class: 'lint' },
          h('p', { class: 'muted' }, '填答者将会看到这些题目的当前状态。你可以先返回修改，或直接发布。'),
          h(
            'ul',
            { class: 'lint-list' },
            issues.map((it) =>
              h('li', null, h('strong', null, it.label), it.title ? h('span', { class: 'lint-title' }, ` ${it.title}`) : null,
                h('ul', null, it.issues.map((m) => h('li', null, m)))),
            ),
          ),
        ),
        foot: [
          h('a', { class: 'btn', href: `#/s/${sid}/design`, onclick: () => close(false) }, '返回设计页检查'),
          h('button', { type: 'button', class: 'btn btn-primary', autofocus: true, onclick: () => close(true) }, '仍然发布'),
        ],
      }),
    }).then((v) => v === true);
  }

  async function publishChanges(btn) {
    if (!(await confirmLint())) return;
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在发布…';
    }
    try {
      await publishSurvey(app, session);
      toast('更改已发布，填答者现在可以看到最新版本。');
    } catch (err) {
      toastError(errorMessage(err));
    }
    renderLiveBar();
  }

  /** Create a link, setting up the collector and publishing as needed. */
  async function createLink() {
    // Adding a link shows it in place of the one being edited.
    if (formDirty) {
      const ok = await confirmDialog({ title: '放弃更改？', message: '此链接的设置存在未保存的更改。', confirm: '放弃', danger: true });
      if (!ok) return;
      formDirty = false;
    }
    // Only a survey that was never published goes live here: adding another
    // link must not quietly publish edits the creator has not released.
    const mustPublish = !isPublished(session.meta);
    const first = !sorted().length;
    if (mustPublish && !(await confirmLint())) return;
    busy = { step: 0, error: '' };
    await renderAll();
    const stopStatus = app.onWorkerStatus((s) => {
      if (busy && (s === 'deploying' || s === 'updating')) setStep(0);
    });
    try {
      setStep(0);
      cfg = await app.client.ensureWorker();
      if (mustPublish) {
        setStep(1);
        await publishSurvey(app, session);
      }
      setStep(2);
      const c = newCollector(sid, nextLinkName(collectors));
      await persist(c, null);
      busy = null;
      selected = c.id;
      formDirty = false;
      await renderAll();
      announce(`已创建 ${c.name}`);
      root.querySelector('.cd-title')?.focus();
    } catch (err) {
      console.error(err);
      if (busy && first) {
        busy.error = errorMessage(err);
        await renderAll();
        root.querySelector('.collect-start .btn-primary')?.focus();
      } else {
        busy = null;
        await renderAll();
        toastError(errorMessage(err));
      }
    } finally {
      stopStatus();
    }
  }

  function setStep(i) {
    if (!busy) return;
    busy.step = i;
    const steps = root.querySelectorAll('.start-steps li');
    steps.forEach((li, k) => {
      li.dataset.state = k < i ? 'done' : k === i ? 'active' : 'todo';
    });
  }

  /* ---- Rendering: first-time card ---- */

  const STEPS = ['正在初始化答卷收集服务', '正在发布问卷', '正在创建分享链接'];

  function renderStart() {
    const working = busy && !busy.error;
    return h(
      'section',
      { class: 'collect-start', 'aria-labelledby': 'start-title' },
      h('div', { class: 'start-icon' }, icon('link', { size: 24 })),
      h('h2', { id: 'start-title' }, '分享你的问卷'),
      h(
        'p',
        { class: 'muted' },
        '创建一个分享链接，可通过邮件发送、公开发布或嵌入网站。任何人打开链接即可填答，无需登录账号，答卷数据会直接汇总到你的账户中。',
      ),
      !cfg
        ? h('p', { class: 'start-note' }, icon('info', { size: 14 }),
            '首次发布时会在你的账户中部署一个轻量的答卷收集服务，最多可能需要 30 秒。')
        : null,
      working
        ? h(
            'ol',
            { class: 'start-steps', 'aria-live': 'polite' },
            STEPS.map((s, k) =>
              h('li', { 'data-state': k < busy.step ? 'done' : k === busy.step ? 'active' : 'todo' },
                h('span', { class: 'step-mark', 'aria-hidden': 'true' }, h('span', { class: 'spinner' }), icon('check', { size: 14 })),
                h('span', null, s)),
            ),
          )
        : null,
      busy && busy.error
        ? h('div', { class: 'banner banner-error', role: 'alert' }, icon('alert'),
            h('span', { class: 'grow' }, busy.error,
              /验证.*电子邮箱|verify the email/i.test(busy.error) ? [' ', h('a', { href: 'https://puter.com', target: '_blank', rel: 'noopener' }, '打开账号设置')] : null))
        : null,
      h(
        'button',
        { type: 'button', class: 'btn btn-primary btn-lg', disabled: working, 'aria-busy': working ? 'true' : undefined, onclick: () => createLink() },
        working ? '处理中…' : busy && busy.error ? '重试' : [icon('link'), '创建分享链接'],
      ),
    );
  }

  /* ---- Rendering: live version bar ---- */

  const liveHost = h('div', { class: 'collect-live' });

  function renderLiveBar() {
    if (!isPublished(session.meta)) {
      replace(liveHost);
      return;
    }
    const when = fmtDateTime(session.meta.publishedAt);
    if (hasUnpublishedChanges(session)) {
      const btn = h('button', { type: 'button', class: 'btn btn-sm btn-primary' }, '发布更改');
      btn.addEventListener('click', () => publishChanges(btn));
      replace(
        liveHost,
        h('div', { class: 'banner banner-warn', role: 'status' }, icon('alert'),
          h('span', { class: 'grow' }, `你在发布后编辑了问卷。填答者目前看到的仍是 ${when} 发布的版本。`), btn),
      );
    } else {
      replace(liveHost, h('div', { class: 'banner', role: 'status' }, icon('globe'), h('span', { class: 'grow' }, `已上线。填答者当前看到的是 ${when} 发布的版本。`)));
    }
  }

  /* ---- Rendering: list ---- */

  function paintChip(el, c) {
    const st = LINK_STATE[linkState(c, counts[c.id] || 0)];
    el.className = `chip ${st.chip}`;
    el.textContent = st.label;
  }

  function chipFor(c) {
    const el = h('span', { 'data-state': c.id });
    paintChip(el, c);
    return el;
  }

  async function select(id) {
    if (id === selected) return;
    if (formDirty) {
      const ok = await confirmDialog({ title: '放弃更改？', message: '此链接的设置存在未保存的更改。', confirm: '放弃', danger: true });
      if (!ok) return;
    }
    selected = id;
    formDirty = false;
    await renderAll();
    const title = root.querySelector('.cd-title');
    if (title) {
      title.focus({ preventScroll: true });
      if (window.matchMedia('(max-width: 860px)').matches) title.scrollIntoView({ block: 'start', behavior: scrollMotion() });
    }
  }

  function renderList() {
    const list = sorted();
    return h(
      'section',
      { class: 'cl', 'aria-labelledby': 'cl-title' },
      h('div', { class: 'cl-head' }, h('h2', { id: 'cl-title' }, '分享链接'),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => createLink(), disabled: !!busy }, icon('plus'), '添加链接')),
      h(
        'ul',
        { class: 'cl-list' },
        list.map((c) =>
          h(
            'li',
            null,
            h(
              'button',
              { type: 'button', class: 'cl-item', 'aria-current': c.id === selected ? 'true' : undefined, onclick: () => select(c.id) },
              h('span', { class: 'cl-icon' }, icon(c.password ? 'lock' : 'link', { size: 16 })),
              h('span', { class: 'cl-main' }, h('span', { class: 'cl-name' }, c.name),
                h('span', { class: 'cl-sub' }, `创建于 ${fmtDate(c.createdAt)}`)),
              h('span', { class: 'cl-side' }, chipFor(c),
                h('span', { class: 'cl-count', 'data-count': c.id, 'data-long': '1' }, cfg ? `${fmtNum(counts[c.id] || 0)} 份答卷` : '')),
            ),
          ),
        ),
      ),
    );
  }

  /* ---- Rendering: detail ---- */

  function field(label, control, { hint = '', id, error = '' } = {}) {
    const errId = `${id}-err`;
    const hintId = `${id}-hint`;
    control.id = id;
    const described = [hint ? hintId : '', errId].filter(Boolean).join(' ');
    control.setAttribute('aria-describedby', described);
    return h('div', { class: 'field' }, h('label', { for: id }, label), control,
      hint ? h('p', { class: 'field-hint', id: hintId }, hint) : null,
      h('p', { class: 'field-error', id: errId, 'data-error-for': id, hidden: !error }, error));
  }

  function switchRow(label, checked, { hint = '', onchange } = {}) {
    const input = h('input', { type: 'checkbox', role: 'switch', checked });
    if (onchange) input.addEventListener('change', onchange);
    const hintId = hint ? domId('hint') : null;
    if (hintId) input.setAttribute('aria-describedby', hintId);
    return {
      input,
      node: h('div', { class: 'switch-block' }, h('label', { class: 'switch' }, h('span', null, label), input),
        hint ? h('p', { class: 'field-hint', id: hintId }, hint) : null),
    };
  }

  function renderDetail(c, url) {
    const count = counts[c.id] || 0;
    const titleId = domId('cd');

    /* Share */
    const linkInput = h('input', { class: 'input cd-link', readonly: true, value: url, 'aria-label': '分享链接', onfocus: (e) => e.target.select() });
    const copyBtn = h('button', { type: 'button', class: 'btn btn-primary' }, icon('copy'), '复制链接');
    copyBtn.addEventListener('click', async () => {
      if (await copyText(url)) {
        announce('已复制链接');
        replace(copyBtn, icon('check'), '已复制');
        setTimeout(() => copyBtn.isConnected && replace(copyBtn, icon('copy'), '复制链接'), 1600);
      } else toastError('复制失败，请手动选中链接并复制。');
    });
    const share = h(
      'section',
      { class: 'cd-card', 'aria-labelledby': `${titleId}-share` },
      h('h3', { id: `${titleId}-share` }, '分享'),
      h('div', { class: 'cd-linkrow' }, linkInput, copyBtn,
        h('a', { class: 'btn btn-icon', href: url, target: '_blank', rel: 'noopener', 'aria-label': '在新标签页中打开问卷', title: '打开' }, icon('external'))),
      h(
        'div',
        { class: 'cd-ways' },
        h('button', { type: 'button', class: 'btn', onclick: () => qrDialog(c, url) }, icon('qr'), '二维码'),
        h('button', { type: 'button', class: 'btn', onclick: () => embedDialog(c) }, icon('code'), '嵌入网站'),
        h('a', { class: 'btn', href: mailtoLink({ title: session.survey.title, url }) }, icon('send'), '邮件发送'),
      ),
      c.status !== 'open'
        ? h('p', { class: 'field-hint' }, '此链接已关闭。访问者打开后会看到问卷暂不接受填答的提示。')
        : null,
    );

    /* Settings */
    const form = h('form', { class: 'cd-card cd-form', novalidate: true, 'aria-labelledby': `${titleId}-settings` });
    const nameInput = h('input', { class: 'input', value: c.name, maxlength: '100', autocomplete: 'off' });
    const open = switchRow('接受答卷', c.status === 'open', { hint: '关闭后可暂停收集，无需删除此链接。' });

    const closeOn = switchRow('自动关闭', !!c.closeAt);
    const closeAt = h('input', { class: 'input', type: 'datetime-local', value: toLocalInput(c.closeAt) });
    const closeWrap = h('div', { class: 'sub-fields', hidden: !c.closeAt }, field('截止时间', closeAt, { id: domId('f') }));

    const limitOn = switchRow('限制答卷数量', c.maxResponses > 0);
    const limit = h('input', { class: 'input', type: 'number', min: '1', step: '1', inputmode: 'numeric', value: c.maxResponses || '' });
    const limitWrap = h('div', { class: 'sub-fields', hidden: !(c.maxResponses > 0) },
      field('达到以下数量后停止收集', limit, { id: domId('f'), hint: '已收到的答卷也会计入上限。' }));

    const multi = switchRow('允许同一设备多次提交', c.allowMultiple !== false, {
      hint: '关闭后，同一浏览器再次打开时将看到感谢提示而非问卷。用户仍可通过其他浏览器重新填答。',
    });

    const passOn = switchRow('需要密码访问', !!c.password);
    const pass = h('input', { class: 'input', type: 'password', value: c.password || '', maxlength: '100', autocomplete: 'new-password' });
    const showPass = h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-pressed': 'false' }, '显示');
    showPass.addEventListener('click', () => {
      const on = pass.type === 'password';
      pass.type = on ? 'text' : 'password';
      showPass.setAttribute('aria-pressed', String(on));
      showPass.textContent = on ? '隐藏' : '显示';
    });
    const passField = field('访问密码', pass, { id: domId('f'), hint: '至少 6 个字符，请将其分享给受邀填答者。' });
    passField.insertBefore(h('div', { class: 'pass-row' }, pass, showPass), passField.querySelector('.field-hint'));
    const passWrap = h('div', { class: 'sub-fields', hidden: !c.password }, passField);

    const ty = c.thankYou || {};
    const tyOn = switchRow('为此链接自定义感谢页', !!c.thankYou, { hint: '通过此链接填答的用户提交后将看到此自定义页面，替代问卷默认感谢页。' });
    const tyTitle = h('input', { class: 'input', value: ty.title || '', maxlength: '300' });
    const tyMessage = h('textarea', { class: 'textarea', maxlength: '3000', rows: '3' });
    tyMessage.value = ty.message || '';
    const tyRedirect = h('input', { class: 'input', type: 'url', value: ty.redirect || '', placeholder: 'https://', inputmode: 'url' });
    const tyWrap = h('div', { class: 'sub-fields', hidden: !c.thankYou },
      field('标题', tyTitle, { id: domId('f') }),
      field('正文说明', tyMessage, { id: domId('f') }),
      field('提交后跳转至（选填）', tyRedirect, { id: domId('f'), hint: '填答完成后片刻自动跳转至你的网站。' }));

    const toggles = [
      [closeOn, closeWrap, closeAt],
      [limitOn, limitWrap, limit],
      [passOn, passWrap, pass],
      [tyOn, tyWrap, tyTitle],
    ];
    for (const [sw, wrap, first] of toggles) {
      sw.input.addEventListener('change', () => {
        wrap.hidden = !sw.input.checked;
        if (sw.input.checked) first.focus();
      });
    }

    const saveBtn = h('button', { type: 'submit', class: 'btn btn-primary' }, '保存设置');
    const resetBtn = h('button', { type: 'button', class: 'btn btn-ghost', hidden: true }, '放弃更改');
    const markDirty = () => {
      formDirty = true;
      resetBtn.hidden = false;
    };
    form.addEventListener('input', markDirty);
    form.addEventListener('change', markDirty);
    resetBtn.addEventListener('click', async () => {
      formDirty = false;
      await renderAll();
      root.querySelector('.cd-form input')?.focus();
    });

    const ids = {
      name: nameInput,
      closeAt,
      maxResponses: limit,
      password: pass,
      tyTitle,
      tyRedirect,
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const { errors, value } = validateSettings(c, {
        name: nameInput.value,
        open: open.input.checked,
        closeOn: closeOn.input.checked,
        closeAt: closeAt.value,
        limitOn: limitOn.input.checked,
        maxResponses: limit.value,
        allowMultiple: multi.input.checked,
        passwordOn: passOn.input.checked,
        password: pass.value,
        thankYouOn: tyOn.input.checked,
        tyTitle: tyTitle.value,
        tyMessage: tyMessage.value,
        tyRedirect: tyRedirect.value,
      });
      for (const [key, input] of Object.entries(ids)) {
        const msg = errors[key] || '';
        input.setAttribute('aria-invalid', msg ? 'true' : 'false');
        const box = form.querySelector(`[data-error-for="${input.id}"]`);
        if (box) {
          box.textContent = msg;
          box.hidden = !msg;
        }
      }
      const firstBad = Object.keys(errors)[0];
      if (firstBad) {
        ids[firstBad].focus();
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = '正在保存…';
      try {
        await persist(value, c);
        formDirty = false;
        toast('链接设置已保存');
        await renderAll();
        root.querySelector('.cd-form .btn-primary')?.focus();
      } catch (err) {
        console.error(err);
        toastError(errorMessage(err));
        saveBtn.disabled = false;
        saveBtn.textContent = '保存设置';
      }
    });

    append(form,
      h('h3', { id: `${titleId}-settings` }, '链接设置'),
      field('链接名称', nameInput, { id: domId('f'), hint: '仅对你可见，用于在统计结果中区分不同渠道的链接。' }),
      open.node,
      h('div', { class: 'divider' }),
      closeOn.node, closeWrap,
      limitOn.node, limitWrap,
      multi.node,
      passOn.node, passWrap,
      tyOn.node, tyWrap,
      h('div', { class: 'cd-actions' }, resetBtn, saveBtn),
    );

    /* Danger zone */
    const danger = h(
      'section',
      { class: 'cd-card cd-danger', 'aria-labelledby': `${titleId}-del` },
      h('h3', { id: `${titleId}-del` }, '删除此链接'),
      h('p', { class: 'muted' }, '删除后链接将立即失效，但此前通过该链接收集的答卷仍会保留。'),
      h('div', null, h('button', { type: 'button', class: 'btn btn-danger', onclick: () => removeLink(c) }, icon('trash'), '删除链接')),
    );

    // A link past its close date has ended: reopening it means dropping
    // that date, or it would stay ended.
    const ended = c.status === 'open' && c.closeAt && Date.now() >= c.closeAt;
    const live = c.status === 'open' && !ended;
    const toggleBtn = h('button', { type: 'button', class: 'btn btn-sm' }, live ? '关闭链接' : '重新开放链接');
    toggleBtn.addEventListener('click', async () => {
      if (formDirty) {
        const ok = await confirmDialog({ title: '放弃更改？', message: '未保存的设置将会丢失。', confirm: '放弃', danger: true });
        if (!ok) return;
      }
      toggleBtn.disabled = true;
      const pastClose = !!c.closeAt && Date.now() >= c.closeAt;
      try {
        await persist(live ? { ...c, status: 'closed' } : { ...c, status: 'open', closeAt: pastClose ? null : c.closeAt }, c);
        formDirty = false;
        toast(live ? '链接已关闭' : pastClose ? '链接已重新开放。由于原截止时间已过，已自动取消定时关闭。' : '链接已重新开放');
        await renderAll();
        root.querySelector('.cd-head .btn')?.focus();
      } catch (err) {
        toastError(errorMessage(err));
        toggleBtn.disabled = false;
      }
    });

    return h(
      'section',
      { class: 'cd', 'aria-labelledby': titleId },
      h('div', { class: 'cd-head' },
        h('div', { class: 'cd-headings' },
          h('h2', { class: 'cd-title', id: titleId, tabindex: '-1' }, c.name),
          h('p', { class: 'cd-meta' }, chipFor(c),
            h('span', { 'data-count': c.id, 'data-long': '1' }, `${fmtNum(count)} 份答卷`),
            c.closeAt ? h('span', null, icon('clock', { size: 12 }), `${Date.now() >= c.closeAt ? '已于' : '将于'} ${fmtDateTime(c.closeAt)} 关闭`) : null,
            c.maxResponses ? h('span', null, `上限 ${fmtNum(c.maxResponses)} 份`) : null,
            c.password ? h('span', null, icon('lock', { size: 12 }), '密码保护') : null)),
        toggleBtn),
      share,
      form,
      danger,
    );
  }

  function append(el, ...kids) {
    for (const k of kids) if (k) el.append(k);
    return el;
  }

  async function removeLink(c) {
    const ok = await confirmDialog({
      title: `删除“${c.name}”？`,
      message: '打开此链接的人将会看到“未找到问卷”的提示。通过此链接收集的已有答卷仍会保留在统计结果中。',
      confirm: '删除链接',
      danger: true,
    });
    if (!ok) return;
    try {
      await app.client.deleteCollector(c.id);
      await app.repo.removeCollector(sid, c.id);
      const next = { ...collectors };
      delete next[c.id];
      collectors = next;
      await syncStatus(app, session, collectors).catch(() => {});
      frame.renderChip();
      const rest = sorted();
      selected = rest.length ? rest[rest.length - 1].id : null;
      formDirty = false;
      await renderAll();
      announce(`已删除 ${c.name}`);
      (root.querySelector('.cl-item[aria-current="true"]') || root.querySelector('.collect-start .btn-primary'))?.focus();
    } catch (err) {
      toastError(errorMessage(err));
    }
  }

  /* ---- Dialogs ---- */

  function qrDialog(c, url) {
    const file = `${slugify(session.survey.title)}-${slugify(c.name, 'link')}-qr`;
    openDialog({
      title: '二维码',
      build: (close) => {
        const art = h('div', { class: 'qr-art' });
        // Generated locally from our own encoder output: safe markup.
        art.innerHTML = qrSvg(url, { title: `${c.name} 的二维码` });
        return {
          body: h('div', { class: 'qr-body' }, art,
            h('p', { class: 'muted' }, '用户使用手机扫码即可直接打开问卷，适合印刷在传单、海报或演示文稿上。')),
          foot: [
            h('button', { type: 'button', class: 'btn', onclick: () => downloadText(`${file}.svg`, qrSvg(url), 'image/svg+xml') }, icon('download'), 'SVG'),
            h('button', {
              type: 'button',
              class: 'btn btn-primary',
              onclick: async () => {
                try {
                  downloadBlob(`${file}.png`, await qrPngBlob(url, 1024));
                } catch {
                  toastError('无法生成图片。');
                }
              },
            }, icon('download'), 'PNG'),
            h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => close() }, '完成'),
          ],
        };
      },
    });
  }

  function embedDialog(c) {
    if (!cfg) return;
    const url = app.shareUrl(cfg.label || labelOf(cfg.name), c.id, { embed: true });
    const code = embedSnippet(url, session.survey.title);
    openDialog({
      title: '嵌入网站',
      wide: true,
      build: (close) => {
        const ta = h('textarea', { class: 'textarea embed-code', readonly: true, rows: '10', 'aria-label': '嵌入代码', spellcheck: 'false' });
        ta.value = code;
        ta.addEventListener('focus', () => ta.select());
        const copy = h('button', { type: 'button', class: 'btn btn-primary' }, icon('copy'), '复制代码');
        copy.addEventListener('click', async () => {
          if (await copyText(code)) {
            announce('已复制嵌入代码');
            replace(copy, icon('check'), '已复制');
          } else toastError('复制失败，请手动选中代码并复制。');
        });
        return {
          body: h('div', { class: 'embed-body' },
            h('p', { class: 'muted' }, '将此代码粘贴到网页的 HTML 中，问卷将以自适应高度的内嵌框架展示。通过嵌入页面提交的答卷会计入此链接。'),
            ta),
          foot: [h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => close() }, '完成'), copy],
        };
      },
    });
  }

  /* ---- Whole screen ---- */

  async function renderAll() {
    const list = sorted();
    if (selected && !collectors[selected]) selected = null;
    if (!selected && list.length) selected = list[list.length - 1].id;
    renderLiveBar();
    if (!list.length) {
      replace(root, h('div', { class: 'collect-inner' }, liveHost, renderStart()));
      return;
    }
    const c = collectors[selected];
    const url = await link(c);
    if (!alive) return;
    replace(
      root,
      h('div', { class: 'collect-inner' }, liveHost, h('div', { class: 'collect-grid' }, renderList(), renderDetail(c, url))),
    );
  }

  const unsubscribe = session.subscribe((doc, change) => {
    if (change.type !== 'save') renderLiveBar();
  });
  cleanups.push(unsubscribe);

  replace(root, h('div', { class: 'view-loading', role: 'status' }, h('div', { class: 'spinner' }), h('span', { class: 'sr-only' }, '正在加载分享链接')));
  try {
    [collectors, cfg] = await Promise.all([app.repo.loadCollectors(sid), app.client.peek()]);
  } catch (err) {
    console.error(err);
    replace(root, h('div', { class: 'empty' }, h('div', { class: 'empty-icon' }, icon('alert', { size: 22 })),
      h('h3', null, '无法加载分享链接'), h('p', null, '请检查网络连接后重试。'),
      h('button', { type: 'button', class: 'btn', onclick: () => location.reload() }, '重新加载')));
    return { unmount() { alive = false; cleanups.forEach((f) => f()); } };
  }
  await renderAll();
  loadCounts();

  return {
    unmount() {
      alive = false;
      cleanups.forEach((f) => f());
    },
  };
}
