/**
 * Recording a stock split - typically a forward split right before a priced
 * round, or a reverse split when the share count got unwieldy. One ratio,
 * one effective date, a live before/after preview built from the exact
 * arithmetic the commit will run, and everything per-share-denominated
 * moves atomically.
 */

import { el } from './dom.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, flagInvalid } from './bits.js';
import { store, Store, MAX_STOCK_SPLITS, isRefusal } from '../lib/store.js';
import {
  sharesOutstanding, fullyDiluted, currentFMV, securityDate, plansOf, planReserve, scalePlanReserve, issuedInClass,
} from '../lib/captable.js';
import { shares as fmtShares, sharePrice, dateLong } from '../lib/format.js';
import { parseNum, todayISO } from '../lib/util.js';

/**
 * The splits recorded after `date`, as the phrase a sentence about units
 * needs: "the 2-for-1 split of Jul 1, 2025", or "2 later splits". Empty when
 * nothing has split since, or there is no date. A record dated before a
 * split is stored in today's units and read back in its own day's - see
 * recordSplit - and the as-of cap table, the valuation sheet and the
 * securities sheet all say which split stands between the two, one way.
 */
export function splitsSincePhrase(company, date) {
  const later = date ? (company?.splits || []).filter((sp) => sp.date > date) : [];
  if (!later.length) return '';
  if (later.length > 1) return `随后的 ${later.length} 次拆股`;
  const [sp] = later;
  return `${dateLong(sp.date)} 的 ${sp.num}:${sp.den} 拆股`;
}

