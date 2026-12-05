/** Customer and vendor forms: a full drawer, and a quick-add dialog for pickers. */
import { el } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';
import { field, textInput, textArea, selectInput, checkbox, segmented } from '../ui/fields.js';
import { combobox } from '../ui/combobox.js';
import { toast } from '../ui/toast.js';
import { store } from '../lib/store.js';
import { ACCOUNT_TYPES } from '../lib/accounts.js';

function addressFields(addr, label) {
  const a = addr || {};
  const f = (k, l, opts = {}) => {
    const i = textInput({ value: a[k] || '', autocomplete: opts.ac || 'off' });
    i.addEventListener('input', () => { a[k] = i.value; });
    return field(l, i, { className: opts.span ? 'span-2' : '' });
  };
  return {
    value: a,
    node: el('fieldset.fieldset', {}, el('legend', {}, label),
      el('div.form-grid', {}, f('line1', '详细地址（街道门牌）', { span: true, ac: 'address-line1' }), f('line2', '补充地址（楼栋/室）', { span: true, ac: 'address-line2' }), f('city', '城市', { ac: 'address-level2' }), f('state', '省/自治区/直辖市', { ac: 'address-level1' }), f('zip', '邮政编码', { ac: 'postal-code' }), f('country', '国家/地区', { ac: 'country-name' }))),
  };
}

/**
 * Open the full customer or vendor drawer. Resolves to the saved contact, or
 * null if cancelled.
 */
