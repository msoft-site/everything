/**
 * Settings: firm details, users, billing rules, practice areas and stages,
 * categories, task lists, lists, team sign-in, appearance, and data.
 * Changes save automatically.
 */
import '../styles/settings.css';
import { h, debounce } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { navigate } from '../ui/router.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { pageHeader, card, field, textInput, textarea, select, moneyInput, toggle, segmented } from '../ui/components.js';
import { getThemeMode, setThemeMode } from '../ui/theme.js';
import { NUMBER_FORMATS } from '../core/settings.js';
import { displayNumber } from '../core/matters.js';
import { usersSection } from './settings-users.js';
import { practiceSection, categoriesSection, listsSection } from './settings-practice.js';
import { taskListsSection } from './settings-tasks.js';
import { teamSection } from './settings-team.js';
import { dataSection } from './settings-data.js';
import { CURRENCIES } from './settings-currencies.js';
import { customFieldsSection } from './settings-fields.js';

const SECTIONS = [
  { id: 'firm', label: '律所信息', icon: 'building' },
  { id: 'users', label: '律所用户', icon: 'users' },
  { id: 'billing', label: '计费与编号', icon: 'receipt-text' },
  { id: 'practice', label: '业务领域与阶段', icon: 'scale' },
  { id: 'categories', label: '活动类别', icon: 'tag' },
  { id: 'tasks', label: '任务清单', icon: 'list-todo' },
  { id: 'lists', label: '文档与联系人列表', icon: 'list' },
  { id: 'fields', label: '自定义字段', icon: 'sliders' },
  { id: 'team', label: '团队协作登录', icon: 'shield-check' },
  { id: 'appearance', label: '外观', icon: 'sun' },
  { id: 'data', label: '数据与备份', icon: 'database' },
];

export function render(ctx) {
  const section = SECTIONS.find((s) => s.id === ctx.params.section) || SECTIONS[0];
  const saved = h('span.save-state.subtle.small', { role: 'status', 'aria-live': 'polite' }, '更改将自动保存');
  let savedTimer;
  const markSaved = () => {
    saved.textContent = '已保存';
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (saved.textContent = '更改将自动保存'), 2500);
  };

  const nav = h(
    'nav.settings-nav',
    { 'aria-label': '设置栏目' },
    h(
      'ul',
      SECTIONS.map((s) => h('li', h('a.settings-link', { href: `#/settings/${s.id}`, 'aria-current': s.id === section.id ? 'page' : null }, icon(s.icon, 17), h('span', s.label)))),
    ),
  );
  const navSelect = select({ name: 'section', value: section.id, 'aria-label': '设置栏目', options: SECTIONS.map((s) => ({ value: s.id, label: s.label })) });
  navSelect.addEventListener('change', () => navigate(`/settings/${navSelect.value}`));

  let content;
  let dispose = null;
  switch (section.id) {
    case 'users':
      content = usersSection(ctx);
      break;
    case 'billing':
      content = billingSection(markSaved);
      break;
    case 'practice': {
      const out = practiceSection();
      content = out.node;
      dispose = out.dispose || null;
      break;
    }
    case 'categories':
      content = categoriesSection();
      break;
    case 'tasks':
      content = taskListsSection(ctx);
      break;
    case 'lists':
      content = listsSection();
      break;
    case 'fields':
      content = customFieldsSection(ctx);
      break;
    case 'team':
      content = teamSection(ctx);
      break;
    case 'appearance':
      content = appearanceSection();
      break;
    case 'data':
      content = dataSection();
      break;
    default:
      content = firmSection(markSaved);
  }

  return {
    title: `${section.label} · 设置`,
    dispose,
    node: h(
      'div.page.settings-page',
      pageHeader({ title: '设置', after: saved }),
      h('div.settings-mobile-nav', field('栏目', navSelect)),
      h('div.settings-layout', nav, h('div.settings-content', h('h2.settings-section-title', icon(section.icon, 18), section.label), content)),
    ),
  };
}

/** Save a settings patch after typing pauses, and right away on change. */
function autosave(el, toPatch, markSaved, { event = 'input', delay = 450 } = {}) {
  const run = () => {
    const patch = toPatch(el);
    if (patch) {
      app.store.saveSettings(patch);
      markSaved();
    }
  };
  if (event === 'input') {
    const later = debounce(run, delay);
    el.addEventListener('input', later);
    el.addEventListener('change', () => {
      later.cancel();
      run();
    });
  } else el.addEventListener(event, run);
  return el;
}

// ---- Firm --------------------------------------------------------------------------------