export function openSplitForm({ onDone = null } = {}) {
  const today = todayISO();

  const numInputEl = el('input.input', {
    type: 'text', inputmode: 'numeric', value: '10', 'aria-label': '拆后新股数',
  });
  const denInputEl = el('input.input', {
    type: 'text', inputmode: 'numeric', value: '1', 'aria-label': '每对应原股数',
  });
  const dateInput = el('input.input', {
    type: 'date', value: today, max: today, 'aria-label': '生效日期',
  });

  const preview = el('div', { style: { marginBottom: '4px' } });
  const line = (label, value) => el('div.round-metric', {}, el('span', {}, label), el('span.v', {}, value));

  const ratio = () => ({
    num: parseNum(numInputEl.value) ?? 0,
    den: parseNum(denInputEl.value) ?? 0,
  });
  const wholeSides = ({ num, den }) => Number.isInteger(num) && Number.isInteger(den);

  const syncPreview = () => {
    const { num, den } = ratio();
    preview.replaceChildren();
    if (store.company.splits.length >= MAX_STOCK_SPLITS) {
      preview.append(el('p.field-hint.warn', {},
        `该公司已达到 ${MAX_STOCK_SPLITS} 次拆股/合股的记录上限，无法再新增记录。`));
      return;
    }
    if ((num > 0 && den > 0) && !wholeSides({ num, den })) {
      preview.append(el('p.field-hint', {},
        '比例两侧均须填写整数，例如 1.5 倍拆股请填写为 3 比 2。'));
      return;
    }
    if (!(num > 0) || !(den > 0) || num === den) {
      preview.append(el('p.field-hint', {}, num === den && num > 0
        ? '1:1 的拆股比例不会产生任何变化。'
        : '请输入拆股比例：每多少原股折合多少新股。'));
      return;
    }
    const f = num / den;
    const { securities: after, drift } = Store.applySplit(store.securities, { num, den });
    const outBefore = sharesOutstanding(store.securities);
    const outAfter = sharesOutstanding(after);
    const plansAfter = plansOf(store.company).map((p) => ({
      ...p, reserve: scalePlanReserve(planReserve(p), f),
    }));
    const poolBefore = store.company.poolAuthorized;
    const poolAfter = plansAfter.reduce((a, p) => a + p.reserve, 0);
    const fdBefore = fullyDiluted(store.securities, store.company);
    const fdAfter = fullyDiluted(after, { ...store.company, plans: plansAfter, poolAuthorized: poolAfter });
    const when = dateInput.value || today;
    const fmv = currentFMV(store.company, when);
    const laterSecurities = store.securities.filter((s) => (
      s.kind !== 'safe' && s.kind !== 'note' && securityDate(s) > when)).length;
    const laterValuations = (store.company.valuations || []).filter((v) => v.date > when).length;
    const overAuthorized = store.classes.map((c) => {
      if (!(c.authorized > 0) || issuedInClass(store.securities, c.id) > c.authorized) return null;
      const authorized = Math.max(1, Math.round(c.authorized * f));
      const issued = issuedInClass(after, c.id);
      return issued > authorized ? { name: c.name, over: issued - authorized, issued, authorized } : null;
    }).filter(Boolean);
    const later = [
      laterSecurities > 0 ? `${fmtShares(laterSecurities)} 项证券` : null,
      laterValuations > 0 ? `${fmtShares(laterValuations)} 条估值` : null,
    ].filter(Boolean);
    preview.append(...[
      line('已发行流通股', `${fmtShares(outBefore)} → ${fmtShares(outAfter)}`),
      line('完全稀释总股本', `${fmtShares(fdBefore)} → ${fmtShares(fdAfter)}`),
      ...plansOf(store.company).filter((p) => planReserve(p) !== 0).map((p) => line(
        plansAfter.length > 1 ? `${p.name} 预留池` : '激励计划预留池',
        `${fmtShares(planReserve(p))} → ${fmtShares(plansAfter.find((after) => after.id === p.id).reserve)}`)),
      fmv ? line('409A 每股估值', `${sharePrice(fmv.fmvPerShare)} → ${sharePrice(fmv.fmvPerShare / f)}`) : null,
      Math.abs(drift) >= 0.5
        ? el('p.field-hint.warn', { style: { marginTop: '8px' } },
          `整股取整将在全表范围内${drift > 0 ? '减少' : '增加'} ${fmtShares(Math.round(Math.abs(drift)))} 股（本工具不测算零股现金补偿）。`)
        : null,
      later.length
        ? el('p.field-hint.warn', { style: { marginTop: '8px' } },
          `有 ${later.join('和')} 的日期晚于 ${dateLong(when)}，也将一并按新比例折算。`
          + '如果其中有按拆股后口径录入的记录，请在保存后手动校正。')
        : null,
      ...overAuthorized.map((o) => el('p.field-hint.warn', { style: { marginTop: '8px' } },
        `取整后 ${o.name} 将超出其授权股数 ${fmtShares(o.over)} 股`
        + `（已发 ${fmtShares(o.issued)} 股 / 授权 ${fmtShares(o.authorized)} 股）。如需调高授权股数，请在签署章程修正案后于“股份类别”中更新。`)),
    ].filter(Boolean));
  };
  for (const i of [numInputEl, denInputEl]) i.addEventListener('input', syncPreview);
  dateInput.addEventListener('change', syncPreview);
  store.addEventListener('change', syncPreview);
  syncPreview();

  const saveBtn = el('button.btn.btn-primary.btn-block', {
    type: 'submit', disabled: store.company.splits.length >= MAX_STOCK_SPLITS, style: { padding: '12px' },
  },
    '记录拆股/合股');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const { num, den } = ratio();
      const invalid = (input, message) => {
        flagInvalid(input, message);
        input.focus();
        toast(message, { icon: 'alert' });
      };
      if (!(num > 0)) return invalid(numInputEl, '请输入每股原股拆分后的新股数');
      if (!(den > 0)) return invalid(denInputEl, '请输入比例中对应的原股数');
      if (!wholeSides({ num, den })) {
        return invalid(Number.isInteger(num) ? denInputEl : numInputEl, '请使用整数比例，例如 1.5 倍拆股填 3 比 2');
      }
      if (num === den) return invalid(numInputEl, '1:1 的拆股比例不会产生任何变化');
      if ((dateInput.value || today) > today) return invalid(dateInput, '拆股生效日期不能晚于今天');
      saveBtn.disabled = true;
      try {
        const { drift } = await store.recordSplit({ num, den, date: dateInput.value || today });
        store.logActivity(`已记录 ${num}:${den} 拆股，生效日期 ${dateInput.value || today}`, 'layers');
        const moved = Math.round(Math.abs(drift));
        toast(moved >= 1
          ? `已记录拆股 · 取整${drift > 0 ? '减少' : '增加'}了 ${fmtShares(moved)} 股`
          : '已记录拆股');
        modal.close();
        onDone?.();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = store.company.splits.length >= MAX_STOCK_SPLITS;
      }
    },
  },
    el('p.confirm-message', {},
      '所有按股计量的数值将同步折算：包括股数、行权价、发行价、股份类别条款、各激励计划预留池及已记录的 409A 估值。拆股日前的历史查询仍按拆前口径展示。操作前系统会自动创建恢复点，可随时在“设置”中回滚。'),
    el('div.form-grid', {},
      field('拆后新股数', numInputEl, '每股原股折合的新股数'),
      field('对应原股数', denInputEl, '例如 10:1 为拆股，1:10 为合股')),
    field('生效日期', dateInput,
      '须为今日或之前。保存后所有记录即刻按新口径折算，不支持预设未来生效日期。'),
    preview,
    el('div', { style: { height: '10px' } }),
    saveBtn);

  const modal = openModal({
    title: '记录拆股 / 合股', content: form,
    onClose: () => store.removeEventListener('change', syncPreview),
  });
}
