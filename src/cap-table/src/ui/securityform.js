import { securityTermsEditor } from './financingterms.js';
/**
 * Issue / edit securities: share certificates, option grants, RSU awards,
 * warrants, SAFEs, and convertible notes. One modal, a kind switcher (locked
 * when editing), and per-kind fields. Stakeholders can be created inline so
 * issuing the first certificate never dead-ends.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { field, flagInvalid, segmented, holderOptionLabel, holderNamed, authorizedWarning } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { attachmentsSection } from './attachments.js';
import { splitsSincePhrase } from './split.js';
import { store, MAX_VESTING_TRANCHES, isRefusal } from '../lib/store.js';
import {
  STAKEHOLDER_KINDS, hasVesting, grantOutstanding, grantExercised,
  currentFMV, isoOverLimitYears, isoBasisNote, ISO_ANNUAL_LIMIT,
  VESTING_FREQUENCIES, ACCELERATION_TRIGGERS, vestingTranches, vestingScheduleLimit,
  rsuSettled, rsuOutstanding, cancellationHistory, exerciseCutoff, warrantExercised,
  deadline83b, DAYS_83B, exerciseAheadOfVesting, vestingCeiling, vestingStopDate, MAX_VESTING_MONTHS, unsplitFactor,
  plansOf, planAccepts, planRefusal, planBalances, planIsOpen, planCapacityError,
} from '../lib/captable.js';
import { planOptionLabel } from './planform.js';
import { parseNum, todayISO, addMonthsISO } from '../lib/util.js';
import {
  shares as fmtShares, pct, sharePrice, moneyWhole, moneyUSD, dateLong, currencySymbol,
  amountValue, decimalValue, countLabel,
} from '../lib/format.js';

const KINDS = [
  { value: 'shares', label: '股份' },
  { value: 'option', label: '期权' },
  { value: 'rsu', label: 'RSU' },
  { value: 'warrant', label: '认股权证' },
  { value: 'safe', label: 'SAFE' },
  { value: 'note', label: '可转债' },
];

const NEW_HOLDER = '__new__';

const countValue = (n) => (n === null || n === undefined || n === '' ? '' : amountValue(n));
const priceValue = (n) => (n === null || n === undefined || n === '' ? '' : decimalValue(n));

const OPTION_TERM_MONTHS = 120;

const SAFE_TYPE_HINT = {
  post: '投后估值上限在所有 SAFE 与可转债转股后锁定持有人的股权比例（YC 自 2018 年起的行业标准）。',
  pre: '投前估值上限按当前完全稀释总股本折算，后续新签发的 SAFE 也会对其产生稀释。',
};

const OPTION_TYPE_HINT = {
  nso: '非法定股票期权（NSO）：行权价差在行权时按普通薪资所得计税，任意对象均可获授。',
  iso: '激励股票期权（ISO）：持有人享有税收优惠，但仅限正式员工获授，且受每年 10 万美元法定限额约束。',
};

export async function ensureShareClass() {
  return store.classes.find((c) => c.kind === 'common') || store.classes[0]
    || store.addClass({ name: '普通股', kind: 'common', authorized: 0, pricePerShare: 0 });
}

/**
 * `prefill` seeds a field on a new record without pretending to be one: the
 * hiring plan opens this form with a planned grant's size in it, and nothing
 * else about the planned row is a security.
 */
