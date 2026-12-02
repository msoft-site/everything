/**
 * Plan awards after issuance: exercising an option grant, settling an RSU
 * award into shares, and cancelling what a departing holder never earned.
 *
 * All three are deliberately explicit actions rather than fields on the edit
 * form. "Exercised: 12,000" typed into a text box says nothing about when it
 * happened or whether a certificate was ever issued for it, and an award that
 * can only be deleted leaks its shares out of the option pool forever.
 *
 * Options and RSUs share the cancellation form: the arithmetic is the same
 * (cancelled units go back to the pool, surviving units keep vesting), and only
 * the vocabulary differs.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { field, flagInvalid, authorizedWarning } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { ensureShareClass } from './securityform.js';
import { forfeitureDestination } from './planform.js';
import { store, isRefusal } from '../lib/store.js';
import {
  grantOutstanding, grantExercised, grantStatus, vestedQuantity,
  isISO, isoGrantOverYears, isoBasisNote, ISO_ANNUAL_LIMIT, exerciseEconomics, exerciseCutoff,
  cancellationHistory, vestingCeiling, exerciseRoom,
  rsuOutstanding, rsuSettled, rsuStatus, hasLiquidityCondition,
  plansOf, awardPlanId, recyclingRule,
} from '../lib/captable.js';
import {
  shares as fmtShares, sharePrice, money, moneyWhole, moneyUSD, dateLong, amountValue, countLabel,
} from '../lib/format.js';
import { parseNum, todayISO } from '../lib/util.js';

const numInput = (attrs = {}) => el('input.input', {
  type: 'text', inputmode: 'numeric', autocomplete: 'off', ...attrs,
});

const invalid = (input, message) => {
  flagInvalid(input, message);
  input?.focus();
  toast(message, { icon: 'alert' });
};

/**
 * Why an exercise or settlement dated `when` is held to `room`: the vesting
 * of its own day, or - when an exercise already on file after it is what
 * binds - that exercise, which the new one would put ahead of its schedule.
 * The refusal names the day either way. See exerciseRoom.
 */
const ROOM_WORDS = {
  option: { verb: '行权', event: '行权', noun: '份期权' },
  unit: { verb: '结算', event: '结算', noun: '份 RSU' },
};
function roomMessage({ room, on }, when, noun) {
  const { verb, event, noun: label } = ROOM_WORDS[noun];
  if (on > when) {
    return room > 0
      ? `${dateLong(when)} 最多仅可${verb} ${countLabel(room, label)}，否则将导致 ${dateLong(on)} 的${event}超出当日已归属额度`
      : `${dateLong(when)} 无法${verb}，否则将导致 ${dateLong(on)} 的${event}超出当日已归属额度`;
  }
  return room > 0
    ? `截至 ${dateLong(when)}，仅有 ${countLabel(room, label)}已归属且未${verb}`
    : `截至 ${dateLong(when)} 尚未有任何份额归属`;
}

/* ---------- Action sheet ---------- */

const STATUS_LABEL = {
  active: '有效',
  'partially-exercised': '部分行权',
  exercised: '已全部行权',
  cancelled: '已注销',
  expired: '已过期',
};

export function grantStatusLabel(grant, asOf) {
  return STATUS_LABEL[grantStatus(grant, asOf)];
}

const RSU_STATUS_LABEL = {
  active: '有效',
  'partially-settled': '部分结算',
  settled: '已全部结算',
  cancelled: '已注销',
};

export function rsuStatusLabel(award, asOf) {
  return RSU_STATUS_LABEL[rsuStatus(award, asOf)];
}

const WORDS = {
  option: { unit: '期权', one: '份期权', gone: '行权', goneVerb: '行权' },
  rsu: { unit: 'RSU 单位', one: '份单位', gone: '结算', goneVerb: '结算' },
};

/** Units of an award that already became shares and can never be cancelled. */
const claimed = (award) => (award.kind === 'rsu' ? rsuSettled(award) : grantExercised(award));

/**
 * The day a lifecycle sheet opens on: today, held inside the award's own
 * life. Not after the right to exercise ended - a lapsed grant can still
 * record an exercise made while it was live, dated the last day that
 * qualifies - and not before the award exists. A grant dated for next month's
 * board meeting opened every sheet on today, a day the store refuses and the
 * date field's own `min` blocked before the app could say why: the sheet
 * proposed a date it could not submit, and the browser's bubble was the only
 * explanation. The award's date is the earliest day anything can happen to
 * it, so it is what the sheet opens on.
 */
function openingDate(award, { cutoff = '' } = {}) {
  const today = todayISO();
  const granted = award.grantDate || award.date || '';
  const when = cutoff && cutoff < today ? cutoff : today;
  return granted > when ? granted : when;
}

/*
 * The share class an exercise certificate is proposed in: the one the
 * grant's plan is written for (see the plan sheet), when the plan names a
 * class still on file, and otherwise the first common class.
 */
