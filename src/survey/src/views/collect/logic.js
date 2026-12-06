/**
 * The Collect step's rules, kept free of DOM so they can be tested: new
 * collectors, what the worker is sent, link state, settings validation, and
 * the share snippets (embed code, email).
 */
import { collectorId } from '../../lib/ids.js';
import { allQuestions, lintQuestion, questionCount } from '../../model/survey.js';
import { isAnswerable } from '../../shared/runtime.js';

export const MAX_RESPONSE_LIMIT = 1_000_000;

export function newCollector(sid, name, now = Date.now()) {
  return {
    id: collectorId(),
    sid,
    name,
    type: 'link',
    status: 'open',
    createdAt: now,
    closeAt: null,
    maxResponses: 0,
    allowMultiple: true,
    password: '',
    thankYou: null,
  };
}

/** "Web link N" with the first N not already taken. */
export function nextLinkName(collectors) {
  const taken = new Set(Object.values(collectors || {}).map((c) => c.name));
  let n = Object.keys(collectors || {}).length + 1;
  while (taken.has(`网页链接 ${n}`)) n++;
  return `网页链接 ${n}`;
}

/**
 * The settings the collector worker keeps for a link. The password goes
 * along only when it changed: the worker stores a salted hash, and leaving
 * `password` out keeps whatever it has.
 */
export function workerPayload(c, prev = null) {
  const out = {
    id: c.id,
    sid: c.sid,
    status: c.status === 'open' ? 'open' : 'closed',
    closeAt: c.closeAt || null,
    maxResponses: c.maxResponses || 0,
    allowMultiple: c.allowMultiple !== false,
    thankYou: c.thankYou || null,
  };
  const before = prev ? prev.password || '' : '';
  if (!prev || (c.password || '') !== before) {
    // A brand-new link with no password has nothing to send.
    if (prev || c.password) out.password = c.password || '';
  }
  return out;
}

/**
 * What a link is doing right now, for its chip: 'open', 'closed', 'ended'
 * (past its close date) or 'full' (response limit reached).
 */
export function linkState(c, count = 0, now = Date.now()) {
  if (c.status !== 'open') return 'closed';
  if (c.closeAt && now >= c.closeAt) return 'ended';
  if (c.maxResponses > 0 && count >= c.maxResponses) return 'full';
  return 'open';
}

export const LINK_STATE = {
  open: { label: '开放中', chip: 'chip-open' },
  closed: { label: '已关闭', chip: 'chip-closed' },
  ended: { label: '已截止', chip: 'chip-closed' },
  full: { label: '已满额', chip: 'chip-warn' },
};

