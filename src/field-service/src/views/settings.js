/** Settings: business, products and services, team, taxes, documents, data. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { pageHeader, field, textInput, textarea, select, moneyInput, segmented, avatar, emptyState, moreButton, statusPill } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { getThemeMode, setThemeMode } from '../ui/theme.js';
import { navigate } from '../ui/router.js';
import { showShortcuts } from '../ui/shell.js';
import { PAYMENT_TERMS, defaultSettings } from '../core/settings.js';
import { TEAM_COLORS, pluralize } from '../core/format.js';
import { parseMoney, parseDecimal } from '../core/money.js';
import { COLLECTIONS } from '../core/store.js';
import { validateBackup } from '../core/backup.js';
import { removeTeamMember } from '../core/workflow.js';
import { toLocalStamp } from './timesheets-core.js';
import { money } from './common.js';
import { tagInput } from './client-form.js';
import { downloadText } from '../core/csv.js';
import { newId } from '../core/ids.js';
import { teamAccessCard } from './team-access.js';
import { deleteAttachments } from '../files.js';

const REPO_URL = 'https://github.com/heyputer/everything';

const SECTIONS = [
  { id: 'business', label: '企业信息', icon: 'building' },
  { id: 'products', label: '产品与服务', icon: 'package' },
  { id: 'team', label: '团队成员', icon: 'users' },
  { id: 'taxes', label: '税率', icon: 'percent' },
  { id: 'documents', label: '报价单与发票', icon: 'file' },
  { id: 'lists', label: '选项列表', icon: 'list' },
  { id: 'appearance', label: '外观', icon: 'palette' },
  { id: 'data', label: '数据管理', icon: 'database' },
  { id: 'about', label: '关于', icon: 'info' },
];

// Set by the section on screen that has a form, to warn before its unsaved
// edits are lost by leaving the page.
let unsaved = null;

/**
 * The settings in `next` that differ from `before`. A form saves only these,
 * so it cannot put back an older value of a setting someone changed on
 * another device while the form was open.
 */
function changedSettings(next, before) {
  const out = {};
  for (const [k, v] of Object.entries(next)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const sub = changedSettings(v, before?.[k] || {});
      if (Object.keys(sub).length) out[k] = sub;
    } else if (JSON.stringify(v) !== JSON.stringify(before?.[k])) out[k] = v;
  }
  return out;
}

/** Tracks a settings form's edits; call the returned function after saving. */
function trackForm(form) {
  const values = () => JSON.stringify([...new FormData(form)]);
  let saved = values();
  unsaved = () => values() !== saved;
  return () => (saved = values());
}

export function render(ctx) {
  unsaved = null;
  const section = SECTIONS.some((s) => s.id === ctx.params.section) ? ctx.params.section : 'business';
  const meta = SECTIONS.find((s) => s.id === section);
  // Forms are not live (a sync must never wipe what someone is typing).
  const WATCH = { products: ['products', 'settings'], team: ['team'], taxes: ['settings'], data: [...COLLECTIONS, 'settings'] };
  const content = ctx.live(() => RENDER[section](), WATCH[section] || []);
  const nav = h(
    'nav.settings-nav',
    { 'aria-label': '设置分类' },
    SECTIONS.map((s) => h('a', { href: `#/settings/${s.id}`, 'aria-current': s.id === section ? 'page' : null }, icon(s.icon, 17), s.label)),
  );
  requestAnimationFrame(() => nav.querySelector('[aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' }));
  return {
    node: h('div.page', pageHeader({ title: '设置' }), h('div.settings-layout', nav, h('div.stack', { style: { gap: '16px', minWidth: '0' } }, h('h2.sr-only', meta.label), content))),
    title: `${meta.label} · 设置`,
    dirty: () => !!unsaved?.(),
  };
}

// ---------------------------------------------------------------------------

function saveBar(onSave) {
  return h('div.row', { style: { justifyContent: 'flex-end' } }, h('button.btn.primary', { type: 'submit' }, '保存更改'));
}

