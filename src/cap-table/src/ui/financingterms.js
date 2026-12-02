/**
 * Forms for negotiated financing terms - the structured inputs financing.js
 * validates - and for the assumptions a round scenario is modeled under.
 *
 *   preferredTermsEditor  a dated cap / dividend amendment on a preferred class
 *   securityTermsEditor   pro-rata rights, an MFN clause and its elections, and
 *                         dividend cash events on one security
 *   financingEditor       a scenario's model date, financing ID, round size
 *                         convention, pro-rata elections and MFN elections
 *   financingBreakdown    the card that explains a modeled round's rights
 *
 * Each editor reads its fields into exactly the structure the validators
 * take, and lets a FinancingError reach the form, which shows it as it is.
 * History is shown above the fields and is never editable here: rights,
 * amendments, elections and cash events are appended, not rewritten.
 */
import { el } from './dom.js';
import { field, flagInvalid } from './bits.js';
import { uid, todayISO, parseNum } from '../lib/util.js';
import { money, moneyWhole, shares, sharesLabel, pct, percentValue, amountValue, dateLong, currencySymbol } from '../lib/format.js';

/* Dates in prose read the way every other date in the app reads ("Jun 1,
   2025"), not as the ISO string the record stores. */
const span = (start, end) => `${dateLong(start)} 至 ${end ? dateLong(end) : '长期有效'}`;
import {
  validateProRata, validateMFN, validatePreferred, validateDividendEvents, validateFinancing,
  mfnCandidates, electMFN, FinancingError,
} from '../lib/financing.js';

const input = (label, value = '', type = 'text') => el('input.input', { type, value, 'aria-label': label });
const select = (label, values, value) => el('select.select', { 'aria-label': label },
  values.map(([v, name]) => el('option', { value: v, selected: v === value }, name)));
const wrap = (s) => el('div.select-wrap', {}, s);
const check = (label, checked = false) => {
  const control = el('input', { type: 'checkbox', checked, 'aria-label': label });
  return { control, node: el('label.check-row', {}, control, el('span', {}, label)) };
};
const num = (i) => {
  const n = parseNum(i.value);
  const name = i.labels?.[0]?.textContent?.trim() || i.getAttribute('aria-label') || '该字段';
  if (n === null) {
    flagInvalid(i, '请输入数字');
    throw new FinancingError(`${name}：请输入有效数字。`);
  }
  return n;
};
const TERM_WORDS = {
  valuationCap: (v) => (v > 0 ? `${moneyWhole(v)} 估值上限` : '无估值上限'),
  discount: (v) => (v > 0 ? `${v}% 折扣` : '无折扣'),
  safeType: (v) => `${v === 'post' ? '投后（Post-Money）' : '投前（Pre-Money）'}口径`,
};
const SCOPE_WORDS = { valuationCap: '估值上限', discount: '转股折扣', safeType: 'SAFE 估值口径' };
export const termWords = (terms) => Object.entries(terms || {})
  .map(([k, v]) => (TERM_WORDS[k] ? TERM_WORDS[k](v ?? 0) : `${k} ${v ?? '无'}`)).join('、');
const group = (title, open, ...children) => el('details.terms-group', { open },
  el('summary', {}, title), el('div.terms-body', {}, ...children));
const reference = (label = '协议依据') => input(label);
const history = (entries, describe) => (entries?.length
  ? el('ul.small.muted.terms-history', {}, entries.map((e) => el('li', {}, describe(e))))
  : null);
const idList = (value) => value.split(',').map((x) => x.trim()).filter(Boolean);
const percent = (fraction) => `${Math.round(fraction * 10000) / 100}%`;

export const BASIS_LABELS = {
  fixed: '合同约定固定比例',
  'pre-round-fd': '持有人融前完全稀释持股比例',
  'yc-post-money': 'YC 投后 SAFE 附属协议口径',
  'yc-original': 'YC 原始优先认购权（转股后轮次适用）',
};

