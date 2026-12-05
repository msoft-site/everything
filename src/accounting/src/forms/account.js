/** New or edit account dialog, with an opening balance for balance-sheet accounts. */
import { el } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';
import { field, textInput, textArea, selectInput, moneyInput, dateInput, checkbox } from '../ui/fields.js';
import { toast } from '../ui/toast.js';
import { store } from '../lib/store.js';
import { ACCOUNT_TYPES, TYPE_KEYS, isBalanceSheet, typeInfo } from '../lib/accounts.js';
import { today } from '../lib/dates.js';

export function openAccountForm({ account = null, name = '', type = 'expense', types = null } = {}) {
  return new Promise((resolve) => {
    const a = account ? structuredClone(account) : { name, type: types?.includes(type) ? type : types?.[0] || type, number: '', description: '', parentId: null, active: true };
    let saved = null;
    let opening = 0;
    let openingDate = today();
    const nameIn = textInput({ value: a.name });
    nameIn.addEventListener('input', () => { a.name = nameIn.value; });
    const numIn = textInput({ value: a.number || '', inputMode: 'numeric' });
    numIn.addEventListener('input', () => { a.number = numIn.value.trim(); });
    const desc = textArea({ value: a.description || '', rows: 2 });
    desc.addEventListener('input', () => { a.description = desc.value; });
    const allowed = (types || TYPE_KEYS).filter((k) => !(a.role && k !== a.type));
    const typeSel = selectInput({ options: allowed.map((k) => [k, ACCOUNT_TYPES[k].label]), value: a.type, onChange: (v) => { a.type = v; fillParents(); obWrap.hidden = account || !isBalanceSheet(v); } });
    if (a.role) typeSel.disabled = true;
    const parentSel = el('select.select', { 'aria-label': '上级科目' });
    const subBox = checkbox({ checked: !!a.parentId, label: '设为子科目', onChange: (v) => { parentSel.disabled = !v; if (!v) a.parentId = null; else a.parentId = parentSel.value || null; } });
    parentSel.disabled = !a.parentId;
    parentSel.addEventListener('change', () => { a.parentId = parentSel.value || null; });
    function fillParents() {
      parentSel.replaceChildren();
      const cls = typeInfo(a.type).cls;
      for (const { account: p } of store.chart()) {
        if (p.id === a.id || typeInfo(p.type).cls !== cls) continue;
        parentSel.append(el('option', { value: p.id }, store.accountName(p.id)));
      }
      if (a.parentId) parentSel.value = a.parentId;
      else if (!parentSel.disabled) a.parentId = parentSel.value || null;
    }
    fillParents();
    const ob = moneyInput({ value: null, allowNegative: true, ariaLabel: '期初余额', onChange: (v) => { opening = v || 0; } });
    const obDate = dateInput({ value: openingDate, ariaLabel: '截至日期', onChange: (v) => { openingDate = v; } });
    const obWrap = el('div.form-grid', { hidden: !!account || !isBalanceSheet(a.type) },
      field('期初余额', ob, { hint: '启用本账簿前该科目的已有余额。' }),
      field('截至日期', obDate));

    const err = el('p.field-error', { role: 'alert', hidden: true });
    const body = el('div.stack', {},
      err,
      el('div.form-grid', {}, field('科目名称', nameIn, { required: true, className: 'span-2' }), field('科目编码', numIn), field('科目类型', typeSel)),
      el('div', {}, subBox),
      field('上级科目', parentSel),
      field('说明', desc),
      obWrap,
      a.role ? el('p.field-hint', {}, '此科目为账簿系统核心科目，您可以重命名，但不能更改类型或删除。') : null);
    const save = () => {
      try {
        if (opening && !account && store.isLocked(openingDate)) throw new Error(`期初余额日期位于已结账期间内（截至 ${store.settings.closeDate}）。`);
        saved = store.saveAccount(a);
        a.id = saved.id;
        if (opening && !account) {
          const sign = typeInfo(saved.type).sign;
          const obe = store.roleAccount('openingBalance');
          store.saveTxn({ type: 'journal', date: openingDate, num: store.nextNumber('journal'), memo: `${saved.name} 期初余额`, lines: [
            { accountId: saved.id, debit: sign > 0 ? Math.max(opening, 0) : Math.max(-opening, 0), credit: sign > 0 ? Math.max(-opening, 0) : Math.max(opening, 0), desc: '期初余额' },
            { accountId: obe, debit: sign > 0 ? Math.max(-opening, 0) : Math.max(opening, 0), credit: sign > 0 ? Math.max(opening, 0) : Math.max(-opening, 0), desc: '期初余额' },
          ] }, { allowLocked: false });
        }
        toast(account ? '科目已保存' : '科目已创建');
        dlg.close();
      } catch (e) {
        // A new account whose opening balance failed is taken back out, so
        // trying again does not trip over its own name.
        if (!account && saved && !store.accountInUse(saved.id)) { store.remove('accounts', saved.id); delete a.id; saved = null; }
        err.hidden = false;
        err.textContent = e.message;
      }
    };
    nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    const dlg = openDialog({
      title: account ? '编辑科目' : '新建科目',
      body,
      footer: el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.close() }, '取消'), el('button.btn.btn-primary', { type: 'button', onclick: save }, '保存')),
      initialFocus: nameIn,
      onClose: () => resolve(saved),
    });
  });
}