function exerciseClassId(grant) {
  const plans = plansOf(store.company);
  const plan = plans.find((p) => p.id === awardPlanId(grant, plans));
  if (plan?.classId && store.shareClass(plan.classId)) return plan.classId;
  return (store.classes.find((c) => c.kind === 'common') || store.classes[0])?.id;
}

/** The lifecycle menu for one grant: exercise, cancel. */
export function openGrantActions(grant) {
  const today = todayISO();
  const status = grantStatus(grant, today);
  const remaining = grantOutstanding(grant);
  /* Measured on the day the exercise form opens on - the last day the grant
     could still be exercised, or its own date for a grant not yet in effect.
     The schedule keeps running past an expiration in the arithmetic, so a
     lapsed grant read here as having more vested and exercisable than the
     form beneath would then accept. */
  const cutoff = exerciseCutoff(grant);
  const latest = openingDate(grant, { cutoff });
  const vestedFree = exerciseRoom(grant, store.securities, latest).room;
  // Early-exercise grants let the holder buy ahead of the schedule.
  const exercisable = grant.earlyExercise
    ? Math.max(0, remaining - grantExercised(grant))
    : vestedFree;
  // What the cancel form will actually accept: exercised options were
  // bought and can never be cancelled back.
  const cancellable = Math.max(0, remaining - grantExercised(grant));
  // Exercises recorded on the grant alone, with no certificate to date them.
  const uncertified = store.uncertifiedExercises(grant);

  const row = ({ ic, title, sub, disabled, onclick }) => el('button.more-row', {
    disabled: !!disabled,
    onclick: disabled ? null : () => { modal.close(); onclick(); },
  },
    el('span.more-ic', { html: icon(ic, 18, 1.9) }),
    el('span.grow', {},
      el('div.t', {}, title),
      el('div.s', {}, sub)),
    disabled ? null : el('span', { html: icon('chevR', 16, 2), style: { color: 'var(--ink-3)', display: 'inline-flex' } })
  );

  const overYears = isoGrantOverYears(store.db, grant);
  const content = el('div', {},
    el('p.small.muted', { style: { marginBottom: '10px' } },
      `有效 ${fmtShares(remaining)} 份 · 已行权 ${fmtShares(grantExercised(grant))} 份 · ${isISO(grant) ? 'ISO' : 'NSO'} · ${STATUS_LABEL[status]}`),
    overYears.length ? el('p.small.warn', { style: { marginBottom: '10px' } },
      `该持股人在 ${overYears.map((o) => o.year).join('、')} 年度首次可行权的 ISO 总额超过了 ${moneyUSD(ISO_ANNUAL_LIMIT)} 法定上限${isoBasisNote(overYears)}，超出部分依法视为 NSO。`) : null,
    row({
      ic: 'coins',
      title: '记录行权',
      sub: exercisable > 0
        ? (grant.earlyExercise && exercisable > vestedFree
          ? `已归属 ${fmtShares(vestedFree)} 份 · 提前行权最高可行权 ${fmtShares(exercisable)} 份`
          : `已归属未行权 ${fmtShares(exercisable)} 份`)
        : (grant.earlyExercise ? '暂无剩余可行权份额' : '暂无已归属的可行权份额'),
      disabled: exercisable <= 0,
      onclick: () => openExerciseForm(grant),
    }),
    uncertified > 0 ? row({
      ic: 'file-text',
      title: '补发行权持股凭证',
      sub: `尚有 ${fmtShares(uncertified)} 份已行权期权未签发持股凭证`,
      onclick: () => openCertifyForm(grant),
    }) : null,
    row({
      ic: 'x',
      title: '注销期权',
      sub: cancellable > 0
        ? (status === 'expired'
          ? `逾期期权注销后${forfeitureDestination(grant, 'expiration').they}`
          : `未归属期权注销后${forfeitureDestination(grant, 'cancellation').they}`)
        : remaining > 0
          ? '剩余份额已全部行权'
          : '该笔授予已全部注销',
      disabled: cancellable <= 0,
      onclick: () => openCancelForm(grant),
    })
  );

  const modal = openModal({ title: `${grant.label} 操作`, content });
  return modal;
}

/* ---------- Record exercise ---------- */