export function preferredTermsEditor(existing, { date: workingDate = todayISO() } = {}) {
  const previous = existing?.preferredTerms || [];
  const last = previous.at(-1) || {};
  const enabled = check('追加附生效日的参与上限或股息修正条款');
  const date = input('条款生效日期', workingDate, 'date');
  const agreement = reference('修正协议依据');
  const cap = input('参与分配上限倍数', last.cap?.multiple ?? '');
  const includesPreference = check('上限包含初始清算优先额', last.cap?.includesPreference ?? true);
  const includesDividends = check('上限包含累计应计股息', last.cap?.includesDividends ?? true);
  const dividends = check('记录优先股股息条款', !!last.dividends);
  const rate = input('年股息率（%）', percentValue(last.dividends?.rate || 0));
  const start = input('股息起算日期', last.dividends?.start || workingDate, 'date');
  const typed = new Set();
  date.addEventListener('input', () => typed.add('date'));
  start.addEventListener('input', () => typed.add('start'));
  const end = input('股息截止日期', last.dividends?.end || '', 'date');
  const cumulative = check('累积股息：无论董事会是否宣派均持续计息', last.dividends?.cumulative ?? true);
  const convention = select('股息计息方式', [
    ['simple', '单利（按原始投资额计息）'],
    ['compound', '复利（按投资额加未付股息计息）'],
  ], last.dividends?.convention || 'simple');
  const conversion = select('转股时未付股息处理', [
    ['forfeit', '放弃未付股息'],
    ['cash', '保留为同顺位现金债权'],
  ], last.dividends?.atConversion || 'forfeit');
  const liquidation = select('清算时未付股息处理', [
    ['add', '在清算优先倍数之后另行加计'],
    ['multiply', '计入清算优先倍数的计算基数'],
  ], last.dividends?.atLiquidation || 'add');
  const describe = (t) => `${dateLong(t.date)}：${t.cap ? `${t.cap.multiple}x 参与上限` : '无参与上限'}；`
    + `${t.dividends ? `${percent(t.dividends.rate)} ${t.dividends.cumulative ? '累积' : '非累积'}股息` : '无股息计提'}。${t.agreement}`;
  const amendmentControls = [date, agreement, cap, includesPreference.control, includesDividends.control, dividends.control,
    rate, start, end, cumulative.control, convention, conversion, liquidation];
  const syncEnabled = () => { for (const c of amendmentControls) c.disabled = !enabled.control.checked; };
  enabled.control.addEventListener('change', syncEnabled);
  syncEnabled();
  return {
    node: group('参与上限与股息条款', previous.length > 0,
      history(previous, describe),
      enabled.node,
      field('生效日期', date),
      field('协议依据', agreement, '该条款所依据的公司章程或修正案名称。'),
      field('参与分配上限（投资额倍数）', cap,
        '仅参与分配型优先股可设置参与上限。留空表示自该日起不设上限。'),
      includesPreference.node,
      includesDividends.node,
      dividends.node,
      field('年股息率（%）', rate),
      field('股息起算日', start),
      field('股息截止日（选填）', end),
      cumulative.node,
      field('计息方式', wrap(convention), '按实际天数/365 计息。非累积股息仅计入在凭证上已宣派的金额。'),
      field('转股时未付股息', wrap(conversion)),
      field('清算时未付股息', wrap(liquidation))),
    read({ participating = null } = {}) {
      if (!enabled.control.checked) return previous.length ? previous : undefined;
      if (!agreement.value.trim()) {
        flagInvalid(agreement, '请填写条款所依据的章程或修正案名称');
        agreement.focus();
        throw new FinancingError('修正协议依据：请填写条款所依据的章程或修正案名称。');
      }
      const t = { id: uid(), date: date.value, agreement: agreement.value };
      if (cap.value.trim()) {
        if (participating === false) {
          const reason = '仅参与分配型优先股可设置参与上限。请勾选“参与剩余分配”，或将上限留空。';
          flagInvalid(cap, reason);
          cap.focus();
          throw new FinancingError(`参与分配上限：${reason}`);
        }
        t.cap = { multiple: num(cap), basis: 'invested', includesPreference: includesPreference.control.checked, includesDividends: includesDividends.control.checked };
      }
      if (dividends.control.checked) {
        if (end.value && start.value && end.value < start.value) {
          flagInvalid(end, '股息截止日期早于起算日期');
          end.focus();
          throw new FinancingError('股息截止日期不能早于起算日期。');
        }
        t.dividends = {
          rate: num(rate) / 100, start: start.value, ...(end.value ? { end: end.value } : {}),
          cumulative: cumulative.control.checked, convention: convention.value, dayCount: 'actual/365',
          atConversion: conversion.value, atLiquidation: liquidation.value,
        };
      }
      return validatePreferred([...previous, t]);
    },
    follow(day) {
      if (!day) return;
      if (!typed.has('date')) date.value = day;
      if (!typed.has('start') && !last.dividends?.start) start.value = day;
    },
  };
}