function businessSection() {
  const s = app.settings();
  const c = s.company;
  const f = (label, key, opts = {}) => field(label, textInput({ name: key, value: c[key] || '', type: opts.type || 'text', autocomplete: opts.ac || 'off' }), { span2: opts.span2 });
  const form = h(
    'form.stack',
    { novalidate: true, style: { gap: '16px' } },
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '企业资料')),
      h(
        'div.card-body.stack',
        h('p.subtle', '将展示在报价单与发票的抬头中。'),
        h(
          'div.form-grid',
          f('企业名称', 'name', { span2: true, ac: 'organization' }),
          f('联系电话', 'phone', { type: 'tel', ac: 'tel' }),
          f('电子邮箱', 'email', { type: 'email', ac: 'email' }),
          f('官方网站', 'website', { ac: 'url' }),
          f('税号或营业执照号', 'taxId'),
          field('企业地址', textarea({ name: 'address', value: c.address || '', rows: 2, autocomplete: 'street-address' }), { span2: true }),
        ),
      ),
    ),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '地区与排班')),
      h(
        'div.card-body.form-grid',
        field('默认货币', select({ name: 'currency', value: s.currency, options: ['CNY', 'USD', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'ZAR', 'INR', 'MXN', 'BRL', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK'].map((x) => ({ value: x, label: x })) })),
        field('每周起始日', select({ name: 'weekStart', value: String(s.weekStart || 0), options: [{ value: '0', label: '星期日' }, { value: '1', label: '星期一' }, { value: '6', label: '星期六' }] })),
        field('工作日开始时间', textInput({ name: 'workStart', type: 'time', value: s.workday?.start || '07:00' })),
        field('工作日结束时间', textInput({ name: 'workEnd', type: 'time', value: s.workday?.end || '18:00' })),
      ),
    ),
    saveBar(),
  );
  const read = () => {
    const fd = new FormData(form);
    const g = (k) => String(fd.get(k) || '').trim();
    return {
      company: { name: g('name'), phone: g('phone'), email: g('email'), website: g('website'), taxId: g('taxId'), address: g('address') },
      currency: g('currency'),
      weekStart: Number(g('weekStart')),
      workday: { start: g('workStart') || '07:00', end: g('workEnd') || '18:00' },
    };
  };
  let shown = read();
  const markSaved = trackForm(form);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const next = read();
    app.store.saveSettings(changedSettings(next, shown));
    shown = next;
    markSaved();
    toast('企业设置已保存');
  });
  return form;
}

