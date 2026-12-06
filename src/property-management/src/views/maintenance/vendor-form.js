/** New and edit vendor. */
import { h } from '../../ui/dom.js';
import { app } from '../../app.js';
import { pageHeader, field, textInput, select, emptyState } from '../../ui/components.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { listEditor, addressFields, accountSelect } from '../common.js';
import { expenseAccounts } from '../../core/accounts.js';
import { displayName } from '../../core/format.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('vendors', ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h('div.page', emptyState({ icon: 'truck', title: '未找到该供应商', headingLevel: 1, text: '该供应商可能已被删除。', actions: [h('a.btn.primary', { href: '#/vendors' }, '返回供应商列表')] }));
  }
  const v = existing || { active: true, emails: [], phones: [], address: {} };
  let saved = false;

  const company = textInput({ name: 'company', value: v.company, autocomplete: 'organization', placeholder: '例如：城北水暖维修公司' });
  const first = textInput({ name: 'firstName', value: v.firstName, autocomplete: 'given-name' });
  const last = textInput({ name: 'lastName', value: v.lastName, autocomplete: 'family-name' });
  const cats = app.settings().lists?.vendorCategories || [];
  const category = select({ name: 'category', value: v.category || '', options: [{ value: '', label: '选择分类' }, ...[...new Set([...cats, ...(v.category ? [v.category] : [])])].map((c) => ({ value: c, label: c }))] });
  const expenseIds = new Set(expenseAccounts(store.all('accounts')).map((a) => a.id));
  const account = accountSelect({ name: 'accountId', value: v.accountId || '', empty: '无默认科目', filter: (a) => expenseIds.has(a.id) || a.id === v.accountId });
  const emails = listEditor({ values: v.emails || [], type: 'email', label: '电子邮箱', addLabel: '添加邮箱' });
  const phones = listEditor({ values: v.phones || [], type: 'tel', label: '电话', addLabel: '添加电话' });
  const website = textInput({ name: 'website', value: v.website, type: 'url', placeholder: 'https://' });
  const addr = addressFields(v.address || {});
  const insurance = textInput({ name: 'insuranceExpires', type: 'date', value: v.insuranceExpires || '' });
  const active = h('input', { type: 'checkbox', checked: v.active !== false });
  const error = h('span.error-text', { role: 'alert', hidden: true }, '请输入公司名称或联系人姓名。');

  const values = () => ({
    company: company.value.trim(),
    firstName: first.value.trim(),
    lastName: last.value.trim(),
    category: category.value || null,
    accountId: account.value || null,
    emails: emails.values,
    phones: phones.values,
    website: website.value.trim(),
    address: addr.value(),
    insuranceExpires: insurance.value || null,
    active: active.checked,
  });

  const form = h(
    'form.pm-form',
    { novalidate: true },
    h('section.card', h('div.card-head', h('h2.grow', '供应商信息')), h('div.card-body.stack', h('div.form-grid', field('公司名称', company, { span2: true }), field('联系人名', first), field('联系人姓', last), field('分类', category), field('默认费用科目', account, { hint: '该供应商的账单将默认归入此费用科目。' })), error)),
    h('section.card', h('div.card-head', h('h2.grow', '联系方式')), h('div.card-body', h('div.form-grid', h('div.field', h('span.field-label', '电子邮箱'), emails), h('div.field', h('span.field-label', '电话'), phones), field('网站', website, { span2: true }), addr.node))),
    h('section.card', h('div.card-head', h('h2.grow', '资质与合规')), h('div.card-body.stack', field('保险凭证到期日', insurance, { hint: '到期前 30 天将显示提醒。' }), h('label.check', active, '启用该供应商'))),
    h('div.form-actions', h('div.spacer'), h('a.btn', { href: existing ? `#/vendors/${existing.id}` : '#/vendors' }, '取消'), h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : '添加供应商')),
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = values();
    if (!val.company && !val.firstName && !val.lastName) {
      error.hidden = false;
      company.focus();
      return;
    }
    const rec = store.put('vendors', { ...v, ...val });
    saved = true;
    toast(existing ? '供应商已更新' : `已添加供应商 ${displayName(rec)}`);
    navigate(ctx.query.back ? decodeURIComponent(ctx.query.back).replace(/^#/, '') : `/vendors/${rec.id}`);
  });

  const initial = JSON.stringify(values());
  const title = existing ? `编辑 ${displayName(existing)}` : '新建供应商';
  return {
    node: h('div.page.narrow', pageHeader({ title, crumbs: [{ label: '供应商', href: '#/vendors' }] }), form),
    title,
    dirty: () => !saved && JSON.stringify(values()) !== initial,
  };
}