export function securityTermsEditor(db, existing, kind) {
  const old = existing || {};

  /* Pro-rata rights. */
  const addRight = check('添加优先认购权（Pro-Rata）');
  const basis = select('优先认购权计算口径', Object.entries(BASIS_LABELS), 'fixed');
  const fraction = input('合同约定认购比例（%）', '10');
  const limit = input('最高认购金额上限（选填）');
  const start = input('权利生效起始日', todayISO(), 'date');
  const end = input('权利生效截止日', '', 'date');
  const agreement = reference('优先认购权协议依据');
  const financings = input('适用融资编号', '*');
  const rightsNode = group('优先认购权（Pro-Rata）', (old.proRata || []).length > 0,
    history(old.proRata, (r) => `${r.id}：${BASIS_LABELS[r.basis]}${r.fraction !== undefined ? `（${percent(r.fraction)}）` : ''}，`
      + `${span(r.start, r.end)}。${r.agreement}`),
    addRight.node,
    field('协议依据', agreement),
    field('持股比例计算口径', wrap(basis), '不计入未签发的承诺期权或特殊分母排除条款。'),
    field('固定认购比例（%）', fraction, '仅在选用“合同约定固定比例”时生效。'),
    field(`单轮最高认购限额（${currencySymbol()}）`, limit, '选填，限制该项权利在单轮融资中的最大出资额。'),
    field('生效起始日', start),
    field('生效截止日（选填）', end),
    field('适用融资编号', financings, '填写“融资模拟”中的融资编号（多个以逗号分隔），填 * 表示适用所有轮次。'));

  /* MFN: the clause, or an election under it. */
  const convertible = kind === 'safe' || kind === 'note';
  const mfnEnabled = check('记录最惠国条款（MFN）');
  const mfnAgreement = reference('MFN 协议依据');
  const mfnStart = input('MFN 适用起始日', todayISO(), 'date');
  const mfnEnd = input('MFN 适用截止日', '', 'date');
  const scope = ['valuationCap', 'discount', ...(kind === 'safe' ? ['safeType'] : [])]
    .map((key) => ({ key, ...check(`MFN 覆盖${SCOPE_WORDS[key]}`, key !== 'safeType') }));
  const eligibleKinds = select('MFN 适用参照证券类型', [['safe', '仅 SAFE'], ['note', '仅可转债'], ['both', 'SAFE 与可转债']], 'safe');
  const candidates = existing ? mfnCandidates(db, existing) : [];
  const source = select('MFN 选用条款来源', [
    ['', '暂不新增选用记录'],
    ...candidates.map((s) => [s.id, `${s.label} · ${dateLong(s.date)} · ${termWords({ valuationCap: s.valuationCap, discount: s.discount })}`]),
  ], '');
  const electionDate = input('MFN 选用日期', todayISO(), 'date');
  const evidence = reference('MFN 选用依据');
  const electionFinancings = input('MFN 选用适用融资编号', '*');
  const mfnNode = !convertible ? null : group('最惠国条款（MFN）', !!old.mfn,
    old.mfn
      ? el('div', {},
        el('p.small', {}, `${old.mfn.agreement}：覆盖${old.mfn.scope.map((k) => SCOPE_WORDS[k] || k).join('、')}；适用期 ${span(old.mfn.start, old.mfn.end)}。`),
        history(old.mfn.elections, (e) => `${dateLong(e.date)}：选用 ${db.securities.find((s) => s.id === e.sourceId)?.label || e.sourceId} 的 ${termWords(e.terms)}。${e.agreement}`),
        field('符合条件的后续证券', wrap(source), candidates.length
          ? '记录选用后将复制该证券当前条款；在融资模拟中仍可单独选择是否适用。'
          : '当前没有符合该 MFN 条款的后续可转证券。'),
        field('选用日期', electionDate),
        field('选用依据', evidence),
        field('适用融资编号', electionFinancings))
      : el('div', {},
        mfnEnabled.node,
        field('MFN 协议依据', mfnAgreement),
        field('适用起始日', mfnStart),
        field('适用截止日（选填）', mfnEnd),
        ...scope.map((s) => s.node),
        field('适用参照证券类型', wrap(eligibleKinds))));

  /* Dividend cash events on a certificate. */
  const addEvent = check('记录股息宣派或支付事件');
  const eventType = select('股息事件类型', [
    ['payment', '支付应计或已宣派股息'],
    ['declared', '宣派股息'],
  ], 'payment');
  const eventDate = input('事件日期', todayISO(), 'date');
  const amount = input('股息金额');
  const eventEvidence = reference('股息凭证依据');
  const cls = existing ? db.classes.find((c) => c.id === existing.classId) : null;
  const dividendable = cls?.kind === 'preferred' && (cls.preferredTerms || []).some((t) => t.dividends);
  const eventNode = kind !== 'shares' ? null : group('股息历史记录', (old.dividendEvents || []).length > 0,
    old.economicBasis
      ? el('p.small.muted', {}, `股息按 ${dateLong(old.economicBasis.date)} 投入的本金 ${moneyWhole(old.economicBasis.principal)} 计提，不受拆股或转让影响。`)
      : null,
    history(old.dividendEvents, (e) => `${dateLong(e.date)}：${e.type === 'declared' ? '宣派' : '支付'} ${moneyWhole(e.amount)}。${e.evidence}`),
    dividendable
      ? [addEvent.node,
        field('事件类型', wrap(eventType)),
        field('事件日期', eventDate),
        field(`股息现金金额（${currencySymbol()}）`, amount),
        field('凭证依据', eventEvidence)]
      : el('p.field-hint', {}, existing
        ? `记录股息宣派或支付前，需先在“股份类别”下为 ${cls?.name || '该股份类别'} 配置股息条款。`
        : '签发至已配置股息条款的优先股类别后，即可在此记录股息宣派与支付。'));

  return {
    node: el('div', {}, rightsNode, mfnNode, eventNode),
    read() {
      const patch = {};
      if (addRight.control.checked) {
        const r = {
          id: uid(), agreement: agreement.value, start: start.value, ...(end.value ? { end: end.value } : {}),
          basis: basis.value, financings: idList(financings.value),
        };
        if (basis.value === 'fixed') r.fraction = num(fraction) / 100;
        if (limit.value.trim()) r.limit = num(limit);
        patch.proRata = validateProRata([...(old.proRata || []), r]);
      }
      if (convertible && !old.mfn && mfnEnabled.control.checked) {
        patch.mfn = validateMFN({
          agreement: mfnAgreement.value, start: mfnStart.value, ...(mfnEnd.value ? { end: mfnEnd.value } : {}),
          scope: scope.filter((s) => s.control.checked).map((s) => s.key),
          eligibleKinds: eligibleKinds.value === 'both' ? ['safe', 'note'] : [eligibleKinds.value],
          elections: [],
        });
      }
      if (old.mfn && source.value) {
        patch.mfn = {
          ...old.mfn,
          elections: [...old.mfn.elections, electMFN(db, old, {
            id: uid(), sourceId: source.value, date: electionDate.value, agreement: evidence.value, financings: idList(electionFinancings.value),
          })],
        };
      }
      if (kind === 'shares' && dividendable && addEvent.control.checked) {
        patch.dividendEvents = validateDividendEvents([...(old.dividendEvents || []), {
          id: uid(), type: eventType.value, date: eventDate.value, amount: num(amount), evidence: eventEvidence.value,
        }]);
      }
      return patch;
    },
  };
}