export function openExerciseForm(grant) {
  /* The right to exercise ends at the expiration or the post-termination
     deadline, whichever comes first. A grant past that day can still record
     an exercise that happened while it was live, so the form stays open and
     dates itself to the last day that qualifies - see openingDate. */
  const cutoff = exerciseCutoff(grant);
  const latest = openingDate(grant, { cutoff });
  const alreadyExercised = grantExercised(grant);
  /* Vesting is measured on the exercise date - the store enforces exactly
     this - so a backdated exercise checks against that day's balance, not
     today's larger one: net of what had been exercised by that day rather
     than of every exercise on file, and against the exercises already dated
     after it. See exerciseRoom. */
  const roomOn = (when) => exerciseRoom(grant, store.securities, when);
  const vestedFreeOn = (when) => roomOn(when).room;
  const vestedFree = vestedFreeOn(latest);
  // Early-exercise grants can buy the unvested balance too; the certificate
  // then reverse-vests on the grant's own schedule.
  const exercisable = grant.earlyExercise
    ? Math.max(0, grantOutstanding(grant) - alreadyExercised)
    : vestedFree;

  const qtyInput = numInput({
    value: amountValue(vestedFree > 0 ? vestedFree : exercisable),
    'aria-label': '行权份数',
  });
  const granted = grant.grantDate || grant.date || '';
  const dateInput = el('input.input', {
    type: 'date', value: latest, 'aria-label': '行权日期',
    ...(granted ? { min: granted } : {}),
    ...(cutoff ? { max: cutoff } : {}),
  });
  const issueCheck = el('input', { type: 'checkbox', checked: true });
  const defaultClassId = exerciseClassId(grant);
  const classSelect = store.classes.length
    ? el('select.select', { 'aria-label': '新持股凭证对应的股份类别' },
      store.classes.map((c) => el('option', { value: c.id, selected: c.id === defaultClassId }, c.name)))
    : null;

  const costLine = el('p.field-hint', {});
  const spreadBlock = el('div');
  const earlyLine = el('p.field-hint.warn', { role: 'status', style: { display: 'none' } },
    '本次操作包含未归属期权的提前行权：签发的持股凭证将沿用原归属计划（反向归属），且须在签发后 30 天内考虑提交 83(b) 申报。');
  const syncCost = () => {
    const n = parseNum(qtyInput.value) ?? 0;
    const when = dateInput.value || latest;
    costLine.textContent = n > 0 && grant.strike > 0
      ? `按行权价 ${sharePrice(grant.strike)}/股计算，行权总价：${money(n * grant.strike)}`
      : '';
    spreadBlock.replaceChildren(...(n > 0 ? spreadLines(store.db, grant, n, when) : []));
    earlyLine.style.display = grant.earlyExercise && n > vestedFreeOn(when) ? '' : 'none';
  };
  qtyInput.addEventListener('input', syncCost);
  dateInput.addEventListener('change', syncCost);
  syncCost();

  const overrun = authorizedWarning();
  const syncOverrun = () => {
    if (!classSelect || !issueCheck.checked) { overrun.sync(store.db, '', 0); return; }
    overrun.sync(store.db, classSelect.value, parseNum(qtyInput.value) ?? 0);
  };
  qtyInput.addEventListener('input', syncOverrun);
  classSelect?.addEventListener('change', syncOverrun);
  const certBlock = el('div', {},
    classSelect
      ? field('股份类别', el('div.select-wrap', {}, classSelect),
        '持股凭证将按原期权行权价签发')
      : el('p.field-hint', { style: { marginBottom: '12px' } },
        '系统将自动创建“普通股”类别用于签发凭证，后续可在“股份类别”中设置授权股数。'),
    overrun.node);
  const syncCert = () => { certBlock.style.display = issueCheck.checked ? '' : 'none'; syncOverrun(); };
  issueCheck.addEventListener('change', syncCert);
  syncCert();

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    '确认记录行权');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const n = parseNum(qtyInput.value) ?? 0;
      if (parseNum(qtyInput.value) === null && qtyInput.value.trim()) return invalid(qtyInput, '期权份数必须为数字，例如 1,000');
      if (!(n > 0)) return invalid(qtyInput, '请输入行权期权份数');
      if (!Number.isInteger(n)) return invalid(qtyInput, '期权行权份数必须为整数');
      const left = Math.max(0, grantOutstanding(grant) - alreadyExercised);
      if (n > left) return invalid(qtyInput, `仅剩 ${countLabel(left, '份期权')}可供行权`);
      const when = dateInput.value || latest;
      if (when < (grant.grantDate || grant.date || when)) {
        return invalid(dateInput, '行权日期不能早于授予日期');
      }
      if (cutoff && when > cutoff) {
        return invalid(dateInput, `该笔期权的行权窗口已于 ${dateLong(cutoff)} 截止`);
      }
      const room = roomOn(when);
      if (!grant.earlyExercise && n > room.room) return invalid(qtyInput, roomMessage(room, when, 'option'));

      saveBtn.disabled = true;
      try {
        let classId = null;
        if (issueCheck.checked) {
          classId = classSelect?.value;
          if (!classId) classId = (await ensureShareClass()).id;
        }
        const cert = await store.exerciseOption(grant.id, { quantity: n, date: when, classId });
        const holder = store.stakeholder(grant.stakeholderId)?.name || '持有人';
        const certLabel = cert?.label || null;
        store.logActivity(certLabel
          ? `${holder} 对 ${grant.label} 行权 ${countLabel(n, '份期权')}，签发 ${certLabel}`
          : `${holder} 对 ${grant.label} 行权 ${countLabel(n, '份期权')}`, 'coins');
        toast(certLabel ? `已记录行权 · 已签发 ${certLabel}` : '已记录行权');
        modal.close();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      grant.earlyExercise && exercisable > vestedFree
        ? `${grant.label} 现有 ${fmtShares(vestedFree)} 份已归属未行权；支持提前行权，最高可行权 ${fmtShares(exercisable)} 份。`
        : `${grant.label} 现有 ${fmtShares(exercisable)} 份已归属未行权。`),
    el('div.form-grid', {},
      field('行权份数', qtyInput),
      field('行权日期', dateInput)),
    costLine,
    spreadBlock,
    earlyLine,
    isISO(grant) ? el('p.field-hint', { style: { marginBottom: '12px' } },
      '本次为 ISO 行权：公司须就该公历年度向税务机关申报 Form 3921。') : null,
    el('label.check-row', { style: { margin: '4px 0 12px' } }, issueCheck,
      el('span', {}, '同步签发持股凭证')),
    certBlock,
    saveBtn);

  const modal = openModal({ title: `${grant.label} 行权`, content: form });
}

