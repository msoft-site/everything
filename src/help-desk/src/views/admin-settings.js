/** Admin sections: General, Help center and Email. */
import { selectField } from '../ui/components.js';
import { timeZones } from '../ui/format.js';
import { go } from '../ui/router.js';
import { normEmail } from '../shared/model.js';
import { app } from '../app.js';
import { toast, toastError } from '../ui/toast.js';
import { mailboxAddress, mailboxAccess, importMailbox } from '../client/mailbox.js';
import { LOCAL } from '../client/api.js';
import { h, uid, icon, sectionHead, panel, settingRow, toggle, saveBar, guardUnsaved, copyField, callout } from './admin-common.js';

/**
 * Shared form plumbing: `read()` returns the current values from the meta,
 * `draft` holds edits, `diff()` gives the patch to save.
 */
function form(container, { title, description, read, build, toPatch, validate }) {
  // `base` follows the saved settings, also when another administrator
  // changes them; `origin` is what this draft started from. Only the values
  // edited here are saved, over the latest ones.
  let base = read();
  let origin = base;
  let draft = structuredClone(base);
  const edited = () => {
    const out = { ...base };
    for (const k of Object.keys(draft)) if (JSON.stringify(draft[k]) !== JSON.stringify(origin[k])) out[k] = draft[k];
    return out;
  };
  const errorEl = h('p.field-error', { role: 'alert' });
  const fields = h('div.admin-form');
  const bar = saveBar({
    getPatch: () => {
      const next = edited();
      return JSON.stringify(next) === JSON.stringify(base) ? null : toPatch(next, base);
    },
    onSave: async (patch) => {
      const problem = validate?.(edited());
      if (problem) {
        errorEl.textContent = problem;
        throw new Error(problem);
      }
      errorEl.textContent = '';
      await app.saveMeta(patch);
      base = read();
      origin = base;
      draft = structuredClone(base);
      paint();
    },
    onDiscard: () => {
      origin = base;
      draft = structuredClone(base);
      errorEl.textContent = '';
      paint();
    },
  });
  const formEl = h('form.admin-form-wrap', {
    novalidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      bar.submit();
    },
    oninput: () => bar.refresh(),
    onchange: () => bar.refresh(),
  }, fields, errorEl, bar.el);
  function paint() {
    fields.replaceChildren(...build(draft, () => bar.refresh(), paint));
    bar.refresh();
  }
  container.append(sectionHead(title, description), formEl);
  paint();
  const unguard = guardUnsaved(() => bar.refresh());
  // Another administrator may change these settings meanwhile.
  const onChange = (e) => {
    if (!e.detail?.kinds?.has('d')) return;
    const fresh = read();
    if (JSON.stringify(fresh) === JSON.stringify(base)) return;
    const clean = JSON.stringify(draft) === JSON.stringify(origin);
    base = fresh;
    if (clean) {
      origin = base;
      draft = structuredClone(base);
      paint();
    } else bar.refresh();
  };
  app.replica.addEventListener('change', onChange);
  return () => {
    unguard();
    app.replica.removeEventListener('change', onChange);
  };
}

/* ------------------------------------------------------------- General */