/** <input type="datetime-local"> value for a timestamp, in local time. */
export function toLocalInput(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fromLocalInput(value) {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

/**
 * Check the settings form. `form` holds raw field values; returns
 * { errors: { field: message }, value: collector } where value is the
 * collector with the form applied (only meaningful when errors is empty).
 */
export function validateSettings(collector, form) {
  const errors = {};
  const name = String(form.name || '').trim();
  if (!name) errors.name = '请为链接输入名称。';
  else if (name.length > 100) errors.name = '名称不能超过 100 个字符。';

  let closeAt = null;
  if (form.closeOn) {
    closeAt = fromLocalInput(form.closeAt);
    if (!closeAt) errors.closeAt = '请选择截止日期和时间。';
    // A time already past would end the link the moment it is saved (a
    // slip with the date picker). One saved before, on a link that has
    // since ended, may stay while other settings change.
    else if (closeAt <= Date.now() && closeAt !== collector.closeAt) {
      errors.closeAt = '请选择未来的时间。如需立即停止收集，请使用“关闭链接”。';
    }
  }

  let maxResponses = 0;
  if (form.limitOn) {
    const n = Number(form.maxResponses);
    if (!Number.isInteger(n) || n < 1) errors.maxResponses = '请输入大于等于 1 的整数。';
    else if (n > MAX_RESPONSE_LIMIT) errors.maxResponses = `请输入不超过 ${MAX_RESPONSE_LIMIT.toLocaleString('zh-CN')} 的数字。`;
    else maxResponses = n;
  }

  let password = '';
  if (form.passwordOn) {
    password = String(form.password || '');
    if (!password) errors.password = '请输入访问密码，或关闭密码保护。';
    // Guesses are limited to 20 per 10 minutes, which works through every
    // 4-digit code in days; 6 characters take years. A shorter password
    // set before may stay while other settings change.
    else if (password.length < 6 && password !== collector.password) errors.password = '密码至少需要 6 个字符。';
    else if (password.length > 100) errors.password = '密码不能超过 100 个字符。';
  }

  let thankYou = null;
  if (form.thankYouOn) {
    const title = String(form.tyTitle || '').trim().slice(0, 300);
    const message = String(form.tyMessage || '').trim().slice(0, 3000);
    let redirect = String(form.tyRedirect || '').trim();
    if (redirect) {
      let ok = false;
      try {
        const u = new URL(redirect);
        ok = u.protocol === 'https:';
        // The canonical form ("https:example.com" becomes
        // "https://example.com/"), which the worker's check also accepts.
        if (ok) redirect = u.href;
      } catch {
        ok = false;
      }
      if (!ok) errors.tyRedirect = '请输入以 https:// 开头的完整网址';
    }
    if (!title && !message && !redirect) errors.tyTitle = '请填写标题、提示语或跳转网址中的至少一项。';
    thankYou = { title, message, redirect: errors.tyRedirect ? '' : redirect };
  }

  return {
    errors,
    value: {
      ...collector,
      name,
      status: form.open ? 'open' : 'closed',
      closeAt,
      maxResponses,
      allowMultiple: !!form.allowMultiple,
      password,
      thankYou,
    },
  };
}

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * HTML to paste into a web page: the survey in an iframe, plus a few lines
 * that grow the frame to fit the survey (the embedded page reports its
 * height with postMessage; only messages from the survey's own origin and
 * from that very frame are believed).
 */
export function embedSnippet(url, title = '问卷调查') {
  const origin = new URL(url).origin;
  const originJs = JSON.stringify(origin).replace(/</g, '\\u003c');
  return [
    `<iframe src="${escAttr(url)}" title="${escAttr(title || '问卷调查')}" loading="lazy" style="width:100%;max-width:760px;height:640px;border:0"></iframe>`,
    '<script>',
    'window.addEventListener("message", function (e) {',
    `  if (e.origin !== ${originJs} || !e.data || e.data.type !== "survey:height") return;`,
    '  var frames = document.getElementsByTagName("iframe");',
    '  for (var i = 0; i < frames.length; i++) {',
    '    if (frames[i].contentWindow === e.source) frames[i].style.height = Math.ceil(Number(e.data.height) || 0) + "px";',
    '  }',
    '});',
    '</script>',
  ].join('\n');
}

export function mailtoLink({ title, url }) {
  const subject = `邀请您填写问卷：${title || '问卷调查'}`;
  const body = `您好，\n\n诚邀您抽出几分钟时间填写以下问卷：\n\n${url}\n\n非常感谢您的参与！`;
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * Questions that would confuse respondents, numbered the way the builder
 * shows them. An empty survey is reported as a single survey-level issue.
 */
export function lintSurvey(survey) {
  const out = [];
  if (!questionCount(survey)) out.push({ qid: null, label: '问卷', issues: ['请至少添加一道题目。'] });
  let n = 0;
  for (const q of allQuestions(survey)) {
    if (isAnswerable(q)) n++;
    const issues = lintQuestion(q, survey);
    if (issues.length) {
      const label = isAnswerable(q) ? `Q${n}` : '说明文本';
      out.push({ qid: q.id, label, title: q.title, issues });
    }
  }
  return out;
}

/** A friendly message for a failed collector call. */
export function errorMessage(err) {
  switch (err && err.code) {
    case 'email_unverified':
      return '请先验证当前账号的电子邮箱，然后重试。分享问卷需要已验证的账号。';
    case 'verify':
    case 'cooldown':
      return '答卷收集服务正在启动中，请稍候片刻再试。';
    case 'network':
      return '无法连接到答卷收集服务，请检查网络连接后重试。';
    case 'unavailable':
      return '分享问卷需要登录账号。';
    case 'too_large':
      return '该问卷体积过大，无法发布。请尝试使用更小的徽标图片或减少题目数量。';
    default:
      return '操作失败，请重试。';
  }
}