/**
 * Issue the certificate for an exercise recorded without one.
 *
 * The exercise form can issue a certificate only for options it is
 * exercising, and these have already left the exercisable balance - so an
 * exercise recorded with the certificate box unticked, or a cap table
 * imported with its counters but not its certificates, had no way to be
 * papered afterwards, while the Form 3921 report went on saying to issue
 * the certificate. The counter does not move here: the exercise happened.
 * The certificate is dated the day it did, and held to the same rules an
 * exercise is - see Store.certifyExercise.
 */
export function openCertifyForm(grant) {
  const cutoff = exerciseCutoff(grant);
  const latest = openingDate(grant, { cutoff });
  const granted = grant.grantDate || grant.date || '';
  const uncertified = store.uncertifiedExercises(grant);
  /* Vested on a date, net of what had been exercised by then - what the
     exercise form would have measured this one against on the day. The
     options being certified leave the undated balance as they gain a day.
     See exerciseRoom. */
  const roomOn = (when, n) => exerciseRoom(grant, store.securities, when, { certifying: n });
  const vestedFreeOn = (when, n) => roomOn(when, n).room;

  const qtyInput = numInput({ value: amountValue(uncertified), 'aria-label': '补发凭证对应期权份数' });
  const dateInput = el('input.input', {
    type: 'date', value: latest, 'aria-label': '行权日期',
    ...(granted ? { min: granted } : {}),
    ...(cutoff ? { max: cutoff } : {}),
  });
  const defaultClassId = exerciseClassId(grant);
  const classSelect = store.classes.length
    ? el('select.select', { 'aria-label': '持股凭证股份类别' },
      store.classes.map((c) => el('option', { value: c.id, selected: c.id === defaultClassId }, c.name)))
    : null;

  const costLine = el('p.field-hint', {});
  const spreadBlock = el('div');
  const earlyLine = el('p.field-hint.warn', { role: 'status', style: { display: 'none' } },
    '该日期时部分期权尚未归属，因此签发的持股凭证将沿用原归属计划（反向归属），其 83(b) 窗口期自该行权日起算。');
  const syncCost = () => {
    const n = parseNum(qtyInput.value) ?? 0;
    const when = dateInput.value || latest;
    costLine.textContent = n > 0 && grant.strike > 0
      ? `按行权价 ${sharePrice(grant.strike)}/股签发，对应已付行权款 ${money(n * grant.strike)}`
      : '';
    spreadBlock.replaceChildren(...(n > 0 ? spreadLines(store.db, grant, n, when) : []));
    earlyLine.style.display = grant.earlyExercise && n > 0 && n > vestedFreeOn(when, n) ? '' : 'none';
  };
  qtyInput.addEventListener('input', syncCost);
  dateInput.addEventListener('change', syncCost);
  syncCost();

  const overrun = authorizedWarning();
  const syncOverrun = () => {
    if (classSelect) overrun.sync(store.db, classSelect.value, parseNum(qtyInput.value) ?? 0);
  };
  qtyInput.addEventListener('input', syncOverrun);
  classSelect?.addEventListener('change', syncOverrun);
  syncOverrun();

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    '签发持股凭证');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const n = parseNum(qtyInput.value) ?? 0;
      if (!(n > 0)) return invalid(qtyInput, '请输入本凭证涵盖的已行权期权份数');
      if (!Number.isInteger(n)) return invalid(qtyInput, '持股凭证股数必须为整数');
      if (n > uncertified) {
        return invalid(qtyInput, `仅有 ${fmtShares(uncertified)} 份已行权期权尚未签发凭证`);
      }
      const when = dateInput.value || latest;
      if (granted && when < granted) {
        return invalid(dateInput, '行权日期不能早于授予日期');
      }
      if (cutoff && when > cutoff) {
        return invalid(dateInput, `该笔期权的行权窗口已于 ${dateLong(cutoff)} 截止`);
      }
      const { room, on } = roomOn(when, n);
      if (!grant.earlyExercise && n > room) {
        return invalid(dateInput, on > when
          ? (room > 0
            ? `${dateLong(when)} 最多仅可补录 ${fmtShares(room)} 份，否则将导致 ${dateLong(on)} 的行权超出当日已归属额度`
            : `不能将行权日定为 ${dateLong(when)}，否则将导致 ${dateLong(on)} 的行权超出当日已归属额度`)
          : (room > 0
            ? `截至 ${dateLong(when)}，仅有 ${fmtShares(room)} 份已归属`
            : `截至 ${dateLong(when)} 尚未有任何份额归属`));
      }

      saveBtn.disabled = true;
      try {
        const classId = classSelect?.value || (await ensureShareClass()).id;
        const cert = await store.certifyExercise(grant.id, { quantity: n, date: when, classId });
        const holder = store.stakeholder(grant.stakeholderId)?.name || '持有人';
        store.logActivity(
          `已向 ${holder} 补发 ${cert.label}（对应 ${grant.label} 已行权 ${countLabel(n, '份期权')}）`, 'file-text');
        toast(`已签发 ${cert.label}`);
        modal.close();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      `${grant.label} 尚有 ${fmtShares(uncertified)} 份已行权期权未签发持股凭证。`
      + '请按实际行权日期补发凭证；原期权已记录的行权总数不会改变。'),
    el('div.form-grid', {},
      field('涵盖期权份数', qtyInput),
      field('行权日期', dateInput)),
    costLine,
    spreadBlock,
    earlyLine,
    isISO(grant) ? el('p.field-hint', { style: { marginBottom: '12px' } },
      '本次为 ISO 行权：补录行权日期后将自动纳入该年度 Form 3921 税务报表。') : null,
    classSelect
      ? field('股份类别', el('div.select-wrap', {}, classSelect),
        '持股凭证将按原期权行权价签发')
      : el('p.field-hint', { style: { marginBottom: '12px' } },
        '系统将自动创建“普通股”类别用于签发凭证，后续可在“股份类别”中设置授权股数。'),
    overrun.node,
    saveBtn);

  const modal = openModal({ title: `补发 ${grant.label} 行权凭证`, content: form });
}

