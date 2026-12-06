/** Settings: school details, access and privacy, staff and family access, billing, lists, kiosk, appearance, and data. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, card, field, textInput, textarea, select, segmented, moneyInput } from '../ui/components.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { navigate } from '../ui/router.js';
import { app, isFamily, isManager } from '../app.js';
import { getThemeMode, setThemeMode } from '../ui/theme.js';
import { COLLECTIONS, PARTITIONED, monthMetaKey, PREFIX } from '../core/keys.js';
import { addMonths, startOfMonth } from '../core/dates.js';
import { downloadText } from '../core/csv.js';
import { personName } from '../core/format.js';
import { accessCard } from './access.js';
import { sha256Hex } from './kiosk.js';

const REPO_URL = 'https://github.com/heyputer/everything';

const SECTIONS = [
  { id: 'school', label: '园所信息', icon: 'school', manager: true },
  { id: 'access', label: '教职工与家长权限', icon: 'key' },
  { id: 'privacy', label: '家长端权限', icon: 'shield', manager: true },
  { id: 'billing', label: '账单设置', icon: 'wallet', manager: true },
  { id: 'lists', label: '常用选项列表', icon: 'list', manager: true },
  { id: 'kiosk', label: '自助签到台', icon: 'tablet', manager: true },
  { id: 'profile', label: '我的联系方式', icon: 'user', family: true },
  { id: 'appearance', label: '外观主题', icon: 'sun' },
  { id: 'data', label: '备份与数据', icon: 'database', manager: true },
  { id: 'about', label: '关于', icon: 'info' },
];

export function render(ctx) {
  const visible = SECTIONS.filter((s) => (!s.manager || isManager()) && (!s.family || isFamily()) && !(isFamily() && s.id === 'access' && !app.team));
  const section = visible.find((s) => s.id === ctx.params.section) || visible[0];
  const nav = h(
    'nav.settings-nav',
    { 'aria-label': '设置分类' },
    visible.map((s) => h('a', { href: `#/settings/${s.id}`, 'aria-current': s.id === section.id ? 'page' : null }, icon(s.icon, 17), s.label)),
  );
  // Every save (and every sync) redraws the section: keep focus, and any
  // typing not saved yet, on the same control.
  let content;
  content = ctx.live(() => {
    const keep = content && snapshot(content);
    const out = SECTION_VIEWS[section.id]();
    if (keep) queueMicrotask(() => restore(content, keep));
    return out;
  }, section.id === 'access' ? ['settings'] : ['settings', 'guardians']);
  content.addEventListener('input', (e) => (e.target.dataset.unsaved = '1'));
  content.addEventListener('change', (e) => delete e.target.dataset.unsaved);
  return { node: h('div.page', pageHeader({ title: '系统设置' }), h('div.settings', nav, h('div.settings-body', content))), title: `${section.label} · 系统设置` };
}

const CONTROLS = 'input, select, textarea, button, a[href]';

function snapshot(root) {
  const el = document.activeElement;
  if (!el || !root.contains(el)) return null;
  const typed = el.dataset.unsaved ? { value: el.value, start: el.selectionStart, end: el.selectionEnd } : null;
  return { index: [...root.querySelectorAll(CONTROLS)].indexOf(el), typed };
}

function restore(root, { index, typed }) {
  const el = root.querySelectorAll(CONTROLS)[index];
  if (!el) return;
  // The live region may already have focused the same control; its typing still needs putting back.
  const active = document.activeElement;
  if (active !== el && root.contains(active) && active !== root) return;
  if (typed && 'value' in el) {
    el.value = typed.value;
    el.dataset.unsaved = '1';
    try {
      el.setSelectionRange(typed.start, typed.end);
    } catch {
      /* email and number inputs have no selection */
    }
  }
  el.focus({ preventScroll: true });
}

function save(changes, msg = '已保存') {
  app.store.saveSettings(changes);
  toast(msg);
}