function productsSection() {
  const store = app.store;
  const list = [...store.all('products')].sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name));
  return h(
    'section.card',
    h('div.card-head', h('h2.grow', '产品与服务', h('span.count', ` ${list.length}`)), h('button.btn.sm.primary', { type: 'button', onClick: () => productDialog() }, icon('plus', 14), '添加项目')),
    h(
      'div.card-body.flush',
      list.length
        ? h(
            'div.table-wrap',
            { tabindex: '0', role: 'region', 'aria-label': '产品与服务' },
            h(
              'table.table',
              h('caption.sr-only', '产品与服务'),
              h('thead', h('tr', h('th', { scope: 'col' }, '名称'), h('th', { scope: 'col' }, '类型'), h('th.r', { scope: 'col' }, '单价'), h('th.r', { scope: 'col' }, '成本'), h('th.r', { scope: 'col' }, '毛利率'), h('th.r', { scope: 'col' }, h('span.sr-only', '操作')))),
              h(
                'tbody',
                list.map((p) =>
                  h(
                    'tr',
                    h('td', h('button.link-btn', { type: 'button', style: { color: 'var(--text)', textAlign: 'left' }, onClick: () => productDialog(p) }, p.name), p.active === false ? h('span.pill.plain', { style: { marginLeft: '8px' } }, '已停用') : null, p.description ? h('div.sub.truncate', { style: { maxWidth: '420px' } }, p.description) : null),
                    h('td', p.kind === 'product' ? '产品' : '服务'),
                    h('td.r.money', money(p.unitPrice)),
                    h('td.r.money.subtle', p.unitCost ? money(p.unitCost) : '-'),
                    h('td.r', p.unitPrice ? `${Math.round(((p.unitPrice - (p.unitCost || 0)) / p.unitPrice) * 100)}%` : '-'),
                    h(
                      'td.r',
                      moreButton(
                        (btn) =>
                          openMenu(
                            btn,
                            [
                              { label: '编辑', icon: 'pencil', run: () => productDialog(p) },
                              { label: p.active === false ? '启用' : '停用', icon: 'archive', run: () => store.patch('products', p.id, { active: p.active === false }) },
                              {
                                label: '删除',
                                icon: 'trash',
                                danger: true,
                                run: async () => {
                                  if (!(await confirmDialog({ title: `删除 ${p.name}？`, message: '已有报价单、工单和发票中的该项目副本不受影响。', confirmLabel: '删除', danger: true }))) return;
                                  const removed = store.remove('products', p.id);
                                  toast('项目已删除', { action: { label: '撤销', run: () => store.restore('products', removed) } });
                                },
                              },
                            ],
                            { align: 'end' },
                          ),
                        `${p.name} 的操作`,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          )
        : emptyState({ compact: true, icon: 'package', title: '建立您的价目表', text: '保存常用项目后，在创建报价单、工单和发票时可自动填充名称、说明与单价。', actions: [h('button.btn.primary', { type: 'button', onClick: () => productDialog() }, icon('plus', 16), '添加项目')], headingLevel: 3 }),
    ),
  );
}

function productDialog(p = null) {
  return formDialog({
    title: p ? '编辑项目' : '新建产品或服务',
    submitLabel: p ? '保存' : '添加项目',
    body: h(
      'div.form-grid',
      field('名称', textInput({ name: 'name', value: p?.name || '', required: true }), { span2: true }),
      field('类型', select({ name: 'kind', value: p?.kind || 'service', options: [{ value: 'service', label: '服务' }, { value: 'product', label: '产品' }] })),
      h('div.field', h('span.field-label', '税务'), h('label.check', { style: { minHeight: '38px' } }, h('input', { type: 'checkbox', name: 'taxable', checked: p ? p.taxable !== false : true }), '应税')),
      field('单价', moneyInput({ name: 'price', cents: p?.unitPrice || 0 })),
      field('单位成本', moneyInput({ name: 'cost', cents: p?.unitCost || 0 }), { hint: '用于利润估算，不会向客户展示。' }),
      field('说明', textarea({ name: 'description', value: p?.description || '', rows: 3 }), { span2: true }),
    ),
    onSubmit: (fd) => {
      const rec = {
        ...(p || { active: true }),
        name: String(fd.get('name')).trim(),
        kind: String(fd.get('kind')),
        taxable: fd.get('taxable') === 'on',
        unitPrice: parseMoney(String(fd.get('price'))) ?? 0,
        unitCost: parseMoney(String(fd.get('cost'))) ?? 0,
        description: String(fd.get('description') || '').trim(),
      };
      app.store.put('products', rec);
      toast(p ? '项目已更新' : `已添加 ${rec.name}`);
    },
  });
}

function teamSection() {
  const store = app.store;
  const list = [...store.all('team')].sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name));
  return h(
    'div.stack',
    { style: { gap: '16px' } },
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '团队成员', h('span.count', ` ${list.length}`)), h('button.btn.sm.primary', { type: 'button', onClick: () => memberDialog() }, icon('user-plus', 14), '添加成员')),
      h(
        'div.card-body.flush',
        list.length
          ? h(
              'ul.list',
              list.map((m) =>
                h(
                  'li',
                  h(
                    'div.list-item',
                    avatar(m.name, { color: m.color }),
                    h('div.grow', { style: { minWidth: '0' } }, h('div.title', m.name, m.active === false ? h('span.pill.plain', { style: { marginLeft: '8px' } }, '已停用') : null), h('div.meta.truncate', [ROLE_LABEL[m.role] || '外勤人员', m.email, m.laborRate ? `${money(m.laborRate)}/小时` : ''].filter(Boolean).join(' · '))),
                    h('button.btn.sm', { type: 'button', onClick: () => memberDialog(m) }, '编辑'),
                  ),
                ),
              ),
            )
          : emptyState({ compact: true, icon: 'users', title: '添加您的团队成员', text: '为成员指派上门任务、设置日程标识色并记录工时。', headingLevel: 3 }),
      ),
    ),
    h('p.subtle', { style: { fontSize: '13px' } }, '团队成员用于日程排班与工时统计。如需让成员使用各自账户登录本应用，请在下方开启“团队登录”。'),
    teamAccessCard(),
  );
}