export function spreadLines(db, grant, quantity, date) {
  const e = exerciseEconomics(db, grant, { quantity, date });
  if (!e.fmv) {
    return [el('p.field-hint', {},
      '该日期尚无在档 409A 估值，无法测算行权价差。请前往“设置”登记评估机构出具的 409A 估值。')];
  }
  const lines = [
    el('p.field-hint', {},
      `${dateLong(date)} 公允市场价值（FMV）：${sharePrice(e.fmv.fmvPerShare)}/股`
      + `（409A 生效日 ${dateLong(e.fmv.date)}）。`),
  ];
  if (e.spread > 0) {
    lines.push(el('p.field-hint', {},
      `行权价差（Bargain Spread）：${money(e.spread)}（每股 ${sharePrice(e.spreadPerShare)} × ${fmtShares(e.quantity)} 股）。`
      + (e.iso
        ? 'ISO 行权价差在行权时计入替代性最低税（AMT）调整项，不计入普通应税所得。'
        : 'NSO 行权价差在行权时即作为普通薪资所得计税并须代扣代缴。')));
  } else if (e.spread < 0) {
    lines.push(el('p.field-hint', {},
      '行权价高于当日公允市场价值，不存在正向价差。'));
  } else {
    lines.push(el('p.field-hint', {},
      '行权价等于当日公允市场价值，价差为零。'));
  }
  if (e.iso && e.qualifyingDate) {
    lines.push(el('p.field-hint', {},
      `享受 ISO 合格处置（Qualifying Disposition）税收优惠须持股至 ${dateLong(e.qualifyingDate)}（授予满 2 年且行权满 1 年，取较晚者）。`));
  }
  lines.push(el('p.field-hint', { style: { marginBottom: '12px' } },
    '以上仅基于在档 409A 估值作算术测算，不构成税务意见，未套用具体税率、税档或预扣规则。'));
  return lines;
}

/* ---------- RSU awards ---------- */