/** A text field that saves on change. path: ['school', 'name'] */
function bound(path, opts = {}) {
  const s = app.settings();
  const cur = path.reduce((o, k) => o?.[k], s);
  const i = opts.multiline ? textarea({ value: cur ?? '', rows: 3 }) : textInput({ value: cur ?? '', ...opts });
  i.addEventListener('change', () => {
    // Whole numbers no lower than the field's min: a negative due days would make statements due before they are issued.
    const val = opts.type === 'number' ? Math.max(Number(opts.min) || 0, Math.round(Number(i.value) || 0)) : i.value.trim();
    const patch = path.length === 1 ? { [path[0]]: val } : { [path[0]]: { [path[1]]: val } };
    save(patch);
  });
  return i;
}

const SECTION_VIEWS = {
  school() {
    const s = app.settings();
    const currency = select({
      options: [
        { value: 'CNY', label: 'CNY（人民币）' },
        { value: 'USD', label: 'USD（美元）' },
        { value: 'HKD', label: 'HKD（港币）' },
        { value: 'EUR', label: 'EUR（欧元）' },
        { value: 'GBP', label: 'GBP（英镑）' },
        { value: 'JPY', label: 'JPY（日元）' },
        { value: 'CAD', label: 'CAD（加元）' },
        { value: 'AUD', label: 'AUD（澳元）' },
        { value: 'SGD', label: 'SGD（新加坡元）' },
      ],
      value: s.currency || 'CNY',
    });
    currency.addEventListener('change', () => save({ currency: currency.value }));
    const week = select({ options: [{ value: '1', label: '周一' }, { value: '0', label: '周日' }], value: String(s.weekStart ?? 1) });
    week.addEventListener('change', () => save({ weekStart: Number(week.value) }));
    return [
      card({
        title: '园所详情',
        body: h('div.form-grid', field('园所名称', bound(['school', 'name'], { placeholder: '例如：晴禾托育园' }), { span2: true }), field('联系电话', bound(['school', 'phone'], { type: 'tel' })), field('电子邮箱', bound(['school', 'email'], { type: 'email' })), field('官方网站', bound(['school', 'website'])), field('备案/许可证号', bound(['school', 'licenseNumber'])), field('园所地址', bound(['school', 'address']), { span2: true })),
      }),
      card({ title: '营业时间与区域设置', body: h('div.form-grid', field('开园时间', bound(['hours', 'open'], { type: 'time' })), field('闭园时间', bound(['hours', 'close'], { type: 'time' }), { hint: '超过闭园时间仍未签退的幼儿将在首页醒目提醒。' }), field('币种', currency), field('每周起始日', week)) }),
    ];
  },
  access() {
    return accessCard();
  },
  privacy() {
    const a = app.settings().access || {};
    const sw = (key, label, hint) => {
      const c = h('input', { type: 'checkbox', checked: !!a[key], onChange: () => save({ access: { [key]: c.checked } }) });
      return h('label.switch-row', h('span.grow', h('span.switch-label', label), h('span.hint', hint)), h('span.switch', c));
    };
    return card({
      title: '家长端功能开关',
      body: h(
        'div.switch-list',
        sw('staffOnlyByDefault', '新建照护记录默认仅教职工可见', '由老师确认后再逐条向家长展示。意外事件和喂药记录始终对家长可见。'),
        sw('parentsCanEditInfo', '允许家长更新幼儿健康信息', '包括过敏史、常用药物、病史、家庭医生与住址。'),
        sw('parentsCanReportAbsence', '允许家长提交请假/缺勤报备', '家长可在幼儿入园前通过家长端提前请假。'),
        sw('parentsCanMessage', '允许家长发送消息', '关闭后，家园消息对话对家长将变为只读模式。'),
      ),
    });
  },
  billing() {
    const s = app.settings();
    const late = moneyInput({ cents: s.billing?.lateFeeCents || 0 });
    late.addEventListener('change', () => save({ billing: { lateFeeCents: late.cents } }));
    const msg = textarea({ value: s.billing?.message || '', rows: 3 });
    msg.addEventListener('change', () => save({ billing: { message: msg.value.trim() } }));
    return card({
      title: '账单与收费设置',
      body: h('div.form-grid', field('默认缴费宽限天数', bound(['billing', 'dueDays'], { type: 'number', min: '0' })), field('下一张账单编号', bound(['numbering', 'invoice'], { type: 'number', min: '1' })), field('逾期滞纳金', late, { hint: '需要时可作为明细项手动加入账单。' }), field('账单底部说明', msg, { span2: true, hint: '可填写转账银行账户、收款方式或缴费注意事项。' })),
    });
  },
  lists() {
    const list = (key, label, hint) => {
      const t = textarea({ value: (app.settings()[key] || []).join('\n'), rows: 6 });
      t.addEventListener('change', () => {
        const items = [...new Set(t.value.split('\n').map((x) => x.trim()).filter(Boolean))];
        if (items.length) return save({ [key]: items });
        // Meals, reasons, and incident types are picked from these lists, so one cannot be emptied.
        t.value = (app.settings()[key] || []).join('\n');
        delete t.dataset.unsaved;
        toast(`${label}至少需要保留一项，未保存修改。`, { type: 'error' });
      });
      return field(label, t, { hint });
    };
    return card({ title: '常用选项列表', body: h('div.form-grid', list('mealTypes', '餐次名称', '每行一项，按每日时间顺序排列。'), list('absenceReasons', '请假/缺勤原因', '每行一项。'), list('incidentTypes', '意外事件类型', '每行一项。')) });
  },
  kiosk() {
    const s = app.settings();
    const pin = textInput({ type: 'password', inputmode: 'numeric', maxlength: '4', pattern: '[0-9]{4}', placeholder: '4 位数字', autocomplete: 'new-password' });
    return card({
      title: '自助签到台',
      body: h(
        'div.stack',
        h('p', '在门口放置一台平板并打开自助签到台，家长即可凭各自的 4 位 PIN 码自助办理入园签到与离园签退。每位家长的 PIN 码可在幼儿档案的“家长”标签页中查看。'),
        h('div.row', h('a.btn.primary', { href: '#/kiosk' }, icon('tablet', 16), '打开自助签到台')),
        field('退出签到台 PIN 码', h('div.row', pin, h('button.btn', { type: 'button', onClick: async () => { if (!/^\d{4}$/.test(pin.value)) return toast('请输入 4 位数字。', { type: 'error' }); save({ kioskPinHash: await sha256Hex(pin.value) }, '已设置退出 PIN 码'); pin.value = ''; } }, '设置 PIN 码'), s.kioskPinHash ? h('button.btn.ghost', { type: 'button', onClick: () => save({ kioskPinHash: '' }, '已移除退出 PIN 码') }, '移除') : null), { hint: s.kioskPinHash ? '退出签到台模式时需要输入此 PIN 码。' : '选填。如未设置，任何人都可以直接退出签到台。' }),
      ),
    });
  },
  profile() {
    const store = app.store;
    const g = store.get('guardians', app.me.guardianId);
    if (!g) return card({ title: '我的联系方式', body: h('p.subtle', '园所尚未将您的账号关联到家长档案。') });
    const inp = (k, type) => {
      const i = textInput({ value: g[k] || '', type });
      i.addEventListener('change', () => (store.patch('guardians', g.id, { [k]: i.value.trim() }), toast('已保存')));
      return i;
    };
    return card({ title: '我的联系方式', body: h('div.stack', h('p.subtle', `${personName(g)}${g.relation ? `（${g.relation}）` : ''}。园所将通过以下方式与您联系。`), h('div.form-grid', field('电话', inp('phone', 'tel')), field('邮箱', inp('email', 'email'))), g.pin ? h('p', '您的签到台 PIN 码：', h('strong.pin', g.pin)) : null) });
  },
  appearance() {
    return card({
      title: '外观主题',
      body: h('div.field', h('span.field-label', '配色主题'), segmented({ label: '配色主题', items: [{ value: 'system', label: '跟随系统', icon: 'monitor' }, { value: 'light', label: '浅色', icon: 'sun' }, { value: 'dark', label: '深色', icon: 'moon' }], value: getThemeMode(), onChange: (v) => setThemeMode(v) })),
    });
  },
  data() {
    return [
      card({
        title: '数据备份与恢复',
        body: h('div.stack', h('p', '将园所全部数据（幼儿、家长、教职工、考勤、照护记录、家园消息与账单）打包导出为单个文件。不含照片和附件文件。'), h('div.row', h('button.btn', { type: 'button', onClick: exportBackup }, icon('download', 16), '下载备份'), h('button.btn', { type: 'button', onClick: importBackup }, icon('upload', 16), '从备份恢复'))),
      }),
      app.store.all('students').length === 0 && !app.demo
        ? card({ title: '使用示例数据体验', body: h('div.stack', h('p', '向当前空白园所填充一份完整的示例托育园数据以便体验，之后可通过恢复空白备份清除。'), h('div.row', h('button.btn', { type: 'button', onClick: loadSample }, icon('sprout', 16), '加载示例数据'))) })
        : null,
    ];
  },
  about() {
    return card({
      title: '关于',
      body: h(
        'div.stack',
        h('p', '幼托管理（Childcare）是一款免费开源的托育/幼教园所管理应用，所有数据均保存在您的本地账户中。'),
        h('div.notice.warning', icon('warning'), h('span', '本应用仍在持续迭代完善中，请定期下载备份文件以保障数据安全。')),
        h('div.row', h('a.btn', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, icon('github', 16), 'GitHub 开源代码')),
      ),
    });
  },
};

