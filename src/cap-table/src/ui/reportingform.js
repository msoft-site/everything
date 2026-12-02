/**
 * The assumptions the Reports view runs on: what an option is valued with
 * (volatility, risk-free rate, expected term), how its cost is attributed,
 * when the fiscal year ends, and the total assets Rule 701 measures against.
 *
 * Its own module because two tabs ask for it - the expense report needs the
 * valuation inputs, the Rule 701 report needs the balance sheet figure - and
 * one sheet holding all of them means one place they can disagree with
 * nothing. CapTable records these numbers; your auditor or 409A provider
 * chooses them.
 */

import { el } from './dom.js';
import { field, segmented, flagInvalid } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { ATTRIBUTION_METHODS, reportingOf } from '../lib/reports.js';
import { currencySymbol, amountValue } from '../lib/format.js';
import { parseNum } from '../lib/util.js';

export const MONTH_NAMES = [
  '1月', '2月', '3月', '4月', '5月', '6月',
  '7月', '8月', '9月', '10月', '11月', '12月',
];

export function openReportingForm({ onSaved = null } = {}) {
  const r = reportingOf(store.company);

  const volInput = el('input.input', {
    type: 'text', inputmode: 'decimal', placeholder: '60',
    value: r.volatility > 0 ? String(r.volatility) : '',
    'aria-label': '预期年化波动率（%）',
  });
  const rateInput = el('input.input', {
    type: 'text', inputmode: 'decimal', placeholder: '4.2',
    value: r.riskFreeRate ? String(r.riskFreeRate) : '',
    'aria-label': '无风险利率（%）',
  });

  let termMode = r.expectedTermYears > 0 ? 'fixed' : 'simplified';
  const termInput = el('input.input', {
    type: 'text', inputmode: 'decimal', placeholder: '6.25',
    value: r.expectedTermYears > 0 ? String(r.expectedTermYears) : '',
    'aria-label': '预期存续期（年）',
  });
  const termField = field('预期存续期（年）', termInput, '适用于全部期权授予');
  const termSeg = segmented([
    { value: 'simplified', label: '简化法' },
    { value: 'fixed', label: '指定年限' },
  ], {
    label: '预期存续期', value: termMode, wide: true,
    onSelect: (value) => { termMode = value; syncTerm(); },
  });
  function syncTerm() {
    termField.hidden = termMode !== 'fixed';
  }
  syncTerm();

  let attribution = r.attribution;
  const attrSeg = segmented(ATTRIBUTION_METHODS, {
    label: '费用分摊方式', value: attribution, wide: true,
    onSelect: (value) => { attribution = value; },
  });

  const fyeSelect = el('select.select', { 'aria-label': '财年截止月份' },
    MONTH_NAMES.map((name, i) => el('option', {
      value: String(i + 1), selected: i + 1 === r.fiscalYearEnd,
    }, name)));

  const assetsInput = el('input.input', {
    type: 'text', inputmode: 'decimal', placeholder: '2,000,000',
    value: r.totalAssets > 0 ? amountValue(r.totalAssets) : '',
    'aria-label': '上财年末总资产',
  });

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    '保存报表参数');

  const readPercent = (input, { min = 0, max = 500, allowZero = false } = {}) => {
    const raw = input.value.trim();
    if (!raw) return 0;
    const v = parseNum(raw);
    if (!Number.isFinite(v) || v < min || v > max || (!allowZero && v === 0)) return null;
    return v;
  };

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const volatility = readPercent(volInput);
      if (volatility === null) {
        flagInvalid(volInput);
        volInput.focus();
        toast('预期波动率须为大于 0 的百分比数值，例如 60', { icon: 'alert' });
        return;
      }
      const riskFreeRate = readPercent(rateInput, { min: -10, max: 100, allowZero: true });
      if (riskFreeRate === null) {
        flagInvalid(rateInput);
        rateInput.focus();
        toast('请输入百分比形式的无风险利率，例如 4.2', { icon: 'alert' });
        return;
      }
      let expectedTermYears = 0;
      if (termMode === 'fixed') {
        expectedTermYears = termInput.value.trim() ? readPercent(termInput, { min: 0, max: 50 }) : null;
        if (expectedTermYears === null) {
          flagInvalid(termInput);
          termInput.focus();
          toast('请输入以年为单位的预期存续期，例如 6.25', { icon: 'alert' });
          return;
        }
      }
      let totalAssets = 0;
      if (assetsInput.value.trim()) {
        totalAssets = parseNum(assetsInput.value);
        if (!Number.isFinite(totalAssets) || totalAssets < 0) {
          flagInvalid(assetsInput);
          assetsInput.focus();
          toast('总资产须为有效金额数值，例如 2,000,000', { icon: 'alert' });
          return;
        }
      }
      saveBtn.disabled = true;
      try {
        await store.updateCompany({
          reporting: {
            volatility, riskFreeRate, expectedTermYears, attribution,
            fiscalYearEnd: Number(fyeSelect.value), totalAssets,
          },
        });
        store.logActivity('已更新财务报表参数假设', 'landmark');
        toast('报表参数已保存');
        modal.close();
        onSaved?.();
      } catch (err) {
        console.error(err);
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      '系统将按此处录入的参数核算期权估值与费用。具体参数请向您的审计师或 409A 估值机构确认。'),
    el('h3.card-title', { style: { margin: '4px 0 8px' } }, '期权估值参数'),
    el('div.form-grid', {},
      field('预期波动率（%）', volInput, '年化数值，通常参考可比上市公司'),
      field('无风险利率（%）', rateInput, '与预期存续期匹配的国债收益率')),
    field('预期存续期', termSeg,
      '简化法取每次归属日与期权到期日之间的中点'),
    termField,
    el('h3.card-title', { style: { margin: '10px 0 8px' } }, '费用分摊规则'),
    field('分摊方式', attrSeg,
      '直线法将整笔授予均匀分摊至最后归属日；分级法对每期归属份额在各自归属期内独立摊销'),
    field('财年截止月份', el('div.select-wrap', {}, fyeSelect)),
    el('h3.card-title', { style: { margin: '10px 0 8px' } }, 'Rule 701 限额'),
    field(`总资产（${currencySymbol()}）`, assetsInput,
      '上一财年末资产负债表总资产（选填；留空则跳过总资产 15% 上限测算）'),
    saveBtn);

  const modal = openModal({ title: '报表参数假设', content: form });
  return modal;
}