function firmSection(markSaved) {
  const s = app.settings();
  const f = s.firm;
  const text = (key, label, opts = {}) => {
    const input = textInput({ name: key, value: f[key] || '', ...opts });
    autosave(input, (el) => ({ firm: { [key]: el.value.trim() } }), markSaved);
    return field(label, input, opts.hint ? { hint: opts.hint } : {});
  };
  const currency = select({
    name: 'currency',
    value: s.currency,
    options: CURRENCIES.some(([c]) => c === s.currency)
      ? CURRENCIES.map(([c, n]) => ({ value: c, label: `${c}, ${n}` }))
      : [{ value: s.currency, label: s.currency }, ...CURRENCIES.map(([c, n]) => ({ value: c, label: `${c}, ${n}` }))],
  });
  autosave(currency, (el) => ({ currency: el.value }), markSaved, { event: 'change' });
  const week = select({
    name: 'weekStart',
    value: String(s.weekStart || 0),
    options: [
      { value: '0', label: '星期日' },
      { value: '1', label: '星期一' },
      { value: '6', label: '星期六' },
    ],
  });
  autosave(week, (el) => ({ weekStart: Number(el.value) }), markSaved, { event: 'change' });
  const dayStart = textInput({ name: 'start', type: 'time', value: s.workday?.start || '08:00' });
  const dayEnd = textInput({ name: 'end', type: 'time', value: s.workday?.end || '18:00' });
  const saveDay = (el) => {
    if (!dayStart.value || !dayEnd.value) return null;
    const ok = dayStart.value < dayEnd.value;
    for (const x of [dayStart, dayEnd]) x.removeAttribute('aria-invalid');
    if (!ok) {
      el.setAttribute('aria-invalid', 'true');
      toast('下班时间必须晚于上班时间。', { type: 'error' });
      return null;
    }
    return { workday: { start: dayStart.value, end: dayEnd.value } };
  };
  autosave(dayStart, saveDay, markSaved, { event: 'change' });
  autosave(dayEnd, saveDay, markSaved, { event: 'change' });
  return h(
    'div.stack',
    card({
      title: '律所信息',
      body: h(
        'div.stack',
        h('p.subtle', '将显示在账单、对账单和生成的文档中。'),
        h('div.grid-2', text('name', '律所名称', { autocomplete: 'organization' }), text('taxId', '税号')),
        h('div.grid-2', text('phone', '电话', { type: 'tel', autocomplete: 'tel' }), text('email', '电子邮箱', { type: 'email', autocomplete: 'email' })),
        text('website', '网站', { type: 'url', placeholder: 'example.com' }),
      ),
    }),
    card({
      title: '地址',
      body: h(
        'div.stack',
        text('street', '街道地址', { autocomplete: 'street-address' }),
        h('div.grid-2', text('city', '城市'), text('region', '省/州')),
        h('div.grid-2', text('postal', '邮政编码', { autocomplete: 'postal-code' }), text('country', '国家/地区', { autocomplete: 'country-name' })),
      ),
    }),
    card({
      title: '区域与工作时间',
      body: h(
        'div.stack',
        h('div.grid-2', field('币种', currency, { hint: '用于应用中所有金额的显示与核算。' }), field('每周起始日', week)),
        h('div.grid-2', field('工作开始时间', dayStart), field('工作结束时间', dayEnd, { hint: '日程视图将默认聚焦于该时间段。' })),
      ),
    }),
  );
}

// ---- Billing -------------------------------------------------------------------------------