export function openRsuActions(award) {
  const today = todayISO();
  const remaining = rsuOutstanding(award);
  const settled = rsuSettled(award);
  const settleable = exerciseRoom(award, store.securities, openingDate(award)).room;
  const cancellable = Math.max(0, remaining - settled);

  const row = ({ ic, title, sub, disabled, onclick }) => el('button.more-row', {
    disabled: !!disabled,
    onclick: disabled ? null : () => { modal.close(); onclick(); },
  },
    el('span.more-ic', { html: icon(ic, 18, 1.9) }),
    el('span.grow', {},
      el('div.t', {}, title),
      el('div.s', {}, sub)),
    disabled ? null : el('span', { html: icon('chevR', 16, 2), style: { color: 'var(--ink-3)', display: 'inline-flex' } })
  );

  const content = el('div', {},
    el('p.small.muted', { style: { marginBottom: '10px' } },
      `有效 ${fmtShares(remaining)} 份 · 已结算 ${fmtShares(settled)} 份 · ${rsuStatusLabel(award, today)}`),
    hasLiquidityCondition(award) ? el('p.small.warn', { style: { marginBottom: '10px' } },
      '该笔 RSU 附带流动性事件触发条件，请于流动性事件发生后再记录结算。') : null,
    row({
      ic: 'coins',
      title: '记录结算',
      sub: settleable > 0
        ? `已归属待结算 ${fmtShares(settleable)} 份`
        : '暂无已归属可结算份额',
      disabled: settleable <= 0,
      onclick: () => openSettleForm(award),
    }),
    row({
      ic: 'x',
      title: '注销 RSU',
      sub: cancellable > 0
        ? `未归属单位注销后${forfeitureDestination(award, 'cancellation').they}`
        : remaining > 0
          ? '剩余单位已全部结算'
          : '该笔授予已全部注销',
      disabled: cancellable <= 0,
      onclick: () => openCancelForm(award),
    })
  );

  const modal = openModal({ title: `${award.label} 操作`, content });
  return modal;
}

export function openSettleForm(award) {
  const today = openingDate(award);
  const already = rsuSettled(award);
  const roomOn = (when) => exerciseRoom(award, store.securities, when);
  const settleableOn = (when) => roomOn(when).room;
  const settleable = settleableOn(today);

  const qtyInput = numInput({ value: amountValue(settleable), 'aria-label': '结算份数' });
  const granted = award.grantDate || award.date || '';
  const dateInput = el('input.input', {
    type: 'date', value: today, 'aria-label': '结算日期',
    ...(granted ? { min: granted } : {}),
  });
  const cls = store.shareClass(award.classId);
  const classSelect = store.classes.length
    ? el('select.select', { 'aria-label': '结算对应股份类别' },
      store.classes.map((c) => el('option', {
        value: c.id, selected: c.id === award.classId,
      }, c.name)))
    : null;

  const summary = el('p.field-hint', {});
  const syncSummary = () => {
    const n = parseNum(qtyInput.value) ?? 0;
    const on = settleableOn(dateInput.value || today);
    summary.textContent = n > 0
      ? `将零对价签发 ${countLabel(n, '股')}；尚余 ${countLabel(Math.max(0, rsuOutstanding(award) - already - n), '份单位')}未结算。`
      : `截至该日期有 ${countLabel(on, '份单位')}已归属待结算。`;
  };
  qtyInput.addEventListener('input', syncSummary);
  dateInput.addEventListener('change', syncSummary);
  syncSummary();

  const overrun = authorizedWarning();
  const syncOverrun = () => overrun.sync(store.db, classSelect?.value || award.classId, parseNum(qtyInput.value) ?? 0);
  qtyInput.addEventListener('input', syncOverrun);
  classSelect?.addEventListener('change', syncOverrun);
  syncOverrun();

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    '确认记录结算');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const n = parseNum(qtyInput.value) ?? 0;
      if (parseNum(qtyInput.value) === null && qtyInput.value.trim()) return invalid(qtyInput, '结算份数必须为数字，例如 1,000');
      if (!(n > 0)) return invalid(qtyInput, '请输入本次结算份数');
      if (!Number.isInteger(n)) return invalid(qtyInput, 'RSU 结算份数必须为整数');
      const when = dateInput.value || today;
      if (when < (award.grantDate || award.date || when)) {
        return invalid(dateInput, '结算日期不能早于授予日期');
      }
      const room = roomOn(when);
      if (n > room.room) return invalid(qtyInput, roomMessage(room, when, 'unit'));

      saveBtn.disabled = true;
      try {
        const cert = await store.settleRSU(award.id, {
          quantity: n, date: when, classId: classSelect?.value || award.classId,
        });
        const holder = store.stakeholder(award.stakeholderId)?.name || '持有人';
        store.logActivity(
          `已为 ${holder} 结算 ${award.label} 共 ${countLabel(n, '份单位')}，签发 ${cert.label}`, 'coins');
        toast(`已记录结算 · 已签发 ${cert.label}`);
        modal.close();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      `${award.label} 现有 ${fmtShares(settleable)} 份已归属待结算。结算将签发 ${cls?.name || '对应股份类别'} 的持股凭证并关联至本授予记录。`),
    el('div.form-grid', {},
      field('结算份数', qtyInput),
      field('结算日期', dateInput)),
    summary,
    classSelect
      ? field('结算对应股份类别', el('div.select-wrap', {}, classSelect),
        '原授予约定的股份类别，修改后将签发至所选类别。')
      : null,
    overrun.node,
    el('p.field-hint', { style: { marginBottom: '12px' } },
      '本工具不测算代扣税、卖股缴税（Sell-to-Cover）或净额结算，此处记录的是持有人实际获得的股数。'),
    saveBtn);

  const modal = openModal({ title: `结算 ${award.label}`, content: form });
}