export function openContactForm({ kind = 'customer', contact = null, name = '' } = {}) {
  return new Promise((resolve) => {
    const c = contact ? structuredClone(contact) : { kind, displayName: name, active: true, terms: store.settings.defaultTerms };
    let dirty = false;
    let saved = null;
    const touch = () => { dirty = true; };
    const bind = (key, opts = {}) => {
      const i = opts.area ? textArea({ value: c[key] || '', rows: 3 }) : textInput({ value: c[key] || '', type: opts.type || 'text', autocomplete: opts.ac || 'off', inputMode: opts.inputMode });
      i.addEventListener('input', () => { c[key] = i.value; touch(); if (opts.after) opts.after(); });
      return i;
    };
    const display = bind('displayName');
    const suggest = () => {
      if (c._displayEdited) return;
      const auto = c.company || [c.firstName, c.lastName].filter(Boolean).join(' ');
      if (auto) { c.displayName = auto; display.value = auto; }
    };
    display.addEventListener('input', () => { c._displayEdited = true; });
    if (contact) c._displayEdited = true;
    const bill = addressFields(c.billAddr || (c.billAddr = {}), '账单/开票地址');
    const ship = addressFields(c.shipAddr || (c.shipAddr = {}), '收货地址');
    const sameBox = checkbox({ checked: c.shipSame !== false, label: '与开票地址相同', onChange: (v) => { c.shipSame = v; ship.node.hidden = v; touch(); } });
    ship.node.hidden = c.shipSame !== false;

    const terms = selectInput({ options: [['', '无'], ...(store.settings.terms || []).map((t) => [t.id, t.name])], value: c.terms || '', onChange: (v) => { c.terms = v || null; touch(); } });
    const kindToggle = segmented({ options: [['customer', '客户'], ['vendor', '供应商']], value: c.kind, ariaLabel: '类型', onChange: (v) => { c.kind = v; touch(); renderKind(); } });
    const defaultAcct = combobox({
      value: c.defaultAccountId || null,
      placeholder: '选择费用分类',
      ariaLabel: '默认费用分类',
      labelOf: (id) => store.accountName(id),
      options: () => store.chart().map((r) => r.account).filter((a) => ['expense', 'cogs', 'otherExpense', 'fixedAsset', 'otherCurrentAsset'].includes(a.type)).map((a) => ({ id: a.id, label: store.accountName(a.id), group: ACCOUNT_TYPES[a.type].label })),
      onChange: (v) => { c.defaultAccountId = v; touch(); },
    });
    const taxable = checkbox({ checked: c.taxable !== false, label: '该客户为应税客户', onChange: (v) => { c.taxable = v; touch(); } });
    const kindExtras = el('div.form-grid');
    function renderKind() {
      kindExtras.replaceChildren();
      if (c.kind === 'vendor') {
        kindExtras.append(field('默认费用分类', defaultAcct, { hint: '为此供应商新建费用或账单时将自动带出该分类。' }), field('统一社会信用代码/税号', bind('taxId')), field('往来账号', bind('accountNo'), { hint: '您在该供应商处的客户账号' }));
      } else {
        kindExtras.append(el('div.field.span-2', {}, taxable));
      }
    }
    renderKind();
    const active = checkbox({ checked: c.active !== false, label: '启用状态', onChange: (v) => { c.active = v; touch(); } });

    const body = el('div.stack', {},
      contact ? null : field('往来类型', kindToggle),
      el('fieldset.fieldset', {}, el('legend', {}, '名称与联系方式'),
        el('div.form-grid', {},
          field('名', bind('firstName', { ac: 'given-name', after: suggest })),
          field('姓', bind('lastName', { ac: 'family-name', after: suggest })),
          field('公司名称', bind('company', { ac: 'organization', after: suggest }), { className: 'span-2' }),
          field('显示名称', display, { required: true, className: 'span-2', hint: '在单据与列表中显示的名称。' }),
          field('电子邮箱', bind('email', { type: 'email', ac: 'email' })),
          field('联系电话', bind('phone', { type: 'tel', ac: 'tel' })),
          field('手机号码', bind('mobile', { type: 'tel' })),
          field('网站', bind('website', { type: 'url', ac: 'url' })))),
      bill.node,
      el('div', {}, sameBox),
      ship.node,
      el('fieldset.fieldset', {}, el('legend', {}, '结算信息'), el('div.form-grid', {}, field('付款条款', terms)), kindExtras),
      el('fieldset.fieldset', {}, el('legend', {}, '备注'), field('备注', bind('notes', { area: true }))),
      contact ? active : null);

    const err = el('p.field-error', { role: 'alert', hidden: true });
    const saveBtn = el('button.btn.btn-primary', { type: 'button' }, '保存');
    saveBtn.addEventListener('click', () => {
      try {
        const rec = { ...c };
        delete rec._displayEdited;
        saved = store.saveContact(rec);
        toast(`${saved.kind === 'vendor' ? '供应商' : '客户'}已保存`);
        dirty = false;
        dlg.close();
      } catch (e) {
        err.hidden = false;
        err.textContent = e.message;
      }
    });
    const dlg = openDialog({
      title: contact ? `编辑${c.kind === 'vendor' ? '供应商' : '客户'}` : `新建${c.kind === 'vendor' ? '供应商' : '客户'}`,
      drawer: true,
      body: [err, body],
      footer: el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.layer.requestClose() }, '取消'), saveBtn),
      beforeClose: async () => {
        if (!dirty) return true;
        const { confirmDialog } = await import('../ui/dialog.js');
        return confirmDialog({ title: '放弃更改？', message: '该往来单位有未保存的更改。', confirmLabel: '放弃更改', danger: true });
      },
      onClose: () => resolve(saved),
    });
  });
}

/** A small "add new" dialog used from pickers. */
export function quickContact(kind, name) {
  return new Promise((resolve) => {
    let saved = null;
    let handedOff = false;
    const input = textInput({ value: name || '' });
    const err = el('p.field-error', { role: 'alert', hidden: true });
    const save = () => {
      try {
        saved = store.saveContact({ kind, displayName: input.value.trim(), terms: store.settings.defaultTerms });
        dlg.close();
      } catch (e) {
        err.hidden = false;
        err.textContent = e.message;
      }
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
    const dlg = openDialog({
      title: `新建${kind === 'vendor' ? '供应商' : '客户'}`,
      body: [field(kind === 'vendor' ? '供应商显示名称' : '客户显示名称', input, { required: true }), err],
      footer: [
        el('button.btn.btn-ghost', { type: 'button', onclick: () => { handedOff = true; dlg.close(); openContactForm({ kind, name: input.value }).then(resolve); } }, '填写详细信息'),
        el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.close() }, '取消'), el('button.btn.btn-primary', { type: 'button', onclick: save }, '保存')),
      ],
      initialFocus: input,
      onClose: () => { if (!handedOff) resolve(saved); },
    });
  });
}