function billingSection(markSaved) {
  const s = app.settings();
  const b = s.billing;
  const inc = select({
    name: 'increment',
    value: String(b.increment || 6),
    options: [
      { value: '1', label: '1 分钟（精确）' },
      { value: '6', label: '6 分钟（0.1 小时）' },
      { value: '10', label: '10 分钟（1/6 小时）' },
      { value: '15', label: '15 分钟（0.25 小时）' },
    ],
  });
  autosave(inc, (el) => ({ billing: { increment: Number(el.value) } }), markSaved, { event: 'change' });
  const rate = moneyInput({ name: 'rate', cents: b.defaultRateCents || 0 });
  autosave(
    rate,
    (el) => {
      // A negative rate would turn every new time entry into a credit.
      const bad = el.cents < 0;
      if (bad) {
        el.setAttribute('aria-invalid', 'true');
        toast('默认小时费率不能为负数。', { type: 'error' });
      } else el.removeAttribute('aria-invalid');
      return bad ? null : { billing: { defaultRateCents: el.cents } };
    },
    markSaved,
    { event: 'change' },
  );
  const terms = textInput({ name: 'terms', type: 'number', min: '0', max: '365', step: '1', value: String(b.termsDays ?? 30), cls: 'num' });
  autosave(terms, (el) => (el.value === '' ? null : { billing: { termsDays: Math.max(0, Math.min(365, Math.round(Number(el.value) || 0))) } }), markSaved);
  const taxName = textInput({ name: 'taxName', value: b.taxName || '税费' });
  autosave(taxName, (el) => ({ billing: { taxName: el.value.trim() || '税费' } }), markSaved);
  const taxRate = textInput({ name: 'taxRate', type: 'number', min: '0', max: '100', step: '0.01', value: String(b.taxRate || 0), cls: 'num' });
  autosave(taxRate, (el) => (el.value === '' ? null : { billing: { taxRate: Math.max(0, Math.min(100, Number(el.value) || 0)) } }), markSaved);
  const taxExp = toggle({ name: 'taxExpenses', label: '同时对费用代垫计税', checked: !!b.taxExpenses, onChange: (v) => (app.store.saveSettings({ billing: { taxExpenses: v } }), markSaved()) });
  const keeper = toggle({
    name: 'showTimekeeper',
    label: '在账单明细中显示经办人',
    checked: b.showTimekeeper !== false,
    onChange: (v) => (app.store.saveSettings({ billing: { showTimekeeper: v } }), markSaved()),
  });
  const message = textarea({ name: 'message', value: b.message || '', rows: 3 });
  autosave(message, (el) => ({ billing: { message: el.value } }), markSaved);

  const n = s.numbering || {};
  const fmt = select({ name: 'format', value: n.format || 'number-client', options: NUMBER_FORMATS.map((x) => ({ value: x.id, label: x.label })) });
  autosave(fmt, (el) => ({ numbering: { format: el.value } }), markSaved, { event: 'change' });
  const nextMatter = textInput({ name: 'nextMatter', type: 'number', min: '1', step: '1', value: String(n.matter || 1), cls: 'num' });
  autosave(nextMatter, (el) => (Number(el.value) >= 1 ? { numbering: { matter: Math.round(Number(el.value)) } } : null), markSaved);
  const nextBill = textInput({ name: 'nextBill', type: 'number', min: '1', step: '1', value: String(n.bill || 1), cls: 'num' });
  autosave(nextBill, (el) => (Number(el.value) >= 1 ? { numbering: { bill: Math.round(Number(el.value)) } } : null), markSaved);

  const renumber = async () => {
    const matters = app.store.all('matters');
    if (!matters.length) return;
    const format = app.settings().numbering?.format || 'number-client';
    const ok = await confirmDialog({
      title: '更新现有案件编号格式？',
      message: `全部 ${matters.length} 个案件将按“${NUMBER_FORMATS.find((x) => x.id === format)?.label}”格式显示编号，案件的序号本身不会改变。`,
      confirmLabel: '更新编号',
    });
    if (!ok) return;
    const changed = matters
      .map((m) => ({ ...m, displayNumber: displayNumber(m.number, { format, client: app.store.get('contacts', m.clientId), openDate: m.openDate }) }))
      .filter((m, i) => m.displayNumber !== matters[i].displayNumber);
    if (changed.length) app.store.bulkPut('matters', changed);
    toast(changed.length ? `已更新 ${changed.length} 个案件编号` : '所有案件编号已符合该格式');
  };

  return h(
    'div.stack',
    card({
      title: '工时与费率',
      body: h(
        'div.stack',
        h(
          'div.grid-2',
          field('计费最小单位', inc, { hint: '工时记录将按此单位向上取整。' }),
          field('默认小时费率', rate, { hint: '当案件与人员均未设置费率时使用。' }),
        ),
      ),
    }),
    card({
      title: '账单设置',
      body: h(
        'div.stack',
        h('div.grid-2', field('付款期限（天）', terms, { hint: '账单在开具后多少天内到期。' }), field('税费名称', taxName)),
        h('div.grid-2', field('税率（%）', taxRate, { hint: '应用于折扣后的律师费。填 0 表示不计税。' }), h('div.field.toggle-field', taxExp)),
        keeper,
        field('账单默认附言', message),
      ),
    }),
    card({
      title: '编号规则',
      body: h(
        'div.stack',
        h('div.grid-3', field('案件编号格式', fmt), field('下一个案件序号', nextMatter), field('下一个账单序号', nextBill)),
        h('p.subtle.small', '编号只会递增不会回退：若已存在更大的序号，下一个编号将继续顺延。'),
        h('div', h('button.btn', { type: 'button', onClick: renumber }, icon('refresh', 15), '将格式应用到现有案件')),
      ),
    }),
  );
}

// ---- Appearance --------------------------------------------------------------------------------

function appearanceSection() {
  return card({
    title: '主题',
    body: h(
      'div.stack',
      h('p.subtle', '选择“系统”将跟随您的设备设置自动切换浅色或深色模式。'),
      segmented({
        label: '主题',
        value: getThemeMode(),
        items: [
          { value: 'system', label: '系统', icon: 'monitor' },
          { value: 'light', label: '浅色', icon: 'sun' },
          { value: 'dark', label: '深色', icon: 'moon' },
        ],
        onChange: (v) => setThemeMode(v),
      }),
      h('p.subtle.small', '主题偏好将保存在当前设备上。'),
    ),
  });
}