const ROLE_LABEL = { owner: '所有者', admin: '内勤主管', worker: '外勤人员' };

function memberDialog(m = null) {
  const store = app.store;
  let color = m?.color || TEAM_COLORS[store.all('team').length % TEAM_COLORS.length];
  const swatches = h(
    'div.color-swatches',
    { role: 'radiogroup', 'aria-label': '日程标识色' },
    TEAM_COLORS.map((c, i) =>
      h('button', {
        type: 'button',
        role: 'radio',
        'aria-checked': String(c === color),
        'aria-label': `颜色 ${i + 1}`,
        style: { '--sw': c },
        onClick: (e) => {
          color = c;
          for (const b of swatches.children) b.setAttribute('aria-checked', String(b === e.currentTarget));
        },
      }),
    ),
  );
  return formDialog({
    title: m ? `编辑 ${m.name}` : '添加团队成员',
    submitLabel: m ? '保存' : '添加成员',
    body: h(
      'div.form-grid',
      field('姓名', textInput({ name: 'name', value: m?.name || '', required: true, autocomplete: 'name' }), { span2: true }),
      field('电子邮箱', textInput({ name: 'email', type: 'email', value: m?.email || '' })),
      field('联系电话', textInput({ name: 'phone', type: 'tel', value: m?.phone || '' })),
      field('角色', select({ name: 'role', value: m?.role || 'worker', options: Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label })) })),
      field('时薪成本', moneyInput({ name: 'rate', cents: m?.laborRate || 0 }), { hint: '用于工单成本核算与工时表' }),
      h('div.field.span-2', h('span.field-label', '日程标识色'), swatches),
      m ? h('label.check.span-2', h('input', { type: 'checkbox', name: 'active', checked: m.active !== false }), '启用（显示在日程表与指派列表中）') : null,
    ),
    extraFooter: m
      ? ({ close }) =>
          h(
            'button.btn.ghost.subtle-danger',
            {
              type: 'button',
              onClick: async () => {
                close();
                if (!(await confirmDialog({ title: `移除 ${m.name}？`, message: '该成员将被移出后续上门安排与日程，若正在打卡将自动签退；历史记录不受影响。如需在报表中保留其信息，建议改为取消“启用”。', confirmLabel: '移除', danger: true }))) return;
                const undo = removeTeamMember(store, m.id, { today: app.today(), stamp: toLocalStamp(new Date()) });
                toast(`已移除 ${m.name}`, { action: { label: '撤销', run: undo } });
              },
            },
            '移除',
          )
      : null,
    onSubmit: (fd) => {
      store.put('team', {
        ...(m || {}),
        name: String(fd.get('name')).trim(),
        email: String(fd.get('email') || '').trim(),
        phone: String(fd.get('phone') || '').trim(),
        role: String(fd.get('role')),
        laborRate: parseMoney(String(fd.get('rate'))) ?? 0,
        color,
        active: m ? fd.get('active') === 'on' : true,
      });
      toast(m ? '成员信息已更新' : '已添加团队成员');
    },
  });
}