export function renderGeneral(container) {
  return form(container, {
    title: '常规设置',
    description: '服务台的基本信息与默认行为。',
    read: () => {
      const m = app.replica.meta || {};
      return { name: m.name || '', timezone: m.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone, autoCloseDays: m.autoCloseDays ?? 4, csat: !!m.csat?.enabled };
    },
    validate: (d) => (!d.name.trim() ? '请为服务台填写名称。' : null),
    toPatch: (d, b) => {
      const p = {};
      if (d.name !== b.name) p.name = d.name.trim();
      if (d.timezone !== b.timezone) p.timezone = d.timezone;
      if (d.autoCloseDays !== b.autoCloseDays) p.autoCloseDays = d.autoCloseDays;
      if (d.csat !== b.csat) p.csat = { enabled: d.csat };
      return p;
    },
    build: (d, refresh) => {
      const nameId = uid('name');
      const tzId = uid('tz');
      const daysId = uid('days');
      const zones = timeZones();
      const tz = selectField({
        id: tzId, value: d.timezone, label: '时区',
        options: () => zones.map((z) => ({ value: z, label: z.replace(/_/g, ' ') })),
        onChange: (v) => { d.timezone = v; refresh(); },
      });
      const days = h(`input#${daysId}.input.input-narrow`, {
        type: 'number', min: 0, max: 28, step: 1, value: d.autoCloseDays, inputmode: 'numeric',
        oninput: (e) => {
          const n = Math.round(Number(e.target.value));
          d.autoCloseDays = Number.isFinite(n) ? Math.max(0, Math.min(28, n)) : 0;
        },
      });
      return [
        panel('基本信息', null,
          settingRow({ id: nameId, label: '服务台名称', description: '将向客服人员展示，并显示在帮助中心与发送给客户的邮件中。', control: h(`input#${nameId}.input`, { value: d.name, maxlength: 80, required: true, oninput: (e) => { d.name = e.target.value; } }) }),
          settingRow({ id: tzId, label: '时区', description: '您的团队所在时区。报表中的日期与时段将按查看者本地时区展示。', control: tz })),
        panel('工单', null,
          settingRow({ id: daysId, label: '已解决工单自动关闭时间', description: '已解决工单在超过指定天数后将转为已关闭（只读），客户后续回复将创建新的跟进工单。设为 0 则保持已解决状态。', control: h('div.inline-unit', days, h('span.muted', '天')) }),
          settingRow({ label: '客户满意度评价', description: '在帮助中心邀请请求人对已解决工单进行“满意”或“不满意”评价。', control: toggle({ checked: d.csat, label: '客户满意度评价', onChange: (v) => { d.csat = v; refresh(); } }) })),
      ];
    },
  });
}

/* --------------------------------------------------------- Help center */

const SWATCHES = ['#3554d1', '#0f766e', '#2f855a', '#c2410c', '#b91c1c', '#7c3aed', '#be185d', '#1f2937'];

