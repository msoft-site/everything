/**
 * Settings: company, accounting, lease defaults, late fees, lists, team,
 * team sign-in, appearance, data, about. Every change saves on its own.
 */
import { h, uniqueId } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { pageHeader, field, textInput, textarea, select, moneyInput, segmented } from '../ui/components.js';
import { getThemeMode, setThemeMode } from '../ui/theme.js';
import { LEASE_TYPES } from '../core/settings.js';
import { bankAccounts } from '../core/accounts.js';
import { money } from './common.js';
import { teamAccessCard } from './team-access.js';
import { teamSection } from './settings/team.js';
import { dataSection } from './settings/data.js';
import { listsSection } from './settings/lists.js';
import pkg from '../../package.json';

const REPO_URL = 'https://github.com/heyputer/everything';

export const SECTIONS = [
  { id: 'company', label: '公司信息', icon: 'building' },
  { id: 'accounting', label: '财务记账', icon: 'landmark' },
  { id: 'leases', label: '租约默认设置', icon: 'file-signature' },
  { id: 'late-fees', label: '滞纳金规则', icon: 'percent' },
  { id: 'lists', label: '下拉选项列表', icon: 'list' },
  { id: 'team', label: '团队成员', icon: 'users' },
  { id: 'access', label: '团队登录与权限', icon: 'lock' },
  { id: 'appearance', label: '外观主题', icon: 'palette' },
  { id: 'data', label: '数据与备份', icon: 'database' },
  { id: 'about', label: '关于应用', icon: 'info' },
];

export function render(ctx) {
  const section = SECTIONS.some((s) => s.id === ctx.params.section) ? ctx.params.section : 'company';
  const meta = SECTIONS.find((s) => s.id === section);
  // Forms are not live: a sync must never wipe what someone is typing.
  const WATCH = { team: ['team'], data: ['properties', 'units', 'leases', 'tenants', 'owners', 'vendors', 'transactions', 'accounts', 'settings'], lists: [] };
  const content = ctx.live(() => RENDER[section](), WATCH[section] || []);
  const nav = h(
    'nav.settings-nav',
    { 'aria-label': '设置导航' },
    SECTIONS.map((s) => h('a', { href: `#/settings/${s.id}`, 'aria-current': s.id === section ? 'page' : null }, icon(s.icon, 17), s.label)),
  );
  requestAnimationFrame(() => nav.querySelector('[aria-current]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' }));
  return {
    node: h('div.page.settings-page', pageHeader({ title: '系统设置' }), h('div.settings-layout', nav, h('div.stack.settings-content', h('h2.sr-only', meta.label), content))),
    title: `${meta.label}设置`,
  };
}

// ---- Saving ------------------------------------------------------------------------

/**
 * A card whose fields save on change. collect(form) returns the settings
 * patch. Shows "Saved" briefly in the card header.
 */
function autoCard({ title, intro, body, collect, after }) {
  const status = h('span.save-status', { role: 'status', 'aria-live': 'polite' });
  const form = h('form.card-body.stack', { novalidate: true, onSubmit: (e) => e.preventDefault() }, intro ? h('p.subtle', intro) : null, body, after || null);
  let timer;
  form.addEventListener('change', () => {
    const patch = collect(form);
    if (!patch) return;
    app.store.saveSettings(patch);
    status.replaceChildren(icon('check', 14), '已保存');
    clearTimeout(timer);
    timer = setTimeout(() => status.replaceChildren(), 1800);
  });
  return h('section.card', h('div.card-head', h('h2.grow', title), status), form);
}