function taxesSection() {
  const store = app.store;
  const s = app.settings();
  const taxes = s.taxes || [];
  const edit = (t = null) =>
    formDialog({
      title: t ? '编辑税率' : '新建税率',
      submitLabel: t ? '保存' : '添加税率',
      body: h('div.form-grid', field('名称', textInput({ name: 'name', value: t?.name || '', placeholder: '例如：增值税', required: true })), field('税率 (%)', textInput({ name: 'rate', value: t ? String(t.rate) : '', inputmode: 'decimal', required: true, cls: 'num' }))),
      onSubmit: (fd) => {
        const rate = parseDecimal(String(fd.get('rate')));
        if (rate === null || rate < 0 || rate > 100) {
          toast('请输入 0 至 100 之间的税率', { type: 'error' });
          return false;
        }
        const rec = { id: t?.id || newId(), name: String(fd.get('name')).trim(), rate };
        const next = t ? taxes.map((x) => (x.id === t.id ? rec : x)) : [...taxes, rec];
        store.saveSettings({ taxes: next, defaultTaxId: s.defaultTaxId || (!t && taxes.length === 0 ? rec.id : s.defaultTaxId) });
        toast('税率设置已保存');
      },
    });
  return h(
    'section.card',
    h('div.card-head', h('h2.grow', '税率'), h('button.btn.sm.primary', { type: 'button', onClick: () => edit() }, icon('plus', 14), '添加税率')),
    h(
      'div.card-body.flush',
      taxes.length
        ? h(
            'ul.list',
            taxes.map((t) =>
              h(
                'li',
                h(
                  'div.list-item',
                  h('div.grow', h('div.title', t.name, s.defaultTaxId === t.id ? h('span.pill.accent.plain', { style: { marginLeft: '8px' } }, '默认') : null), h('div.meta', `${t.rate}%`)),
                  s.defaultTaxId === t.id ? null : h('button.btn.sm.ghost', { type: 'button', onClick: () => store.saveSettings({ defaultTaxId: t.id }) }, '设为默认'),
                  h('button.btn.sm', { type: 'button', onClick: () => edit(t) }, '编辑'),
                  h(
                    'button.icon-btn.sm',
                    {
                      type: 'button',
                      'aria-label': `删除 ${t.name}`,
                      onClick: async () => {
                        if (!(await confirmDialog({ title: `删除 ${t.name}？`, message: '已使用该税率的单据将保留原税率。', confirmLabel: '删除', danger: true }))) return;
                        store.saveSettings({ taxes: taxes.filter((x) => x.id !== t.id), defaultTaxId: s.defaultTaxId === t.id ? null : s.defaultTaxId });
                      },
                    },
                    icon('trash', 15),
                  ),
                ),
              ),
            ),
          )
        : emptyState({ compact: true, icon: 'percent', title: '暂无税率', text: '添加您的常用税率，默认税率会自动应用到新建的报价单、工单和发票。', headingLevel: 3 }),
    ),
  );
}