export function financingEditor(db, initial = {}, onChange = () => {}) {
  const holderOf = (s) => db.stakeholders.find((h) => h.id === s.stakeholderId)?.name || s.label;
  const date = input('模拟基准日期', initial.asOf || todayISO(), 'date');
  const id = input('融资编号', initial.financing?.id || uid());
  const mode = select('融资总额口径', [
    ['fixed', '固定总额（优先认购额计入总融资额内）'],
    ['additional', '追加总额（优先认购额在原融资额之外叠加）'],
  ], initial.financing?.roundMode || 'fixed');
  const rights = db.securities.flatMap((s) => (s.proRata || []).map((r) => ({ ...r, security: s })));
  const amounts = rights.map((r) => {
    const amount = initial.financing?.elections?.find((e) => e.rightId === r.id)?.amount || 0;
    const control = input(`${holderOf(r.security)} 在 ${r.id} 项下的拟认购金额`, amount ? amountValue(amount) : '');
    control.placeholder = '0';
    control.inputMode = 'numeric';
    return { r, control };
  });
  const elected = (control) => (control.value.trim() ? num(control) : 0);
  const mfns = db.securities.flatMap((s) => (s.mfn?.elections || []).map((e) => ({
    e, ...check(`适用 ${s.label} 于 ${dateLong(e.date)} 的 MFN 选用条款（${e.id}）`, !!initial.financing?.mfnElections?.includes(e.id)),
  })));
  const negotiable = rights.length > 0 || mfns.length > 0;
  const node = el('div', {},
    field('模拟基准日期', date, '本轮按该日期的股权架构表定价，并作为默认交割日期。'),
    group('融资编号、总额口径与权利行权', negotiable,
      field('融资编号', id, '用于匹配优先认购权及 MFN 选用条款，同一编号不可重复交割。'),
      field('融资总额口径', wrap(mode)),
      ...amounts.map(({ r, control }) => field(`${holderOf(r.security)}：${r.id} 拟认购金额（${currencySymbol()}）`, control,
        `${BASIS_LABELS[r.basis]}${r.fraction !== undefined ? `（${percent(r.fraction)}）` : ''}，适用期 ${span(r.start, r.end)}。填 0 或留空表示不行使。`)),
      ...mfns.map((m) => m.node),
      negotiable ? null : el('p.field-hint', {}, '当前股权架构表尚未记录优先认购权或 MFN 选用条款。可在对应证券的编辑页中添加后再于此处启用。')));
  node.addEventListener('input', onChange);
  node.addEventListener('change', onChange);
  return {
    node,
    read() {
      if (!id.value.trim()) flagInvalid(id, '请输入融资编号');
      return {
        asOf: date.value,
        financing: validateFinancing({
          id: id.value.trim(),
          roundMode: mode.value,
          elections: amounts.filter(({ control }) => elected(control) !== 0).map(({ r, control }) => ({ rightId: r.id, amount: elected(control) })),
          mfnElections: mfns.filter((m) => m.control.checked).map((m) => m.e.id),
        }),
      };
    },
  };
}

