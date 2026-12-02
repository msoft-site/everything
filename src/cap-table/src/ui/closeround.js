/**
 * Closing a modeled round.
 *
 * This is the single most error-prone moment in the equity lifecycle, and it
 * is exactly the computation the app already performs - so the flow is a
 * two-step wizard over a `modelRound` result rather than a pile of manual
 * certificate entry. Step one collects what the model can't know (which
 * class, who the investors are, how the money splits); step two shows every
 * record that is about to be written, and only then does anything commit.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, flagInvalid, holderOptionLabel, holderNamed } from './bits.js';
import { store, isRefusal } from '../lib/store.js';
import {
  STAKEHOLDER_KINDS, convertibleValue, antiDilutionAdjustments, issuedInClass,
  plansOf, planIsOpen, topUpReserve, planBalances, modelRound, dbAsOf, convertedAfter, adjustedAfter, convertibles,
} from '../lib/captable.js';
import { capTableDigest, ALLOCATION_TOLERANCE } from '../lib/financing.js';
import { preferredTermsEditor } from './financingterms.js';
import {
  shares as fmtShares, sharePrice, money, moneyWhole, dateLong, amountValue, currencySymbol, percentValue,
} from '../lib/format.js';
import { parseNum, parseMultiple, todayISO, uid } from '../lib/util.js';

const NEW_HOLDER = '__new__';
const NEW_CLASS = '__new__';

const textInput = (attrs = {}) => el('input.input', { type: 'text', autocomplete: 'off', ...attrs });

/**
 * @param result  the `modelRound` output being applied
 * @param terms   { name, preMoney, investment, poolPct, asOf } as entered in
 *                the form - what the base model is run from again when the
 *                closing date moves
 */