/* ---------- Cancel an award ---------- */

/**
 * The day a departed holder's award is cancelled on: the departure, where the
 * units unvested that day are what the plan forfeited - unless more has been
 * settled or exercised since than had vested by then. The departure flow
 * leaves RSU awards to the cancel sheet, so an award can go on vesting and
 * settling after the holder left, and a cancellation dated on the departure
 * would then freeze its vesting below what was settled, which the store
 * refuses. It is dated on the last settlement instead, the first day the
 * schedule covers what was claimed (today, when nothing dated does). The
 * needs-attention row and the award's own actions sheet both open the cancel
 * sheet on it; the sheet used to open on the departure day from the actions
 * menu and refuse its own default.
 */
export function cancelDayFor(award, left) {
  if (award.kind === 'option' && award.earlyExercise) return left;
  const claimed = award.kind === 'rsu' ? rsuSettled(award) : grantExercised(award);
  const vestedOn = (day) => vestedQuantity({ ...award, cancelledDate: '', vestingStoppedAt: '' }, day);
  if (claimed <= vestedOn(left)) return left;
  const latest = store.securities
    .filter((s) => s.kind === 'shares' && !s.fromTransferId && s.date
      && (award.kind === 'rsu' ? s.fromRsuId : s.fromOptionId) === award.id)
    .reduce((a, s) => (a && a >= s.date ? a : s.date), '');
  const today = todayISO();
  if (latest && latest > left && latest <= today && claimed <= vestedOn(latest)) return latest;
  return today;
}

/**
 * Put back exactly the cancellation the toast is offering to undo.
 *
 * Read fresh and matched against what was written, so anything cancelled on
 * the same award since - by another sheet, in the seconds the toast is up -
 * is left alone rather than being rolled back along with it. Putting back an
 * empty history drops the cancellation date with it, which is what the
 * sanitizer does and what "never cancelled" means.
 */