/** Every partition known from the versions, back to the oldest record (and at least two years). */
async function allPartitions() {
  const store = app.store;
  const month = startOfMonth(app.today());
  let oldest = addMonths(month, -23);
  for (const c of COLLECTIONS) {
    for (const r of store.all(c)) {
      for (const d of [r.createdAt, r.date, r.issueDate]) {
        const day = typeof d === 'string' ? d.slice(0, 10) : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day < oldest) oldest = day;
      }
    }
  }
  const keys = [`${PREFIX}meta:m`];
  for (let m = month; m >= startOfMonth(oldest) && keys.length <= 600; m = addMonths(m, -1)) keys.push(monthMetaKey(m.slice(0, 7)));
  // Without the versions the backup would quietly leave out whatever is not loaded here.
  if (!(await store.peekMeta(keys))) throw new Error('无法读取全部历史记录，请检查网络连接后重试。');
  return PARTITIONED.flatMap((b) => store.knownPartitions(b));
}

async function exportBackup() {
  const store = app.store;
  toast('正在生成备份文件...', { type: 'info' });
  try {
    const parts = await allPartitions();
    const data = await store.read(parts);
    const backup = { format: 'childcare-backup', version: 1, exportedAt: new Date().toISOString(), settings: store.state.settings, collections: { ...Object.fromEntries(COLLECTIONS.map((c) => [c, store.all(c)])), ...data } };
    downloadText(`childcare-backup-${app.today()}.json`, JSON.stringify(backup), 'application/json');
    toast('备份文件已下载');
  } catch (err) {
    toast(err.message || '无法创建备份文件。', { type: 'error' });
  }
}