const val = (form, name) => String(new FormData(form).get(name) ?? '').trim();
const int = (form, name, min, max, fallback) => {
  const n = Math.floor(Number(val(form, name)));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

function switchField(name, label, checked, hint) {
  const id = uniqueId('sw');
  return h('div.field.span-2', h('label.switch', { for: id }, h('input', { type: 'checkbox', role: 'switch', name, id, checked: !!checked }), h('span', label)), hint ? h('span.hint', hint) : null);
}

// ---- Sections ------------------------------------------------------------------------

function companySection() {
  const s = app.settings();
  const c = s.company || {};
  const f = (label, key, opts = {}) => field(label, textInput({ name: key, value: c[key] || '', type: opts.type || 'text', autocomplete: opts.ac || 'off' }), { span2: opts.span2 });
  return h(
    'div.stack.settings-stack',
    autoCard({
      title: '公司资料',
      intro: '将显示在收据、对账单及打印报表中。',
      body: h(
        'div.form-grid',
        f('公司名称', 'name', { span2: true, ac: 'organization' }),
        f('联系电话', 'phone', { type: 'tel', ac: 'tel' }),
        f('电子邮箱', 'email', { type: 'email', ac: 'email' }),
        f('公司网站', 'website', { ac: 'url' }),
        field('通讯地址', textarea({ name: 'address', value: c.address || '', rows: 3, autocomplete: 'street-address' }), { span2: true }),
      ),
      collect: (form) => ({ company: { name: val(form, 'name'), phone: val(form, 'phone'), email: val(form, 'email'), website: val(form, 'website'), address: String(new FormData(form).get('address') || '').trim() } }),
    }),
    autoCard({
      title: '区域与格式',
      body: h(
        'div.form-grid',
        field('结算币种', select({ name: 'currency', value: s.currency, options: ['USD', 'CNY', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'ZAR', 'INR', 'MXN', 'BRL', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK'].map((x) => ({ value: x, label: x })) })),
        field('每周起始日', select({ name: 'weekStart', value: String(s.weekStart || 0), options: [{ value: '0', label: '星期日' }, { value: '1', label: '星期一' }, { value: '6', label: '星期六' }] })),
      ),
      collect: (form) => ({ currency: val(form, 'currency'), weekStart: Number(val(form, 'weekStart')) || 0 }),
    }),
  );
}

const MONTHS = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: new Date(Date.UTC(2026, i, 1)).toLocaleDateString('zh-CN', { month: 'long', timeZone: 'UTC' }) }));

function accountingSection() {
  const a = app.settings().accounting || {};
  const banks = bankAccounts(app.store.all('accounts'));
  const bankOptions = banks.length ? banks.map((b) => ({ value: b.id, label: b.name })) : [{ value: '', label: '暂无银行账户' }];
  return autoCard({
    title: '财务记账',
    intro: '账簿采用权责发生制：租金在出账时计为收入，应付账单在录入时计为支出。',
    body: h(
      'div.form-grid',
      field('默认运营银行账户', select({ name: 'defaultBankId', value: a.defaultBankId || banks[0]?.id || '', options: bankOptions }), { hint: '当房产未单独指定银行账户时，用于接收租金' }),
      field('押金专用银行账户', select({ name: 'depositBankId', value: a.depositBankId || banks[0]?.id || '', options: bankOptions }), { hint: '收取押金时默认选用的账户' }),
      field('财年起始月份', select({ name: 'fiscalYearStart', value: String(a.fiscalYearStart || 1), options: MONTHS })),
      field('提前出账天数', textInput({ name: 'postDaysAhead', type: 'number', min: 0, max: 31, value: String(a.postDaysAhead ?? 0), cls: 'num' }), { hint: '设为 0 表示在到期日当天出账' }),
      switchField('autoPost', '自动入账周期性费用', a.autoPost !== false, '当租金及其他月度费用到期时，下次打开应用将自动生成应收记录。'),
    ),
    collect: (form) => ({
      accounting: {
        defaultBankId: val(form, 'defaultBankId') || a.defaultBankId,
        depositBankId: val(form, 'depositBankId') || a.depositBankId,
        fiscalYearStart: int(form, 'fiscalYearStart', 1, 12, 1),
        postDaysAhead: int(form, 'postDaysAhead', 0, 31, 0),
        autoPost: form.querySelector('[name=autoPost]').checked,
      },
    }),
    after: banks.length ? null : h('p.subtle', '请在“财务管理 > 银行账户”中添加银行账户。'),
  });
}

function leasesSection() {
  const l = app.settings().leases || {};
  return autoCard({
    title: '租约默认设置',
    intro: '用于新建租约时的默认预填项，您可以在每份租约中单独修改。',
    body: h(
      'div.form-grid',
      field('默认租约类型', select({ name: 'type', value: l.type || 'fixed-rollover', options: LEASE_TYPES.map((t) => ({ value: t.id, label: t.label })) })),
      field('默认租期（月）', textInput({ name: 'termMonths', type: 'number', min: 1, max: 120, value: String(l.termMonths || 12), cls: 'num' })),
      field('每月交租日', select({ name: 'rentDay', value: String(l.rentDay || 1), options: Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: `每月 ${i + 1} 日` })) }), { hint: '每月的固定应收日期' }),
      field('即将到期提醒窗口', select({ name: 'noticeDays', value: String(l.noticeDays || 60), options: [30, 45, 60, 90, 120].map((n) => ({ value: String(n), label: `${n} 天` })) }), { hint: '在此天数内到期的租约将显示在“租约续签”页面' }),
    ),
    collect: (form) => ({ leases: { type: val(form, 'type'), termMonths: int(form, 'termMonths', 1, 120, 12), rentDay: int(form, 'rentDay', 1, 28, 1), noticeDays: int(form, 'noticeDays', 1, 365, 60) } }),
  });
}

