/** App shell: sidebar / bottom-nav navigation, hash router, theme menu. */
import { el, mount } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { uid } from '../lib/id.js';
import { DEFAULT_STAGES, isActive, onActiveCandidates, stagesFrom } from '../core/pipeline.js';
import { brandMark, downloadFile, initials, field } from './components.js';
import { openImportWizard, openPasteApplication } from './importer.js';
import { buildBackup, candidatesCSV, interviewsCSV, offersCSV, validateBackup } from '../core/transfer.js';
import { plural } from '../lib/format.js';
import { confirmDialog, ignoreChanges, notifyChanged, openModal } from './modal.js';
import { primeToastRegion, toast } from './toast.js';
import { openOnboarding } from './onboarding.js';
import { calendarFeedUrl, reconcilePublishedPages, startFeedSync, unpublishJob } from './publish.js';
import { openCalendarShare } from './calendar.js';
import { openGuidesEditor } from './guides.js';
import { openTemplatesEditor } from './plans.js';
import { openSnapshots, snapshotSummary } from './snapshots.js';
import { onboardingTemplates } from '../core/onboard.js';
import { guidesFrom } from '../core/guides.js';
import { openCandidateEditor } from './editors/candidate.js';
import { openQuickFind } from './quickfind.js';
import { renderDashboard } from './views/dashboard.js';
import { renderJobs } from './views/jobs.js';
import { renderPipeline } from './views/pipeline.js';
import { renderCandidate } from './views/candidate.js';
import { renderCompare } from './views/compare.js';
import { renderInterviews } from './views/interviews.js';
import { renderOffers } from './views/offers.js';
import { renderOnboarding } from './views/onboarding.js';
import { renderReports } from './views/reports.js';
import { OFFER_STATUS } from '../core/offers.js';
import { reminderSettings } from '../core/reminders.js';
import { isProposed, workingHours } from '../core/interviews.js';
import { notificationsSupported, requestNotificationPermission, startNotifications } from './notifications.js';
import { EMAIL_TEMPLATES, emailTemplate, templatePlaceholders, templateVariables } from '../core/emails.js';
import { DEFAULT_OFFER_TEMPLATE, OFFER_TEMPLATE_VARIABLES, offerTemplate } from '../core/offers.js';
import { RETENTION_OPTIONS, retentionDue } from '../core/retention.js';
import { openRetentionReview } from './retention.js';
import { formatTimestamp, todayISO, toMinutes } from '../lib/dates.js';
import { browserTimeZone, zoneAbbreviation, zoneLabel } from '../lib/zones.js';
import { timeZoneSelect } from './editors/form.js';

const VIEWS = {
  dashboard: { title: '总览', icon: 'dashboard', render: renderDashboard },
  jobs: { title: '职位', icon: 'briefcase', render: renderJobs },
  pipeline: { title: '招聘流程', icon: 'kanban', render: renderPipeline },
  candidates: { title: '候选人', icon: 'user', render: renderCandidate, nav: 'pipeline' },
  compare: { title: '候选人对比', icon: 'users', render: renderCompare, nav: 'pipeline' },
  interviews: { title: '面试', icon: 'calendar', render: renderInterviews },
  offers: { title: '录用 Offer', icon: 'signature', render: renderOffers },
  onboarding: { title: '入职管理', icon: 'rocket', render: renderOnboarding },
  reports: { title: '数据报表', icon: 'chart', render: renderReports },
};

const SIDEBAR_ORDER = ['dashboard', 'jobs', 'pipeline', 'interviews', 'offers', 'onboarding', 'reports'];
const TABBAR_ORDER = ['dashboard', 'jobs', 'pipeline', 'interviews', 'offers'];
/* The phone tab bar has room for five; the rest live behind its "More"
   sheet. Without it they had no entry point at all once the sidebar is
   hidden — Reports only through one button on the overview, Onboarding
   only when a hire happened to have an unfinished checklist. */
const TABBAR_MORE = SIDEBAR_ORDER.filter((name) => !TABBAR_ORDER.includes(name));

/* ---- Theme ---------------------------------------------------------- */

const THEME_KEY = 'hiring.theme';
const THEMES = [
  { value: 'light', label: '浅色', icon: 'sun' },
  { value: 'dark', label: '深色', icon: 'moon' },
  { value: 'system', label: '跟随系统', icon: 'monitor' },
];

function getTheme() {
  // Storage can throw inside iframes with third-party storage blocked
  // (the app runs embedded in Puter); the theme toggle must still work
  // for the session even when the preference cannot persist.
  let t = null;
  try {
    t = localStorage.getItem(THEME_KEY);
  } catch {}
  return t === 'light' || t === 'dark' ? t : 'system';
}

function setTheme(value) {
  try {
    if (value === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, value);
  } catch {}
  if (value === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = value;
  syncThemeColorMeta();
}

/** Keep the browser chrome color in step with the effective theme. */
function syncThemeColorMeta() {
  const stamped = document.documentElement.dataset.theme;
  const dark = stamped === 'dark' || (!stamped && matchMedia('(prefers-color-scheme: dark)').matches);
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute('content', dark ? '#101013' : '#fad319');
  }
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeColorMeta);
syncThemeColorMeta();

/* One theme menu at a time; its own button toggles it closed. */
let themeMenu = null;