function importBackup() {
  const input = h('input', { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return toast('无法解析该文件。', { type: 'error' });
    }
    if (data?.format !== 'childcare-backup' || !data.collections) return toast('该文件不是有效的幼托管理备份文件。', { type: 'error' });
    const n = Object.values(data.collections).reduce((s, l) => s + (Array.isArray(l) ? l.length : 0), 0);
    const ok = await confirmDialog({ title: '确认恢复此备份？', message: `将从备份中导入或覆盖 ${n} 条记录。备份中未包含的现有记录将保持不变。`, confirmLabel: '确认恢复', danger: true });
    if (!ok) return;
    const store = app.store;
    for (const [name, list] of Object.entries(data.collections)) {
      if (!Array.isArray(list) || !list.length) continue;
      try {
        store.bulkPut(name, list.filter((r) => r && r.id));
      } catch {
        /* unknown collection in a newer backup */
      }
    }
    if (data.settings) store.saveSettings(data.settings);
    toast(`已恢复 ${n} 条记录`);
  });
  input.click();
}

async function loadSample() {
  const { buildSampleData } = await import('../core/sample.js');
  const sample = buildSampleData(app.today());
  const store = app.store;
  for (const [name, list] of Object.entries(sample.collections)) store.bulkPut(name, list);
  store.saveSettings({ ...sample.settings, school: { ...sample.settings.school } });
  toast('已加载示例园所数据');
  navigate('/');
}