function lateFeesSection() {
  const lf = app.settings().lateFee || {};
  const rentDay = app.settings().leases?.rentDay || 1;
  let kind = lf.kind === 'percent' ? 'percent' : 'flat';
  const amount = moneyInput({ name: 'amount', cents: lf.amount ?? 5000 });
  const percent = textInput({ name: 'percent', type: 'number', min: 0, max: 100, step: '0.5', value: String(lf.percent ?? 5), cls: 'num' });
  const amountField = field('固定滞纳金金额', amount);
  const percentField = field('按月租金百分比', percent);
  const example = h('div.notice.accent.late-example');
  const kindInput = h('input', { type: 'hidden', name: 'kind', value: kind });

  const paint = (form) => {
    amountField.hidden = kind !== 'flat';
    percentField.hidden = kind !== 'percent';
    const grace = int(form, 'graceDays', 0, 31, 5);
    const enabled = form.querySelector('[name=enabled]').checked;
    const rent = 150000;
    const fee = kind === 'percent' ? Math.round((rent * (Number(percent.value) || 0)) / 100) : amount.cents;
    example.replaceChildren(
      icon('info'),
      h('span', enabled ? `示例：每月 ${rentDay} 日应收租金 ${money(rent)}。若在每月 ${Math.min(28, rentDay + grace)} 日后仍有至少 ${money(Math.max(1, form.querySelector('[name=minBalance]').cents))} 未缴清，次日将自动加收 ${money(fee)} 滞纳金。每月最多加收一次。` : '滞纳金已关闭，系统不会自动加收滞纳金。您仍可在租约详情中手动记账收取。'),
    );
  };

  const card = autoCard({
    title: '滞纳金规则',
    intro: '当租金超过宽限期仍未缴清时自动计入应收。每份租约均可单独关闭或自定义金额。',
    body: h(
      'div.form-grid',
      switchField('enabled', '自动加收滞纳金', lf.enabled !== false),
      field('宽限天数', textInput({ name: 'graceDays', type: 'number', min: 0, max: 31, value: String(lf.graceDays ?? 5), cls: 'num' }), { hint: '到期日之后允许延迟付款的天数' }),
      h(
        'div.field',
        h('span.field-label', '计费方式'),
        segmented({
          label: '计费方式',
          value: kind,
          items: [
            { value: 'flat', label: '固定金额' },
            { value: 'percent', label: '租金比例' },
          ],
          onChange: (v) => {
            kind = v;
            kindInput.value = v;
            kindInput.dispatchEvent(new Event('change', { bubbles: true }));
          },
        }),
        kindInput,
      ),
      amountField,
      percentField,
      field('最低触发欠款金额', moneyInput({ name: 'minBalance', cents: lf.minBalance ?? 100 }), { hint: '避免因极小额尾差触发滞纳金' }),
    ),
    collect: (form) => {
      paint(form);
      return {
        lateFee: {
          enabled: form.querySelector('[name=enabled]').checked,
          graceDays: int(form, 'graceDays', 0, 31, 5),
          kind,
          amount: amount.cents,
          percent: Math.min(100, Math.max(0, Number(percent.value) || 0)),
          minBalance: form.querySelector('[name=minBalance]').cents,
        },
      };
    },
    after: example,
  });
  queueMicrotask(() => paint(card.querySelector('form')));
  amount.addEventListener('input', () => paint(card.querySelector('form')));
  percent.addEventListener('input', () => paint(card.querySelector('form')));
  return card;
}