export function openSecurityForm({
  kind = 'shares', existing = null, prefill = null, onSaved = null,
} = {}) {
  let currentKind = existing?.kind || kind;
  /* New SAFEs default to post-money (the YC standard since 2018); stored
     records carry whichever type they were saved with. */
  let safeType = existing?.kind === 'safe' ? (existing.safeType || 'pre') : 'post';
  /* New grants default to NSO: an ISO is a specific tax election with
     eligibility rules, not something to assume. */
  let optionType = existing?.kind === 'option' && existing.optionType === 'iso' ? 'iso' : 'nso';
  /* Schedule shape, custom tranches, and acceleration are modal state like
     safeType: switching kinds re-renders the form, and rebuilding them from
     scratch would silently discard half-entered tranches. */
  let schedule = vestingTranches(existing || {})
    ? 'custom'
    : (existing?.vestingFrequency || 'monthly');
  /**
   * The stored record, for the time-based schedule fields only - null once a
   * custom tranche list is what the record actually carries.
   *
   * A grant or award on tranches stores `vestingMonths: 0, cliffMonths: 0`,
   * which is the same shape a grant with no schedule at all has. Read back
   * literally, switching the picker from "Custom tranches" to Monthly filled
   * both fields with 0 - so saving turned a half-vested award into a fully
   * vested one without a word, since zero months means nothing is left to
   * earn. The standard 48 and 12 are what a schedule the user is choosing
   * afresh should propose, exactly as they do on a certificate.
   */
  const timeSchedule = vestingTranches(existing || {}) ? null : existing;
  const tranches = (existing?.vestingTranches || []).map((t) => ({ ...t }));
  /**
   * The position a schedule is measured against, which is not always what the
   * certificate holds. A repurchase out of the unvested tail leaves the whole
   * schedule behind on a smaller position - the app writes a 900-share
   * remainder against the 1,000-share schedule it was earning, and
   * vestedQuantity clamps it - so a tranche list summing past the
   * certificate's size can be the app's own record, and refusing it meant
   * refusing to save a price change without rewriting the vesting.
   */
  const scheduleWrittenFor = (qtyVal) => vestingScheduleLimit(existing, qtyVal);
  /* The tranche rows that are part of the schedule: anything with a date, a
     count, or text typed into the count box. A row added and left blank is
     not. */
  const scheduleRows = () => tranches.filter((t) => t.date || Number(t.quantity) > 0 || String(t.raw ?? '').trim());
  /* Whether the rows differ from the schedule the record stores - or the
     quantity they cover does, since a quantity grown past the list rewrites
     the schedule as much as a new row does. A new record has nothing to be
     unchanged from. The save holds an under-sum list to its rule only when
     this is true (a record already stored that way stays editable), and the
     hint under the editor reads the same predicate, so it never announces a
     rule the save is not going to apply. */
  const scheduleChanged = (rows, qtyVal) => {
    if (!existing) return true;
    const stored = existing.vestingTranches || [];
    return stored.length !== rows.length
      || rows.some((t, i) => t.date !== stored[i]?.date || Number(t.quantity) !== Number(stored[i]?.quantity))
      || qtyVal !== Math.round(Number(existing.quantity) || 0);
  };
  let accelTrigger = existing?.accelTrigger || '';
  let accelPct = existing?.accelPct ?? 100;
  /* The holder choice and any half-typed new-holder details are modal state,
     like safeType: switching kinds re-renders the whole form, and a picker
     rebuilt from scratch would silently reset to the first stakeholder.

     Nobody is chosen for a new security until someone is. The picker used to
     open on whichever stakeholder happened to be first - a founder, on most
     cap tables - so a grant confirmed without touching it went to them, the
     same default the transfer sheet and the round close refuse to make for
     their recipient. With no one on the cap table yet the new-holder fields
     open straight away, so issuing the first certificate still never
     dead-ends. */
  let chosenHolder = existing?.stakeholderId || (store.stakeholders.length ? '' : NEW_HOLDER);
  const newHolder = { name: '', kind: STAKEHOLDER_KINDS[0].value };
  const body = el('div');
  /* The per-kind fields are rebuilt when the kind changes; the switcher above
     them is not, so it keeps focus (and its aria-pressed state) across the
     change it caused. role=group + aria-pressed, like every other segmented
     control here: tablist semantics would promise arrow-key navigation and
     tab panels this control doesn't have. */
  const formWrap = el('div');
  const kindSeg = existing ? null : segmented(KINDS, {
    label: '证券类型', value: currentKind, extraClass: 'seg-kinds',
    onSelect: (value) => { currentKind = value; render(); },
  });
  const modal = openModal({
    title: existing ? `编辑 ${existing.label}` : '签发证券',
    content: body,
  });
  if (kindSeg) body.append(kindSeg);
  body.append(formWrap);

  const numInput = (attrs = {}) => el('input.input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off', ...attrs,
  });

  const ACCEL_HINT = {
    single: '发生控制权变更（如并购）时，以下比例的未归属份额立即加速归属。',
    double: '发生控制权变更且遭非自愿解聘时，以下比例的未归属份额加速归属。',
  };

  function scheduleEditor(controls, { startField = null, onChange = null } = {}) {
    const freqSelect = el('select.select', { 'aria-label': '归属计划方式' },
      VESTING_FREQUENCIES.map((f) => el('option', { value: f.value, selected: schedule === f.value }, f.label)),
      el('option', { value: 'custom', selected: schedule === 'custom' }, '自定义分期'));

    const timeFields = el('div', {},
      startField,
      el('div.form-grid', {},
        field('归属总月数', controls.vesting, '常见标准为 48 个月'),
        field('悬崖期（月）', controls.cliff, '常见标准为 12 个月')));

    const rowsWrap = el('div');
    const totalHint = el('p.field-hint', { style: { margin: '2px 0 12px' } });
    const syncTotal = () => {
      const target = parseNum(controls.qty.value) ?? 0;
      const written = scheduleWrittenFor(target);
      const sum = tranches.reduce((a, t) => a + Math.max(0, Number(t.quantity) || 0), 0);
      const short = scheduleChanged(scheduleRows(), target)
        ? `保存前还需补足 ${fmtShares(target - sum)} 股`
        : `另有 ${fmtShares(target - sum)} 股未排期（按原记录永不归属）`;
      totalHint.textContent = tranches.length
        ? `已排期 ${fmtShares(sum)} / ${fmtShares(target)} 股${sum > written
          ? ' —— 超出当前证券总量'
          : sum > target
            ? ' —— 差额部分已被回购'
            : sum < target ? ` —— ${short}` : ''}`
        : '暂未设置分期。请为每个归属日期添加一行，各行合计须等于证券总量。';
      onChange?.();
    };
    controls.syncTrancheTotal = syncTotal;
    controls.qty.addEventListener('input', syncTotal);
    const trancheHead = el('div.tranche-row', {},
      el('span.field-label', {}, '归属日期'),
      el('span.field-label', {}, '股数'));
    const renderRows = () => {
      rowsWrap.replaceChildren(...tranches.map((t, i) => el('div.tranche-row', {},
        el('input.input', {
          type: 'date', value: t.date || '', 'aria-label': `第 ${i + 1} 期归属日期`,
          onchange: (e) => { t.date = e.target.value; syncTotal(); },
        }),
        numInput({
          value: t.raw ?? countValue(t.quantity || ''), placeholder: '10,000', 'aria-label': `第 ${i + 1} 期股数`,
          oninput: (e) => { t.raw = e.target.value; t.quantity = parseNum(e.target.value) ?? 0; syncTotal(); },
        }),
        el('button.icon-btn', {
          type: 'button', 'aria-label': `移除第 ${i + 1} 期`, html: icon('x', 15, 2),
          onclick: () => {
            tranches.splice(i, 1);
            renderRows();
            const left = [...rowsWrap.querySelectorAll('.icon-btn')];
            (left[Math.min(i, left.length - 1)] || addTrancheBtn).focus();
          },
        }))));
      trancheHead.hidden = tranches.length === 0;
      addTrancheBtn.disabled = tranches.length >= MAX_VESTING_TRANCHES;
      trancheLimit.hidden = tranches.length < MAX_VESTING_TRANCHES;
      syncTotal();
    };
    const addTrancheBtn = el('button.btn.btn-ghost', {
      type: 'button', html: icon('plus', 14, 2.2),
      onclick: () => {
        if (tranches.length >= MAX_VESTING_TRANCHES) return;
        tranches.push({ date: '', quantity: 0 }); renderRows();
        rowsWrap.lastElementChild?.querySelector('input')?.focus();
      },
    }, ' 添加分期');
    const trancheLimit = el('p.field-hint', {},
      `最多支持 ${MAX_VESTING_TRANCHES} 期归属，请合并或删除现有分期后再新增。`);
    const customFields = el('div', {},
      trancheHead,
      rowsWrap,
      addTrancheBtn,
      trancheLimit,
      totalHint);
    renderRows();

    controls.accelPct = numInput({ value: accelPct, 'aria-label': '加速归属比例（%）' });
    controls.accelPct.addEventListener('input', () => { accelPct = controls.accelPct.value; });
    const accelHint = el('p.field-hint', { style: { display: accelTrigger ? '' : 'none', marginTop: '-8px' } },
      ACCEL_HINT[accelTrigger] || '');
    const accelPctField = field('加速比例（%）', controls.accelPct, '占尚未归属余额的比例');
    const accelSelect = el('select.select', { 'aria-label': '加速归属触发条件' },
      ACCELERATION_TRIGGERS.map((t) => el('option', { value: t.value, selected: accelTrigger === t.value }, t.label)));
    controls.accelSelect = accelSelect;
    const accelRow = el('div.form-grid', {},
      field('加速归属', el('div.select-wrap', {}, accelSelect)),
      accelPctField);
    const syncAccel = () => {
      accelPctField.style.display = accelTrigger ? '' : 'none';
      accelHint.style.display = accelTrigger ? '' : 'none';
      accelHint.textContent = ACCEL_HINT[accelTrigger] || '';
    };
    accelSelect.addEventListener('change', () => { accelTrigger = accelSelect.value; syncAccel(); });
    syncAccel();

    const syncMode = () => {
      timeFields.style.display = schedule === 'custom' ? 'none' : '';
      customFields.style.display = schedule === 'custom' ? '' : 'none';
    };
    freqSelect.addEventListener('change', () => { schedule = freqSelect.value; syncMode(); onChange?.(); });
    syncMode();

    return el('div', {},
      field('归属计划', el('div.select-wrap', {}, freqSelect)),
      timeFields,
      customFields,
      accelRow,
      accelHint);
  }

  function vestingStartControl(controls) {
    controls.vestStart = el('input.input', {
      type: 'date', value: existing?.vestingStart || controls.dateInput.value || todayISO(),
      'aria-label': '归属起算日期',
    });
    let edited = !!existing?.vestingStart && existing.vestingStart !== (existing.grantDate || existing.date);
    controls.vestStart.addEventListener('input', () => { edited = true; });
    controls.dateInput.addEventListener('change', () => {
      if (!edited && controls.dateInput.value) controls.vestStart.value = controls.dateInput.value;
    });
    return field('归属起算日', controls.vestStart,
      currentKind === 'shares' ? '可与股份签发日期不同' : '可与授予日期不同，用于折算历史服务期');
  }

  function certVestingBlock(controls) {
    const toggle = el('input', { type: 'checkbox', checked: hasVesting(existing || {}) });
    controls.vestToggle = toggle;
    const startField = vestingStartControl(controls);
    controls.vesting = numInput({ value: existing?.vestingMonths || 48, 'aria-label': '归属总月数' });
    controls.cliff = numInput({ value: existing?.vestingMonths ? (existing.cliffMonths ?? 0) : 12, 'aria-label': '悬崖期月数' });

    controls.filed83b = el('input', { type: 'checkbox', checked: !!existing?.filed83b });
    const anchor83b = existing?.date83b || '';
    controls.filed83bDate = el('input.input', {
      type: 'date', value: existing?.filed83b || anchor83b || controls.dateInput.value || todayISO(),
      'aria-label': '83(b) 申报日期',
    });
    let filedEdited = !!existing?.filed83b;
    controls.filed83bDate.addEventListener('input', () => { filedEdited = true; });
    controls.dateInput.addEventListener('change', () => {
      if (!filedEdited && !anchor83b && controls.dateInput.value) {
        controls.filed83bDate.value = controls.dateInput.value;
      }
    });
    const filed83bField = field('申报日期', controls.filed83bDate);
    const sync83b = () => { filed83bField.style.display = controls.filed83b.checked ? '' : 'none'; };
    controls.filed83b.addEventListener('change', sync83b);
    sync83b();

    const fields = el('div', {},
      scheduleEditor(controls, {
        startField,
      }),
      el('label.check-row', { style: { margin: '2px 0 4px' } }, controls.filed83b,
        el('span', {}, '已提交 83(b) 税务申报')),
      el('p.field-hint', { style: { marginBottom: '10px' } },
        '附带反向归属条款的股份自签发日起有 30 天 83(b) 申报窗口期。本工具仅作记录与提醒，不代为申报。'),
      filed83bField);
    const sync = () => { fields.style.display = toggle.checked ? '' : 'none'; };
    toggle.addEventListener('change', sync);
    sync();

    return el('div', { style: { marginBottom: '4px' } },
      el('label.check-row', { style: { marginBottom: '10px' } }, toggle,
        el('span', {}, '该股份附带归属计划（创始人限制性股票）')),
      fields);
  }

  function safeTypeField(controls) {
    const hint = el('p.field-hint', {}, SAFE_TYPE_HINT[safeType]);
    const seg = segmented([
      { value: 'post', label: '投后（Post-Money）' },
      { value: 'pre', label: '投前（Pre-Money）' },
    ], {
      label: '估值上限口径', value: safeType, wide: true,
      onSelect: (value) => {
        safeType = value;
        hint.textContent = SAFE_TYPE_HINT[safeType];
        controls.syncImplied?.();
      },
    });
    return el('div.field', {}, el('span.field-label', {}, '估值上限口径'), seg, hint);
  }

  function optionTypeField(onChange) {
    const hint = el('p.field-hint', {}, OPTION_TYPE_HINT[optionType]);
    const seg = segmented([
      { value: 'nso', label: 'NSO' },
      { value: 'iso', label: 'ISO' },
    ], {
      label: '税务类型', value: optionType, wide: true,
      onSelect: (value) => {
        optionType = value;
        hint.textContent = OPTION_TYPE_HINT[optionType];
        onChange?.();
      },
    });
    return el('div.field', {}, el('span.field-label', {}, '税务类型'), seg, hint);
  }

  function render() {
    clear(formWrap);

    /* Stakeholder picker with inline creation */
    const holderSelect = el('select.select', { 'aria-label': '股东/持股人' },
      existing || !store.stakeholders.length ? null
        : el('option', { value: '', disabled: true, selected: chosenHolder === '' }, '请选择股东/持股人…'),
      store.stakeholders.map((h) => el('option', {
        value: h.id, selected: h.id === chosenHolder,
      }, holderOptionLabel(h))),
      el('option', { value: NEW_HOLDER, selected: chosenHolder === NEW_HOLDER }, '+ 新增股东…'));
    const newHolderName = el('input.input', {
      type: 'text', value: newHolder.name, placeholder: '个人姓名或机构名称', maxlength: 120,
      'aria-label': '新股东姓名/名称',
      oninput: (e) => { newHolder.name = e.target.value; },
    });
    const newHolderKind = el('select.select', {
      'aria-label': '新股东类型',
      onchange: (e) => { newHolder.kind = e.target.value; },
    }, STAKEHOLDER_KINDS.map((k) => el('option', { value: k.value, selected: k.value === newHolder.kind }, k.label)));
    const newHolderRow = el('div.form-grid', { style: { display: chosenHolder === NEW_HOLDER ? undefined : 'none' } },
      field('姓名/名称', newHolderName),
      field('类型', el('div.select-wrap', {}, newHolderKind)));
    holderSelect.addEventListener('change', () => {
      chosenHolder = holderSelect.value;
      newHolderRow.style.display = chosenHolder === NEW_HOLDER ? '' : 'none';
      if (chosenHolder === NEW_HOLDER) newHolderName.focus();
    });

    /* Per-kind controls */
    /* A stored record shows the date it has - none, for a certificate an
       older backup left dateless - rather than today: opened and saved for a
       price correction, it was stamped with an invented issue date every
       chronology rule then measured against. Only a new record proposes today. */
    const dateVal = existing ? existing.date || existing.grantDate || '' : todayISO();
    const dateInput = el('input.input', { type: 'date', value: dateVal, 'aria-label': '日期' });
    const controls = { dateInput };
    const sections = [];

    if (currentKind === 'shares' || currentKind === 'warrant' || currentKind === 'rsu') {
      if (!store.classes.length) {
        sections.push(el('p.field-hint', { style: { margin: '4px 0 12px' } },
          '当前尚无股份类别，系统将自动创建“普通股”类别；稍后可在“股份类别”中完善授权股数与面值。'));
      }
      const defaultClassId = existing?.classId
        || (store.classes.find((c) => c.kind === 'common') || store.classes[0])?.id;
      controls.classSelect = store.classes.length
        ? el('select.select', { 'aria-label': '股份类别' },
          store.classes.map((c) => el('option', { value: c.id, selected: c.id === defaultClassId }, c.name)))
        : null;
    }

    if (currentKind === 'option' || currentKind === 'rsu') {
      const plans = plansOf(store.company);
      if (plans.length) {
        const kind = currentKind;
        let chosen = existing?.planId || (existing?.outsidePlan ? '' : (prefill?.planId || null));
        const eligible = (date) => plans.filter((p) => planAccepts(p, kind, date) || p.id === existing?.planId);
        const proposed = (date) => {
          const open = eligible(date).filter((p) => planIsOpen(p));
          return open.length ? [...open].sort((a, b) => (b.adopted || '').localeCompare(a.adopted || ''))[0].id : '';
        };
        if (chosen === null) chosen = proposed(dateInput.value || todayISO());
        const planSelect = el('select.select', { 'aria-label': '股权激励计划' });
        const planHint = el('p.field-hint', {});
        const syncPlanHint = () => {
          const plan = plans.find((p) => p.id === planSelect.value);
          if (!plan) {
            planHint.textContent = '计入完全稀释总股本，但不占用任何激励计划预留池。';
            return;
          }
          const row = planBalances({ ...store.db, securities: store.securities.filter((x) => x.id !== existing?.id) }).plans
            .find((r) => r.planId === plan.id);
          planHint.textContent = row
            ? `该计划当前可用 ${fmtShares(Math.max(0, row.available))} 股 / 总授权 ${fmtShares(row.authorized)} 股${row.available < 0 ? `（已超额 ${fmtShares(-row.available)} 股）` : ''}。`
            : '';
        };
        const fill = () => {
          const date = dateInput.value || todayISO();
          const list = eligible(date);
          if (chosen && !list.some((p) => p.id === chosen)) chosen = proposed(date);
          planSelect.replaceChildren(
            ...list.map((p) => el('option', { value: p.id, selected: p.id === chosen }, planOptionLabel(p))),
            el('option', { value: '', selected: !chosen }, '计划外授予'));
          syncPlanHint();
        };
        planSelect.addEventListener('change', () => { chosen = planSelect.value; syncPlanHint(); });
        dateInput.addEventListener('change', fill);
        fill();
        controls.planSelect = planSelect;
        controls.planField = field('所属激励计划', el('div.select-wrap', {}, planSelect), planHint);
        planHint.id = `${planSelect.id}-hint`;
        planSelect.setAttribute('aria-describedby', planHint.id);
      }
    }

    if (currentKind === 'warrant') {
      controls.qty = numInput({ placeholder: '100,000', value: countValue(existing?.quantity), 'aria-label': '认股权证股数' });
      controls.strike = numInput({ placeholder: '0.85', value: priceValue(existing?.strike), 'aria-label': '行权价格' });
      controls.expires = el('input.input', { type: 'date', value: existing?.expires || '', 'aria-label': '到期日期' });
      sections.push(
        controls.classSelect && field('标的股份类别', el('div.select-wrap', {}, controls.classSelect),
          '持有人行权后将获得的股份类别'),
        el('div.form-grid', {},
          field('认股权证股数', controls.qty),
          field(`行权价（${currencySymbol()}）`, controls.strike)),
        el('div.form-grid', {},
          field('签发日期', dateInput),
          field('到期日期', controls.expires, '选填')),
        el('p.field-hint', { style: { margin: '-4px 0 12px' } },
          '认股权证计入完全稀释总股本，不占用员工期权池。')
      );
    } else if (currentKind === 'shares') {
      const settled = !!(existing?.closedAt || existing?.fromTransferId);
      controls.qty = numInput({ placeholder: '1,000,000', value: countValue(existing?.quantity), 'aria-label': '股数' });
      controls.pps = numInput({ placeholder: '0.0001', value: priceValue(existing?.pricePerShare), 'aria-label': '每股发行价' });
      if (settled) {
        controls.qty.disabled = true;
        dateInput.disabled = true;
        if (controls.classSelect) controls.classSelect.disabled = true;
      }
      const fromWarrant = existing && !existing.fromTransferId && existing.fromWarrantId
        ? store.security(existing.fromWarrantId) : null;
      if (fromWarrant?.kind === 'warrant' && controls.classSelect && !settled) controls.classSelect.disabled = true;
      const overrun = authorizedWarning();
      const syncOverrun = () => {
        if (settled || !controls.classSelect) return;
        overrun.sync(store.db, controls.classSelect.value, parseNum(controls.qty.value) ?? 0, { excluding: existing?.id });
      };
      controls.qty.addEventListener('input', syncOverrun);
      controls.classSelect?.addEventListener('change', syncOverrun);
      syncOverrun();
      const cameOff = existing?.fromTransferId ? store.security(existing.fromTransferId) : null;
      const buyerLeg = !!existing?.fromTransferId
        && (cameOff ? cameOff.stakeholderId !== existing.stakeholderId : existing.transferPricePerShare > 0);
      if (buyerLeg) {
        controls.paid = numInput({
          placeholder: '1.25', 'aria-label': '受让单价',
          value: existing.transferPricePerShare > 0 ? decimalValue(existing.transferPricePerShare) : '',
        });
      }
      if (existing?.closedReason === 'repurchase') {
        controls.repurchasePrice = numInput({
          placeholder: '1.25', 'aria-label': '回购单价',
          value: existing.repurchasePricePerShare > 0 ? decimalValue(existing.repurchasePricePerShare) : '',
        });
      }
      sections.push(
        controls.classSelect && field('股份类别', el('div.select-wrap', {}, controls.classSelect)),
        fromWarrant?.kind === 'warrant' && !settled
          ? el('p.field-hint', { style: { margin: '-4px 0 12px' } },
            `由认股权证 ${fromWarrant.label} 行权签发，须保持归属 ${store.shareClass(fromWarrant.classId)?.name || '原定股份类别'}`
            + (fromWarrant.expires
              ? `，签发日期须介于 ${dateLong(fromWarrant.date)} 与 ${dateLong(fromWarrant.expires)} 之间。`
              : `，签发日期不得早于 ${dateLong(fromWarrant.date)}。`))
          : null,
        field('股数', controls.qty),
        overrun.node,
        el('div.form-grid', {},
          field(`每股发行价（${currencySymbol()}）`, controls.pps),
          field('签发日期', dateInput)),
        settled ? el('p.field-hint', { style: { margin: '-4px 0 12px' } },
          existing.closedAt
            ? `该凭证已于 ${dateLong(existing.closedAt)} 因股份${existing.closedReason === 'repurchase' ? '回购' : '转让'}而关闭，其股数、类别与签发日期已锁定。修改每股发行价将同步更新其承继凭证。`
            : `该凭证系于 ${dateLong(existing.date)} 经股份转让签发，其股数、类别与签发日期已锁定。其每股发行价继承自原凭证，修改此处将同步更新整条转让链路上的凭证。`) : null,
        controls.paid
          ? field(`受让单价（${currencySymbol()}/股）`, controls.paid,
            '受让方在本次转让中支付的每股价格；留空表示无偿赠与，清算优先权仍沿用上方原始发行价。')
          : null,
        controls.repurchasePrice
          ? field(`回购单价（${currencySymbol()}/股）`, controls.repurchasePrice,
            `公司回购并注销 ${existing.repurchasedQty > 0 ? countLabel(existing.repurchasedQty, '股') : '该批股份'}支付的每股价格；留空表示无偿回购。`)
          : null,
        certVestingBlock(controls)
      );
    } else if (currentKind === 'rsu') {
      controls.qty = numInput({
        placeholder: '20,000',
        value: countValue(existing?.quantity ?? prefill?.quantity),
        'aria-label': '授予 RSU 份数',
      });
      const startField = vestingStartControl(controls);
      controls.vesting = numInput({ placeholder: '48', value: timeSchedule?.vestingMonths ?? 48, 'aria-label': '归属总月数' });
      controls.cliff = numInput({ placeholder: '12', value: timeSchedule?.cliffMonths ?? 12, 'aria-label': '悬崖期月数' });
      controls.liquidity = el('input', { type: 'checkbox', checked: !!existing?.liquidityCondition });
      sections.push(
        controls.planField || null,
        controls.classSelect && field('结算对应股份类别', el('div.select-wrap', {}, controls.classSelect),
          'RSU 结算时持有人获得的股份类别'),
        el('div.form-grid', {},
          field('授予份数', controls.qty),
          field('授予日期', dateInput)),
        el('p.field-hint', { style: { margin: '-4px 0 12px' } },
          'RSU 无需行权价与行权操作，归属后直接结算为股份。未结算单位与期权一样计入完全稀释股本并占用所属计划预留池。'),
        scheduleEditor(controls, { startField }),
        el('label.check-row', { style: { margin: '2px 0 4px' } }, controls.liquidity,
          el('span', {}, '仅在发生流动性事件时结算（双触发）')),
        el('p.field-hint', { style: { marginBottom: '14px' } },
          '双触发模式：份额按上方计划归属，但须待公司发生上市或并购等流动性事件时方可结算。届时再通过结算操作签发股份。')
      );
    } else if (currentKind === 'option') {
      let fmv = currentFMV(store.company, dateVal);
      controls.qty = numInput({
        placeholder: '50,000',
        value: countValue(existing?.quantity ?? prefill?.quantity),
        'aria-label': '授予期权份数',
      });
      controls.strike = numInput({
        placeholder: fmv ? decimalValue(fmv.fmvPerShare) : '0.10',
        value: priceValue(existing?.strike ?? (fmv ? fmv.fmvPerShare : '')),
        'aria-label': '行权价',
      });
      const strikeHint = el('p.field-hint', { style: { display: fmv ? '' : 'none' } });
      const syncStrikeHint = () => {
        strikeHint.textContent = fmv ? `授予日生效的 409A 估值：${sharePrice(fmv.fmvPerShare)}` : '';
        strikeHint.style.display = fmv ? '' : 'none';
      };
      syncStrikeHint();
      const strikeWarning = el('p.field-hint.warn', { role: 'status', style: { display: 'none' } });
      const syncStrike = () => {
        const strike = parseNum(controls.strike.value);
        const low = fmv && strike !== null && strike < fmv.fmvPerShare;
        strikeWarning.style.display = low ? '' : 'none';
        const next = low
          ? `低于授予日生效的 409A 公允价值 ${sharePrice(fmv.fmvPerShare)}（估值日 ${dateLong(fmv.date)}）。低于公允价值授予可能给持有人带来额外税务风险。`
          : '';
        if (strikeWarning.textContent !== next) strikeWarning.textContent = next;
      };
      let strikeEdited = !!existing;
      controls.strike.addEventListener('input', () => { strikeEdited = true; syncStrike(); });
      dateInput.addEventListener('change', () => {
        fmv = currentFMV(store.company, dateInput.value || todayISO());
        controls.strike.placeholder = fmv ? decimalValue(fmv.fmvPerShare) : '0.10';
        if (!strikeEdited) controls.strike.value = fmv ? decimalValue(fmv.fmvPerShare) : '';
        syncStrikeHint();
        syncStrike();
      });
      syncStrike();
      const startField = vestingStartControl(controls);
      controls.vesting = numInput({ placeholder: '48', value: timeSchedule?.vestingMonths ?? 48, 'aria-label': '归属总月数' });
      controls.cliff = numInput({ placeholder: '12', value: timeSchedule?.cliffMonths ?? 12, 'aria-label': '悬崖期月数' });
      controls.expires = el('input.input', {
        type: 'date',
        value: existing ? (existing.expires || '') : addMonthsISO(dateVal, OPTION_TERM_MONTHS),
        'aria-label': '到期日期',
      });
      let expiryEdited = !!existing;
      controls.expires.addEventListener('input', () => { expiryEdited = true; });
      dateInput.addEventListener('change', () => {
        if (!expiryEdited && dateInput.value) {
          controls.expires.value = addMonthsISO(dateInput.value, OPTION_TERM_MONTHS);
        }
      });
      controls.earlyEx = el('input', { type: 'checkbox', checked: !!existing?.earlyExercise });
      const holderNow = existing ? store.stakeholder(existing.stakeholderId) : null;
      const departedOn = existing?.kind === 'option' ? (holderNow?.departed || '') : '';
      if (existing?.kind === 'option' && (existing.exerciseBy || departedOn)) {
        controls.exerciseBy = el('input.input', {
          type: 'date', value: existing.exerciseBy || '', 'aria-label': '离职后行权截止日期',
          ...(departedOn ? { min: departedOn } : {}),
        });
        controls.departedOn = departedOn;
        controls.departedName = holderNow?.name || '持有人';
        controls.stampsStop = !existing.vestingStoppedAt && !!departedOn
          && departedOn >= (existing.grantDate || existing.date || '');
        controls.departVerb = departedOn > todayISO() ? '将于该日离职' : '已离职';
      }
      const isoWarning = el('p.field-hint.warn', { role: 'status', style: { display: 'none' } });
      const syncIso = () => {
        const problems = [];
        if (optionType === 'iso') {
          const holderKind = holderSelect.value === NEW_HOLDER
            ? newHolder.kind
            : store.stakeholder(holderSelect.value)?.kind;
          if (holderKind && holderKind !== 'employee' && holderKind !== 'founder') {
            problems.push('ISO 仅限授予正式员工；顾问、外部合作方及机构实体须授予 NSO。');
          }
          const candidate = {
            id: existing?.id || '__candidate__',
            kind: 'option', optionType: 'iso',
            stakeholderId: holderSelect.value,
            quantity: parseNum(controls.qty.value) ?? 0,
            strike: parseNum(controls.strike.value) ?? 0,
            grantDate: dateInput.value || todayISO(),
            earlyExercise: controls.earlyEx.checked,
          };
          if (schedule === 'custom') {
            candidate.vestingTranches = tranches
              .filter((t) => t.date && Number(t.quantity) > 0)
              .slice()
              .sort((a, b) => a.date.localeCompare(b.date));
          } else {
            candidate.vestingStart = controls.vestStart.value || candidate.grantDate;
            candidate.vestingMonths = parseNum(controls.vesting.value) ?? 0;
            candidate.cliffMonths = parseNum(controls.cliff.value) ?? 0;
            candidate.vestingFrequency = schedule;
          }
          const rest = store.securities.filter((s) => s.id !== existing?.id);
          const over = isoOverLimitYears({ ...store.db, securities: [...rest, candidate] }, candidate.stakeholderId);
          if (over.length) {
            const worst = over.reduce((a, b) => (b.value > a.value ? b : a));
            problems.push(`该持股人在 ${over.map((o) => o.year).join('、')} 年度首次可行权的 ISO 总额超过 ${moneyUSD(ISO_ANNUAL_LIMIT)} 法定上限（${worst.year} 年达 ${moneyWhole(worst.value)}）${isoBasisNote(over)}，超出部分依法视为 NSO。`);
          }
        }
        isoWarning.style.display = problems.length ? '' : 'none';
        const next = problems.join(' ');
        if (isoWarning.textContent !== next) isoWarning.textContent = next;
      };
      for (const input of [controls.qty, controls.strike, controls.vesting, controls.cliff, controls.vestStart]) {
        input.addEventListener('input', syncIso);
      }
      dateInput.addEventListener('change', syncIso);
      holderSelect.addEventListener('change', syncIso);
      newHolderKind.addEventListener('change', syncIso);
      controls.syncIso = syncIso;
      controls.earlyEx.addEventListener('change', syncIso);
      syncIso();
      const strikeField = field(`行权价（${currencySymbol()}）`, controls.strike, strikeHint);
      strikeHint.id = `${controls.strike.id}-hint`;
      controls.strike.setAttribute('aria-describedby', strikeHint.id);
      sections.push(
        controls.planField || null,
        el('div.form-grid', {},
          field('授予期权份数', controls.qty),
          strikeField),
        strikeWarning,
        optionTypeField(syncIso),
        isoWarning,
        scheduleEditor(controls, { startField, onChange: syncIso }),
        el('label.check-row', { style: { margin: '2px 0 4px' } }, controls.earlyEx,
          el('span', {}, '允许提前行权（Early Exercise）')),
        el('p.field-hint', { style: { marginBottom: '14px' } },
          '允许持有人在归属前提前行权；行权所得股份将附带反向归属条款，并触发 30 天 83(b) 申报窗口期。'),
        el('div.form-grid', {},
          field('授予日期', dateInput),
          field('到期日期', controls.expires, '通常为授予日起 10 年')),
        controls.exerciseBy
          ? field('离职后行权截止日', controls.exerciseBy,
            `${departedOn ? `${holderNow.name}（${dateLong(departedOn)} ${controls.departVerb}）。` : ''}`
            + (controls.stampsStop ? '设定此截止日期时也会同步于离职日冻结本笔期权的归属。' : '')
            + '已归属期权可在此日期前继续行权；留空则沿用期权完整有效期。')
          : null
      );
    } else {
      controls.principal = numInput({ placeholder: '250,000', value: countValue(existing?.principal), 'aria-label': '投资本金' });
      controls.cap = numInput({
        placeholder: '8,000,000', value: existing?.valuationCap > 0 ? countValue(existing.valuationCap) : '',
        'aria-label': '估值上限',
      });
      controls.discount = numInput({ placeholder: '20', value: existing?.discount ?? '', 'aria-label': '转股折扣（%）' });
      const converted = !!existing?.convertedAt;
      const became = converted ? store.security(existing.convertedToId) : null;
      if (converted) {
        for (const c of [controls.principal, controls.cap, controls.discount]) c.disabled = true;
      }
      if (currentKind === 'safe') {
        const typeField = safeTypeField(controls);
        if (converted) for (const b of typeField.querySelectorAll('button')) b.disabled = true;
        sections.push(typeField);
      }
      sections.push(
        field(`投资本金（${currencySymbol()}）`, controls.principal),
        el('div.form-grid', {},
          field(`估值上限（${currencySymbol()}）`, controls.cap, '无上限请留空'),
          field('转股折扣（%）', controls.discount, '相对下轮发行价的折扣比例')),
        converted ? el('p.field-hint', { style: { margin: '-4px 0 12px' } },
          `该笔 ${currentKind === 'safe' ? 'SAFE' : '可转债'} 已于 ${dateLong(existing.convertedAt)} 完成转股`
          + `${became ? `（转为 ${became.label}）` : ''}。其本金、估值上限、折扣及`
          + `${currentKind === 'note' ? '年利率' : '估值口径'}已锁定。`
          + `${became ? `如需恢复编辑，请先删除 ${became.label}。` : '如需恢复编辑，请先删除对应转股凭证。'}`)
          : null
      );
      if (currentKind === 'safe') {
        const impliedLine = el('p.field-hint', { role: 'status', style: { marginTop: '-8px', marginBottom: '14px' } });
        const syncImplied = () => {
          const principal = parseNum(controls.principal.value) ?? 0;
          const cap = parseNum(controls.cap.value) ?? 0;
          const show = safeType === 'post' && principal > 0 && cap > 0 && !existing?.convertedAt;
          impliedLine.style.display = show ? '' : 'none';
          if (show) {
            impliedLine.textContent =
              `按投后估值上限测算，该笔 SAFE 转股后将占全部 SAFE 与可转债转股后总股本的 ${pct(principal / cap)}。`;
          }
        };
        controls.principal.addEventListener('input', syncImplied);
        controls.cap.addEventListener('input', syncImplied);
        controls.syncImplied = syncImplied;
        syncImplied();
        sections.push(impliedLine);
      }
      if (currentKind === 'note') {
        controls.interest = numInput({ placeholder: '8', value: existing?.interestRate ?? '', 'aria-label': '年利率（%）' });
        if (converted) controls.interest.disabled = true;
        controls.maturity = el('input.input', {
          type: 'date', value: existing?.maturityDate || '', 'aria-label': '到期日期',
        });
        sections.push(
          el('div.form-grid', {},
            field('年利率（% 单利）', controls.interest),
            field('签发日期', dateInput)),
          field('到期日期', controls.maturity, '选填，通常为 18～24 个月后'));
      } else {
        sections.push(field('签署日期', dateInput));
      }
    }

    if (currentKind !== 'safe' && currentKind !== 'note') {
      const words = {
        shares: { what: '股数与发行价', unit: '股' },
        option: { what: '期权份数与行权价', unit: '份期权' },
        warrant: { what: '权证股数与行权价', unit: '股' },
        rsu: { what: '授予份数', unit: '份单位' },
      }[currentKind];
      const priceControl = controls.pps || controls.strike || null;
      const unitsHint = el('p.field-hint.warn', { role: 'status', style: { display: 'none', margin: '-4px 0 12px' } });
      const syncUnits = () => {
        const date = dateInput.value || '';
        const since = splitsSincePhrase(store.company, date);
        let next = '';
        if (since) {
          next = `该日期早于${since}：请按当前拆股后的口径输入${words.what}。`;
          const qf = unsplitFactor(store.company, date);
          const count = parseNum(controls.qty.value);
          const price = priceControl ? parseNum(priceControl.value) : null;
          if (count > 0) {
            const then = Math.max(1, Math.round(count * qf));
            next += ` 当前 ${countLabel(count, words.unit)}${price > 0 ? `（${sharePrice(price)}）` : ''} 折合 `
              + `${dateLong(date)} 当日为 ${fmtShares(then)}${price > 0 ? `（${sharePrice(price / qf)}）` : ''}。`;
          }
        }
        if (unitsHint.textContent !== next) unitsHint.textContent = next;
        unitsHint.style.display = next ? '' : 'none';
      };
      for (const evt of ['change', 'input']) dateInput.addEventListener(evt, syncUnits);
      controls.qty.addEventListener('input', syncUnits);
      priceControl?.addEventListener('input', syncUnits);
      syncUnits();
      const at = sections.findIndex((n) => n && n.contains?.(dateInput));
      sections.splice(at >= 0 ? at + 1 : sections.length, 0, unitsHint);
    }

    const negotiated = securityTermsEditor(store.db, existing, currentKind);
    const auditReason = el('textarea.input', { maxLength: 2000, rows: 2, placeholder: '选填：记录本次修改原因以备审计' });
    const saveBtn = el('button.btn.btn-primary.btn-block', {
      type: 'submit', style: { padding: '12px', marginTop: '6px' },
    }, existing ? '保存修改' : '确认签发证券');

    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        await save();
      },
    },
      field('股东/持股人', el('div.select-wrap', {}, holderSelect)),
      newHolderRow,
      sections,
      negotiated.node,
      existing ? field('变更说明', auditReason) : null,
      saveBtn,
      existing ? el('a.btn.btn-ghost.btn-block', {
        href: `#/history?record=${encodeURIComponent(existing.id)}`, html: icon('clock', 15, 2),
        style: { marginTop: '8px' }, onclick: () => modal.close(),
      }, ' 查看变更历史') : null);

    formWrap.append(form);

    /* The paper behind the record - only once it exists to attach to. File
       changes apply immediately, independent of the Save button. */
    if (existing) {
      formWrap.append(attachmentsSection({
        getAttachments: () => store.security(existing.id)?.attachments || [],
        upload: (file) => store.attachToSecurity(existing.id, file),
        remove: (att) => store.removeSecurityAttachment(existing.id, att.id),
      }));
    }

    async function save() {
      const invalid = (input, message) => {
        flagInvalid(input, message);
        input?.focus();
        toast(message, { icon: 'alert' });
      };

      /* A blank number field is a deliberate zero (an immediate-vesting
         grant, a zero-cost warrant). A non-blank one that doesn't parse, or
         parses negative, is a typo - storing 0 for it would silently rewrite
         a strike or mark a whole grant vested. Null means refuse the save. */
      const numField = (input) => {
        const raw = String(input?.value ?? '').trim();
        if (!raw) return 0;
        const n = parseNum(raw);
        return n === null || n < 0 ? null : n;
      };

      /**
       * A configured pool is a hard budget for plan awards - option grants and
       * RSU awards draw the same reserve - and it is the same rule the pool
       * form enforces when shrinking. No pool configured means no constraint.
       * Returns a message, or null when the award fits.
       */
      /* How much room an exercise or settlement certificate has to grow: what
         the award holds, less every other certificate already drawn off it.
         Zero for anything else, which has no award behind it. */
      const awardBudgetError = (qty) => {
        if (existing?.kind !== 'shares' || existing.fromTransferId) return null;
        const award = store.security(existing.fromOptionId || existing.fromRsuId || '');
        if (!award) return null;
        const units = award.kind === 'rsu';
        const held = units ? rsuOutstanding(award) : grantOutstanding(award);
        const others = (units ? rsuSettled(award) : grantExercised(award))
          - Math.max(0, Math.round(Number(existing.quantity) || 0));
        const room = Math.max(0, held - Math.max(0, others));
        if (qty <= room) return null;
        return `${award.label} 仅剩 ${countLabel(room, units ? '份单位' : '份期权')}可供${units ? '结算' : '行权'}，本凭证股数不能超出该上限`;
      };

      const awardDrawnBefore = (date) => {
        if (!existing || (existing.kind !== 'option' && existing.kind !== 'rsu')) return null;
        if (date <= (existing.grantDate || existing.date || date)) return null;
        const drawn = store.securities.filter((s) => s.kind === 'shares'
          && !s.fromTransferId && s.date && s.date < date
          && (existing.kind === 'option' ? s.fromOptionId === existing.id : s.fromRsuId === existing.id));
        return drawn.length ? drawn.reduce((a, c) => (a.date <= c.date ? a : c)) : null;
      };

      const awardStoppedBefore = (date, deadline = existing?.exerciseBy || '') => {
        if (!existing || (existing.kind !== 'option' && existing.kind !== 'rsu')) return null;
        if (date <= (existing.grantDate || existing.date || date)) return null;
        const units = existing.kind === 'rsu';
        const forfeited = cancellationHistory(existing).find((c) => c.date && c.date < date);
        if (forfeited) {
          return `已于 ${dateLong(forfeited.date)} 注销 ${countLabel(forfeited.quantity, units ? '份单位' : '份期权')}，授予日期不能晚于该注销日`;
        }
        if (deadline && deadline < date) {
          return `离职后行权截止日期为 ${dateLong(deadline)}，授予日期不能晚于该日期`;
        }
        return null;
      };

      const stoppedBefore = (date) => {
        if (!existing?.vestingStoppedAt || date <= (existing.grantDate || existing.date || date)) return null;
        if (date <= existing.vestingStoppedAt) return null;
        return `该笔授予的归属已于 ${dateLong(existing.vestingStoppedAt)} 停止`
          + `${controls.departedName ? `（${controls.departedName}${controls.departVerb}）` : ''}，授予日期不能晚于该日`;
      };

      const scheduleShortError = (next) => {
        if (!existing || (existing.kind !== 'option' && existing.kind !== 'rsu')) return null;
        if (next.kind === 'option' && next.earlyExercise) return null;
        const units = existing.kind === 'rsu';
        const claimed = units ? rsuSettled(existing) : grantExercised(existing);
        const ceiling = vestingCeiling(next);
        if (claimed <= ceiling || ceiling >= vestingCeiling(existing)) return null;
        const frozen = vestingStopDate(next);
        const reason = frozen && vestingCeiling({ ...next, cancelledDate: '', vestingStoppedAt: '' }) > ceiling
          ? `截至归属停止日 ${dateLong(frozen)} 最多仅能归属 ${fmtShares(ceiling)} 份`
          : `当前归属计划总计最多仅归属 ${fmtShares(ceiling)} 份`;
        return `已有 ${fmtShares(claimed)} 份${units ? 'RSU 已结算' : '期权已行权'}，但${reason}`;
      };
      /* The control a schedule problem points at: the months field, or the
         last tranche's share count when the schedule is a custom list. */
      const scheduleControl = () => (schedule === 'custom'
        ? [...formWrap.querySelectorAll('.tranche-row input[inputmode="decimal"]')].at(-1) || controls.qty
        : controls.vesting);

      /**
       * A plan's reserve is a budget for the awards drawn under it - the rule
       * the reserve sheet enforces when shrinking, held here when granting.
       * Measured with the proposed award and its lifecycle in place, so an
       * edit is judged on what it adds. An award outside every
       * plan, or a company with no plan, has no budget to keep. Returns a
       * message, or null when the award fits.
       */
      const poolBudgetError = (qty) => {
        const planId = controls.planSelect ? controls.planSelect.value : (existing?.planId || '');
        if (!planId) return null;
        const plan = plansOf(store.company).find((p) => p.id === planId);
        if (!plan) return null;
        const candidate = { ...existing, kind: currentKind, quantity: qty, planId, outsidePlan: false,
          date: input.date, grantDate: input.date };
        if (qty !== existing?.quantity) delete candidate.preSplit;
        const securities = [...store.securities.filter((x) => x.id !== existing?.id), candidate];
        return planCapacityError(store.db, securities);
      };

      /* The plan has to be able to hold the award on the date typed: adopted
         by then, not expired, not retired. The store refuses the same once
         the plan or the date moves (#assertPlanFits), with no field to point
         at; and asked after the budget, a grant dated before the plan
         existed was blamed on the reserve instead. Said here first, at the
         date - or at the plan, when that is what changed. */
      const planFitError = (kind, date) => {
        if (!controls.planSelect || !controls.planSelect.value) return null;
        const planId = controls.planSelect.value;
        const plan = plansOf(store.company).find((p) => p.id === planId);
        if (!plan) return null;
        const moved = !existing || planId !== (existing.planId || '') || date !== (existing.grantDate || existing.date || '');
        if (!moved || planAccepts(plan, kind, date)) return null;
        return [existing && planId !== (existing.planId || '') ? controls.planSelect : dateInput, planRefusal(plan, kind, date)];
      };

      /* The plan picked, as the record spells it: the plan's id, or an
         explicit "outside every plan" - one field or the other, never both,
         so moving an award between them clears the one it leaves. */
      const planChoice = () => (controls.planSelect.value
        ? { planId: controls.planSelect.value, outsidePlan: false }
        : { planId: '', outsidePlan: true });

      /* A count typed with a fraction - "1,000.5" shares, "48.5" months - is
         a typo, and the sanitizer would round it on the way in: the record
         then held a number nobody typed while the toast said it was saved.
         Refused, like every other figure the form can't take as written. */
      const whole = (n) => Number.isInteger(n);

      /* Collect the schedule editor into `target`, or return [input, message]
         when it doesn't hold together. Shared by certificates and grants -
         the only difference is that a certificate's schedule, once toggled
         on, needs a length and a start date. */
      const collectSchedule = (target, qtyVal, { cert = false } = {}) => {
        if (schedule === 'custom') {
          const rows = tranches.filter((t) => t.date || Number(t.quantity) > 0 || String(t.raw ?? '').trim());
          /* Each refusal names the row it is about: the tranche inputs are the
             only controls these are ever about, and a toast alone left
             nothing flagged and focus on the Save button. */
          const rowInput = (row, which) => {
            // The header is a .tranche-row too, and carries no inputs.
            const rowEls = [...formWrap.querySelectorAll('.tranche-row')].filter((r) => r.querySelector('input'));
            return rowEls[tranches.indexOf(row)]?.querySelector(which === 'date' ? 'input[type="date"]' : 'input:not([type="date"])') || null;
          };
          const addButton = () => [...formWrap.querySelectorAll('button')].find((b) => /添加分期/.test(b.textContent)) || null;
          if (rows.length > MAX_VESTING_TRANCHES) return [rowInput(rows[MAX_VESTING_TRANCHES], 'qty'), `单个归属计划最多支持 ${MAX_VESTING_TRANCHES} 期`];
          if (!rows.length) return [rowInput(tranches[0], 'date') || addButton(), '请至少添加一个归属分期'];
          const blank = rows.find((t) => !t.date || !(Number(t.quantity) > 0));
          if (blank) {
            if (blank.date && String(blank.raw ?? '').trim()) {
              return [rowInput(blank, 'qty'),
                `第 ${tranches.indexOf(blank) + 1} 期的股数必须为正数，例如 10,000`];
            }
            return [rowInput(blank, blank.date ? 'qty' : 'date'), '每个分期都必须填写日期与股数'];
          }
          const fraction = rows.find((t) => !whole(Number(t.quantity)));
          if (fraction) {
            return [rowInput(fraction, 'qty'), '分期股数必须为整数'];
          }
          const sum = rows.reduce((a, t) => a + Number(t.quantity), 0);
          const written = scheduleWrittenFor(qtyVal);
          if (sum > written) {
            return [controls.qty.disabled ? scheduleControl() : controls.qty, written > qtyVal
              ? `各分期合计 ${fmtShares(sum)} 股，超出了该计划对应的 ${fmtShares(written)} 股`
              : `各分期合计 ${fmtShares(sum)} 股，超出了当前证券总量`];
          }
          const changed = scheduleChanged(rows, qtyVal);
          const floor = Math.min(written, qtyVal);
          if (sum < floor && changed) {
            return [rowInput(rows[rows.length - 1], 'qty'),
              `各分期合计 ${fmtShares(sum)} 股，少于${floor < written ? '当前凭证持有的' : '计划涵盖的'} ${fmtShares(floor)} 股。请补足剩余分期${controls.qty.disabled ? '' : '或调低总量'}`];
          }
          target.vestingTranches = rows.map(({ date, quantity }) => ({ date, quantity }))
            .sort((a, b) => a.date.localeCompare(b.date));
          target.vestingMonths = 0;
          target.cliffMonths = 0;
          target.vestingFrequency = '';
          target.vestingStart = '';
        } else {
          const months = numField(controls.vesting);
          if (months === null || !whole(months)) {
            return [controls.vesting, '归属总月数必须为整数，例如 48'];
          }
          if (months > MAX_VESTING_MONTHS) {
            return [controls.vesting, `归属总月数不能超过 ${MAX_VESTING_MONTHS} 个月`];
          }
          if (cert && !(months > 0)) return [controls.vesting, '请输入该股份的归属总月数'];
          if (!(months > 0) && accelTrigger) {
            return [controls.accelSelect,
              '启用加速归属须先设定归属总月数，或将加速归属设为“无”'];
          }
          const cliff = numField(controls.cliff);
          if (cliff === null || !whole(cliff)) {
            return [controls.cliff, '悬崖期月数必须为整数，例如 12'];
          }
          if (months > 0 && cliff > months) return [controls.cliff, '悬崖期不能超过归属总月数'];
          target.vestingTranches = [];
          target.vestingMonths = months;
          target.cliffMonths = cliff;
          target.vestingFrequency = schedule;
          const start = months > 0 ? controls.vestStart.value : '';
          target.vestingStart = start && start !== target.date ? start : '';
        }
        if (accelTrigger) {
          const pctVal = parseNum(controls.accelPct.value) ?? 0;
          if (!(pctVal >= 1 && pctVal <= 100) || !whole(pctVal)) {
            return [controls.accelPct, '加速归属比例必须为 1 至 100 之间的整数'];
          }
          target.accelTrigger = accelTrigger;
          target.accelPct = pctVal;
        } else {
          target.accelTrigger = '';
        }
        return null;
      };

      let stakeholderId = holderSelect.value;
      if (!stakeholderId) return invalid(holderSelect, '请选择接收方股东/持股人');
      const needsNewHolder = stakeholderId === NEW_HOLDER;
      if (needsNewHolder && !newHolderName.value.trim()) {
        return invalid(newHolderName, '请输入股东姓名或名称');
      }
      const twin = needsNewHolder ? holderNamed(newHolderName.value, store.stakeholders) : null;
      if (twin) {
        return invalid(newHolderName,
          `${twin.name} 已在股权架构表中，请直接从上方列表选择`);
      }

      const input = { kind: currentKind, date: dateInput.value || (existing ? existing.date || existing.grantDate || '' : todayISO()) };
      if (currentKind === 'shares') {
        const award = existing && !existing.fromTransferId
          ? store.security(existing.fromOptionId || existing.fromRsuId) : null;
        const granted = award?.grantDate || award?.date;
        if (granted && input.date !== existing.date && input.date < granted) {
          return invalid(dateInput, `凭证日期不能早于来源授予日期（${dateLong(granted)}）`);
        }
        const cutoff = award?.kind === 'option' ? exerciseCutoff(award) : '';
        if (cutoff && input.date !== existing.date && input.date > cutoff) {
          const clock = award.exerciseBy && cutoff === award.exerciseBy ? '行权截止日' : '到期日';
          return invalid(dateInput, `${award.label} 的${clock}为 ${dateLong(cutoff)}，此后无法行权`);
        }
        const source = existing && !existing.fromTransferId && existing.fromConvertibleId
          ? store.security(existing.fromConvertibleId) : null;
        if (source?.date && input.date !== existing.date && input.date < source.date) {
          return invalid(dateInput, `凭证日期不能早于所转入 ${source.kind === 'safe' ? 'SAFE' : '可转债'} 的签发日（${dateLong(source.date)}）`);
        }
        const warrant = existing && !existing.fromTransferId && existing.fromWarrantId
          ? store.security(existing.fromWarrantId) : null;
        if (warrant?.kind === 'warrant' && input.date !== existing.date
          && ((warrant.date && input.date < warrant.date) || (warrant.expires && input.date > warrant.expires))) {
          return invalid(dateInput, warrant.expires
            ? `${warrant.label} 仅可在 ${dateLong(warrant.date)} 至 ${dateLong(warrant.expires)} 期间行权`
            : `${warrant.label} 签发于 ${dateLong(warrant.date)}，行权日期不能早于签发日`);
        }
        const qty = parseNum(controls.qty.value);
        if (qty === null && controls.qty.value.trim()) return invalid(controls.qty, '股数必须为数字，例如 1,000,000');
        if (!qty || qty <= 0) return invalid(controls.qty, '请输入签发股数');
        if (!whole(qty)) return invalid(controls.qty, '签发股数必须为整数');
        const awardError = awardBudgetError(qty);
        if (awardError) return invalid(controls.qty, awardError);
        if (award && (award.kind === 'rsu' || (award.kind === 'option' && !award.earlyExercise))
          && (input.date < existing.date || qty > existing.quantity)
          && !exerciseAheadOfVesting(award, store.securities)) {
          const edited = { ...existing, date: input.date, quantity: qty };
          const ahead = exerciseAheadOfVesting(award,
            store.securities.map((s) => (s.id === existing.id ? edited : s)));
          if (ahead) {
            return invalid(input.date < existing.date ? dateInput : controls.qty,
              `截至 ${dateLong(ahead.certificate.date)}，${award.label} 仅归属 ${fmtShares(ahead.vested)} 份，无法在此前${award.kind === 'rsu' ? '结算' : '行权'} ${fmtShares(ahead.exercised)} 份`);
          }
        }
        input.quantity = qty;
        const pps = numField(controls.pps);
        if (pps === null) return invalid(controls.pps, '每股发行价必须为数字，例如 0.0001');
        input.pricePerShare = pps;
        if (controls.paid) {
          const paid = numField(controls.paid);
          if (paid === null) return invalid(controls.paid, '受让单价必须为数字，例如 1.25');
          input.transferPricePerShare = paid;
        }
        if (controls.repurchasePrice) {
          const paid = numField(controls.repurchasePrice);
          if (paid === null) return invalid(controls.repurchasePrice, '回购单价必须为数字，例如 1.25');
          input.repurchasePricePerShare = paid;
        }
        if (controls.vestToggle.checked) {
          const err = collectSchedule(input, qty, { cert: true });
          if (err) return invalid(err[0], err[1]);
          if (controls.filed83b.checked) {
            const filed = controls.filed83bDate.value || input.date;
            const deadline = deadline83b({ date: input.date, date83b: existing?.date83b });
            if (filed < (existing?.date83b || input.date)) {
              return invalid(controls.filed83bDate, '83(b) 申报日期不能早于股份签发日期');
            }
            if (deadline && filed > deadline) {
              return invalid(controls.filed83bDate,
                `83(b) 申报须在股份签发后 ${DAYS_83B} 天内（即 ${dateLong(deadline)} 前）完成`);
            }
            input.filed83b = filed;
          } else {
            input.filed83b = '';
          }
        } else {
          input.vestingMonths = 0;
          input.cliffMonths = 0;
          input.vestingStart = '';
          input.vestingTranches = [];
          input.accelTrigger = '';
          input.filed83b = '';
        }
      } else if (currentKind === 'option') {
        const qty = parseNum(controls.qty.value);
        if (!qty || qty <= 0) return invalid(controls.qty, '请输入授予期权份数');
        if (!whole(qty)) return invalid(controls.qty, '期权份数必须为整数');
        if (existing?.kind === 'option') {
          const bought = grantExercised(existing);
          const returned = Math.max(0, Math.round(Number(existing.cancelled) || 0));
          const floor = bought + returned;
          if (qty < floor) {
            const gone = [
              bought > 0 ? `已行权 ${fmtShares(bought)} 份` : null,
              returned > 0 ? `已注销 ${fmtShares(returned)} 份` : null,
            ].filter(Boolean).join('且');
            return invalid(controls.qty,
              `该笔期权${gone}，授予总数不能低于 ${fmtShares(floor)} 份`);
          }
        }
        const fit = planFitError('option', input.date || todayISO());
        if (fit) return invalid(fit[0], fit[1]);
        const poolError = poolBudgetError(qty);
        if (poolError) return invalid(controls.qty, poolError);
        const err = collectSchedule(input, qty);
        if (err) return invalid(err[0], err[1]);
        const deadline = controls.exerciseBy ? controls.exerciseBy.value : (existing?.exerciseBy || '');
        const grantDate = input.date || todayISO();
        if (controls.expires.value && controls.expires.value <= grantDate) {
          return invalid(controls.expires, '到期日期必须晚于授予日期');
        }
        if (controls.exerciseBy && deadline) {
          if (controls.departedOn && deadline < controls.departedOn) {
            return invalid(controls.exerciseBy, `行权截止日期不能早于 ${controls.departedName} 的离职日（${dateLong(controls.departedOn)}）`);
          }
          if (deadline <= grantDate) return invalid(controls.exerciseBy, '行权截止日期必须晚于授予日期');
        }
        const cutoff = [controls.expires.value, deadline].filter(Boolean).sort()[0] || '';
        if (existing?.kind === 'option' && cutoff && cutoff !== exerciseCutoff(existing)) {
          const late = store.securities
            .filter((s) => s.kind === 'shares' && !s.fromTransferId && s.fromOptionId === existing.id
              && s.date && s.date > cutoff)
            .reduce((a, c) => (a && a.date <= c.date ? a : c), null);
          if (late) {
            const onDeadline = !!controls.exerciseBy && cutoff === deadline && cutoff !== controls.expires.value;
            return invalid(onDeadline ? controls.exerciseBy : controls.expires,
              `${late.label} 已于 ${dateLong(late.date)} 从该笔期权行权，因此${onDeadline ? '行权截止日' : '到期日'}不能早于该日`);
          }
        }
        const drawnBefore = awardDrawnBefore(grantDate);
        if (drawnBefore) {
          return invalid(dateInput, `${drawnBefore.label} 已于 ${dateLong(drawnBefore.date)} 从该笔期权行权，授予日期不能晚于该日`);
        }
        const stopped = awardStoppedBefore(grantDate, deadline);
        if (stopped) return invalid(dateInput, stopped);
        if (controls.departedOn && deadline && controls.departedOn < grantDate
          && grantDate > (existing?.grantDate || existing?.date || grantDate)) {
          return invalid(dateInput, `${controls.departedName} 于 ${dateLong(controls.departedOn)} ${controls.departVerb}并触发了此行权截止日，授予日期不能晚于该日`);
        }
        const frozen = stoppedBefore(grantDate);
        if (frozen) return invalid(dateInput, frozen);
        if (controls.stampsStop && deadline && controls.departedOn >= grantDate) {
          if (!controls.earlyEx.checked) {
            const bought = grantExercised(existing);
            const frozenCeiling = vestingCeiling({ ...existing, ...input, quantity: qty, grantDate, vestingStoppedAt: controls.departedOn });
            if (bought > frozenCeiling) {
              return invalid(controls.exerciseBy, `该笔期权已行权 ${fmtShares(bought)} 份，但截至 ${controls.departedName} 离职日（${dateLong(controls.departedOn)}）仅归属 ${fmtShares(frozenCeiling)} 份，设定截止日将使归属上限低于已行权数，请先更正行权记录`);
            }
          }
          input.vestingStoppedAt = controls.departedOn;
        }
        if (existing?.kind === 'option' && existing.earlyExercise && !controls.earlyEx.checked) {
          const ahead = exerciseAheadOfVesting({ ...existing, ...input, quantity: qty, grantDate }, store.securities);
          if (ahead) {
            return invalid(controls.earlyEx, `${ahead.certificate.label} 已于 ${dateLong(ahead.certificate.date)} 提前行权 ${fmtShares(ahead.exercised)} 份（当日仅归属 ${fmtShares(ahead.vested)} 份），因此无法关闭提前行权`);
          }
          const claimedNow = grantExercised(existing);
          const ceilingNow = vestingCeiling({ ...existing, ...input, quantity: qty, grantDate });
          if (claimedNow > ceilingNow) {
            return invalid(controls.earlyEx, `该笔期权已行权 ${fmtShares(claimedNow)} 份，但归属计划最高仅达 ${fmtShares(ceilingNow)} 份，因此无法关闭提前行权`);
          }
        }
        input.quantity = qty;
        const strike = numField(controls.strike);
        if (strike === null) return invalid(controls.strike, '行权价必须为数字，例如 0.10');
        input.strike = strike;
        input.grantDate = grantDate;
        if (controls.planSelect) Object.assign(input, planChoice());
        input.expires = controls.expires.value;
        if (controls.exerciseBy) input.exerciseBy = deadline;
        input.optionType = optionType;
        input.earlyExercise = controls.earlyEx.checked;
        const short = scheduleShortError({ ...existing, ...input });
        if (short) return invalid(scheduleControl(), short);
      } else if (currentKind === 'rsu') {
        const qty = parseNum(controls.qty.value);
        if (!qty || qty <= 0) return invalid(controls.qty, '请输入授予 RSU 份数');
        if (!whole(qty)) return invalid(controls.qty, 'RSU 份数必须为整数');
        if (existing?.kind === 'rsu') {
          const settled = rsuSettled(existing);
          const returned = Math.max(0, Math.round(Number(existing.cancelled) || 0));
          const floor = settled + returned;
          if (qty < floor) {
            const gone = [
              settled > 0 ? `已结算 ${fmtShares(settled)} 份` : null,
              returned > 0 ? `已注销 ${fmtShares(returned)} 份` : null,
            ].filter(Boolean).join('且');
            return invalid(controls.qty,
              `该笔 RSU ${gone}，授予总数不能低于 ${fmtShares(floor)} 份`);
          }
        }
        const fit = planFitError('rsu', input.date || todayISO());
        if (fit) return invalid(fit[0], fit[1]);
        const poolError = poolBudgetError(qty);
        if (poolError) return invalid(controls.qty, poolError);
        const err = collectSchedule(input, qty);
        if (err) return invalid(err[0], err[1]);
        input.quantity = qty;
        const awardDate = input.date || todayISO();
        const settledBefore = awardDrawnBefore(awardDate);
        if (settledBefore) {
          return invalid(dateInput, `${settledBefore.label} 已于 ${dateLong(settledBefore.date)} 从该笔 RSU 结算，授予日期不能晚于该日`);
        }
        const stopped = awardStoppedBefore(awardDate);
        if (stopped) return invalid(dateInput, stopped);
        const frozen = stoppedBefore(awardDate);
        if (frozen) return invalid(dateInput, frozen);
        input.grantDate = awardDate;
        if (controls.planSelect) Object.assign(input, planChoice());
        input.liquidityCondition = controls.liquidity.checked;
        const short = scheduleShortError({ ...existing, ...input });
        if (short) return invalid(scheduleControl(), short);
      } else if (currentKind === 'warrant') {
        const qty = parseNum(controls.qty.value);
        if (!qty || qty <= 0) return invalid(controls.qty, '请输入认股权证涵盖的股数');
        if (!whole(qty)) return invalid(controls.qty, '认股权证股数必须为整数');
        const expires = controls.expires.value;
        if (expires && expires <= input.date) {
          return invalid(controls.expires, '到期日期必须晚于签发日期');
        }
        if (existing?.kind === 'warrant') {
          const exercised = warrantExercised(existing, store.securities);
          const cancelled = cancellationHistory(existing).reduce((n, c) => n + c.quantity, 0);
          if (qty < exercised + cancelled) {
            return invalid(controls.qty, `${existing.label} 已行权 ${fmtShares(exercised)} 股、已注销 ${fmtShares(cancelled)} 股，总股数不能低于 ${fmtShares(exercised + cancelled)} 股`);
          }
          const certs = store.certificatesFrom(existing.id).filter((c) => !c.fromTransferId);
          const movements = [...certs.map((c) => c.date), ...cancellationHistory(existing).map((c) => c.date)].filter(Boolean).sort();
          if (movements.length && input.date > movements[0]) {
            return invalid(dateInput, `${existing.label} 已于 ${dateLong(movements[0])} 发生行权或注销，签发日期不能晚于该日`);
          }
          if (expires && movements.length && expires < movements[movements.length - 1]) {
            return invalid(controls.expires, `${existing.label} 已于 ${dateLong(movements[movements.length - 1])} 发生行权或注销，到期日期不能早于该日`);
          }
          if (certs.length && controls.classSelect && controls.classSelect.value !== existing.classId) {
            return invalid(controls.classSelect, `${certs.map((c) => c.label).join('、')} 已通过该认股权证行权签发至当前类别，无法更改股份类别`);
          }
        }
        input.quantity = qty;
        const strike = numField(controls.strike);
        if (strike === null) return invalid(controls.strike, '行权价必须为数字，例如 1.50');
        input.strike = strike;
        input.expires = expires;
      } else {
        if (existing?.convertedAt && input.date !== existing.date && input.date > existing.convertedAt) {
          return invalid(dateInput,
            `${existing.label} 已于 ${dateLong(existing.convertedAt)} 完成转股，签发日期不能晚于该日`);
        }
        const principal = parseNum(controls.principal.value);
        if (!principal || principal <= 0) return invalid(controls.principal, '请输入投资本金金额');
        input.principal = principal;
        const cap = numField(controls.cap);
        if (cap === null) return invalid(controls.cap, '估值上限必须为数字，例如 8,000,000');
        input.valuationCap = cap;
        const discount = numField(controls.discount);
        if (discount === null || discount > 99) {
          return invalid(controls.discount, '转股折扣须为 0 至 99 之间的百分比');
        }
        input.discount = discount;
        if (currentKind === 'safe') input.safeType = safeType;
        if (currentKind === 'note') {
          if (controls.maturity.value && controls.maturity.value <= input.date) {
            return invalid(controls.maturity, '到期日期必须晚于签发日期');
          }
          const interest = numField(controls.interest);
          if (interest === null || interest > 50) {
            return invalid(controls.interest, '年利率须为 0 至 50 之间的百分比');
          }
          input.interestRate = interest;
          input.maturityDate = controls.maturity.value;
          if (existing?.maturedAt && controls.maturity.value !== (existing.maturityDate || '')) {
            input.maturedAt = '';
          }
        }
      }

      const setBusy = (busy) => {
        saveBtn.disabled = busy;
        for (const b of kindSeg?.querySelectorAll('button') || []) b.disabled = busy;
      };
      setBusy(true);
      try {
        if (needsNewHolder) {
          const holder = await store.addStakeholder({
            name: newHolderName.value, kind: newHolderKind.value,
          });
          stakeholderId = holder.id;
          chosenHolder = holder.id;
          holderSelect.insertBefore(el('option', { value: holder.id }, holder.name), holderSelect.lastElementChild);
          holderSelect.value = holder.id;
          newHolderRow.style.display = 'none';
        }
        input.stakeholderId = stakeholderId;
        Object.assign(input, negotiated.read());

        if (currentKind === 'shares' || currentKind === 'warrant' || currentKind === 'rsu') {
          if (controls.classSelect) {
            input.classId = controls.classSelect.value;
          } else {
            input.classId = (await ensureShareClass()).id;
          }
        }

        if (existing) {
          const now = store.security(existing.id);
          if (now && ((now.closedAt && !existing.closedAt) || (now.convertedAt && !existing.convertedAt))) {
            toast(`${existing.label} 在编辑期间${now.closedAt && !existing.closedAt ? '已因转让而关闭' : '已完成转股'}，部分字段已锁定，请重新打开查看可编辑项`, { icon: 'alert' });
            modal.close();
            return;
          }
          await store.updateSecurity(existing.id, { ...input, auditReason: auditReason.value });
          store.logActivity(`已更新证券：${existing.label}`, 'pencil');
          toast('证券记录已更新');
        } else {
          const sec = await store.addSecurity(input);
          const holderName = store.stakeholder(stakeholderId)?.name || '股东';
          const what = currentKind === 'shares' ? countLabel(sec.quantity, '股')
            : currentKind === 'option' ? countLabel(sec.quantity, '份期权')
              : currentKind === 'rsu' ? countLabel(sec.quantity, '份单位')
                : currentKind === 'warrant' ? `${fmtShares(sec.quantity)} 股认股权证`
                  : moneyWhole(sec.principal);
          store.logActivity(`已向 ${holderName} 签发 ${sec.label}（${what}）`, 'file-text');
          toast(`已签发 ${sec.label}`);
        }
        modal.close();
        onSaved?.();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        if (isRefusal(err)) negotiated.node.querySelector('[aria-invalid="true"]')?.focus();
        setBusy(false);
      }
    }
  }

  render();
}
