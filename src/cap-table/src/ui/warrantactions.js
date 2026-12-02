/** Dated cash exercises and cancellations, with the original warrant retained. */
import { el } from './dom.js';
import { field, flagInvalid, authorizedWarning } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { openSecurityForm } from './securityform.js';
import { store, isRefusal } from '../lib/store.js';
import { warrantExercised, warrantRemaining } from '../lib/captable.js';
import { shares, money, amountValue, countLabel } from '../lib/format.js';
import { parseNum, todayISO } from '../lib/util.js';

export function openWarrantActions(warrant) {
  if (!warrant) return;
  const today = todayISO();
  const available = Math.max(0, warrant.quantity - (warrant.cancelled || 0)
    - warrantExercised(warrant, store.securities));
  const expired = !!warrant.expires && warrant.expires < today;
  const latest = expired ? warrant.expires : today;
  const operation = el('select.input', {},
    el('option', { value: 'exercise', selected: !expired }, '记录现金行权'),
    el('option', { value: 'cancel', selected: expired }, '注销未行权份额'));
  const date = el('input.input', { type: 'date', required: true,
    min: warrant.date || '', max: warrant.expires || '', value: latest < warrant.date ? warrant.date : latest });
  const quantity = el('input.input', { type: 'text', inputmode: 'numeric', required: true,
    autocomplete: 'off', value: amountValue(available) });
  const summary = el('p.small.muted', { role: 'status' });
  const overrun = authorizedWarning();
  const save = el('button.btn.btn-primary', { type: 'submit', disabled: available === 0 }, '记录行权');
  const update = () => {
    save.textContent = operation.value === 'exercise' ? '记录行权' : '注销份额';
    const exercising = operation.value === 'exercise' && available > 0;
    overrun.sync(store.db, warrant.classId, exercising ? Math.max(0, parseNum(quantity.value) || 0) : 0);
    if (available === 0) {
      summary.textContent = '该认股权证的全部份额均已行权或注销。';
      return;
    }
    summary.textContent = operation.value === 'exercise'
      ? `行权总价 ${money(Math.max(0, parseNum(quantity.value) || 0) * warrant.strike)}，系统将自动签发关联的持股凭证。`
      : '注销后的认股权证份额将于该日起移出完全稀释股本，此前日期的历史快照仍予保留。';
  };
  operation.addEventListener('change', update);
  quantity.addEventListener('input', update);
  update();
  const error = el('p.small.neg', { role: 'alert', hidden: true });
  const form = el('form', { onsubmit: async (event) => {
    event.preventDefault();
    const n = parseNum(quantity.value);
    if (!Number.isSafeInteger(n) || n <= 0 || n > available) {
      flagInvalid(quantity, available === 1 ? '当前仅剩 1 股可操作' : `请输入 1 至 ${shares(available)} 之间的整数股数`);
      quantity.focus(); return;
    }
    save.disabled = true; error.hidden = true;
    try {
      const action = operation.value;
      const result = await (action === 'exercise'
        ? store.exerciseWarrant(warrant.id, { quantity: n, date: date.value })
        : store.cancelWarrant(warrant.id, { quantity: n, date: date.value }));
      store.logActivity(`${warrant.label} 已${action === 'exercise' ? '行权' : '注销'} ${shares(n)} 股认股权证`, 'check');
      toast(action === 'exercise' ? '认股权证已行权并签发持股凭证' : '认股权证份额已注销',
        action === 'cancel' ? { action: { label: '撤销', onClick: async () => {
          try { await result.undo(); toast('已撤销注销'); }
          catch (err) {
            toast(isRefusal(err) ? err.message : '撤销失败，请检查网络连接',
              { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
          }
        } } } : {});
      modal.close();
    } catch (err) {
      console.error(err);
      error.textContent = isRefusal(err) ? err.message : '保存失败，请检查网络连接';
      error.hidden = false; save.disabled = false;
    }
  } },
  el('p.confirm-message', {}, `截至今日尚余 ${countLabel(warrantRemaining(warrant, store.securities, today), '份权益')}有效；`
    + `已行权 ${shares(warrantExercised(warrant, store.securities))} 股，已注销 ${shares(warrant.cancelled || 0)} 股。`),
  expired
    ? el('p.small.muted', {}, '已过期的认股权证不计入当前持股比例。以到期日为基准注销剩余份额可结清待办事项；如实际行权发生在到期日前，仍可补录行权记录。') : null,
  field('操作类型', operation),
  el('div.form-grid', {}, field('交易日期', date), field('认股权证股数', quantity)),
  summary, overrun.node, error,
  el('div.row.row-end', {},
    el('button.btn.btn-ghost', { type: 'button', onclick: () => {
      modal.close(); openSecurityForm({ existing: store.security(warrant.id) });
    } }, '编辑条款'), save));
  const modal = openModal({ title: `管理 ${warrant.label}`, content: form });
}