function appearanceSection() {
  return h(
    'section.card',
    h('div.card-head', h('h2.grow', '外观主题')),
    h(
      'div.card-body.stack',
      h('div.field', h('span.field-label', '主题模式'), segmented({ label: '主题', value: getThemeMode(), items: [{ value: 'system', label: '跟随系统', icon: 'monitor' }, { value: 'light', label: '浅色', icon: 'sun' }, { value: 'dark', label: '深色', icon: 'moon' }], onChange: (v) => setThemeMode(v) })),
      h('p.subtle', '“跟随系统”将自动适配您设备的系统外观，此偏好仅保存在当前设备上。'),
      h('div', h('button.btn', { type: 'button', onClick: () => import('../ui/shell.js').then((m) => m.showShortcuts()) }, icon('keyboard', 16), '查看键盘快捷键')),
    ),
  );
}

function accessSection() {
  return h(
    'div.stack.settings-stack',
    h('p.subtle.settings-lead', '让物业经理、租赁专员与财务人员使用各自账户登录，共同协作管理同一家公司。所有成员看到的房产、租约与账簿保持实时同步。'),
    teamAccessCard(),
  );
}

function aboutSection() {
  return h(
    'section.card',
    h('div.card-head', h('h2.grow', '关于物业房产管理')),
    h(
      'div.card-body.stack',
      h('div.row', h('img', { src: './icons/icon-192.png', alt: '', width: 48, height: 48, style: { borderRadius: '12px' } }), h('div', h('div.about-name', '物业房产管理'), h('div.subtle', `版本 ${pkg.version} · 早期测试版`))),
      h('p.muted', '免费且开源的物业房产管理系统：涵盖房产、租约、收租、财务记账、维修工单与统计报表。属于 Everything 项目的一部分，基于原生 JavaScript 与 Puter 构建。'),
      h('div.notice.warning', icon('warning'), h('span', '本应用目前处于早期开发阶段，功能可能会调整且存在数据丢失风险，请务必定期备份，暂勿用于真实租户、租约或财务账簿记录。')),
      h(
        'div.row.wrap',
        h('a.btn', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, icon('github', 16), 'GitHub 开源代码'),
        h('a.btn.ghost', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener noreferrer' }, '', icon('external', 14)),
      ),
      h('h3.about-sub', '开源组件'),
      h('ul.about-list', h('li', 'Lucide 图标库，ISC 开源协议')),
    ),
  );
}

const RENDER = {
  company: companySection,
  accounting: accountingSection,
  leases: leasesSection,
  'late-fees': lateFeesSection,
  lists: listsSection,
  team: teamSection,
  access: accessSection,
  appearance: appearanceSection,
  data: dataSection,
  about: aboutSection,
};
