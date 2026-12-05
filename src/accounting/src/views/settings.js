/** Settings: company, preferences, closing the books, appearance, and data. */
import { el, download, pickFile, swap } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { field, textInput, textArea, selectInput, dateInput, checkbox, segmented } from '../ui/fields.js';
import { toast, toastError } from '../ui/toast.js';
import { confirmDialog, promptDialog } from '../ui/dialog.js';
import { applyTheme, currentTheme } from '../ui/theme.js';
import { pageHead, tabs, viewState, pageDraft, clearDraft } from './page.js';
import { store } from '../lib/store.js';
import { sdk } from '../lib/puter.js';
import { exportBackup, restoreBackup, validateBackup, eraseAll } from '../lib/backup.js';
import { loadSample, sampleConflicts } from '../lib/sample.js';
import { monthName, today, formatDate } from '../lib/dates.js';
import { formatMoney } from '../lib/money.js';

const CURRENCIES = [
  ['CNY', 'CNY (人民币 ¥)'],
  ['USD', 'USD (美元 $)'],
  ['EUR', 'EUR (欧元 €)'],
  ['GBP', 'GBP (英镑 £)'],
  ['HKD', 'HKD (港币 HK$)'],
  ['JPY', 'JPY (日元 ¥)'],
  ['CAD', 'CAD (加拿大元 $)'],
  ['AUD', 'AUD (澳大利亚元 $)'],
  ['SGD', 'SGD (新加坡元 $)'],
  ['CHF', 'CHF (瑞士法郎)'],
  ['NZD', 'NZD (新西兰元 $)'],
  ['INR', 'INR (印度卢比 ₹)'],
  ['ZAR', 'ZAR (南非兰特 R)'],
  ['BRL', 'BRL (巴西雷亚尔 R$)'],
];

function section(title, desc, ...children) {
  return el('section.settings-section', {}, el('div.settings-section-head', {}, el('h2', {}, title), desc ? el('p.field-hint', {}, desc) : null), el('div.settings-section-body', {}, children));
}

