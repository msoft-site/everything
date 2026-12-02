/**
 * Transferring a share certificate: a secondary sale to another holder, a
 * move into a trust or estate, or a company repurchase that retires the
 * shares. The original certificate closes as of the date and successor
 * certificates are issued in one commit - faking any of this by deleting and
 * re-adding certificates would destroy the label chain, the cost basis, and
 * the point-in-time history.
 */

import { el } from './dom.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, flagInvalid, holderOptionLabel, holderNamed } from './bits.js';
import { store, Store, isRefusal } from '../lib/store.js';
import { STAKEHOLDER_KINDS, hasVesting, vestedQuantity } from '../lib/captable.js';
import { shares as fmtShares, money, currencySymbol, amountValue, countLabel } from '../lib/format.js';
import { parseNum, todayISO } from '../lib/util.js';

const NEW_HOLDER = '__new__';
const COMPANY = '__company__';

export function openTransferForm(cert, { onDone = null } = {}) {
  /* Today, or the certificate's own date when that is still ahead: nothing
     moves shares before they exist, and a sheet opened on a day the store
     refuses - and the date field's `min` blocked before the app could say
     why - proposed a date it could not submit. */
  const today = cert.date > todayISO() ? cert.date : todayISO();
  const seller = store.stakeholder(cert.stakeholderId);

  // Floored at the certificate's own date, as the lifecycle pickers are at
  // their award's: the submit refuses an earlier day either way, but the
  // picker should not offer one.
  const dateInput = el('input.input', {
    type: 'date', value: today, 'aria-label': '转让日期',
    ...(cert.date ? { min: cert.date } : {}),
  });
  const qtyInput = el('input.input', {
    type: 'text', inputmode: 'numeric', autocomplete: 'off',
    value: amountValue(cert.quantity), 'aria-label': '转让股数',
  });
  const priceInput = el('input.input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off',
    placeholder: '1.25', 'aria-label': '每股转让/回购价格',
  });

  const toSelect = el('select.select', { 'aria-label': '受让方' },
    el('option', { value: '', disabled: true, selected: true }, '请选择受让方…'),
    store.stakeholders
      .filter((h) => h.id !== cert.stakeholderId)
      .map((h) => el('option', { value: h.id }, holderOptionLabel(h))),
    el('option', { value: NEW_HOLDER }, '+ 新增股东…'),
    el('option', { value: COMPANY }, '本公司（股份回购注销）'));
  const newName = el('input.input', {
    type: 'text', placeholder: '个人姓名或机构名称', maxlength: 120, 'aria-label': '新股东名称',
  });
  const newKind = el('select.select', { 'aria-label': '新股东类型' },
    STAKEHOLDER_KINDS.map((k) => el('option', { value: k.value, selected: k.value === 'entity' }, k.label)));
  const newRow = el('div.form-grid', { style: { display: 'none' } },
    field('姓名/名称', newName),
    field('类型', el('div.select-wrap', {}, newKind)));

  const summary = el('p.field-hint', {});
  const priceHint = el('p.field-hint', {});
  const syncPriceHint = () => {
    priceHint.textContent = toSelect.value === COMPANY
      ? '公司回购所支付的每股对价。将记录在关闭的原凭证上，回购股份随之注销。'
      : '受让方支付的每股对价。将记录在新签发凭证上；清算优先权仍沿用原始发行价。';
  };
  const releaseLine = el('p.field-hint.warn', { role: 'status', style: { display: 'none' } });
  let qtyEdited = false;

  const unvestedOn = (when) => Math.max(0, cert.quantity - vestedQuantity(cert, when));

  const remainderOf = (kept) => {
    const next = { ...cert, quantity: kept };
    if (cert.vestingTranches) {
      next.vestingTranches = Store.scaleTranches(cert.vestingTranches, kept, cert.quantity);
    } else if (cert.vestingBase > 0) {
      next.vestingBase = Math.round((cert.vestingBase * kept) / cert.quantity);
      if (cert.vestingOffset > 0) next.vestingOffset = Math.round((cert.vestingOffset * kept) / cert.quantity);
    }
    return next;
  };

  const releasedBy = (n, when) => {
    if (!hasVesting(cert) || !(n > 0) || n > cert.quantity) return 0;
    const kept = cert.quantity - n;
    const after = kept > 0
      ? Math.max(0, kept - vestedQuantity(remainderOf(kept), when))
      : 0;
    return Math.max(0, unvestedOn(when) - after);
  };

  const sync = () => {
    const isRepurchase = toSelect.value === COMPANY;
    newRow.style.display = toSelect.value === NEW_HOLDER ? '' : 'none';
    if (toSelect.value === NEW_HOLDER && document.activeElement === toSelect) newName.focus();
    syncPriceHint();
    if (!qtyEdited) {
      qtyInput.value = amountValue(isRepurchase && hasVesting(cert)
        ? unvestedOn(dateInput.value || today) || cert.quantity
        : cert.quantity);
    }
    const n = Math.max(0, parseNum(qtyInput.value) ?? 0);
    const kept = Math.max(0, cert.quantity - n);
    const price = Math.max(0, parseNum(priceInput.value) ?? 0);
    const consideration = price > 0 && n > 0 ? `（总对价 ${money(n * price)}）` : '';
    if (!(n > 0) || n > cert.quantity) {
      summary.textContent = `${cert.label} 当前持有 ${countLabel(cert.quantity, '股')}。`;
    } else if (!toSelect.value) {
      summary.textContent = `${cert.label} 当前持有 ${countLabel(cert.quantity, '股')}，请选择受让方。`;
    } else if (isRepurchase) {
      summary.textContent = `将回购并注销 ${countLabel(n, '股')}${consideration}，已发行总股本将相应减少。`
        + (kept > 0 ? ` ${seller?.name || '原持有人'} 保留的 ${fmtShares(kept)} 股将签发新凭证。` : '');
    } else {
      const buyer = toSelect.value === NEW_HOLDER
        ? (newName.value.trim() || '新股东')
        : (store.stakeholder(toSelect.value)?.name || '受让方');
      summary.textContent = `将 ${countLabel(n, '股')} 转让给 ${buyer}${consideration}并签发新凭证`
        + (kept > 0 ? `；${seller?.name || '原持有人'} 保留 ${fmtShares(kept)} 股。` : '。');
    }
    const released = isRepurchase ? 0 : releasedBy(n, dateInput.value || today);
    releaseLine.style.display = released > 0 ? '' : 'none';
    if (released > 0) {
      releaseLine.textContent = `截至该日期，原凭证尚有 ${fmtShares(unvestedOn(dateInput.value || today))} 股未归属。`
        + `受让方获发的新凭证不附带归属计划，因此将有 ${fmtShares(released)} 股不再计为未归属股份。`;
    }
  };
  qtyInput.addEventListener('input', () => { qtyEdited = true; sync(); });
  for (const c of [toSelect, dateInput, priceInput]) c.addEventListener('change', sync);
  priceInput.addEventListener('input', sync);
  newName.addEventListener('input', sync);
  sync();

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    '记录转让');

  const invalid = (input, message) => {
    flagInvalid(input, message);
    input?.focus();
    toast(message, { icon: 'alert' });
  };

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const n = parseNum(qtyInput.value) ?? 0;
      if (parseNum(qtyInput.value) === null && qtyInput.value.trim()) return invalid(qtyInput, '转让股数必须为数字，例如 1,000');
      if (!(n > 0)) return invalid(qtyInput, '请输入转让股数');
      if (!Number.isInteger(n)) return invalid(qtyInput, '转让股数必须为整数');
      if (n > cert.quantity) {
        return invalid(qtyInput, `${cert.label} 仅持有 ${countLabel(cert.quantity, '股')}`);
      }
      const when = dateInput.value || today;
      if (cert.date && when < cert.date) {
        return invalid(dateInput, '转让日期不能早于原凭证的签发日期');
      }
      const priceRaw = priceInput.value.trim();
      const price = priceRaw ? parseNum(priceRaw) : 0;
      if (price === null) return invalid(priceInput, '每股价格必须为数字，例如 1.25');
      if (price < 0) return invalid(priceInput, '每股价格不能为负数');
      if (!toSelect.value) return invalid(toSelect, '请选择受让方');
      let to;
      if (toSelect.value === COMPANY) to = 'company';
      else if (toSelect.value === NEW_HOLDER) {
        if (!newName.value.trim()) return invalid(newName, '请输入受让方姓名或名称');
        const twin = holderNamed(newName.value, store.stakeholders);
        if (twin) {
          return invalid(newName, twin.id === cert.stakeholderId
            ? `${twin.name} 已是当前股份持有人`
            : `${twin.name} 已在股权架构表中，请直接从上方列表选择`);
        }
        to = { newHolder: { name: newName.value, kind: newKind.value } };
      } else {
        to = { stakeholderId: toSelect.value };
      }

      saveBtn.disabled = true;
      try {
        const result = await store.transferShares(cert.id, {
          date: when, quantity: n, pricePerShare: price, to,
        });
        const sellerName = seller?.name || '持有人';
        if (result.repurchase) {
          store.logActivity(
            `${cert.label}：自 ${sellerName} 回购并注销 ${countLabel(n, '股')}`
            + `${price > 0 ? `（总价 ${money(n * price)}）` : ''}`, 'refresh');
          toast('已记录股份回购');
        } else {
          const buyerName = store.stakeholder(result.buyerId)?.name || '新股东';
          store.logActivity(
            `${cert.label}：${sellerName} 向 ${buyerName} 转让 ${countLabel(n, '股')}（签发 ${result.buyerCert.label}）`, 'refresh');
          toast(`转让已记录 · 已签发 ${result.buyerCert.label}`);
        }
        modal.close();
        onDone?.();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      `${cert.label} · ${seller?.name || '未知持股人'} 持有 ${countLabel(cert.quantity, '股')}。原凭证将于转让当日关闭，并自动签发对应的承继凭证。`),
    field('受让方', el('div.select-wrap', {}, toSelect)),
    newRow,
    el('div.form-grid', {},
      field('转让股数', qtyInput),
      field('转让日期', dateInput)),
    field(`每股价格（${currencySymbol()}）`, priceInput, priceHint),
    summary,
    releaseLine,
    el('div', { style: { height: '12px' } }),
    saveBtn);
  priceHint.id = `${priceInput.id}-hint`;
  priceInput.setAttribute('aria-describedby', priceHint.id);

  const modal = openModal({ title: `转让 / 回购 ${cert.label}`, content: form });
}