function documentsSection() {
  const s = app.settings();
  const form = h(
    'form.stack',
    { novalidate: true, style: { gap: '16px' } },
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '报价单')),
      h(
        'div.card-body.form-grid',
        field('默认有效期（天）', textInput({ name: 'validDays', type: 'number', min: 1, value: String(s.quotes.validDays || 30), cls: 'num' })),
        field('下一份报价单编号', textInput({ name: 'nQuote', type: 'number', min: 1, value: String(s.numbering?.quote || 1), cls: 'num' }), { hint: '当高于现有最大编号时生效' }),
        field('默认客户附言', textarea({ name: 'qMessage', value: s.quotes.message || '', rows: 3 }), { span2: true }),
        field('默认服务条款', textarea({ name: 'qDisclaimer', value: s.quotes.disclaimer || '', rows: 3 }), { span2: true }),
      ),
    ),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '发票')),
      h(
        'div.card-body.form-grid',
        field('默认付款条款', select({ name: 'terms', value: s.invoices.terms, options: PAYMENT_TERMS.filter((t) => t.id !== 'custom').map((t) => ({ value: t.id, label: t.label })) })),
        field('下一张发票编号', textInput({ name: 'nInvoice', type: 'number', min: 1, value: String(s.numbering?.invoice || 1), cls: 'num' })),
        field('默认客户附言', textarea({ name: 'iMessage', value: s.invoices.message || '', rows: 3 }), { span2: true }),
        field('付款说明与备注', textarea({ name: 'iDisclaimer', value: s.invoices.disclaimer || '', rows: 3, placeholder: '例如：请通过银行转账至...' }), { span2: true }),
      ),
    ),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '工单')),
      h(
        'div.card-body.form-grid',
        field('默认开票提醒', select({ name: 'billing', value: s.jobs?.defaultBilling || 'on_completion', options: [{ value: 'on_completion', label: '工单完成后开票' }, { value: 'per_visit', label: '每次上门后开票' }, { value: 'none', label: '不提醒开票' }] })),
        field('下一个工单编号', textInput({ name: 'nJob', type: 'number', min: 1, value: String(s.numbering?.job || 1), cls: 'num' })),
      ),
    ),
    saveBar(),
  );
  const read = () => {
    const fd = new FormData(form);
    const g = (k) => String(fd.get(k) || '');
    const n = (k) => Math.max(1, Math.floor(Number(g(k)) || 1));
    return {
      quotes: { validDays: n('validDays'), message: g('qMessage'), disclaimer: g('qDisclaimer') },
      invoices: { terms: g('terms'), message: g('iMessage'), disclaimer: g('iDisclaimer') },
      jobs: { defaultBilling: g('billing') },
      numbering: { quote: n('nQuote'), invoice: n('nInvoice'), job: n('nJob') },
    };
  };
  let shown = read();
  const markSaved = trackForm(form);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const next = read();
    app.store.saveSettings(changedSettings(next, shown));
    shown = next;
    markSaved();
    toast('单据设置已保存');
  });
  return form;
}

function listsSection() {
  const store = app.store;
  const s = app.settings();
  const sources = [...(s.leadSources || [])];
  const cats = [...(s.expenseCategories || [])];
  const srcInput = tagInput(sources);
  const catInput = tagInput(cats);
  const values = () => JSON.stringify([sources, cats, ...[srcInput, catInput].map((x) => x.querySelector('input').value.trim())]);
  let saved = values();
  unsaved = () => values() !== saved;
  let shown = { leadSources: [...sources], expenseCategories: [...cats] };
  const save = () => {
    const next = { leadSources: [...sources], expenseCategories: [...cats] };
    store.saveSettings(changedSettings(next, shown));
    shown = next;
    saved = values();
    toast('选项列表已保存');
  };
  return h(
    'section.card',
    h('div.card-head', h('h2.grow', '选项列表')),
    h('div.card-body.stack', field('客户来源', srcInput, { hint: '新客户了解您业务的渠道' }), field('费用分类', catInput), h('div.row', { style: { justifyContent: 'flex-end' } }, h('button.btn.primary', { type: 'button', onClick: save }, '保存列表'))),
  );
}

function appearanceSection() {
  return h(
    'section.card',
    h('div.card-head', h('h2.grow', '外观')),
    h(
      'div.card-body.stack',
      h('div.field', h('span.field-label', '主题'), segmented({ label: '主题', value: getThemeMode(), items: [{ value: 'system', label: '跟随系统', icon: 'monitor' }, { value: 'light', label: '浅色', icon: 'sun' }, { value: 'dark', label: '深色', icon: 'moon' }], onChange: (v) => setThemeMode(v) })),
      h('p.subtle', '选择“跟随系统”将自动适配当前设备外观，此偏好仅保存在当前设备上。'),
      h('div', h('button.btn', { type: 'button', onClick: () => showShortcuts() }, icon('keyboard', 16), '快捷键')),
    ),
  );
}