export function renderSettings(main, route) {
  const st = viewState('settings', { tab: 'company' });
  const s = store.settings;
  const save = (patch, msg = '已保存') => { try { store.saveSettings(patch); toast(msg); return true; } catch (e) { toastError(e); return false; } };
  const rerender = () => renderSettings(main, route);

  let body;
  if (st.tab === 'company') {
    const c = pageDraft(route, 'company', () => {
      const draft = structuredClone(s.company || {});
      draft.address = draft.address || {};
      return draft;
    });
    const bind = (obj, key, opts = {}) => { const i = textInput({ value: obj[key] || '', type: opts.type || 'text', autocomplete: opts.ac || 'off' }); i.addEventListener('input', () => { obj[key] = i.value; }); return i; };
    body = el('form.stack', { onsubmit: (e) => { e.preventDefault(); if (save({ company: c }, '企业信息已保存')) clearDraft(route, 'company'); document.dispatchEvent(new CustomEvent('company:changed')); } },
      section('企业名称', '显示在发票、报表和顶部导航栏。',
        el('div.form-grid', {}, field('企业名称', bind(c, 'name', { ac: 'organization' }), { required: true }), field('法定全称', bind(c, 'legalName')), field('统一社会信用代码 / 税号', bind(c, 'taxId')))),
      section('联系方式', null,
        el('div.form-grid', {}, field('企业邮箱', bind(c, 'email', { type: 'email', ac: 'email' })), field('联系电话', bind(c, 'phone', { type: 'tel', ac: 'tel' })), field('企业官网', bind(c, 'website', { type: 'url', ac: 'url' })))),
      section('注册地址', null,
        el('div.form-grid', {}, field('详细地址', bind(c.address, 'line1', { ac: 'address-line1' }), { className: 'span-2' }), field('城市', bind(c.address, 'city')), field('省份/地区', bind(c.address, 'state')), field('邮政编码', bind(c.address, 'zip')), field('国家/地区', bind(c.address, 'country')))),
      el('div', {}, el('button.btn.btn-primary', { type: 'submit' }, '保存企业信息')));
  } else if (st.tab === 'prefs') {
    const terms = selectInput({ options: (s.terms || []).map((t) => [t.id, t.name]), value: s.defaultTerms, ariaLabel: '默认结算条款', onChange: (v) => save({ defaultTerms: v }) });
    const currency = selectInput({ options: CURRENCIES, value: s.currency, ariaLabel: '本位币种', onChange: (v) => save({ currency: v }, '币种设置已更新') });
    const dateStyle = selectInput({ options: [['ymd', 'YYYY-MM-DD (中国标准)'], ['mdy', 'MM/DD/YYYY'], ['dmy', 'DD/MM/YYYY']], value: s.dateStyle, ariaLabel: '日期格式', onChange: (v) => save({ dateStyle: v }, '日期格式已更新') });
    const fy = selectInput({ options: Array.from({ length: 12 }, (_, i) => [String(i + 1), monthName(i + 1)]), value: String(s.fiscalStartMonth), ariaLabel: '会计年度起始月份', onChange: (v) => save({ fiscalStartMonth: +v }) });
    const method = segmented({ options: [['accrual', '权责发生制'], ['cash', '收付实现制']], value: s.accountingMethod, ariaLabel: '报表记账基础', onChange: (v) => save({ accountingMethod: v }) });
    const start = textInput({ value: String(s.invoiceStart || 1001), inputMode: 'numeric' });
    start.addEventListener('change', () => save({ invoiceStart: Math.max(1, parseInt(start.value, 10) || 1001) }));
    const msg = textArea({ value: s.invoiceMessage || '', rows: 2 });
    msg.addEventListener('change', () => save({ invoiceMessage: msg.value }));
    body = el('div.stack', {},
      section('销售设置', '新建销售发票和报价单时的默认参数。',
        el('div.form-grid', {}, field('默认付款条款', terms), field('起始发票编号', start, { hint: '仅在尚无发票时使用，之后将自动从最大编号递增。' }), field('默认发票留言', msg, { className: 'span-2' })),
        checkbox({ checked: !!s.paymentsToUndeposited, label: '将收到的款项先暂存至“未存入款项”科目，以便多笔合并存入银行', onChange: (v) => save({ paymentsToUndeposited: v }) })),
      section('会计核算', null,
        el('div.form-grid', {}, field('会计年度起始月份', fy), field('报表记账基础', method)),
        checkbox({ checked: s.showAccountNumbers !== false, label: '显示会计科目编码', onChange: (v) => save({ showAccountNumbers: v }) })),
      section('币种与格式', '所有金额均按统一的本位币记录。',
        el('div.form-grid', {}, field('本位币种', currency), field('日期格式', dateStyle))),
      section('付款条款', '根据发票或账单日期自动计算到期日。', termsEditor(rerender)));
  } else if (st.tab === 'close') {
    const close = pageDraft(route, 'closeDate', () => ({ value: s.closeDate }));
    const date = dateInput({ value: close.value, ariaLabel: '结账日期', onChange: (v) => { close.value = v; } });
    body = el('div.stack', {},
      section('账簿结账', '锁定指定日期及之前的交易记录，防止已报税或已提交会计师的数据被意外修改。',
        el('div.form-grid', {}, field('结账日期', date)),
        el('div.row', {},
          el('button.btn.btn-primary', { type: 'button', onclick: () => { if (save({ closeDate: date.value || null }, date.value ? `账簿已结账至 ${formatDate(date.value)}` : '账簿已重新开放')) clearDraft(route, 'closeDate'); } }, '保存结账日期'),
          s.closeDate ? el('button.btn', { type: 'button', onclick: () => { if (save({ closeDate: null }, '账簿已重新开放')) clearDraft(route, 'closeDate'); } }, '取消结账（重新开放）') : null),
        s.closeDate ? el('p.banner.banner-info', {}, el('span', { html: icon('lock', 18) }), `日期在 ${formatDate(s.closeDate)} 及之前的交易当前已锁定，无法新增、修改或删除。`) : null));
  } else if (st.tab === 'look') {
    const theme = segmented({ options: [['system', '跟随系统'], ['light', '浅色模式'], ['dark', '深色模式']], value: currentTheme(), ariaLabel: '界面主题', onChange: (v) => { applyTheme(v); save({ theme: v }, '主题已更新'); } });
    body = el('div.stack', {}, section('界面主题', '选择“跟随系统”将自动适配您的设备外观设置。', theme.root));
  } else {
    const stats = store.stats();
    body = el('div.stack', {},
      section('备份账簿数据', '将整个企业账套完整导出为一个 JSON 备份文件。',
        el('div.row', { style: { flexWrap: 'wrap' } },
          el('button.btn', { type: 'button', onclick: () => download(JSON.stringify(exportBackup(store), null, 1), `books-backup-${today()}.json`, 'application/json') }, el('span', { html: icon('download', 16) }), '下载备份文件'),
          el('button.btn', { type: 'button', onclick: async () => {
            try {
              const path = `backups/books-backup-${today()}-${Date.now()}.json`;
              await sdk().fs.write(path, JSON.stringify(exportBackup(store)), { createMissingParents: true });
              toast('备份已保存到本地存储');
            } catch (e) { toastError(`保存失败：${e.message || e}`); }
          } }, el('span', { html: icon('cloud', 16) }), '保存备份到 Puter'),
          el('button.btn', { type: 'button', onclick: restore }, el('span', { html: icon('upload', 16) }), '从备份恢复'))),
      section('示例公司数据', '导入一家设计工作室约九个月的完整业务数据，方便您体验各项功能。',
        el('button.btn', { type: 'button', onclick: async () => {
          const clashes = sampleConflicts(store);
          if (clashes.length) {
            toastError(clashes.length > 3 ? '您的账簿中已包含示例数据。' : `无法导入示例数据：${clashes.join('、')} 已存在于您的账簿中。`);
            return;
          }
          if (store.txns.size && !(await confirmDialog({ title: '导入示例数据？', message: '示例客户、供应商与交易记录将添加到您当前的账簿中。', confirmLabel: '导入示例数据' }))) return;
          try {
            loadSample(store);
            toast('示例公司数据已加载');
          } catch (e) { toastError(e); }
        } }, '加载示例数据')),
      section('清空所有数据', '永久删除所有会计科目、往来单位、交易记录和设置。操作前请先下载备份。',
        el('button.btn.btn-danger', { type: 'button', onclick: async () => {
          const typed = await promptDialog({ title: '确定清空所有数据？', label: '请输入 ERASE 确认操作，此操作不可撤销。', confirmLabel: '确认清空' });
          if (typed !== 'ERASE') { if (typed !== null) toast('未执行清空操作。'); return; }
          eraseAll(store);
          store.saveSettings({ onboarded: false });
          toast('所有数据已清空');
          location.reload();
        } }, '清空所有数据')),
      section('账簿信息统计', null,
        el('dl.keyval', {},
          el('dt', {}, '会计科目数'), el('dd', {}, String(stats.accounts)),
          el('dt', {}, '往来单位数'), el('dd', {}, String(stats.contacts)),
          el('dt', {}, '交易记录数'), el('dd', {}, String(stats.txns)),
          el('dt', {}, '总账分录数'), el('dd', {}, String(stats.postings)),
          el('dt', {}, '借贷平衡校验'), el('dd', {}, stats.imbalance === 0 ? '借贷完全平衡' : `存在差额 ${formatMoney(stats.imbalance)}`),
          el('dt', {}, '存储位置'), el('dd', {}, '您的本地安全存储空间 ', el('a', { href: 'https://developer.puter.com', target: '_blank', rel: 'noopener' }, '')))));
  }

  swap(main, el('div.page.settings', {},
    pageHead({ title: '系统设置', crumbs: [['系统设置']] }),
    tabs([['company', '企业信息'], ['prefs', '偏好设置'], ['close', '账簿结账'], ['look', '外观主题'], ['data', '数据管理']], st.tab, (k) => { st.tab = k; rerender(); main.querySelector('.tab[aria-selected="true"]')?.focus(); }, { label: '设置分组' }),
    body));
}