export function openCloseRound(opts) {
  const { terms, onClosed } = opts;
  /* Reassigned when the closing date moves - see remodel below. Every plan
     and figure in this sheet reads `result` at the moment it is asked for. */
  let { result } = opts;
  if (result.unsupported) {
    toast(result.unsupported, { icon: 'alert' });
    return;
  }
  /* A dated model (one run under financing assumptions - see modelRound) is
     what the store holds the close to: the same financing cannot close twice,
     and the table written has to be the one fingerprinted here. */
  const financingId = result.financing?.id || uid();
  const basisDigest = capTableDigest(store.db);
  const preferred = store.classes.filter((c) => c.kind === 'preferred');
  const seniority = store.classes.reduce((a, c) => Math.max(a, c.seniority || 0), 0) + 1;

  /* A preferred class already named after this round is the one it closes
     into - a second tranche of a series on the cap table. Defaulting to a new
     class minted a twin "Series A Preferred" beside the first: two identical
     options in every class picker from then on, and every CSV row naming the
     class refused as ambiguous. */
  const sameName = (name) => (c) => c.name.trim().toLowerCase() === name.trim().toLowerCase();
  const existing = terms.name ? preferred.find(sameName(terms.name)) : null;
  const openingDate = result.modelDate || terms.asOf || todayISO();
  const state = {
    step: 'setup',
    date: openingDate,
    classChoice: existing ? existing.id : NEW_CLASS,
    className: terms.name?.trim() || 'A 轮优先股',
    liquidationMultiple: '1',
    participating: false,
    investors: [
      ...(result.financing?.allocations || []).filter((a) => a.elected > 0).map((a) => ({
        key: uid(), stakeholderId: a.stakeholderId, newName: '', newKind: 'investor',
        amount: amountValue(a.elected), rightIds: [a.rightId],
      })),
      ...((result.financing?.remaining ?? terms.investment) > 0 ? [{
        key: uid(), stakeholderId: NEW_HOLDER, newName: '', newKind: 'investor',
        amount: amountValue(result.financing?.remaining ?? terms.investment),
      }] : []),
    ],
    topUpPlanId: defaultTopUpPlan(openingDate)?.id || '',
  };
  function openPlans(date = state.date) {
    return plansOf(store.company).filter((p) => planIsOpen(p) && !(p.expires && date > p.expires));
  }
  function defaultTopUpPlan(date = state.date) {
    return [...openPlans(date)].sort((a, b) => (b.adopted || '').localeCompare(a.adopted || ''))[0] || null;
  }

  const negotiated = preferredTermsEditor(null, { date: state.date });
  const body = el('div');
  const modal = openModal({ title: `交割 ${terms.name?.trim() || '本轮融资'}`, content: body, wide: true });

  function capTableMoved() {
    if (capTableDigest(store.db) === basisDigest) return false;
    toast('交割期间股权架构表已变更，请重新模拟后再执行交割', { icon: 'alert' });
    modal.close();
    return true;
  }

  const allocated = () => state.investors.reduce((a, r) => a + Math.max(0, parseNum(r.amount) ?? 0), 0);

  /* Shares follow from the modeled price, so the split is entered in dollars
     and the certificates fall out of it. */
  const investorPlan = () => state.investors
    .map((r) => ({
      row: r,
      amount: Math.max(0, parseNum(r.amount) ?? 0),
      quantity: Math.round(Math.max(0, parseNum(r.amount) ?? 0) / result.pps),
      name: r.stakeholderId === NEW_HOLDER
        ? r.newName.trim()
        : (store.stakeholder(r.stakeholderId)?.name || ''),
    }))
    .filter((p) => p.amount > 0);

  /* The conversion price is a negotiated term of the round - it was settled
     when the round was modeled and doesn't move. A note's balance is a fact
     about the calendar, so it is read on the day the round actually closes.
     The store stamps `convertedAt` with that date and every later view reports
     the balance as of it, so sizing the certificate off the day the model
     happened to be run would leave a note and the shares it became
     permanently disagreeing - by a month of interest on a round recorded a
     month after it closed. */
  const conversionPlan = () => result.conversions
    .map((c) => {
      const source = store.security(c.securityId);
      /* A dated model already read every note at the closing date, and the
         store holds the close to its counts, so its shares are taken as they
         are; the undated model's balances are re-read at the date typed here. */
      const value = result.modelInputs ? c.value : source ? convertibleValue(source, state.date) : c.value;
      return {
        securityId: c.securityId,
        quantity: result.modelInputs ? c.shares : c.price > 0 ? Math.round(value / c.price) : 0,
        pricePerShare: c.price,
        label: c.label,
        kind: c.kind,
        name: store.stakeholder(c.stakeholderId)?.name || '未知持股人',
      };
    })
    .filter((c) => c.quantity > 0);

  const prematureConversions = () => conversionPlan()
    .map((c) => store.security(c.securityId))
    .filter((s) => s && s.date && s.date > state.date);

  const convertingSummary = (list) => {
    const count = (kind, word) => {
      const n = list.filter((c) => c.kind === kind).length;
      return n ? `${n} 份 ${word}` : null;
    };
    return [count('safe', 'SAFE'), count('note', '可转债')].filter(Boolean).join('和 ');
  };

  /**
   * The reserve the destination plan has to hold so that `result.poolAfter`
   * shares are actually left unallocated across every plan - see
   * topUpReserve. Adding the top-up to the plan's reserve is the same number
   * whenever the reserve still covers what has been granted, and short by
   * the overrun when it doesn't: an imported cap table whose awards outran
   * its pool (which the share classes page says out loud) closed the round
   * with the overrun's worth of unallocated shares missing - the review
   * promised a 1,779,302 pool and the cap table read 1,729,302 afterwards.
   */
  const poolTarget = () => (result.poolAdd > 0 && state.topUpPlanId
    ? topUpReserve(store.db, state.topUpPlanId, result.poolAfter)
    : null);
  const topUpPlan = () => plansOf(store.company).find((p) => p.id === state.topUpPlanId) || null;

  /* The anti-dilution adjustments the modeled price triggers, re-derived
     against the cap table as it stands right now: the model may have been run
     before a share was issued or a class edited, and what commits has to be
     what the review shows. Read as of the closing date, which is the table
     the price was solved on (see modelRound). Read live, a protected
     certificate dated after the close - a second closing already on the
     books - was minted adjustment shares the model had not priced, on shares
     that did not exist on the closing day, and the round wrote more of them
     than the review's own price accounted for. */
  const adjustmentPlan = () => (result.modelInputs
    // A dated model's own adjustments: the store checks the close against them.
    ? result.antiDilution
    : antiDilutionAdjustments(dbAsOf(store.db, state.date), { pps: result.pps, investment: terms.investment }));

  /**
   * The model is dated: a right is eligible or not on the day, an MFN
   * election is in force or not, a note has accrued to it - and the base
   * model reads the table as of the day too (see modelRound), in that day's
   * split units. So a closing date other than the modeled one prices the
   * round again on that day, and the review then shows the figures the store
   * will hold the close to. The base model was left as modeled while its
   * date moved: dated before a 2-for-1 split and closed after it, the round
   * wrote half the shares the money buys at twice the price into the
   * restated table, past a split guard that reads the closing date. A date
   * the terms refuse is declined here, with the reason, and the old one kept.
   */
  function remodel(date) {
    const split = (store.company.splits || []).find((sp) => sp.date > date);
    if (split) {
      return `不支持在 ${dateLong(split.date)} 的 ${split.num}:${split.den} 拆股之前完成交割。请在拆股当天或之后交割，或先恢复至拆股前快照。`;
    }
    const adjusted = adjustedAfter(store.db, date);
    if (adjusted) {
      return `不支持在 ${dateLong(adjusted.date)} 反稀释调整之前完成交割。请在调整 ${adjusted.cls?.name || '该股份类别'} 的轮次当天或之后交割，或先恢复至此前快照。`;
    }
    const inputs = result.modelInputs
      ? { ...result.modelInputs, asOf: date }
      : { preMoney: terms.preMoney, investment: terms.investment, poolPct: terms.poolPct, asOf: date };
    const next = modelRound(store.db, inputs);
    if (!next?.pps || next.unsupported || next.overclaim || next.valueClaim || next.unpriceable) {
      return next?.unsupported || '该日期下无法为本轮融资定价，请返回“融资模拟”重新测算。';
    }
    const reopened = convertedAfter(next, date, store.db);
    if (reopened) {
      return `${reopened.label} 已于 ${dateLong(reopened.convertedAt)} 完成转股（晚于 ${dateLong(date)}），因此无法转入本轮。请在对应轮次当天或之后交割，或先恢复至此前快照。`;
    }
    result = next;
    state.date = date;
    return null;
  }

  /** Adjusted classes whose authorized count the new shares would exceed. */
  const overAuthorized = (adjustments) => adjustments
    .filter((a) => {
      const cls = store.shareClass(a.classId);
      if (!cls || !(cls.authorized > 0)) return false;
      return issuedInClass(store.securities, cls.id) + a.shares > cls.authorized;
    })
    .map((a) => a.name);

  /**
   * How far the round's own certificates would push its class past the
   * authorized count, or 0.
   *
   * A new class is sized to exactly what this round issues into it, so only
   * an existing one - a second tranche of a series already on the cap table -
   * can run over. That is the likelier charter problem of the two the review
   * can see, and it was the one it said nothing about.
   */
  const overAuthorizedRound = (shares) => {
    if (state.classChoice === NEW_CLASS) return 0;
    const cls = store.shareClass(state.classChoice);
    if (!cls || !(cls.authorized > 0)) return 0;
    return Math.max(0, issuedInClass(store.securities, cls.id) + shares - cls.authorized);
  };

  /* ---------- Step 1: what the model can't know ---------- */

  function renderSetup() {
    const metricValue = (read) => el('span.v', {}, read());
    const priceValue = metricValue(() => sharePrice(result.pps));
    const postMoneyValue = metricValue(() => moneyWhole(result.postMoney));
    const latestSplit = [...(store.company.splits || [])].sort((a, b) => b.date.localeCompare(a.date))[0];
    // The latest day a recorded adjustment was minted on, the other floor remodel holds the date to.
    const latestAdjustment = store.securities.filter((s) => s.antiDilution === true && s.date).map((s) => s.date).sort().at(-1);
    const floor = [latestSplit?.date, latestAdjustment].filter(Boolean).sort().at(-1);
    const dateInput = el('input.input', {
      type: 'date', value: state.date, 'aria-label': '交割日期',
      ...(floor ? { min: floor } : {}),
      onchange: (e) => {
        const refused = remodel(e.target.value || todayISO());
        if (refused) {
          e.target.value = state.date;
          flagInvalid(dateInput, refused);
          return toast(refused, { icon: 'alert' });
        }
        e.target.value = state.date;
        priceValue.textContent = sharePrice(result.pps);
        postMoneyValue.textContent = moneyWhole(result.postMoney);
        negotiated.follow(state.date);
        syncTopUp();
        syncLater();
        renderRemainder();
      },
    });
    const laterLine = el('p.field-hint', { role: 'status' });
    const syncLater = () => {
      const later = convertibles(store.securities).filter((s) => s.date && s.date > state.date).map((s) => s.label);
      laterLine.textContent = later.length
        ? `${later.join('、')} 签发于 ${dateLong(state.date)} 之后，本次仍将保持未转股状态，须在其签发当日或之后交割的轮次中转股。`
        : '';
      laterLine.style.display = later.length ? '' : 'none';
    };
    syncLater();

    const classSelect = el('select.select', {
      'aria-label': '本轮股份类别',
      onchange: (e) => { state.classChoice = e.target.value; syncNewClass(); },
    },
      el('option', { value: NEW_CLASS, selected: state.classChoice === NEW_CLASS }, '+ 新增优先股类别…'),
      preferred.map((c) => el('option', { value: c.id, selected: state.classChoice === c.id }, c.name)));

    const multipleInput = textInput({
      value: state.liquidationMultiple, inputmode: 'decimal', 'aria-label': '清算优先倍数',
      oninput: (e) => { state.liquidationMultiple = e.target.value; },
    });
    const classNameInput = textInput({
      value: state.className, maxlength: 80, 'aria-label': '股份类别名称',
      oninput: (e) => { state.className = e.target.value; },
    });
    const newClassFields = el('div', {},
      field('股份类别名称', classNameInput),
      el('div.form-grid', {},
        field('清算优先倍数（x）', multipleInput, '常见标准为 1x'),
        field('参与分配权',
          el('label.check-row', {},
            el('input', {
              type: 'checkbox', checked: state.participating,
              onchange: (e) => { state.participating = e.target.checked; },
            }),
            el('span', {}, '参与剩余分配')))),
      negotiated.node);
    const syncNewClass = () => {
      newClassFields.style.display = state.classChoice === NEW_CLASS ? '' : 'none';
    };
    syncNewClass();

    const topUpField = el('div');
    const syncTopUp = () => {
      const plans = openPlans();
      if (!(result.poolAdd > 0) || plans.length <= 1) { topUpField.replaceChildren(); return; }
      if (!plans.some((p) => p.id === state.topUpPlanId)) state.topUpPlanId = defaultTopUpPlan()?.id || plans[0].id;
      const planSelect = el('select.select', {
        'aria-label': '期权池扩容注入计划',
        onchange: (e) => { state.topUpPlanId = e.target.value; },
      }, plans.map((p) => el('option', { value: p.id, selected: p.id === state.topUpPlanId }, p.name)));
      topUpField.replaceChildren(field('期权池扩容注入计划', el('div.select-wrap', {}, planSelect),
        `模型将为该计划新增 ${fmtShares(result.poolAdd)} 股预留份额，其余计划保持不变`));
    };
    syncTopUp();

    const remainderLine = el('p.field-hint', { role: 'status' });
    const remainderText = () => {
      const left = terms.investment - allocated();
      return Math.abs(left) <= ALLOCATION_TOLERANCE
        ? `全部 ${moneyWhole(terms.investment)} 融资额已分配完毕。`
        : left > 0
          ? `尚有 ${moneyWhole(left)} 未分配（总融资额 ${moneyWhole(terms.investment)}）。`
          : `超出模型融资额 ${moneyWhole(terms.investment)} 达 ${moneyWhole(-left)}。`;
    };

    const rows = el('div.investor-rows');
    const renderRows = () => {
      append(clear(rows), state.investors.map((r, i) => {
        const holderSelect = el('select.select', {
          'aria-label': `投资方 ${i + 1}`, disabled: !!r.rightIds?.length,
        },
          store.stakeholders.map((h) => el('option', { value: h.id, selected: h.id === r.stakeholderId }, holderOptionLabel(h))),
          el('option', { value: NEW_HOLDER, selected: r.stakeholderId === NEW_HOLDER }, '+ 新增投资方…'));

        const nameInput = textInput({
          value: r.newName, placeholder: '投资方名称', maxlength: 120,
          'aria-label': `新投资方 ${i + 1} 名称`,
          oninput: (e) => { r.newName = e.target.value; },
        });

        const newHolderFields = el('div.investor-new', {},
          nameInput,
          el('div.select-wrap', {}, el('select.select', {
            'aria-label': `新投资方 ${i + 1} 类型`,
            onchange: (e) => { r.newKind = e.target.value; },
          }, STAKEHOLDER_KINDS.map((k) => el('option', { value: k.value, selected: k.value === r.newKind }, k.label)))));
        const syncNewHolder = () => {
          newHolderFields.style.display = r.stakeholderId === NEW_HOLDER ? '' : 'none';
        };
        holderSelect.addEventListener('change', () => {
          r.stakeholderId = holderSelect.value;
          syncNewHolder();
          if (r.stakeholderId === NEW_HOLDER) nameInput.focus();
        });
        syncNewHolder();

        const amountInput = textInput({
          className: 'input investor-amount',
          value: r.amount, inputmode: 'numeric', placeholder: '1,000,000',
          'aria-label': `投资方 ${i + 1} 出资金额（${currencySymbol()}）`, readOnly: !!r.rightIds?.length,
          oninput: (e) => {
            r.amount = e.target.value;
            renderRemainder();
          },
        });

        return el('div.investor-row', {},
          el('div.select-wrap', {}, holderSelect),
          amountInput,
          el('button.icon-btn', {
            type: 'button', html: icon('trash', 16, 2),
            'aria-label': `移除投资方 ${i + 1}`,
            disabled: state.investors.length === 1 || !!r.rightIds?.length,
            onclick: () => {
              state.investors = state.investors.filter((x) => x.key !== r.key);
              renderRows();
              renderRemainder();
              const left = [...rows.querySelectorAll('.icon-btn:enabled')];
              (left[Math.min(i, left.length - 1)] || addBtn).focus();
            },
          }),
          newHolderFields);
      }));
    };
    const renderRemainder = () => {
      remainderLine.textContent = remainderText();
      remainderLine.classList.toggle('warn',
        Math.abs(terms.investment - allocated()) > ALLOCATION_TOLERANCE);
    };
    renderRows();
    renderRemainder();

    const nextBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
      '核对交割清单');

    const addBtn = el('button.btn.btn-ghost', {
      type: 'button', html: icon('plus', 14, 2.2), style: { marginTop: '8px' },
      onclick: () => {
        state.investors = [...state.investors, {
          key: uid(), stakeholderId: NEW_HOLDER, newName: '', newKind: 'investor', amount: '',
        }];
        renderRows();
        renderRemainder();
        rows.lastElementChild?.querySelector('select, input')?.focus();
      },
    }, ' 添加投资方');

    const form = el('form', {
      onsubmit: (e) => {
        e.preventDefault();
        if (capTableMoved()) return;
        if (state.classChoice === NEW_CLASS && !state.className.trim()) {
          flagInvalid(classNameInput);
          classNameInput.focus();
          return toast('请输入新股份类别的名称', { icon: 'alert' });
        }
        const twinClass = state.classChoice === NEW_CLASS ? store.classes.find(sameName(state.className)) : null;
        if (twinClass) {
          flagInvalid(classNameInput);
          classNameInput.focus();
          return toast(`“${twinClass.name}”已存在。`
            + `${twinClass.kind === 'preferred' ? '请直接从上方列表选择，或' : '请'}使用其他类别名称`, { icon: 'alert' });
        }
        if (state.classChoice === NEW_CLASS) {
          const multiple = parseMultiple(state.liquidationMultiple);
          if (multiple === null || multiple < 0) {
            flagInvalid(multipleInput);
            multipleInput.focus();
            return toast('清算优先倍数须为数字，例如 1 或 1.5', { icon: 'alert' });
          }
        }
        const unpriced = state.investors.find((r) => (r.stakeholderId !== NEW_HOLDER || r.newName.trim())
          && !(parseNum(r.amount) > 0));
        if (unpriced) {
          const input = rows.querySelectorAll('.investor-amount')[state.investors.indexOf(unpriced)];
          flagInvalid(input);
          input?.focus();
          const who = unpriced.stakeholderId === NEW_HOLDER
            ? unpriced.newName.trim() : (store.stakeholder(unpriced.stakeholderId)?.name || '该投资方');
          return toast(`请输入 ${who} 的出资金额，或移除该行`, { icon: 'alert' });
        }
        const plan = investorPlan();
        if (!plan.length) {
          addBtn.focus();
          return toast('请至少添加一位投资方并填写出资金额', { icon: 'alert' });
        }
        const unnamed = plan.find((p) => !p.name);
        if (unnamed) {
          const input = rows.querySelectorAll('.investor-row')[state.investors.indexOf(unnamed.row)]
            ?.querySelector('.investor-new input');
          flagInvalid(input);
          input?.focus();
          return toast('请为每位新增投资方填写名称', { icon: 'alert' });
        }
        const named = new Set();
        for (const p of plan) {
          if (p.row.stakeholderId !== NEW_HOLDER) continue;
          const key = p.name.toLowerCase();
          const twin = holderNamed(p.name, store.stakeholders);
          const message = twin
            ? `${twin.name} 已在股权架构表中，请直接从列表中选择`
            : named.has(key) ? `${p.name} 被重复添加为新投资方，请合并为同一行` : null;
          if (message) {
            const input = rows.querySelector(`[aria-label="新投资方 ${state.investors.indexOf(p.row) + 1} 名称"]`);
            flagInvalid(input);
            input?.focus();
            return toast(message, { icon: 'alert' });
          }
          named.add(key);
        }
        const tooSmall = plan.find((p) => !Number.isInteger(p.quantity) || p.quantity < 1);
        if (tooSmall) {
          const input = rows.querySelectorAll('.investor-amount')[state.investors.indexOf(tooSmall.row)];
          flagInvalid(input);
          input.focus();
          return toast(`${tooSmall.name} 至少须获配 1 股整数股份，请调整其出资额或重新测算本轮融资。`, { icon: 'alert' });
        }
        if (Math.abs(terms.investment - allocated()) > ALLOCATION_TOLERANCE) {
          const input = rows.querySelector('.investor-amount:not([readonly])') || rows.querySelector('.investor-amount');
          flagInvalid(input);
          input?.focus();
          return toast('交割前须将全部模型融资额精确分配完毕', { icon: 'alert' });
        }
        const early = prematureConversions();
        if (early.length) {
          flagInvalid(dateInput);
          dateInput.focus();
          return toast(`${early.map((s) => s.label).join('、')} 签发于 ${dateLong(state.date)} 之后，无法在本轮完成转股`, { icon: 'alert' });
        }
        if (result.poolAdd > 0 && !topUpPlan()) {
          return toast(`当前模型需扩容期权池 ${fmtShares(result.poolAdd)} 股，但暂无可接收扩容的有效激励计划。请先在“股份类别”下设立计划，或在模型中取消扩容`, { icon: 'alert' });
        }
        const destination = result.poolAdd > 0 ? topUpPlan() : null;
        if (destination?.adopted && state.date < destination.adopted) {
          flagInvalid(dateInput);
          dateInput.focus();
          return toast(`${destination.name} 设立于 ${dateLong(destination.adopted)}（晚于交割日期），无法接收本次扩容`, { icon: 'alert' });
        }
        try {
          state.preferredTerms = state.classChoice === NEW_CLASS ? negotiated.read({ participating: state.participating }) : undefined;
        } catch (err) {
          negotiated.node.querySelector('[aria-invalid="true"]')?.focus();
          return toast(err.message, { icon: 'alert' });
        }
        state.step = 'review';
        render();
      },
    },
      el('div.round-metric', {}, el('span', {}, '每股发行价'), priceValue),
      el('div.round-metric', {}, el('span', {}, '本轮新增融资额'), el('span.v', {}, moneyWhole(terms.investment))),
      el('div.round-metric', { style: { marginBottom: '16px' } },
        el('span', {}, '投后估值'), postMoneyValue),

      field('交割日期', dateInput, laterLine),
      field('股份类别', el('div.select-wrap', {}, classSelect)),
      newClassFields,
      topUpField,

      el('span.field-label', {}, '投资方与出资金额'),
      rows,
      addBtn,
      remainderLine,
      el('div', { style: { height: '14px' } }),
      nextBtn);

    append(clear(body), [form]);
  }

  /* ---------- Step 2: exactly what will be written ---------- */

  function renderReview() {
    const plan = investorPlan();
    const conversions = conversionPlan();
    const adjustments = adjustmentPlan();
    const pool = poolTarget();
    /* Counted off the certificates actually about to be written rather than
       taken from the model: the investment is split across investors in
       dollars and rounded row by row, the conversions are re-read at the
       closing date, and the adjustments are re-derived against today's cap
       table - so all three can land a few shares either side of the modeled
       figure. The number under review should be the one the cap table will
       show afterwards. */
    const postFD = result.fdPre + result.poolAdd
      + plan.reduce((a, p) => a + p.quantity, 0)
      + conversions.reduce((a, c) => a + c.quantity, 0)
      + adjustments.reduce((a, x) => a + x.shares, 0);
    const className = state.classChoice === NEW_CLASS
      ? state.className.trim()
      : (store.shareClass(state.classChoice)?.name || '所选股份类别');
    const roundOverAuthorized = overAuthorizedRound(
      plan.reduce((a, p) => a + p.quantity, 0) + conversions.reduce((a, c) => a + c.quantity, 0));
    const rounding = plan.reduce((a, p) => a + p.amount - p.quantity * result.pps, 0);

    const line = (left, right) => el('div.round-metric', {},
      el('span', {}, left), el('span.v', {}, right));

    const confirmBtn = el('button.btn.btn-primary.btn-block', { style: { padding: '12px' } },
      '确认交割本轮融资');
    const backBtn = el('button.btn.btn-ghost', {
      type: 'button', style: { flex: '1', padding: '12px' },
      onclick: () => { state.step = 'setup'; render(); },
    }, '上一步');

    confirmBtn.addEventListener('click', async () => {
      if (capTableMoved()) return;
      confirmBtn.disabled = true;
      backBtn.disabled = true;
      state.busy = true;
      try {
        await store.closeRound({
          ...(result.modelInputs ? { modeling: { id: financingId, basisDigest, inputs: { ...result.modelInputs, asOf: state.date } } } : {}),
          date: state.date,
          adjustments: adjustments.map((a) => ({
            classId: a.classId,
            conversionPrice: a.conversionPriceAfter,
            holders: a.holders,
          })),
          newClass: state.classChoice === NEW_CLASS ? {
            name: state.className.trim(),
            kind: 'preferred',
            authorized: plan.reduce((a, p) => a + p.quantity, 0) + conversions.reduce((a, c) => a + c.quantity, 0),
            pricePerShare: result.pps,
            liquidationMultiple: parseMultiple(state.liquidationMultiple) ?? 1,
            participating: state.participating,
            seniority,
            preferredTerms: state.preferredTerms,
          } : null,
          classId: state.classChoice === NEW_CLASS ? null : state.classChoice,
          investors: plan.map((p) => ({
            stakeholderId: p.row.stakeholderId === NEW_HOLDER ? null : p.row.stakeholderId,
            newHolder: p.row.stakeholderId === NEW_HOLDER
              ? { name: p.row.newName.trim(), kind: p.row.newKind }
              : null,
            quantity: p.quantity,
            amount: p.amount,
            rightIds: p.row.rightIds || [],
            pricePerShare: result.pps,
          })),
          conversions,
          topUp: pool !== null ? { planId: state.topUpPlanId, reserve: pool } : null,
        });
        store.logActivity(
          `${terms.name?.trim() || '本轮融资'}已交割：融资 ${moneyWhole(terms.investment)}，每股发行价 ${sharePrice(result.pps)}`,
          'trending-up');
        for (const a of adjustments) {
          store.logActivity(
            `${a.name} 触发反稀释调整：转股价下调至 ${sharePrice(a.conversionPriceAfter)}，补偿发行 ${fmtShares(a.shares)} 股`, 'shield');
        }
        if (conversions.length) {
          store.logActivity(
            `共 ${conversions.length} 份可转证券已转为 ${className}`,
            'refresh');
        }
        toast('本轮融资已交割');
        modal.close();
        onClosed?.();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '交割失败，未做任何修改',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        state.busy = false;
        confirmBtn.disabled = false;
        backBtn.disabled = false;
      }
    });

    append(clear(body), [
      el('p.confirm-message', {},
        `以 ${dateLong(state.date)} 为交割日将向股权架构表写入以下记录，请在确认前仔细核对。`),

      el('h3.card-title', { style: { marginTop: '4px' } }, `新签发的 ${className} 持股凭证`),
      el('div.table-wrap', {
        tabindex: 0, role: 'region', 'aria-label': '新签发持股凭证表', style: { margin: '8px 0 16px' },
      },
        el('table.data', { style: { minWidth: '420px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '持有人'),
            el('th', { scope: 'col' }, '来源'),
            el('th.num', { scope: 'col' }, '发行价'),
            el('th.num', { scope: 'col' }, '股数'))),
          el('tbody', {},
            plan.map((p) => el('tr', {},
              el('td', {}, p.name),
              el('td', {}, el('span.kind-pill', {}, '本轮新增投资')),
              el('td.num', {}, sharePrice(result.pps)),
              el('td.num', {}, fmtShares(p.quantity)))),
            conversions.map((c) => el('tr', {},
              el('td', {}, c.name),
              el('td', {}, el('span.kind-pill', {}, c.label)),
              el('td.num', {}, sharePrice(c.pricePerShare)),
              el('td.num', {}, fmtShares(c.quantity)))))
        )),

      conversions.length
        ? el('p.field-hint', { style: { marginBottom: '14px' } },
          `${convertingSummary(conversions)} 将标记为已转股，不再作为未转股可转证券列示。`)
        : null,

      roundOverAuthorized > 0
        ? el('p.field-hint.warn', { style: { margin: '-4px 0 14px' } },
          `${className} 将超出其法定授权股数（${fmtShares(store.shareClass(state.classChoice)?.authorized || 0)} 股）达 ${fmtShares(roundOverAuthorized)} 股。`
          + '如需增发授权股数，请在签署章程修正案后于“股份类别”中调高授权股数。')
        : null,

      adjustments.length
        ? el('div', {},
          el('h3.card-title', {}, '反稀释补偿调整'),
          el('p.field-hint', { style: { margin: '4px 0 8px' } },
            '本轮发行价低于以下类别的原发行价，因此将下调其转股价并向现有股东签发补偿股份。'),
          overAuthorized(adjustments).length
            ? el('p.field-hint.warn', { style: { margin: '0 0 8px' } },
              `${overAuthorized(adjustments).join('、')} 调整后将超出法定授权股数。请在签署章程修正案后于“股份类别”中调高授权股数。`)
            : null,
          el('div.table-wrap', {
            tabindex: 0, role: 'region', 'aria-label': '反稀释补偿调整表', style: { margin: '0 0 16px' },
          },
            el('table.data', { style: { minWidth: '420px' } },
              el('thead', {}, el('tr', {},
                el('th', { scope: 'col' }, '股份类别'),
                el('th.num', { scope: 'col' }, '转股价变动'),
                el('th.num', { scope: 'col' }, '补偿发行股数'))),
              el('tbody', {}, adjustments.map((a) => el('tr', {},
                el('td', {}, a.name),
                el('td.num', {}, `${sharePrice(a.conversionPriceBefore)} → ${sharePrice(a.conversionPriceAfter)}`),
                el('td.num', {}, fmtShares(a.shares))))))))
        : null,

      el('div', {},
        state.classChoice === NEW_CLASS
          ? line('新类别条款',
            `${parseMultiple(state.liquidationMultiple) ?? 1}x ${state.participating ? '参与分配' : '非参与分配'}`)
          : null,
        ...(state.preferredTerms || []).map((t) => line('附生效日优先股条款',
          `${dateLong(t.date)} · ${t.cap ? `${t.cap.multiple}x 参与上限` : '无上限'} · ${t.dividends ? `${percentValue(t.dividends.rate)}% ${t.dividends.convention === 'compound' ? '复利' : '单利'}股息` : '无股息'}`)),
        Math.abs(rounding) >= 0.005
          ? el('p.field-hint', { style: { margin: '8px 0 0' } },
            `整股取整说明：各投资方出资合计 ${money(plan.reduce((a, p) => a + p.amount, 0))}，按本轮发行价折合股款 `
            + `${money(plan.reduce((a, p) => a + p.quantity * result.pps, 0))}，差额系整股取整所致。`)
          : null,
        line('交割后完全稀释总股本', fmtShares(postFD)),
        pool !== null
          ? line(`${topUpPlan()?.name || '激励计划'}预留池`,
            `${fmtShares(pool)}（+${fmtShares(pool - (planBalances(store.db).plans.find((r) => r.planId === state.topUpPlanId)?.reserve || 0))}）`)
          : line('激励计划总预留池', fmtShares(store.company.poolAuthorized)),
        pool !== null && plansOf(store.company).length > 1
          ? line('其他激励计划', '保持不变') : null,
        line('交割后未分配期权池', fmtShares(result.poolAfter))),

      el('p.field-hint.warn', { style: { margin: '14px 0' } },
        '确认后将写入正式记录：签发新持股凭证、标记可转证券已转股'
        + `${pool !== null ? '并调整计划预留池规模' : '（不调整预留池）'}。系统将在写入前自动创建恢复点，可随时在“设置”中整轮回滚。`),

      el('div.row', {},
        backBtn,
        el('div', { style: { flex: '2' } }, confirmBtn)),
    ]);
  }

  function render() {
    // Nothing rebuilds under a commit in flight - see the Back button above.
    if (state.busy) return;
    if (state.step === 'setup') renderSetup();
    else renderReview();
    modal.panel.scrollTop = 0;
    /* A step swap replaces everything in the panel, the control that asked for
       it included - so keyboard focus lands on the document body, and a screen
       reader is left with nothing to read on the step it just moved to. The
       dialog itself is where to put it back: the next step's own first control
       is "Back", which is not where anyone means to be after pressing forward.
       Harmless on the first render, which openModal's own focus follows. */
    modal.panel.focus({ preventScroll: true });
  }

  render();
}
