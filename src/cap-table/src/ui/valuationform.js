/**
 * Recording a 409A: the number a valuation provider handed you, so option
 * strikes have something to be checked against.
 *
 * Its own module because two places ask for it - the 409A card in Settings,
 * and the needs-attention row that says the one on file has gone stale.
 * CapTable records a valuation; it never computes one.
 */

import { el } from './dom.js';
import { field, flagInvalid } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { splitsSincePhrase } from './split.js';
import { store, isRefusal, VALUATIONS_MAX } from '../lib/store.js';
import { unsplitFactor } from '../lib/captable.js';
import { sharePrice, currencySymbol, dateLong } from '../lib/format.js';
import { parseNum, todayISO } from '../lib/util.js';

export function openValuationForm({ onSaved = null } = {}) {
  const dateInput = el('input.input', { type: 'date', value: todayISO(), 'aria-label': '估值日期' });
  const priceInput = el('input.input', {
    type: 'text', inputmode: 'decimal', placeholder: '0.09', 'aria-label': '每股公允市场价值（FMV）',
  });
  const noteInput = el('input.input', {
    type: 'text', maxlength: 120, placeholder: '例如：第三方 409A 估值报告、种子轮后', 'aria-label': '备注',
  });
  const unitsHint = el('p.field-hint.warn', { role: 'status', style: { display: 'none', marginTop: '-4px' } });
  const syncUnits = () => {
    const date = dateInput.value || todayISO();
    const since = splitsSincePhrase(store.company, date);
    const price = parseNum(priceInput.value);
    let next = '';
    if (since) {
      next = `该日期早于${since}：请按当前拆股后的口径输入每股公允价值。`;
      if (price > 0) {
        next += ` 当前 ${sharePrice(price)} 折合 ${dateLong(date)} 当日每股 ${sharePrice(price / unsplitFactor(store.company, date))}。`;
      }
    }
    if (unitsHint.textContent !== next) unitsHint.textContent = next;
    unitsHint.style.display = next ? '' : 'none';
  };
  for (const evt of ['change', 'input']) dateInput.addEventListener(evt, syncUnits);
  priceInput.addEventListener('input', syncUnits);
  syncUnits();
  const full = store.company.valuations.length >= VALUATIONS_MAX;
  const saveBtn = el('button.btn.btn-primary.btn-block', {
    type: 'submit', disabled: full, style: { padding: '12px' },
    title: full ? `该公司已保存 ${VALUATIONS_MAX} 条估值记录` : null,
  }, '保存估值');
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const price = parseNum(priceInput.value);
      if (!price || price <= 0) {
        flagInvalid(priceInput);
        priceInput.focus();
        toast('请输入每股公允市场价值（FMV）', { icon: 'alert' });
        return;
      }
      saveBtn.disabled = true;
      try {
        await store.addValuation({
          date: dateInput.value || todayISO(), fmvPerShare: price, note: noteInput.value,
        });
        store.logActivity(`已记录 409A 估值：每股 ${sharePrice(price)}`, 'scale');
        toast('估值记录已保存');
        modal.close();
        onSaved?.();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      '此处用于登记专业评估机构出具的 409A 估值结果，本工具本身不执行估值测算。'),
    full ? el('p.small.warn', { style: { marginBottom: '10px' } },
      `该公司已保存 ${VALUATIONS_MAX} 条估值记录，达到上限。请先在 409A 估值历史中删除一条后再新增。`) : null,
    el('div.form-grid', {},
      field(`每股公允价值（${currencySymbol()}/股）`, priceInput),
      field('生效日期', dateInput)),
    unitsHint,
    field('备注', noteInput, '选填：评估机构名称或触发原因'),
    saveBtn);
  const modal = openModal({ title: '记录 409A 估值', content: form });
  return modal;
}