function termsEditor(rerender) {
  const list = el('ul.terms-list');
  for (const t of store.settings.terms || []) {
    list.append(el('li', {}, el('span.grow', {}, t.name), el('span.muted', {}, `${t.days} 天`),
      ['due', 'net15', 'net30', 'net60'].includes(t.id) ? null : el('button.icon-btn', { type: 'button', 'aria-label': `移除 ${t.name}`, html: icon('x', 15), onclick: () => { store.saveSettings({ terms: store.settings.terms.filter((x) => x.id !== t.id) }); rerender(); } })));
  }
  const add = el('button.btn.btn-sm', { type: 'button', onclick: async () => {
    const days = await promptDialog({ title: '新增付款条款', label: '开票后多少天内到期？', placeholder: '45' });
    const n = parseInt(days, 10);
    if (!Number.isFinite(n) || n < 0) return;
    store.saveSettings({ terms: [...store.settings.terms, { id: `net${n}`, name: n === 0 ? '见票即付' : `${n} 天内付款`, days: n }].filter((t, i, a) => a.findIndex((x) => x.id === t.id) === i) });
    rerender();
  } }, '添加付款条款');
  return el('div.stack', {}, list, el('div', {}, add));
}

async function restore() {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
    validateBackup(data);
  } catch (e) {
    toastError(e instanceof SyntaxError ? '该文件不是有效的 JSON 格式。' : e.message);
    return;
  }
  const n = Object.values(data.collections || {}).reduce((a, l) => a + l.length, 0);
  const ok = await confirmDialog({ title: '使用此备份替换当前账簿？', message: `当前账簿中的所有数据将被替换为 ${data.exportedAt?.slice(0, 10) || '未知日期'} 的备份（共 ${n} 条记录）。`, confirmLabel: '确认恢复', danger: true });
  if (!ok) return;
  try {
    restoreBackup(store, data);
    toast('备份已成功恢复');
  } catch (e) { toastError(e); }
}