export function financingBreakdown(result, db) {
  const f = result?.financing;
  if (!f || (!f.allocations.length && !f.appliedMFN.length)) return null;
  const holderName = (id) => db.stakeholders.find((h) => h.id === id)?.name || '未知持股人';
  const securityLabel = (id) => db.securities.find((s) => s.id === id)?.label || id;
  const metric = (label, value) => el('div.round-metric', {}, el('span', {}, label), el('span.v', {}, value));
  return el('div.card', { style: { marginBottom: '16px' } },
    el('h2.card-title', {}, '优先认购权与 MFN 行权明细'),
    el('p.card-sub', { style: { marginBottom: '10px' } },
      f.roundMode === 'fixed'
        ? '已选认购金额计入固定融资总额之内，剩余额度分配给其他投资方。'
        : '已选认购金额叠加在输入融资额之外，认购上限按叠加后的总额测算。'),
    metric(f.roundMode === 'fixed' ? '本轮融资总额' : '含优先认购的融资总额', moneyWhole(f.investment)),
    metric('剩余可供其他投资方认购', `${moneyWhole(f.remaining)} · ${sharesLabel(f.remainingShares)}`),
    ...f.allocations.map((a) => el('div.terms-allocation', {},
      el('h3.small', {}, `${holderName(a.stakeholderId)} · ${BASIS_LABELS[a.basis]} · ${pct(a.fraction, 4)}`),
      metric('最高认购额度', moneyWhole(a.entitlement)),
      metric('已选认购金额', moneyWhole(a.elected)),
      metric('按本轮价格折合股数', shares(a.shares)),
      a.unmet > 0.005 ? metric('未满足额度', moneyWhole(a.unmet)) : null,
      a.overallocated > 0.005 ? el('p.field-hint.warn', {}, `超出最高认购额度 ${moneyWhole(a.overallocated)}，请调低认购金额或扩大本轮融资规模。`) : null,
      a.elected > 0 && a.shares === 0 ? el('p.field-hint.warn', {}, '按当前发行价，该认购金额不足以认购 1 整股。') : null)),
    ...f.appliedMFN.map((e) => el('p.small', {},
      `MFN：${securityLabel(e.securityId)} 选用 ${securityLabel(e.sourceId)} 的 ${termWords(e.terms)}（原条款为 ${termWords(e.originalTerms)}），`
      + `选用日期 ${dateLong(e.date)}。${e.agreement}`)),
    Math.abs(f.cashRounding) >= 0.005
      ? el('p.small.muted', { style: { marginTop: '8px' } },
        `整股取整说明：认购总额 ${money(f.investment)}，按本轮发行价对应股款 ${money(f.investment - f.cashRounding)}，`
        + `差额 ${money(Math.abs(f.cashRounding))} 系整股取整所致。`)
      : null);
}