function openThemeMenu(anchor) {
  if (themeMenu?.anchor === anchor) {
    themeMenu.close({ refocus: true });
    return;
  }
  themeMenu?.close();
  const current = getTheme();
  const rect = anchor.getBoundingClientRect();
  const menu = el(
    'div',
    { class: 'menu', role: 'menu', 'aria-label': '主题' },
    THEMES.map((t) =>
      el(
        'button',
        {
          class: 'menu-item',
          role: 'menuitemradio',
          'aria-checked': String(t.value === current),
          onClick: () => {
            setTheme(t.value);
            close({ refocus: true });
          },
        },
        icon(t.icon, 15),
        t.label,
        t.value === current ? el('span', { class: 'check' }, icon('check', 15)) : null
      )
    )
  );

  function close({ refocus = false } = {}) {
    themeMenu = null;
    anchor.setAttribute('aria-expanded', 'false');
    menu.remove();
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    if (refocus && anchor instanceof HTMLElement) anchor.focus();
  }
  /* render() swaps the sidebar wholesale; when that destroys the anchor,
     the menu adopts the replacement button so aria-expanded, the outside-
     click check, the toggle, and Escape's refocus keep pointing at a live
     node instead of a detached one. */
  function reanchor(next) {
    anchor = next;
    themeMenu.anchor = next;
    next.setAttribute('aria-expanded', 'true');
  }
  function onOutside(e) {
    if (menu.contains(e.target)) return;
    // The anchor's own click toggles the menu in openThemeMenu; closing
    // on its mousedown too would make that click reopen a fresh menu.
    if (anchor.contains(e.target)) return;
    close();
  }

  const items = [...menu.querySelectorAll('.menu-item')];
  let focused = Math.max(0, items.findIndex((item) => item.getAttribute('aria-checked') === 'true'));

  function onKey(e) {
    if (e.metaKey || e.ctrlKey) {
      // A shortcut (Cmd/Ctrl+K…) is about to open another layer. This
      // capture-phase handler runs before that layer's — get out of the
      // way, or the menu keeps stealing arrow keys above the palette.
      close();
      return;
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      close({ refocus: true });
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focused = (focused + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[focused].focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      focused = e.key === 'Home' ? 0 : items.length - 1;
      items[focused].focus();
    } else if (e.key === 'Tab') {
      // Hand focus back to the anchor and let the default Tab proceed
      // from there: removing the focused item mid-dispatch would reset
      // the tab order to the top of the document.
      close({ refocus: true });
    }
  }

  document.body.appendChild(menu);
  const menuRect = menu.getBoundingClientRect();
  const top = Math.min(rect.bottom + 6, window.innerHeight - menuRect.height - 8);
  const left = Math.min(Math.max(8, rect.right - menuRect.width), window.innerWidth - menuRect.width - 8);
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${left}px`;
  document.addEventListener('mousedown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  anchor.setAttribute('aria-expanded', 'true');
  themeMenu = { anchor, close, reanchor };
  items[focused]?.focus();
}

/* ---- Shell ----------------------------------------------------------- */

/* Cleanup for the previous startApp instance, when boot re-enters. */
let teardownApp = null;

function parseRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [name, param] = hash.split('/');
  return { name: VIEWS[name] ? name : 'dashboard', param: param || null };
}

export function startApp({ store, user, canSignOut, onSignOut }) {
  const ui = {};

  const ctx = {
    store,
    ui,
    user,
    navigate(route) {
      location.hash = `#/${route}`;
    },
    refresh() {
      render();
    },
  };

  function themeButton(focusKey = null) {
    return el(
      'button',
      {
        class: 'btn btn-ghost btn-icon',
        'aria-label': '主题',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        dataset: focusKey ? { focusKey } : null,
        onClick: (e) => openThemeMenu(e.currentTarget),
      },
      icon('sun', 17)
    );
  }

  function openSettings() {
    const modalRef = { current: null };
    const { settings } = store.state;
    const company = el('input', { class: 'input', type: 'text', value: settings.companyName ?? '', placeholder: '显示在录用 Offer 函和邮件中' });
    /* Where the apply button on every published page sends applications.
       It used to live only in the Publish dialog — which is offered for a
       job that is not published yet — so once every open role was live
       there was no way left to change it: a recruiter leaving, or a
       switch to a shared inbox, meant unpublishing a page to reach the
       field. One address serves the whole site, so it belongs here. */
    const applyEmail = el('input', {
      class: 'input',
      type: 'email',
      value: settings.applyEmail ?? '',
      placeholder: '请输入接收简历的邮箱地址',
    });

    /* Pipeline stages: rename, reorder, add, and remove intermediate steps.
       Applied and Hired stay pinned; Offer keeps its signing semantics. */
    const stagesAtOpen = stagesFrom(settings).map((s) => ({ key: s.key, label: s.label }));
    const stageDraft = stagesAtOpen.map((s) => ({ ...s }));
    const retiredDraft = {};
    const stageRows = el('div', { class: 'stage-editor' });
    const stageIconFor = (key) => DEFAULT_STAGES.find((s) => s.key === key)?.icon ?? 'milestone';

    /* Who is still standing in each stage, split by whether the user can
       do anything about it. An archived candidate holds a stage open just
       as firmly — removing it would leave them nowhere to be restored to —
       but they are on no board column and their profile's stage select is
       disabled, so "move its candidates out first" was advice with no way
       to follow it, in front of a stage that looked empty. */
    function stageOccupancy() {
      const counts = new Map();
      for (const c of store.state.candidates) {
        const held = counts.get(c.stage) ?? { active: 0, archived: 0 };
        held[isActive(c) ? 'active' : 'archived'] += 1;
        counts.set(c.stage, held);
      }
      return counts;
    }

    function removeBlockedReason(held) {
      if (!held) return null;
      if (held.active === 0) {
        return `有 ${held.archived} 位已归档候选人依赖此阶段：恢复时他们将回到此处`;
      }
      const archived = held.archived > 0 ? `（另有 ${held.archived} 位已归档候选人也关联此阶段）` : '';
      return `请先将其中的 ${held.active} 位候选人移至其他阶段${archived}`;
    }

    function moveStageRow(i, delta) {
      const [row] = stageDraft.splice(i, 1);
      stageDraft.splice(i + delta, 0, row);
      renderStageRows();
      notifyChanged(stageRows);
      const again = stageRows.querySelector(`[data-stage-move="${CSS.escape(`${row.key}:${delta}`)}"]`);
      if (again && !again.disabled) again.focus();
      else stageRows.querySelector(`[data-stage-key="${CSS.escape(row.key)}"] input`)?.focus();
    }

    function renderStageRows() {
      const last = stageDraft.length - 1;
      const occupancy = stageOccupancy();
      stageRows.replaceChildren(
        ...stageDraft.map((s, i) => {
          const anchor = i === 0 || i === last;
          const input = el('input', {
            class: 'input',
            type: 'text',
            value: s.label,
            disabled: anchor,
            placeholder: '阶段名称',
            'aria-label': `第 ${i + 1} 阶段名称`,
            onInput: (e) => {
              s.label = e.target.value;
            },
          });
          const mover = (delta, label, iconName) =>
            el(
              'button',
              {
                class: 'btn btn-ghost btn-icon btn-sm',
                'aria-label': `${label} ${s.label || '阶段'}`,
                title: label,
                disabled: anchor || (delta < 0 ? i <= 1 : i >= last - 1),
                dataset: { stageMove: `${s.key}:${delta}` },
                onClick: () => moveStageRow(i, delta),
              },
              icon(iconName, 14)
            );
          const blocked = removeBlockedReason(occupancy.get(s.key));
          const removable = !anchor && s.key !== 'offer';
          return el(
            'div',
            { class: 'stage-editor-row', dataset: { stageKey: s.key } },
            el('span', { class: 'stage-editor-icon' }, icon(stageIconFor(s.key), 15)),
            input,
            anchor
              ? el('span', { class: 'stage-editor-hint' }, i === 0 ? '首阶段' : '终阶段')
              : el(
                  'span',
                  { class: 'stage-editor-controls' },
                  mover(-1, '上移', 'chevron-up'),
                  mover(1, '下移', 'chevron-down'),
                  removable
                    ? el(
                        'button',
                        {
                          class: 'btn btn-ghost btn-icon btn-sm btn-icon-danger',
                          'aria-label': `移除 ${s.label || '阶段'}`,
                          title: blocked ?? '移除阶段',
                          disabled: Boolean(blocked),
                          onClick: () => {
                            if (stagesAtOpen.some((x) => x.key === s.key)) retiredDraft[s.key] = s.label.trim() || s.key;
                            stageDraft.splice(i, 1);
                            renderStageRows();
                            notifyChanged(stageRows);
                          },
                        },
                        icon('x', 14)
                      )
                    : el('span', { class: 'stage-editor-hint', title: '签署 Offer 后候选人将自动转为已录用' }, '签约阶段')
                )
          );
        })
      );
    }
    renderStageRows();

    const addStage = el(
      'button',
      {
        class: 'btn btn-sm',
        onClick: () => {
          const offerIndex = stageDraft.findIndex((s) => s.key === 'offer');
          const at = offerIndex > 0 ? offerIndex : stageDraft.length - 1;
          stageDraft.splice(at, 0, { key: uid('stg'), label: '' });
          renderStageRows();
          notifyChanged(stageRows);
          stageRows.querySelectorAll('input')[at]?.focus();
        },
      },
      icon('plus', 14),
      '添加阶段'
    );

    /* Email and letter templates: working copies per key, one visible at
       a time. The offer letter joins the same editor as a body-only entry. */
    const LETTER_KEY = 'offerLetter';
    const drafts = {};
    for (const t of EMAIL_TEMPLATES) {
      const effective = emailTemplate(settings, t.key);
      drafts[t.key] = { subject: effective.subject, body: effective.body };
    }
    drafts[LETTER_KEY] = { subject: '', body: offerTemplate(settings) };
    let currentKey = EMAIL_TEMPLATES[0].key;
    // Both controls sit under the one "Email templates" label; name each
    // like the editors name their compound fields.
    const subject = el('input', { class: 'input', type: 'text', 'aria-label': '邮件主题' });
    const body = el('textarea', { class: 'textarea', rows: 8, 'aria-label': '正文内容' });
    const variablesHint = el('p', { class: 'muted small' });
    const stash = () => {
      drafts[currentKey] = { subject: subject.value, body: body.value };
    };
    const show = (key) => {
      currentKey = key;
      subject.value = drafts[key].subject;
      body.value = drafts[key].body;
      // The letter has no subject line, and its own placeholder set.
      subject.style.display = key === LETTER_KEY ? 'none' : '';
      // replaceChildren stringifies null into a literal "null" text node,
      // so the email templates' variable list ended in one; keep only the
      // real children.
      variablesHint.replaceChildren(
        ...[
          '可用变量：',
          // Per template, not the union of all of them: each one is
          // rendered with only the values its own call site builds, so
          // offering {{date}} while editing the rejection email was an
          // invitation to put a blank space in front of a candidate.
          (key === LETTER_KEY ? OFFER_TEMPLATE_VARIABLES : templateVariables(key)).map((v) => `{{${v}}}`).join('  '),
          key === LETTER_KEY ? '。如果某行中的所有变量都为空，该行将在函件中自动省略。' : null,
        ].filter(Boolean)
      );
    };
    const picker = el(
      'select',
      {
        class: 'select',
        'aria-label': '选择模板',
        onChange: (e) => {
          stash();
          show(e.target.value);
        },
      },
      EMAIL_TEMPLATES.map((t) => el('option', { value: t.key }, t.label)),
      el('option', { value: LETTER_KEY }, '录用 Offer 函')
    );
    // Choosing which template is on screen is navigation, not an edit, so
    // keep it away from the dialog's dirty tracker. Otherwise opening
    // Settings just to read the rejection wording and pressing Escape
    // asked to discard changes nobody made — the surest way to teach
    // people to click through the prompt that guards real work. Typing in
    // the fields below still marks it dirty.
    ignoreChanges(picker);
    const reset = el(
      'button',
      {
        class: 'btn btn-sm',
        onClick: () => {
          if (currentKey === LETTER_KEY) {
            drafts[LETTER_KEY] = { subject: '', body: DEFAULT_OFFER_TEMPLATE };
          } else {
            const base = EMAIL_TEMPLATES.find((t) => t.key === currentKey);
            drafts[currentKey] = { subject: base.subject, body: base.body };
          }
          show(currentKey);
          // show() assigns .value programmatically, which fires nothing:
          // without this the dialog still counts as untouched, and a
          // scrim click or Escape threw the reset away with no
          // "Discard changes?" at all — under a toast that said it
          // happened. Same duty the stage rows below discharge.
          notifyChanged(body);
          toast('已恢复默认模板');
        },
      },
      icon('restore', 14),
      '恢复默认'
    );
    show(currentKey);

    /* Reminders: three kinds plus the browser-notification master switch. */
    const prefs = reminderSettings(settings);
    const reminderChecks = {};
    const reminderRow = (key, label) => {
      const check = el('input', { type: 'checkbox', class: 'task-check', checked: prefs[key], id: `rem-${key}` });
      reminderChecks[key] = check;
      return el('label', { class: 'task-label', for: `rem-${key}` }, check, el('span', {}, label));
    };
    const browserCheck = el('input', {
      type: 'checkbox',
      class: 'task-check',
      checked: prefs.browser && notificationsSupported() && Notification.permission === 'granted',
      disabled: !notificationsSupported(),
      id: 'rem-browser',
    });
    reminderChecks.browser = browserCheck;
    browserCheck.addEventListener('change', async () => {
      if (!browserCheck.checked) return;
      // The permission bubble doesn't block the page, so Save could read
      // (and persist) a tick the browser is about to refuse. Show the box
      // off until the grant actually lands — it is the truthful state,
      // and a Save racing the prompt then stores what is really in force.
      browserCheck.checked = false;
      const permission = await requestNotificationPermission();
      if (permission === 'granted') {
        browserCheck.checked = true;
      } else {
        toast('浏览器已阻止通知权限，请先在站点设置中允许通知。', 'error');
      }
    });

    /* The zone new interviews are scheduled in. Blank follows whatever
       device the app is open on, which is right until someone schedules
       from a laptop that travels. */
    const own = browserTimeZone();
    const ownAbbr = own ? zoneAbbreviation(own) : '';
    const timeZone = timeZoneSelect(settings.timeZone ?? '', {
      emptyLabel: own ? `当前设备 · ${zoneLabel(own)}${ownAbbr ? ` (${ownAbbr})` : ''}` : '当前设备',
    });

    /* The working window open-slot suggestions are drawn from. */
    const hours = workingHours(settings);
    const dayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const workStart = el('input', { class: 'input', type: 'time', value: hours.start, 'aria-label': '工作开始时间' });
    const workEnd = el('input', { class: 'input', type: 'time', value: hours.end, 'aria-label': '工作结束时间' });
    const dayChecks = dayNames.map((label, index) => {
      const box = el('input', { type: 'checkbox', class: 'task-check', checked: hours.days.includes(index), id: `work-day-${index}` });
      return { index, box, node: el('label', { class: 'task-label day-check', for: `work-day-${index}` }, box, el('span', {}, label)) };
    });

    /* Data retention: surface archived candidates past the window. */
    const retention = el(
      'select',
      { class: 'select', 'aria-label': '已归档候选人保留期限' },
      RETENTION_OPTIONS.map((o) =>
        el('option', { value: o.value, selected: String(settings.retentionMonths ?? '') === o.value }, o.label)
      )
    );
    const dueCount = retentionDue(store.state).length;

    const save = el('button', { class: 'btn btn-primary' }, '保存');
    save.addEventListener('click', async () => {
      stash();
      if (stageDraft.some((s) => !s.label.trim())) {
        toast('每个招聘阶段都必须填写名称。', 'error');
        return;
      }
      /* workingHours() falls back to the default window whenever the
         stored one cannot be used, so an inverted range — or a week with
         no working days — was written to storage, reported as saved, and
         then quietly ignored: the dialog reopened reading 09:00–18:00,
         Mon–Fri, and "Suggest open times" kept using those. Say so
         instead, the way an unnamed stage above is refused. */
      const workDays = dayChecks.filter((d) => d.box.checked).map((d) => d.index);
      const workFrom = toMinutes(workStart.value);
      const workTo = toMinutes(workEnd.value);
      if (workFrom === null || workTo === null) {
        toast('请设置工作日的开始与结束时间。', 'error');
        return;
      }
      if (workTo <= workFrom) {
        toast('工作结束时间必须晚于开始时间。', 'error');
        return;
      }
      if (workDays.length === 0) {
        toast('请至少选择一个工作日，用于推荐空闲面试时段。', 'error');
        return;
      }
      // The same test publishing applies: the address is baked into every
      // live page's apply button, and there is no second chance to notice
      // a typo there.
      const applyTo = applyEmail.value.trim();
      if (applyTo && !applyTo.includes('@')) {
        toast('请输入有效的收件邮箱地址。', 'error');
        return;
      }
      // And a live page cannot be left with nowhere to apply: clearing the
      // address re-renders every published posting without its apply
      // button, so the page would invite nobody to do anything.
      const livePages = store.state.jobs.filter((j) => j.published && j.status === 'open').length;
      if (!applyTo && livePages > 0) {
        toast(
          `当前有 ${livePages} 个已发布职位页需要收件邮箱以供投递。如不需要收件邮箱，请先取消发布这些职位页。`,
          'error'
        );
        return;
      }
      save.disabled = true;
      // Store only real overrides so improved defaults reach existing users.
      const overrides = {};
      for (const t of EMAIL_TEMPLATES) {
        const draft = drafts[t.key];
        if (draft.subject !== t.subject || draft.body !== t.body) overrides[t.key] = { ...draft };
      }
      const letterBody = drafts[LETTER_KEY].body;
      // Warn (without blocking) about placeholders nothing will fill in —
      // for the emails as well as the letter, since each email template
      // is rendered with only its own handful of values.
      const unknown = new Set();
      for (const t of EMAIL_TEMPLATES) {
        const allowed = templateVariables(t.key);
        for (const text of [drafts[t.key].subject, drafts[t.key].body]) {
          for (const name of templatePlaceholders(text)) if (!allowed.includes(name)) unknown.add(name);
        }
      }
      for (const name of templatePlaceholders(letterBody)) {
        if (!OFFER_TEMPLATE_VARIABLES.includes(name)) unknown.add(name);
      }
      if (unknown.size > 0) {
        toast(`提示：变量 {{${[...unknown].join('}}、{{')}}} 不会被自动替换，发送时将显示为空。`, 'error');
      }
      // Persist the stage list only when it was actually edited, so an
      // untouched account keeps following the app defaults.
      const cleanStages = stageDraft.map((s) => ({ key: s.key, label: s.label.trim() }));
      const stagesChanged = JSON.stringify(cleanStages) !== JSON.stringify(stagesAtOpen);
      const companyRenamed = company.value.trim() !== String(settings.companyName ?? '').trim();
      const applyAddressChanged = applyTo !== String(settings.applyEmail ?? '').trim();
      try {
        await store.updateSettings({
          companyName: company.value.trim(),
          applyEmail: applyTo,
          timeZone: timeZone.value,
          emailTemplates: overrides,
          offerTemplate: letterBody.trim() && letterBody !== DEFAULT_OFFER_TEMPLATE ? letterBody : null,
          retentionMonths: retention.value ? Number(retention.value) : null,
          ...(stagesChanged
            ? {
                stages: cleanStages,
                retiredStages: { ...(settings.retiredStages ?? {}), ...retiredDraft },
              }
            : {}),
          workingHours: { start: workStart.value, end: workEnd.value, days: workDays },
          reminders: {
            browser: reminderChecks.browser.checked,
            interviews: reminderChecks.interviews.checked,
            proposals: reminderChecks.proposals.checked,
            offers: reminderChecks.offers.checked,
            scorecards: reminderChecks.scorecards.checked,
            followups: reminderChecks.followups.checked,
            onboarding: reminderChecks.onboarding.checked,
          },
        });
      } catch (err) {
        save.disabled = false;
        toast(err.message, 'error');
        return;
      }
      modal.close();
      toast('设置已保存');
      // Every published job page prints the company name — in its heading,
      // its <title>, its share card, and its JobPosting data — and bakes
      // the applications address into its apply button; so does the index
      // of open roles. They are static files, so a change here left the
      // live site introducing the company under its old name, or sending
      // applicants to an address nobody reads, until each job happened to
      // be edited. Re-render them (best-effort: a failure here must not
      // cast doubt on the settings that did save).
      if (companyRenamed || applyAddressChanged) {
        try {
          await reconcilePublishedPages(ctx);
        } catch (err) {
          console.error(err);
          toast('无法同步更新已发布的职位页，请前往「职位」页面检查。', 'error');
        }
      }
    });
    company.addEventListener('keydown', (e) => e.key === 'Enter' && save.click());

    const modal = openModal({
      title: '设置',
      wide: true,
      content: [
        field('公司名称', company, 'set-company'),
        el(
          'div',
          { class: 'field' },
          el('label', { for: 'set-apply-email' }, '简历接收邮箱'),
          applyEmail,
          el(
            'p',
            { class: 'muted small' },
            '已发布职位页上的投递按钮将把申请发送至此邮箱。修改后会自动重新渲染所有在线职位页。'
          )
        ),
        el(
          'div',
          { class: 'field' },
          el('label', {}, '招聘流程阶段'),
          stageRows,
          el('div', { class: 'input-row' }, addStage),
          el(
            'p',
            { class: 'muted small' },
            // The tooltip on a disabled button reaches neither keyboard nor
            // touch, so the rule that blocks the click is spelled out here.
            '「新申请」与「已录用」固定在流程两端，签署 Offer 后候选人将自动转为已录用。重命名阶段会保留候选人历史记录；仍包含候选人（含已归档候选人）的阶段无法移除。'
          )
        ),
        el(
          'div',
          { class: 'field' },
          el('label', {}, '邮件与 Offer 函模板'),
          el('div', { class: 'input-row' }, picker, reset),
          subject,
          body,
          variablesHint
        ),
        el(
          'div',
          { class: 'field' },
          el('label', { for: 'set-zone' }, '面试默认时区'),
          timeZone,
          el(
            'p',
            { class: 'muted small' },
            '安排新面试及生成日历邀请时默认使用的时区。每场面试均可单独覆盖；若候选人设置了自己的时区，系统将同时展示双方当地时间。'
          )
        ),
        el(
          'div',
          { class: 'field' },
          el('label', {}, '工作时间'),
          el('div', { class: 'input-row' }, workStart, el('span', { class: 'input-sep', 'aria-hidden': 'true' }, '–'), workEnd),
          el('div', { class: 'day-checks' }, dayChecks.map((d) => d.node)),
          el(
            'p',
            { class: 'muted small' },
            '用于「推荐空闲时段」功能自动挑选面试时间，系统会自动避开已安排的面试。'
          )
        ),
        el(
          'div',
          { class: 'field' },
          el('label', {}, '面试题库指南'),
          el(
            'div',
            { class: 'input-row' },
            el(
              'button',
              {
                class: 'btn btn-sm',
                onClick: async () => {
                  if ((await modalRef.current?.requestClose()) === false) return;
                  openGuidesEditor(ctx);
                },
              },
              icon('list-checks', 14),
              '编辑面试指南…'
            ),
            el(
              'span',
              { class: 'muted small' },
              guidesFrom(settings).length > 0 ? `${guidesFrom(settings).length} 份指南` : '暂无指南'
            )
          ),
          el(
            'p',
            { class: 'muted small' },
            '配置每轮面试的考察问题。将指南关联到面试类型或招聘阶段后，排期时会自动选中，并在评分卡中逐题记录反馈。'
          )
        ),
        el(
          'div',
          { class: 'field' },
          el('label', {}, '入职清单模板'),
          el(
            'div',
            { class: 'input-row' },
            el(
              'button',
              {
                class: 'btn btn-sm',
                onClick: async () => {
                  if ((await modalRef.current?.requestClose()) === false) return;
                  openTemplatesEditor(ctx);
                },
              },
              icon('rocket', 14),
              '编辑入职模板…'
            ),
            el('span', { class: 'muted small' }, `${onboardingTemplates(settings).length} 份模板`)
          ),
          el(
            'p',
            { class: 'muted small' },
            '候选人签署 Offer 后自动生成的入职待办清单。可按职位或部门关联模板，并相对入职日期设置任务截止时间。'
          )
        ),
        el(
          'div',
          { class: 'field' },
          el('label', {}, '面试日历订阅'),
          el(
            'div',
            { class: 'input-row' },
            el(
              'button',
              {
                class: 'btn btn-sm',
                // Swapping one dialog for another is a dismissal, not a
                // save: unsaved settings get the same "Discard changes?".
                onClick: async () => {
                  if ((await modalRef.current?.requestClose()) === false) return;
                  openCalendarShare(ctx);
                },
              },
              icon('calendar', 14),
              calendarFeedUrl(settings) ? '管理日历订阅链接…' : '订阅到日历应用…'
            ),
            calendarFeedUrl(settings) ? el('span', { class: 'muted small' }, '已开启共享') : null
          ),
          el(
            'p',
            { class: 'muted small' },
            '将所有面试发布为一份可订阅的日历链接，方便在常用日历应用中自动同步，无需逐场下载。'
          )
        ),
        el(
          'div',
          { class: 'field' },
          el('label', {}, '提醒设置'),
          el('label', { class: 'task-label', for: 'rem-browser' }, browserCheck, el('span', {}, '浏览器桌面通知（需授权）')),
          reminderRow('interviews', '即将开始的面试'),
          reminderRow('proposals', '待候选人回复的备选面试时间'),
          reminderRow('offers', '3 天内即将过期的 Offer'),
          reminderRow('scorecards', '尚未填写评分卡的面试'),
          reminderRow('followups', '已到期的跟进事项'),
          reminderRow('onboarding', '即将到期的入职任务'),
          el('p', { class: 'muted small' }, '本应用无后台服务器，浏览器通知仅在页面打开时触发。所有提醒事项也会同步显示在「总览」的待处理列表中。')
        ),
        el(
          'div',
          { class: 'field' },
          el('label', {}, '已归档候选人保留期限'),
          el(
            'div',
            { class: 'input-row' },
            retention,
            dueCount > 0
              ? el(
                  'button',
                  {
                    class: 'btn btn-sm',
                    // Swapping one dialog for another is a dismissal, like
                    // the four buttons above: this one skipped the check,
                    // so it stacked a review that permanently deletes
                    // records over a settings form with unsaved edits, and
                    // came back to a count the deletions had made stale.
                    onClick: async () => {
                      if ((await modalRef.current?.requestClose()) === false) return;
                      openRetentionReview(ctx);
                    },
                  },
                  icon('hourglass', 14),
                  `审核 ${dueCount} 位到期记录`
                )
              : null
          ),
          el(
            'p',
            { class: 'muted small' },
            '超过保留期限的已归档候选人会在此处及「已归档」标签页中提示审核。未经您确认绝不会自动删除，人才库成员将始终保留。'
          )
        ),
        dataSection(modalRef),
      ],
      footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), save],
    });
    applyEmail.id = 'set-apply-email';
    timeZone.id = 'set-zone';
    modalRef.current = modal;
  }

  /** Import, CSV export, and backup/restore controls for the settings dialog. */
  function dataSection(modalRef) {
    const stamp = todayISO();
    // Filled in once the drive answers: the dialog must open immediately,
    // and a slow (or failed) listing is only a missing line of detail.
    const snapshotNote = el('span', { class: 'muted small' });
    snapshotSummary(store).then((text) => {
      snapshotNote.textContent = text;
    });
    const exportButton = (label, make, filename) =>
      el(
        'button',
        {
          class: 'btn btn-sm',
          onClick: () => {
            downloadFile(filename, make(store.state), 'text/csv');
            toast(`已导出${label}`);
          },
        },
        icon('download', 14),
        label
      );

    const restoreInput = el('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
    restoreInput.addEventListener('change', async () => {
      const file = restoreInput.files[0];
      restoreInput.value = '';
      if (!file) return;
      let payload;
      try {
        payload = JSON.parse(await file.text());
      } catch {
        toast('该文件不是有效的 JSON 格式。', 'error');
        return;
      }
      const problems = validateBackup(payload);
      if (problems.length > 0) {
        toast(problems.join(' '), 'error');
        return;
      }
      const ok = await confirmDialog({
        title: '确认恢复此备份？',
        message: `应用中的当前数据将被全部替换为 ${formatTimestamp(payload.exportedAt) || '未知时间'} 的备份（包含 ${payload.data.jobs.length} 个职位、${payload.data.candidates.length} 位候选人）。`,
        confirmLabel: '全部替换',
        danger: true,
      });
      if (!ok) return;
      try {
        await store.restoreBackup(payload);
        modalRef.current?.close();
        toast('备份已恢复');
      } catch (err) {
        toast(err.message, 'error');
        return;
      }
      // The hosted job pages must match the restored data — a restore can
      // drop jobs whose pages would otherwise stay public with no record
      // (and no Unpublish button) left pointing at them. Best-effort: a
      // failure here must not cast doubt on the completed restore.
      try {
        await reconcilePublishedPages(ctx);
      } catch (err) {
        console.error(err);
        toast('无法同步已发布的职位页，请前往「职位」页面检查。', 'error');
      }
    });

    return el(
      'div',
      { class: 'field' },
      el('label', {}, '数据管理'),
      el(
        'div',
        { class: 'data-actions' },
        el(
          'button',
          {
            class: 'btn btn-sm',
            // These swap the Settings dialog for another one, so they are
            // a dismissal, not a Save/Cancel: edited-but-unsaved settings
            // get the same "Discard changes?" stop as a scrim click.
            onClick: async () => {
              if ((await modalRef.current?.requestClose()) === false) return;
              openImportWizard(ctx);
            },
          },
          icon('upload', 14),
          '导入候选人'
        ),
        el(
          'button',
          {
            class: 'btn btn-sm',
            onClick: async () => {
              if ((await modalRef.current?.requestClose()) === false) return;
              openPasteApplication(ctx);
            },
          },
          icon('mail', 14),
          '粘贴申请邮件'
        ),
        exportButton('候选人 CSV', candidatesCSV, `hiring-candidates-${stamp}.csv`),
        exportButton('面试记录 CSV', interviewsCSV, `hiring-interviews-${stamp}.csv`),
        exportButton('Offer 记录 CSV', offersCSV, `hiring-offers-${stamp}.csv`)
      ),
      el(
        'div',
        { class: 'data-actions' },
        el(
          'button',
          {
            class: 'btn btn-sm',
            onClick: () => {
              downloadFile(`hiring-backup-${stamp}.json`, JSON.stringify(buildBackup(store.state), null, 2), 'application/json');
              toast('备份已下载');
            },
          },
          icon('download', 14),
          '下载备份'
        ),
        el('button', { class: 'btn btn-sm', onClick: () => restoreInput.click() }, icon('restore', 14), '恢复备份'),
        restoreInput,
        el(
          'button',
          {
            class: 'btn btn-sm',
            onClick: async () => {
              if ((await modalRef.current?.requestClose()) === false) return;
              openSnapshots(ctx);
            },
          },
          icon('cloud', 14),
          '历史快照…'
        ),
        snapshotNote
      ),
      el('p', { class: 'muted small' }, '备份文件包含全部职位、候选人、面试、评分卡、Offer 与设置（不包含本地附件）。系统也会自动在存储中按日期保存快照，并在执行不可逆操作前自动留存。')
    );
  }

  function navButton(name, className) {
    const view = VIEWS[name];
    const route = parseRoute();
    const activeName = VIEWS[route.name].nav ?? route.name;
    const today = todayISO();
    // Both badges count live work, so they follow the Overview's stats and
    // the reminders in skipping archived candidates: an interview kept only
    // for cleanup used to make the sidebar read "Interviews 1" beside an
    // Overview stat that said "Nothing today", and a sent offer nobody can
    // sign any more inflated the offer badge the same way. A proposal is
    // the same kind of overcount: its date mirrors the earliest option so
    // the schedule can order it, but nobody has agreed to that time — the
    // Overview's stat, the upcoming list, and the shared calendar all
    // leave proposals out, and the badge said "3 today" against an
    // Overview reading "Nothing today".
    const { candidates } = store.state;
    const badgeCount =
      name === 'interviews'
        ? onActiveCandidates(store.state.interviews, candidates).filter((i) => i.date === today && !isProposed(i)).length
        : name === 'offers'
          ? onActiveCandidates(store.state.offers, candidates).filter((o) => o.status === OFFER_STATUS.SENT).length
          : 0;
    return el(
      'button',
      {
        class: className,
        'aria-current': activeName === name ? 'page' : null,
        // Navigation replaces the sidebar and tabbar; the focus key hands
        // keyboard focus to this button's successor (keys are per bar —
        // the sidebar and tabbar both hold a button for the same view).
        dataset: { focusKey: `nav-${className}-${name}` },
        onClick: () => ctx.navigate(name),
      },
      icon(view.icon, className === 'tab-item' ? 20 : 17),
      el('span', {}, view.title),
      // The tab bar used to be excluded, so the app's only ambient signal
      // that work is waiting — interviews today, offers out — existed on
      // desktop and vanished on a phone, where the sidebar that carries
      // it is hidden. Same counter on both bars; the tab bar's CSS lifts
      // it onto the icon rather than parking it beside a label.
      badgeCount > 0 ? el('span', { class: 'nav-badge' }, String(badgeCount)) : null
    );
  }

  function sidebar() {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    return el(
      'aside',
      { class: 'sidebar' },
      el(
        'div',
        { class: 'brand' },
        brandMark(30),
        el('div', { class: 'brand-name' }, '招聘管理')
      ),
      el(
        'button',
        // Focus keys on the sidebar's utility buttons: render() swaps the
        // whole sidebar on every notify, so a dialog opened from one of
        // these needs the key to hand focus back after a save.
        { class: 'nav-item nav-search', dataset: { focusKey: 'sidebar-search' }, onClick: () => openQuickFind(ctx) },
        icon('search', 17),
        el('span', {}, '搜索'),
        el('kbd', { class: 'nav-kbd' }, isMac ? '⌘K' : 'Ctrl K')
      ),
      el('nav', { class: 'nav', 'aria-label': '主导航' }, SIDEBAR_ORDER.map((name) => navButton(name, 'nav-item'))),
      el(
        'div',
        { class: 'sidebar-footer' },
        el(
          'div',
          { class: 'user-card' },
          // Decorative, like every avatar() in the views: the username it
          // abbreviates is the very next thing in the card, so without
          // this the footer reads "D demo, Signed in".
          el('span', { class: 'avatar', style: { '--person': 'var(--accent)' }, 'aria-hidden': 'true' }, user ? initials(user.username ?? 'U') : icon('circle-user', 16)),
          el(
            'div',
            { class: 'user-info' },
            el('div', { class: 'name' }, user?.username ?? '当前账户'),
            el('div', { class: 'meta' }, '已登录')
          ),
          el(
            'button',
            { class: 'btn btn-ghost btn-icon', 'aria-label': '设置', title: '设置', dataset: { focusKey: 'sidebar-settings' }, onClick: openSettings },
            icon('settings', 16)
          ),
          themeButton('sidebar-theme'),
          canSignOut
            ? el(
                'button',
                { class: 'btn btn-ghost btn-icon', 'aria-label': '退出登录', title: '退出登录', dataset: { focusKey: 'sidebar-signout' }, onClick: onSignOut },
                icon('log-out', 16)
              )
            : null
        ),
        el(
          'div',
          { class: 'powered' },
          '技术支持：',
          el('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noreferrer' }, 'Puter')
        )
      )
    );
  }

  function mobileTopbar() {
    return el(
      'header',
      { class: 'mobile-topbar' },
      brandMark(28),
      el('div', { class: 'brand-name' }, '招聘管理'),
      el('span', { class: 'spacer' }),
      el('button', { class: 'btn btn-ghost btn-icon', 'aria-label': '搜索', onClick: () => openQuickFind(ctx) }, icon('search', 16)),
      el('button', { class: 'btn btn-ghost btn-icon', 'aria-label': '设置', onClick: openSettings }, icon('settings', 16)),
      themeButton(),
      canSignOut
        ? el('button', { class: 'btn btn-ghost btn-icon', 'aria-label': '退出登录', onClick: onSignOut }, icon('log-out', 16))
        : null
    );
  }

  /** The views the tab bar has no room for, as a sheet. */
  function openMoreNav() {
    const here = VIEWS[parseRoute().name].nav ?? parseRoute().name;
    const modal = openModal({
      title: '更多',
      content: el(
        'nav',
        { class: 'nav-sheet', 'aria-label': '更多视图' },
        TABBAR_MORE.map((name) =>
          el(
            'button',
            {
              class: 'nav-item',
              'aria-current': here === name ? 'page' : null,
              onClick: () => {
                modal.close();
                ctx.navigate(name);
              },
            },
            icon(VIEWS[name].icon, 18),
            el('span', {}, VIEWS[name].title)
          )
        )
      ),
    });
  }

  function tabbar() {
    const route = parseRoute();
    const activeName = VIEWS[route.name].nav ?? route.name;
    return el(
      'nav',
      { class: 'tabbar', 'aria-label': '主导航' },
      el(
        'div',
        { class: 'tabbar-inner' },
        TABBAR_ORDER.map((name) => navButton(name, 'tab-item')),
        TABBAR_MORE.length > 0
          ? el(
              'button',
              {
                class: 'tab-item',
                // Highlighted while one of its own views is on screen, so
                // the bar never reads as if nothing is selected.
                'aria-current': TABBAR_MORE.includes(activeName) ? 'page' : null,
                'aria-haspopup': 'dialog',
                dataset: { focusKey: 'nav-tab-item-more' },
                onClick: openMoreNav,
              },
              icon('ellipsis', 20),
              el('span', {}, '更多')
            )
          : null
      )
    );
  }

  /* Sample-data banner: always visible while exploring, one-tap wipe. */
  const sampleBanner = el('div', { style: { display: 'contents' } });

  function renderSampleBanner() {
    sampleBanner.replaceChildren();
    if (!store.state.settings.sampleData) return;
    sampleBanner.appendChild(
      el(
        'div',
        { class: 'sample-banner' },
        icon('sparkles', 14),
        el('span', { class: 'grow' }, '当前为示例数据，您可以自由体验，所有内容均为演示数据。'),
        el(
          'button',
          {
            class: 'btn btn-sm',
            onClick: async () => {
              // The wipe removes every record, not just the seeded ones —
              // sample mode is a sandbox ("nothing here is yours"). The
              // confirm must say so: a user who added a real job and
              // resumes while exploring loses them here, irreversibly.
              const ok = await confirmDialog({
                title: '重新开始？',
                message:
                  '此操作将清空应用中的全部数据，包括示例记录以及您在体验期间新增的所有内容和附件。如需保留，请先在「设置」中下载备份。',
                confirmLabel: '清空全部数据',
                danger: true,
              });
              if (!ok) return;
              // Public pages must not outlive the jobs they describe; take
              // them down first, best-effort like a single job deletion.
              // Sequential, because each unpublish rewrites the site index.
              for (const job of store.state.jobs.filter((j) => j.published)) {
                await unpublishJob(ctx, job.id).catch(() => {});
              }
              try {
                await store.wipeSampleData();
              } catch (err) {
                console.error(err);
                toast('无法清空示例数据，请检查网络连接。', 'error');
                return;
              }
              // The banner sits on every route, so the wipe can be run
              // from a job or a candidate it just removed. Deleting one
              // record sends you back to its list; deleting all of them
              // must not leave a deliberate fresh start reading "Job not
              // found · It may have been deleted".
              ctx.navigate('dashboard');
              openOnboarding(store, ctx);
            },
          },
          '清空并重新开始'
        )
      )
    );
  }

  const content = el('main', { class: 'content' });
  const shell = el(
    'div',
    { class: 'app' },
    sidebar(),
    el('div', { class: 'main' }, mobileTopbar(), sampleBanner, content),
    tabbar(),
    el(
      'button',
      { class: 'fab', 'aria-label': '添加候选人', onClick: () => openCandidateEditor(ctx) },
      icon('user-plus', 22)
    )
  );

  function render() {
    const route = parseRoute();
    const view = VIEWS[route.name];

    // Re-rendering replaces every node. Elements that take repeated typing
    // (search, add-a-task) carry a data-focus-key; remember which one held
    // focus and where the caret was, and hand both back afterwards.
    const previous = document.activeElement;
    const focusKey =
      previous instanceof HTMLElement && shell.contains(previous) ? previous.dataset.focusKey : null;
    const selection =
      focusKey && typeof previous.selectionStart === 'number'
        ? { start: previous.selectionStart, end: previous.selectionEnd }
        : null;

    const scrollTop = content.scrollTop;
    // Scroll containers inside the view (the board's horizontal axis) are
    // replaced along with everything else; remember their positions by
    // key — the same convention focus restoration uses — and hand them
    // back after the swap.
    const scrolls = new Map();
    for (const node of content.querySelectorAll('[data-scroll-key]')) {
      if (node.scrollLeft || node.scrollTop) {
        scrolls.set(node.dataset.scrollKey, { left: node.scrollLeft, top: node.scrollTop });
      }
    }
    mount(content, el('div', { class: 'content-inner' }, view.render(ctx, route.param)));
    content.scrollTop = scrollTop;
    for (const [key, pos] of scrolls) {
      const node = content.querySelector(`[data-scroll-key="${CSS.escape(key)}"]`);
      if (node) {
        node.scrollLeft = pos.left;
        node.scrollTop = pos.top;
      }
    }

    // Sync nav highlight, badges, and the sample-data banner — before the
    // focus handoff, since the focused element may be a nav button.
    shell.querySelector('.sidebar').replaceWith(sidebar());
    shell.querySelector('.tabbar').replaceWith(tabbar());
    renderSampleBanner();

    // An open theme menu anchored to a button the swap just destroyed
    // would strand focus on close and report aria-expanded="false" while
    // visibly open; hand it the replacement button (found by focus key).
    if (themeMenu && !themeMenu.anchor.isConnected) {
      const key = themeMenu.anchor.dataset.focusKey;
      const next = key ? shell.querySelector(`[data-focus-key="${CSS.escape(key)}"]`) : null;
      if (next) themeMenu.reanchor(next);
      else themeMenu.close();
    }

    if (focusKey) {
      const replacement = shell.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`);
      if (replacement) {
        replacement.focus();
        if (selection && typeof replacement.setSelectionRange === 'function') {
          const max = replacement.value.length;
          try {
            replacement.setSelectionRange(Math.min(selection.start, max), Math.min(selection.end, max));
          } catch {}
        }
      }
    }

    document.title = `${view.title} · 招聘管理`;
  }

  const unsubscribe = store.subscribe(() => render());
  const stopNotifications = startNotifications(ctx);
  // A shared calendar has to keep up with the data on its own: interviews
  // change from half a dozen places, and a feed only some of them updated
  // would be worse than no feed at all.
  const stopFeedSync = startFeedSync(ctx);
  const onHashChange = () => {
    content.scrollTop = 0;
    render();
    content.scrollTop = 0;
  };
  const onGlobalKey = (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      // An open dialog owns the screen (aria-modal): summoning the palette
      // over it and picking a result would swap the view underneath while
      // the dialog floated on, detached from what it was opened for.
      if (document.querySelector('.modal-overlay:not(.palette-overlay)')) return;
      openQuickFind(ctx);
    }
  };
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('keydown', onGlobalKey);
  // The auth screen's recovery path can re-run bootSignedIn after a boot
  // that failed mid-start; the previous instance's globals must not keep
  // rendering a detached shell or double-handle every keystroke.
  teardownApp?.();
  teardownApp = () => {
    unsubscribe();
    stopNotifications();
    stopFeedSync();
    window.removeEventListener('hashchange', onHashChange);
    window.removeEventListener('keydown', onGlobalKey);
  };

  mount(document.body, shell);
  primeToastRegion();
  render();
  return ctx;
}