export function renderHelpCenter(container) {
  const local = app.server === LOCAL;
  return form(container, {
    title: '帮助中心',
    description: '面向客户的公开站点，客户可自助搜索帮助文章并提交请求。',
    read: () => {
      const p = app.replica.meta?.portal || {};
      return { enabled: !!p.enabled, title: p.title || app.replica.meta?.name || '', intro: p.intro || '', color: p.color || '', signInRequired: !!p.signInRequired };
    },
    validate: (d) => (d.color && !/^#[0-9a-f]{6}$/i.test(d.color) ? '请使用六位十六进制色值输入品牌色，例如 #3554d1。' : null),
    toPatch: (d) => ({ portal: { enabled: d.enabled, title: d.title.trim(), intro: d.intro.trim(), color: d.color || null, signInRequired: d.signInRequired } }),
    build: (d, refresh, repaint) => {
      const titleId = uid('title');
      const introId = uid('intro');
      const hexId = uid('hex');
      const url = app.helpCenterUrl();
      const status = [];
      if (local) {
        status.push(callout('info', 'info',
          h('strong', '开启团队访问后即可发布帮助中心。'),
          '当前服务台仅运行在您的个人账户中，外部客户暂时无法访问。',
          h('button.link-btn', { type: 'button', onclick: () => go('/admin/team') }, '前往团队设置')));
      } else if (url) {
        status.push(panel('公开访问地址', '将此链接分享给客户，或嵌入到您的官网中。', copyField(url, { label: '帮助中心链接', open: true })));
      } else if (!d.enabled) {
        status.push(callout('neutral', 'globe', '帮助中心当前未开启。在下方开启并保存后即可获取公开访问链接。'));
      }
      const hex = h(`input#${hexId}.input.hex-input`, {
        value: d.color, placeholder: '#3554d1', maxlength: 7, spellcheck: false, 'aria-label': '品牌色十六进制色值',
        oninput: (e) => {
          let v = e.target.value.trim();
          if (v && !v.startsWith('#')) v = `#${v}`;
          d.color = v;
          preview.style.background = /^#[0-9a-f]{6}$/i.test(v) ? v : 'var(--accent)';
          for (const b of swatchEls) b.setAttribute('aria-checked', String(b.dataset.color === v.toLowerCase()));
        },
      });
      const swatchEls = SWATCHES.map((c) => h('button.swatch', {
        type: 'button', role: 'radio', 'aria-checked': String(d.color.toLowerCase() === c), 'aria-label': `使用颜色 ${c}`, title: c, dataset: { color: c },
        style: { background: c },
        onclick: () => {
          d.color = c;
          repaint();
        },
      }, icon('check', { size: 14 })));
      const preview = h('span.color-preview', { style: { background: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : 'var(--accent)' }, 'aria-hidden': 'true' });
      return [
        ...status,
        panel('可用性', null,
          settingRow({ label: '帮助中心', description: local ? '开启团队访问后可用。' : '允许客户浏览已发布的文章并提交请求。', control: toggle({ checked: d.enabled, label: '开启帮助中心', disabled: local, onChange: (v) => { d.enabled = v; refresh(); } }) }),
          settingRow({ label: '提交请求前需先登录', description: '仅已登录账户的访客可以提交请求，帮助文章仍保持公开可见。', control: toggle({ checked: d.signInRequired, label: '提交请求前需登录', onChange: (v) => { d.signInRequired = v; refresh(); } }) })),
        panel('外观', null,
          settingRow({ id: titleId, label: '站点标题', description: '客户在帮助中心看到的主标题。', control: h(`input#${titleId}.input`, { value: d.title, maxlength: 100, oninput: (e) => { d.title = e.target.value; } }) }),
          settingRow({ id: introId, label: '欢迎语', description: '显示在标题下方的一两句简介。', control: h(`textarea#${introId}.textarea`, { rows: 3, maxlength: 300, oninput: (e) => { d.intro = e.target.value; } }, d.intro) }),
          settingRow({ id: hexId, label: '品牌色', description: '用于帮助中心的按钮与链接强调色。', control: h('div.color-picker', h('div.swatches', { role: 'radiogroup', 'aria-label': '品牌色预设' }, swatchEls), h('div.hex-row', preview, hex)) })),
      ];
    },
  });
}

/* --------------------------------------------------------------- Email */

export function renderEmail(container) {
  const local = app.server === LOCAL;
  const triggers = (app.replica.cfg.triggers || []).filter((t) => (t.actions || []).some((a) => a.field === 'notify_requester' || a.field === 'notify_email'));
  return form(container, {
    title: '邮件',
    description: '通过电子邮件接收客户请求并及时同步工单进展。',
    read: () => {
      const e = app.replica.meta?.email || {};
      // inbox and address are changed by their own switch; they are read here
      // so the section repaints when they change.
      return { enabled: !!e.enabled, replyTo: e.replyTo || '', inbox: !!e.inbox, address: e.address || null };
    },
    validate: (d) => (d.replyTo && !normEmail(d.replyTo) ? '回复地址格式不正确。' : null),
    toPatch: (d) => ({ email: { ...currentEmail(), enabled: d.enabled, replyTo: d.replyTo.trim() || null } }),
    build: (d, refresh) => {
      const replyId = uid('reply');
      return [
        inboxPanel(local),
        local
          ? callout('info', 'info', h('strong', '开启团队访问后即可发送邮件。'), '发送通知邮件需要启用服务台服务器。', h('button.link-btn', { type: 'button', onclick: () => go('/admin/team') }, '前往团队设置'))
          : callout('neutral', 'mail', '通知邮件由系统代表您的服务台发出（费用计入所有者账户，发信需开通付费方案）。每封邮件都会附带帮助中心请求链接，方便客户查看完整对话并回复。'),
        panel('邮件通知', null,
          settingRow({ label: '发送邮件通知', description: '关闭后，触发器中的发信动作将被跳过，但回复仍会显示在帮助中心中。', control: toggle({ checked: d.enabled, label: '发送邮件通知', onChange: (v) => { d.enabled = v; refresh(); } }) }),
          settingRow({ id: replyId, label: '回复地址（Reply-To）', description: '客户回复通知邮件时的收件地址。留空则使用所有者的默认邮箱。', control: h(`input#${replyId}.input`, { type: 'email', value: d.replyTo, placeholder: 'support@yourcompany.com', autocomplete: 'email', oninput: (e) => { d.replyTo = e.target.value; } }) })),
        panel('触发发送规则', '触发器决定何时向客户发送邮件，您可以编辑触发器以调整内容或时机。',
          triggers.length
            ? h('ul.trigger-list', triggers.map((t) => h('li', h(`span.dot${t.active ? '.on' : ''}`, { 'aria-hidden': 'true' }), h('span.grow', t.title), h('span.muted', t.active ? '已启用' : '已停用'))))
            : h('p.muted', '当前没有配置发信动作的触发器。'),
          h('div', h('button.btn', { type: 'button', onclick: () => go('/admin/triggers') }, icon('workflow', { size: 14 }), '编辑触发器'))),
      ];
    },
  });
}

/** The email settings as stored, with all four fields (the server replaces the whole object). */
function currentEmail() {
  const e = app.replica.meta?.email || {};
  return { enabled: !!e.enabled, replyTo: e.replyTo || null, inbox: !!e.inbox, address: e.address || null };
}

/**
 * "Receive requests by email": the owner's Puter mailbox becomes a channel.
 * Mail is read by the owner's browser while Help Desk is open.
 */
function inboxPanel(local) {
  const isOwner = app.me?.role === 'owner';
  const e = currentEmail();
  const body = [];
  const status = h('p.muted.inbox-status', { role: 'status', 'aria-live': 'polite' });
  const sw = toggle({
    checked: e.inbox,
    label: '通过电子邮件接收请求',
    disabled: !isOwner,
    onChange: async (on) => {
      sw.disabled = true;
      try {
        if (on) {
          status.textContent = '正在请求访问您的邮箱权限';
          const granted = await mailboxAccess({ prompt: true });
          if (!granted) {
            sw.checked = false;
            status.textContent = '';
            toastError({ message: '需要授予读取邮箱的权限才能开启此功能。' });
            return;
          }
          await app.saveMeta({ email: { ...currentEmail(), inbox: true, address: await mailboxAddress() } });
          toast('邮件渠道已开启，新邮件将自动转为工单。', { kind: 'success' });
        } else {
          await app.saveMeta({ email: { ...currentEmail(), inbox: false } });
          toast('已停止将新邮件转为工单。');
        }
      } catch (err) {
        sw.checked = !on;
        toastError(err);
      } finally {
        status.textContent = '';
        sw.disabled = !isOwner;
      }
    },
  });
  body.push(settingRow({
    label: '将新邮件转为工单',
    description: isOwner
      ? '发送至您邮箱的新邮件将自动创建工单；主题包含工单编号的回复将追加到对应工单中。'
      : '因需读取所有者邮箱，仅所有者可开启或关闭此项。',
    control: sw,
  }));
  if (e.inbox && e.address) {
    body.push(h('div.field', h('span.field-label', '您的服务台收件地址'), copyField(e.address, { label: '电子邮箱地址' }), h('p.field-hint', '将此地址提供给客户，或把您的客服邮箱转发至此地址。')));
    if (isOwner) {
      const check = h('button.btn', {
        type: 'button',
        onclick: async () => {
          check.disabled = true;
          try {
            const res = await importMailbox(app, { onProgress: (i, n) => { status.textContent = `正在导入第 ${i} / ${n} 封邮件`; } });
            status.textContent = '';
            const parts = [];
            if (res.created) parts.push(`新建 ${res.created} 个工单`);
            if (res.appended) parts.push(`追加 ${res.appended} 条回复`);
            if (res.failed) parts.push(`${res.failed} 封导入失败`);
            toast(parts.length ? `${parts.join('，')}。` : '暂无新邮件。', { kind: res.failed ? 'warning' : 'success' });
          } catch (err) {
            status.textContent = '';
            toastError(err);
          } finally {
            check.disabled = false;
          }
        },
      }, icon('refresh-cw', { size: 14 }), '立即检查新邮件');
      body.push(h('div.inbox-actions', check, status));
    }
    body.push(callout('neutral', 'clock', '所有者打开客服工单系统时将自动检查新邮件，之后每隔几分钟轮询一次。'));
  } else body.push(status);
  if (local) body.unshift(callout('info', 'info', '您现在就可以接收邮件，开启团队访问后即可向客户发送邮件通知。'));
  return panel('通过电子邮件接收请求', '每个账户都拥有独立邮箱地址，可直接作为您的客服收件箱使用。', ...body);
}
