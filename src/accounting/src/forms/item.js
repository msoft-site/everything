/** Product and service form (drawer). */
import { el } from '../ui/dom.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { field, textInput, textArea, moneyInput, checkbox, segmented } from '../ui/fields.js';
import { combobox } from '../ui/combobox.js';
import { toast } from '../ui/toast.js';
import { store } from '../lib/store.js';
import { ACCOUNT_TYPES } from '../lib/accounts.js';

function acctCombo(value, types, onChange, label) {
  return combobox({
    value, ariaLabel: label, placeholder: '选择会计科目', onChange,
    labelOf: (id) => store.accountName(id),
    options: () => store.chart().map((r) => r.account).filter((a) => types.includes(a.type)).map((a) => ({ id: a.id, label: store.accountName(a.id), group: ACCOUNT_TYPES[a.type].label })),
  });
}

export function openItemForm({ item = null, name = '' } = {}) {
  return new Promise((resolve) => {
    const it = item ? structuredClone(item) : {
      kind: 'service', name, active: true, taxable: false, sold: true, purchased: false,
      incomeAccountId: store.roleAccount('sales'), expenseAccountId: null,
    };
    let dirty = false;
    let saved = null;
    const touch = () => { dirty = true; };
    const bind = (key, area = false) => {
      const i = area ? textArea({ value: it[key] || '', rows: 2 }) : textInput({ value: it[key] || '' });
      i.addEventListener('input', () => { it[key] = i.value; touch(); });
      return i;
    };
    const kind = segmented({ options: [['service', '服务'], ['nonInventory', '非库存商品']], value: it.kind, ariaLabel: '项目类型', onChange: (v) => { it.kind = v; touch(); } });
    const price = moneyInput({ value: it.price ?? null, ariaLabel: '销售单价或费率', onChange: (v) => { it.price = v || 0; touch(); } });
    const cost = moneyInput({ value: it.cost ?? null, ariaLabel: '采购成本', onChange: (v) => { it.cost = v || 0; touch(); } });
    const income = acctCombo(it.incomeAccountId, ['income', 'otherIncome'], (v) => { it.incomeAccountId = v; touch(); }, '收入科目');
    const expense = acctCombo(it.expenseAccountId, ['expense', 'cogs', 'otherExpense', 'otherCurrentAsset', 'fixedAsset'], (v) => { it.expenseAccountId = v; touch(); }, '支出/成本科目');
    const purchasedWrap = el('div.form-grid', { hidden: !it.purchased },
      field('采购说明', bind('purchaseDesc', true), { className: 'span-2' }),
      field('采购成本', cost),
      field('支出/成本科目', expense));
    const sold = checkbox({ checked: it.sold !== false, label: '我向客户销售此商品或服务', onChange: (v) => { it.sold = v; touch(); } });
    const purchased = checkbox({ checked: !!it.purchased, label: '我从供应商处采购此商品或服务', onChange: (v) => { it.purchased = v; purchasedWrap.hidden = !v; touch(); } });
    const taxable = checkbox({ checked: !!it.taxable, label: '应税项目', onChange: (v) => { it.taxable = v; touch(); } });
    const active = checkbox({ checked: it.active !== false, label: '启用状态', onChange: (v) => { it.active = v; touch(); } });

    const err = el('p.field-error', { role: 'alert', hidden: true });
    const body = el('div.stack', {},
      field('类型', kind),
      el('div.form-grid', {}, field('名称', bind('name'), { required: true, className: 'span-2' }), field('SKU 编码', bind('sku'))),
      el('fieldset.fieldset', {}, el('legend', {}, '销售信息'),
        el('div', {}, sold),
        el('div.form-grid', {}, field('销售单据摘要说明', bind('desc', true), { className: 'span-2' }), field('销售单价/费率', price), field('收入科目', income), el('div.field', {}, taxable))),
      el('fieldset.fieldset', {}, el('legend', {}, '采购信息'), el('div', {}, purchased), purchasedWrap),
      item ? active : null);
    const saveBtn = el('button.btn.btn-primary', { type: 'button' }, '保存');
    saveBtn.addEventListener('click', () => {
      try {
        saved = store.saveItem(it);
        toast('商品或服务已保存');
        dirty = false;
        dlg.close();
      } catch (e) {
        err.hidden = false;
        err.textContent = e.message;
      }
    });
    const dlg = openDialog({
      title: item ? '编辑商品或服务' : '新建商品或服务',
      drawer: true,
      body: [err, body],
      footer: el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.layer.requestClose() }, '取消'), saveBtn),
      beforeClose: () => (dirty ? confirmDialog({ title: '放弃更改？', message: '该项目有未保存的更改。', confirmLabel: '放弃更改', danger: true }) : true),
      onClose: () => resolve(saved),
    });
  });
}