async function undoCancel(grant, { n, previously, history, words }) {
  const now = store.security(grant.id);
  const current = Math.max(0, Math.round(Number(now?.cancelled) || 0));
  if (!now || current !== previously + n) {
    toast(`${grant.label} 此后已发生变更，未执行撤销`, { icon: 'alert' });
    return;
  }
  try {
    await store.updateSecurity(grant.id, { cancelled: 0, cancelledDate: '', cancellations: history });
    store.logActivity(
      `已恢复 ${grant.label} 的 ${countLabel(n, words.one)}`, 'refresh');
    toast(grant.kind === 'rsu' ? '已恢复 RSU 单位' : '已撤销注销', { icon: 'refresh' });
  } catch (err) {
    console.error(err);
    toast(isRefusal(err) ? err.message : '撤销失败，请检查网络连接',
      { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
  }
}

export function openCancelForm(grant, { quantity = null, date = null } = {}) {
  const today = todayISO();
  const remaining = grantOutstanding(grant);
  const words = WORDS[grant.kind] || WORDS.option;

  /* A grant whose window has closed lapses whole: everything still
     unexercised goes back, as of the day the right to exercise ended. The
     needs-attention row opens this sheet with exactly that filled in, but the
     grant's own actions sheet opened it on today's unvested balance - which
     on a grant that vested in full years before it expired is zero, so the
     sheet offered to return nothing and dated the lapse today. The same two
     answers now, whichever way in. */
  const cutoff = grant.kind === 'option' ? exerciseCutoff(grant) : '';
  const lapsed = !!cutoff && cutoff < today;
  if (lapsed && quantity === null) quantity = remaining - claimed(grant);
  if (lapsed && !date) date = cutoff;

  /* An award of a holder who has departed opens on the day they left: that
     is the day the plan forfeited the unvested units, and the departure flow
     leaves RSU awards to this sheet. An option grant the flow covered
     carries its vesting stop and opens on today - the departure already took
     its unvested balance, and whatever is cancelled from it afterwards (a
     lapse) is dated by its own event. One it never covered (added or
     backdated since) has no stop, and opens on the departure day with that
     day's unvested balance, as the needs-attention row for it does; opened
     on today it offered the smaller balance of a schedule still running for
     a holder long gone. */
  const holder = store.stakeholder(grant.stakeholderId);
  const granted = grant.grantDate || grant.date || '';
  const uncovered = grant.kind === 'rsu' || (grant.kind === 'option' && !grant.vestingStoppedAt);
  const leaverDay = uncovered && holder?.departed && holder.departed >= granted && holder.departed <= today
    ? cancelDayFor(grant, holder.departed) : '';
  const dateInput = el('input.input', {
    type: 'date', value: date || leaverDay || openingDate(grant), 'aria-label': '注销日期',
    ...(granted ? { min: granted } : {}),
  });
  const qtyInput = numInput({ 'aria-label': `注销${words.unit}数量` });
  const summary = el('p.field-hint', {});
  const plans = plansOf(store.company);
  const plan = plans.find((p) => p.id === awardPlanId(grant, plans)) || null;
  const forfeiture = () => (cutoff && (dateInput.value || today) === cutoff ? 'expiration' : 'cancellation');
  const destination = () => forfeitureDestination(grant, forfeiture()).they;

  let qtyEdited = quantity !== null;
  if (qtyEdited) qtyInput.value = amountValue(Math.max(0, Math.round(quantity)));
  const unvestedOn = (when) => {
    const vested = vestedQuantity({ ...grant, cancelledDate: '', vestingStoppedAt: '' }, when);
    return Math.max(0, remaining - Math.max(vested, claimed(grant)));
  };
  const intro = el('p.confirm-message', {});
  const syncDefaults = () => {
    const when = dateInput.value || today;
    if (!qtyEdited) qtyInput.value = amountValue(unvestedOn(when));
    const n = Math.min(remaining, Math.max(0, parseNum(qtyInput.value) ?? 0));
    summary.textContent = n > 0
      ? `将注销 ${countLabel(n, words.one)}（${destination()}）；尚余 ${fmtShares(remaining - n)} 份有效。`
      : '当前未设置注销数量。';
    intro.textContent = lapsed
      ? `${grant.label} 的行权窗口已于 ${dateLong(cutoff)} 截止，所有未行权份额均已失效。`
        + `失效期权将移出完全稀释股本，并${destination()}。`
      : `注销后的${words.unit}将移出完全稀释股本，并${destination()}。部分注销将优先扣减末期未归属份额，剩余${words.unit}维持原归属计划。`;
  };
  qtyInput.addEventListener('input', () => { qtyEdited = true; syncDefaults(); });
  dateInput.addEventListener('change', syncDefaults);
  syncDefaults();

  const saveBtn = el('button.btn.btn-danger.btn-block', { type: 'submit', style: { padding: '12px' } },
    grant.kind === 'rsu' ? '确认注销 RSU' : '确认注销期权');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const now = store.security(grant.id);
      if (!now || now.kind !== grant.kind) {
        toast(`${grant.label} 已不在股权架构表中`, { icon: 'alert' });
        modal.close();
        return;
      }
      const held = grantOutstanding(now);
      const when = dateInput.value || today;
      if (when < (now.grantDate || now.date || when)) {
        return invalid(dateInput, '注销日期不能早于授予日期');
      }
      const n = parseNum(qtyInput.value) ?? 0;
      if (!(n > 0)) return invalid(qtyInput, `请输入注销的${words.unit}数量`);
      if (!Number.isInteger(n)) return invalid(qtyInput, `注销的${words.unit}数量必须为整数`);
      if (n > held) {
        return invalid(qtyInput, `${grant.label} 当前仅有 ${fmtShares(held)} 份有效${words.unit}`);
      }
      const gone = claimed(now);
      if (held - n < gone) {
        return invalid(qtyInput,
          `已有 ${fmtShares(gone)} 份${words.unit}完成${words.goneVerb}，无法注销`);
      }
      const previously = Math.max(0, Math.round(Number(now.cancelled) || 0));
      const stop = now.cancelledDate && now.cancelledDate < when ? now.cancelledDate : when;
      const ceiling = vestingCeiling({ ...now, cancelled: previously + n, cancelledDate: stop,
        cancellations: [...cancellationHistory(now), { quantity: n, date: when }].sort((a, b) => a.date.localeCompare(b.date)) });
      if (!now.earlyExercise && gone > ceiling && ceiling < vestingCeiling(now)) {
        return invalid(dateInput, `已有 ${fmtShares(gone)} 份${words.unit}完成${words.goneVerb}，`
          + `但截至 ${dateLong(when)} 仅归属 ${fmtShares(ceiling)} 份`);
      }

      saveBtn.disabled = true;
      try {
        const history = cancellationHistory(now);
        await store.updateSecurity(grant.id, {
          cancellations: [...history, { quantity: n, date: when }],
        });
        const holder = store.stakeholder(grant.stakeholderId)?.name || '持有人';
        store.logActivity(
          `已注销 ${grant.label}（${holder}）的 ${fmtShares(n)} 份${words.unit}，${destination()}`, 'x');
        toast(grant.kind === 'rsu' ? 'RSU 单位已注销' : n < held ? `已注销 ${countLabel(n, '份期权')}` : '期权已全部注销', {
          action: { label: '撤销', onClick: () => undoCancel(grant, { n, previously, history, words }) },
        });
        modal.close();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    intro,
    el('div.form-grid', {},
      field('注销日期', dateInput),
      field(grant.kind === 'rsu' ? '注销份数' : '注销期权份数', qtyInput)),
    summary,
    el('div', { style: { height: '12px' } }),
    saveBtn);

  const modal = openModal({ title: `注销 ${grant.label}`, content: form });
}
