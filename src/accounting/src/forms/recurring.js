/** Make recurring: turn a transaction into a schedule. */
import { el } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';
import { field, textInput, selectInput, dateInput } from '../ui/fields.js';
import { toast } from '../ui/toast.js';
import { store } from '../lib/store.js';
import { TXN_TYPES, withoutSnapshots } from '../lib/txn.js';
import { INTERVALS } from '../lib/recurring.js';
import { today, addMonths } from '../lib/dates.js';

export const RECURRING_TYPES = ['invoice', 'expense', 'check', 'bill', 'salesReceipt', 'deposit', 'transfer', 'journal', 'estimate', 'creditMemo', 'vendorCredit', 'ccPayment', 'purchaseOrder', 'refundReceipt', 'ccCredit'];

export function templateOf(doc) {
  // Each occurrence takes the tax rate and item accounts current on its date.
  const t = withoutSnapshots(structuredClone(doc));
  for (const k of ['id', 'num', 'date', 'dueDate', 'createdAt', 'updatedAt', 'attachments', 'applied', 'voided', 'expiryDate', 'status', 'estimateId', 'bankLineId']) delete t[k];
  return t;
}

export function openRecurringForm({ rule = null, doc = null } = {}) {
  return new Promise((resolve) => {
    const r = rule ? structuredClone(rule) : {
      name: doc ? `${TXN_TYPES[doc.type].label}${doc.contactId ? ` - ${store.contactName(doc.contactId)}` : ''}` : '',
      type: doc?.type || 'invoice',
      template: doc ? templateOf(doc) : { type: 'invoice', lines: [] },
      interval: 'month', every: 1,
      startDate: addMonths(doc?.date || today(), 1), endDate: null, maxCount: null,
      mode: 'scheduled', daysBefore: 0, active: true, count: 0,
    };
    let saved = null;
    const name = textInput({ value: r.name });
    name.addEventListener('input', () => { r.name = name.value; });
    const mode = selectInput({ options: [['scheduled', '定时自动创建'], ['reminder', '到期提醒我审核']], value: r.mode, onChange: (v) => { r.mode = v; } });
    const interval = selectInput({ options: INTERVALS, value: r.interval, onChange: (v) => { r.interval = v; } });
    const every = textInput({ value: String(r.every || 1), inputMode: 'numeric' });
    every.addEventListener('input', () => { r.every = Math.max(1, parseInt(every.value, 10) || 1); });
    const start = dateInput({ value: r.nextDate || r.startDate, required: true, onChange: (v) => { r.startDate = v; r.nextDate = v; } });
    const end = dateInput({ value: r.endDate, onChange: (v) => { r.endDate = v; } });
    const err = el('p.field-error', { role: 'alert', hidden: true });
    const save = () => {
      const fail = (text) => { err.hidden = false; err.textContent = text; };
      if (!r.name.trim()) return fail('请输入模板名称。');
      // Without a date the template would never run; ending before it starts, likewise.
      const first = r.nextDate || r.startDate;
      if (!first) return fail(rule ? '请选择下次执行日期。' : '请选择开始日期。');
      if (r.endDate && r.endDate < first) return fail(`结束日期不能早于${rule ? '下次执行' : '开始'}日期。`);
      if (!r.nextDate) r.nextDate = r.startDate;
      saved = store.put('recurring', r);
      toast('周期交易模板已保存');
      dlg.close();
    };
    const dlg = openDialog({
      title: rule ? '编辑周期交易模板' : '设为周期交易',
      body: el('div.stack', {}, err,
        field('模板名称', name, { required: true }),
        el('p.field-hint', {}, `类型：${TXN_TYPES[r.type].label}。原单据的明细行、金额和往来单位已复制到模板中。`),
        field('执行方式', mode),
        el('div.form-grid', {}, field('重复周期', interval), field('间隔数', every, { hint: '例如：每 2 个月' }), field(rule ? '下次执行日期' : '开始日期', start, { required: true }), field('结束日期（可选）', end))),
      footer: el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.close() }, '取消'), el('button.btn.btn-primary', { type: 'button', onclick: save }, '保存模板')),
      initialFocus: name,
      onClose: () => resolve(saved),
    });
  });
}

export function openRecurringFromTxn(doc) {
  if (!RECURRING_TYPES.includes(doc.type)) {
    toast('此类型的交易不支持设为周期交易。');
    return null;
  }
  return openRecurringForm({ doc });
}