function dataSection() {
  const store = app.store;
  const s = app.settings();
  const counts = COLLECTIONS.map((c) => [c, store.all(c).length]);
  const total = counts.reduce((a, [, n]) => a + n, 0);
  const hasSample = COLLECTIONS.some((c) => store.all(c).some((r) => r.sample));

  const exportJSON = () => {
    const data = { format: 'field-service-backup', version: 1, exportedAt: new Date().toISOString(), settings: s, collections: Object.fromEntries(COLLECTIONS.map((c) => [c, store.all(c)])) };
    downloadText(`field-service-backup-${app.today()}.json`, JSON.stringify(data, null, 1), 'application/json');
    toast('备份已下载');
  };

  const importJSON = () => {
    const input = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        toast('该文件不是有效的 JSON 格式。', { type: 'error' });
        return;
      }
      // Check everything first, so a damaged file cannot leave a half-replaced account.
      const problem = validateBackup(data);
      if (problem) {
        toast(problem, { type: 'error' });
        return;
      }
      const n = Object.values(data.collections).reduce((a, l) => a + (Array.isArray(l) ? l.length : 0), 0);
      const ok = await confirmDialog({ title: '恢复此备份？', message: `此操作将使用备份中的 ${pluralize(n, '条记录')}替换您当前账户中的全部内容（共 ${pluralize(total, '条记录')}）。`, confirmLabel: '替换并恢复', danger: true });
      if (!ok) return;
      for (const c of COLLECTIONS) {
        store.bulkRemove(c, store.all(c).map((r) => r.id));
        if (Array.isArray(data.collections[c])) store.bulkPut(c, data.collections[c]);
      }
      if (data.settings) store.saveSettings({ ...data.settings, onboarded: true });
      toast(`已恢复 ${pluralize(n, '条记录')}`);
    });
    document.body.append(input);
    input.click();
  };

  let adding = false;
  const loadSample = async () => {
    // Loading the sample data takes a moment; a second click must not add it twice.
    if (adding) return;
    adding = true;
    try {
      if (total && !(await confirmDialog({ title: '添加示例数据？', message: '示例客户、工单和发票将与您现有记录并存，随时可在此处一键清除。', confirmLabel: '添加示例数据' }))) return;
      await addSample();
    } finally {
      adding = false;
    }
  };

  const addSample = async () => {
    const { buildSampleData } = await import('../core/sample.js');
    const data = buildSampleData(app.today());
    for (const [c, recs] of Object.entries(data.collections)) {
      // Number sample quotes, jobs and invoices after your own, never as duplicates of them.
      const offset = store.all(c).reduce((max, r) => Math.max(max, Number(r.number) || 0), 0);
      store.bulkPut(c, recs.map((r) => ({ ...r, ...(r.number ? { number: r.number + offset } : null), sample: true })));
    }
    if (!s.company.name) store.saveSettings({ company: data.settings.company });
    toast('示例数据已添加');
  };

  const clearSample = async () => {
    if (!(await confirmDialog({ title: '清除示例数据？', message: '仅删除来自示例数据的记录，您自己创建的记录将完好保留。', confirmLabel: '清除示例数据', danger: true }))) return;
    const removed = COLLECTIONS.flatMap((c) => store.all(c).filter((r) => r.sample));
    for (const c of COLLECTIONS) store.bulkRemove(c, store.all(c).filter((r) => r.sample).map((r) => r.id));
    deleteFilesOf(removed);
    // The sample business details go too, unless you have changed them since.
    const { buildSampleData } = await import('../core/sample.js');
    const sampleCompany = buildSampleData(app.today()).settings.company;
    const company = app.settings().company;
    if (company.name === sampleCompany.name && company.email === sampleCompany.email) store.saveSettings({ company: defaultSettings().company });
    toast('示例数据已清除');
  };

  const deleteAll = async () => {
    const ok = await confirmDialog({ title: '清空所有数据？', message: `此操作将永久删除全部 ${total} 条记录并重置所有设置。如有需要，请先下载备份。`, confirmLabel: '全部删除', danger: true });
    if (!ok) return;
    const removed = COLLECTIONS.flatMap((c) => store.all(c));
    for (const c of COLLECTIONS) store.bulkRemove(c, store.all(c).map((r) => r.id));
    deleteFilesOf(removed);
    store.saveSettings({ ...defaultSettings(), onboarded: true });
    toast('所有数据已清空');
    navigate('/');
  };

  return h(
    'div.stack',
    { style: { gap: '16px' } },
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '您的数据')),
      h(
        'div.card-body.stack',
        h('p.muted', app.demo ? '当前为演示模式，数据不会保存至云端。' : '您的数据保存在本地并在当前设备上缓存，支持离线使用。'),
        h('dl.kv', counts.filter(([, n]) => n).map(([c, n]) => [h('dt', LABELS[c] || c), h('dd', String(n))])),
        h('div.row', { style: { flexWrap: 'wrap' } }, h('button.btn', { type: 'button', onClick: exportJSON }, icon('download', 16), '下载备份'), h('button.btn', { type: 'button', onClick: importJSON }, icon('upload', 16), '从备份恢复')),
        h('p.subtle', { style: { fontSize: '13px' } }, '您也可以在客户、发票、收款、费用、工时表与报表页面分别导出 CSV 表格。'),
      ),
    ),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '示例数据')),
      h('div.card-body.stack', h('p.muted', '通过贴近真实的示例企业体验完整功能，准备正式使用时再一键清除。'), h('div.row', hasSample ? h('button.btn', { type: 'button', onClick: clearSample }, icon('trash', 16), '清除示例数据') : h('button.btn', { type: 'button', onClick: loadSample }, icon('sparkles', 16), '添加示例数据'))),
    ),
    h(
      'section.card',
      { style: { borderColor: 'color-mix(in srgb, var(--danger) 40%, var(--border))' } },
      h('div.card-head', h('h2.grow', '危险操作')),
      h('div.card-body.row', { style: { flexWrap: 'wrap' } }, h('p.grow.muted', '永久删除所有业务记录并恢复默认设置。'), h('button.btn.danger', { type: 'button', onClick: deleteAll }, '清空所有数据')),
    ),
  );
}

/** Delete the photos, documents and receipts of removed records (unless a remaining record uses them). */
function deleteFilesOf(records) {
  deleteAttachments([...records, ...records.filter((r) => r.receipt).map((r) => ({ attachments: [r.receipt] }))]);
}

const LABELS = { clients: '客户', requests: '服务请求', quotes: '报价单', jobs: '工单', invoices: '发票', payments: '收款', expenses: '费用', timeEntries: '工时记录', events: '任务与日程', team: '团队成员', products: '产品与服务' };

function aboutSection() {
  return h(
    'section.card',
    h('div.card-head', h('h2.grow', '关于现场服务')),
    h(
      'div.card-body.stack',
      h('div.row', h('img', { src: './icons/icon-192.png', alt: '', width: 48, height: 48, style: { borderRadius: '12px' } }), h('div', h('div', { style: { fontWeight: '700', fontSize: '16px' } }, '现场服务'), h('div.subtle', '早期测试版'))),
      h('p.muted', '免费开源的现场服务管理系统，隶属于 Everything 项目，基于原生 JavaScript 与 Puter 构建。'),
      h('div.notice.warning', icon('warning'), h('span', '本应用目前处于早期开发阶段，功能可能调整且存在数据丢失风险，请及时做好备份，暂勿用于正式商业账务记录。')),
      h('div.row', { style: { flexWrap: 'wrap' } }, h('a.btn', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, icon('github', 16), 'GitHub 源码'), h('a.btn.ghost', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener noreferrer' }, 'Puter 开发者文档', icon('external', 14))),
    ),
  );
}

const RENDER = {
  business: businessSection,
  products: productsSection,
  team: teamSection,
  taxes: taxesSection,
  documents: documentsSection,
  lists: listsSection,
  appearance: appearanceSection,
  data: dataSection,
  about: aboutSection,
};

export { statusPill };
