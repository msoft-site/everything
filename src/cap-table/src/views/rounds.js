import { el, append } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { viewHead, emptyState, field, flagInvalid } from '../ui/bits.js';
import { confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { openCloseRound } from '../ui/closeround.js';
import { store, isRefusal } from '../lib/store.js';
import { modelRound, fullyDiluted, poolForecast, poolTargetToCover, convertedAfter, adjustedAfter } from '../lib/captable.js';
import { capTableDigest } from '../lib/financing.js';
import { financingEditor, financingBreakdown } from '../ui/financingterms.js';
import {
  moneyWhole, moneyCompact, sharePrice, shares, pct, currencySymbol, monthLabel,
  amountValue, dateLong,
} from '../lib/format.js';
import { parseNum, stillTyping, todayISO, clamp, round2, takeHashParam } from '../lib/util.js';

/* Draft survives store-driven re-renders (module scope, not persisted). */
const EMPTY_DRAFT = { name: '', preMoney: '', investment: '', poolPct: '' };
let draft = { ...EMPTY_DRAFT };
/* Terms belong to the cap table they were typed against. Carried across a
   company switch, a wipe, or an import, they arrive already filled in over a
   pro-forma table computed from the new dataset's shares - and "Close this
   round" would write another company's negotiation onto it. */
let draftEpoch = null;

/** The saved scenario's terms, in the shape the form's fields hold. */
function draftFromScenario(scenario) {
  return {
    name: scenario.name,
    /* The dated assumptions, and the fingerprint of the cap table the scenario
       was saved against - so the view can say when the table has moved. */
    asOf: scenario.asOf,
    financing: scenario.financing,
    basisDigest: scenario.basisDigest,
    // Grouped, the way the placeholders under these fields are written and
    // the way every other figure in the app reads - `parseNum` takes it back.
    preMoney: amountValue(scenario.preMoney),
    investment: amountValue(scenario.investment),
    // round2, not x100: a pool saved as 0.07 reads back as
    // 7.000000000000001 straight out of the multiplication.
    poolPct: scenario.poolPct ? String(round2(scenario.poolPct * 100)) : '',
  };
}

export function roundsView() {
  if (draftEpoch !== store.dataEpoch) {
    draftEpoch = store.dataEpoch;
    draft = { ...EMPTY_DRAFT };
  }
  /* `#/rounds?scenario=:id` loads that saved round into the form - the hash
     global search jumps to, since a scenario means nothing outside the model
     it drives. */
  const requested = takeHashParam('scenario');
  if (requested) {
    const scenario = store.scenarios.find((s) => s.id === requested);
    if (scenario) draft = draftFromScenario(scenario);
  }
  /* `#/rounds?cover=pool` is the hiring plan's own link: fill the target as
     soon as there are terms to solve it against, and otherwise leave the hint
     under the field to say what is missing. */
  const coverRequested = takeHashParam('cover') === 'pool';

  const resultWrap = el('div');

  const nameInput = el('input.input', { type: 'text', value: draft.name, placeholder: 'A 轮', maxlength: 80, 'aria-label': '轮次名称' });
  const preInput = el('input.input', { type: 'text', inputmode: 'numeric', value: draft.preMoney, placeholder: '18,000,000', 'aria-label': '投前估值' });
  const investInput = el('input.input', { type: 'text', inputmode: 'numeric', value: draft.investment, placeholder: '5,000,000', 'aria-label': '本轮融资额' });
  const poolInput = el('input.input', { type: 'text', inputmode: 'decimal', value: draft.poolPct, placeholder: '10', 'aria-label': '投后期权池比例' });

  /* The ceiling the model puts on a pool target, as the field reads it. */
  const MAX_POOL_PCT = 90;

  /**
   * Figures the form can't take as typed: "18M", "5.000.000", a minus sign,
   * a pool past the model's ceiling. Each is flagged on its field and named,
   * and the flag clears the moment the figure reads. They used to fall
   * through as zero - the panel asked for a valuation that was already in
   * the box, and a 95% pool quietly modeled as 90%.
   */
  function termProblems() {
    const problems = [];
    const check = (input, label, { max = null } = {}) => {
      const raw = input.value.trim();
      const n = raw ? parseNum(raw) : 0;
      let message = null;
      if (n === null && !stillTyping(raw)) message = `${label}不是有效数字，请使用纯数字格式（如 ${input.placeholder}）`;
      else if (n < 0) message = `${label}不能为负数`;
      else if (max !== null && n > max) message = `${label}最高不能超过 ${max}%`;
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        problems.push({ input, message });
      } else {
        input.removeAttribute('aria-invalid');
      }
    };
    check(preInput, '投前估值');
    check(investInput, '本轮融资额');
    check(poolInput, '投后期权池比例', { max: MAX_POOL_PCT });
    return problems;
  }

  /* Turn the hiring plan into the pool target that covers it. The target is
     solved in the lib, since the top-up moves the count it is measured
     against; this only decides what to say about the answer. */
  function coverHiringPlan() {
    const db = store.db;
    const forecast = poolForecast(db, store.hiring, { from: todayISO() });
    if (!forecast.planned) {
      toast('请先在招聘计划中添加岗位', { icon: 'alert' });
      return;
    }
    // Not the pool's own problems: that field is about to be written over.
    const problem = termProblems().find((p) => p.input !== poolInput);
    if (problem) {
      toast(problem.message, { icon: 'alert' });
      problem.input.focus();
      return;
    }
    let coverInputs;
    try { coverInputs = currentInputs(); } catch (err) { toast(err.message, { icon: 'alert' }); return; }
    const { preMoney, investment } = coverInputs;
    if (preMoney <= 0 || investment <= 0) {
      toast('请先输入投前估值与本轮融资额', { icon: 'alert' });
      preInput.focus();
      return;
    }
    const found = poolTargetToCover(db, {
      preMoney, investment, planned: forecast.planned, asOf: coverInputs.asOf, financing: coverInputs.financing,
    });
    if (found.poolPct === null) {
      /* Two different problems, and one message used to blame the top-up
         for both. Terms the model refuses before any top-up are what the
         result panel is already explaining. */
      toast(found.priceable
        ? '本轮融资无法容纳如此大规模的期权池增发'
        : '当前条款尚无法定价，请先修正模型提示的问题',
      { icon: 'alert' });
      return;
    }
    // Already at the field's two decimals; round2 only takes the float
    // noise off the multiplication (0.1294 x 100 is 12.940000000000001).
    poolInput.value = String(round2(found.poolPct * 100));
    sync();
    poolInput.focus();
    toast(`已将期权池目标设为可覆盖计划授予的 ${shares(forecast.planned)} 股`);
  }

  /* The plan's shortfall, said where the guess used to be typed. */
  function poolHint() {
    const forecast = poolForecast(store.db, store.hiring, { from: todayISO() });
    if (!forecast.planned) {
      return el('p.field-hint', {},
        '交割后未分配期权池的目标比例（投前增发补足），留空则跳过。'
        + '在「股份类别」中维护招聘计划后，此处可自动按精确股数测算而非估算。');
    }
    return el('div', {},
      el('p.field-hint', {},
        '交割后未分配期权池的目标比例（投前增发补足），留空则跳过。'),
      el('p.field-hint', {},
        forecast.shortfall > 0
          ? `您的招聘计划需要 ${shares(forecast.planned)} 股，当前未分配余额为 ${shares(forecast.available)} 股：`
            + `缺口 ${shares(forecast.shortfall)} 股`
            + (forecast.dryMonth ? `，预计将于 ${monthLabel(forecast.dryMonth)} 耗尽。` : '。')
          : `您的招聘计划需要 ${shares(forecast.planned)} 股，当前未分配的 ${shares(forecast.available)} 股已足够覆盖。`),
      el('button.btn.btn-ghost', {
        type: 'button', style: { marginTop: '2px' },
        onclick: coverHiringPlan,
      }, '按招聘计划自动设定目标'));
  }

  const sync = () => {
    draft = {
      ...draft,
      name: nameInput.value,
      preMoney: preInput.value,
      investment: investInput.value,
      poolPct: poolInput.value,
    };
    try { Object.assign(draft, assumptions.read()); } catch { /* renderResult explains invalid inputs */ }
    renderResult();
  };
  for (const i of [nameInput, preInput, investInput, poolInput]) i.addEventListener('input', sync);

  /* Model date, financing ID, round size and the elections - see financingEditor.
     Rebuilt when a saved scenario is loaded, so the rights it elected are
     read off the table as it stands. */
  let assumptions = financingEditor(store.db, draft, () => sync());
  /* The ID the editor minted for a fresh draft is the draft's from this
     render on. Captured only in sync(), on an input event, it was minted
     again by every store-driven re-render before anything was typed - and an
     ID copied off the screen into a right's financings list (a store write,
     which re-renders this view) came back different. */
  if (!draft.financing) {
    try { Object.assign(draft, assumptions.read()); } catch { /* the editor's own refusal shows in the panel */ }
  }
  const assumptionsWrap = el('div', {}, assumptions.node);

  function currentInputs() {
    return {
      ...assumptions.read(),
      preMoney: parseNum(preInput.value) ?? 0,
      investment: parseNum(investInput.value) ?? 0,
      poolPct: clamp((parseNum(poolInput.value) ?? 0) / 100, 0, MAX_POOL_PCT / 100),
    };
  }

  function renderResult() {
    const db = store.db;
    resultWrap.replaceChildren();
    let inputs;
    try {
      inputs = currentInputs();
    } catch (err) {
      // The assumptions editor's own refusal: an election that is not a number, a blank financing ID.
      resultWrap.append(el('div.card', {}, el('p.warn', {}, err.message)));
      return;
    }
    /* A saved scenario remembers the table it was saved against. Once that
       table has moved the figures below are still live - they always read
       the table as it stands - but closing waits for the scenario to be
       saved again, so that what closes is a scenario someone looked at over
       this table. */
    const stale = !!draft.basisDigest && draft.basisDigest !== capTableDigest(store.db);
    /* Two states the store would refuse at the very end of the close sheet,
       said here instead, with the Close button disabled: a financing whose ID
       already stamps certificates on the table has closed (refreshing a saved
       scenario re-enabled Close and the sheet ran to its last press), and a
       model dated before a recorded split prices in the units of that day,
       which the split guard refuses (the review read half the shares at
       twice the price before the toast said so). */
    const closedOn = inputs.financing?.id
      ? db.securities.filter((s) => s.roundId === inputs.financing.id).map((s) => s.date).sort()[0] : null;
    const splitAfter = inputs.asOf ? (db.company.splits || []).find((sp) => sp.date > inputs.asOf) : null;
    /* A down round on the books after the model date: the class it protected
       reads the price that round lowered it to, on a table without the shares
       it minted (see adjustedAfter), so the protection below is measured from
       a price not yet in force. The store refuses the close; said here. */
    const adjustedLater = !splitAfter && inputs.asOf ? adjustedAfter(db, inputs.asOf) : null;
    let blocked = closedOn
      ? `融资编号 ${inputs.financing.id} 已于 ${dateLong(closedOn)} 交割，相关股份凭证已带有该编号。请使用新的融资编号模拟下一轮融资。`
      : splitAfter
        ? `模拟基准日早于 ${dateLong(splitAfter.date)} 的 ${splitAfter.num} 拆 ${splitAfter.den} 拆股，当前测算基于拆股前股数，无法以此日期交割。请将模拟日期调整至拆股当日或之后。`
        : adjustedLater
          ? `模拟基准日早于 ${dateLong(adjustedLater.date)} 的反稀释调整，导致 ${adjustedLater.cls?.name || '受保护股份类别'} 沿用了尚未生效的转股价格，无法以此日期交割。请将模拟日期调整至该轮融资当日或之后。`
          : stale ? '自保存此方案以来，股权架构表已发生变化' : null;
    if (closedOn || splitAfter || adjustedLater) {
      resultWrap.append(el('div.card', { style: { marginBottom: '16px' } }, el('p.warn', {}, blocked)));
    } else if (stale) {
      resultWrap.append(el('div.card', { style: { marginBottom: '16px' } },
        el('p.warn', { style: { marginBottom: '10px' } },
          '自保存此方案以来，股权架构表已发生变化。以下测算结果基于当前最新股本；交割前请先重新保存以刷新方案。'),
        el('button.btn', { type: 'button', onclick: saveScenario }, '刷新并保存方案')));
    }
    // Every render, so a flag lifts as soon as the figure reads again.
    const problems = termProblems();
    const { preMoney, investment, poolPct } = inputs;

    // Securities only - see the exit view: a pool alone is nothing to dilute.
    if (fullyDiluted(db.securities, 0) <= 0) {
      resultWrap.append(el('div.card', {}, emptyState({
        icon: 'trending-up',
        title: '暂无可模拟的股本',
        text: '请先签发股份。融资模拟可直观展示新融资对现有股权的稀释效果。',
      })));
      return;
    }
    if (problems.length) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('alert', 26) }),
        el('h2', {}, '请检查输入条款'),
        problems.map((p) => el('p', {}, `${p.message}。`))
      )));
      return;
    }
    if (preMoney <= 0 || investment <= 0) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('trending-up', 26) }),
        el('h2', {}, '模拟下一轮融资'),
        el('p', {}, '请输入投前估值与融资金额。未转股的 SAFE 与可转债将自动测算转股，期权池补足为可选项。')
      )));
      return;
    }

    const result = modelRound(db, inputs);
    /* The model reads the table as of its date (see modelRound), and a date
       before the first issuance reads an empty one: nothing to dilute, so the
       model has nothing to say. It used to say nothing at all - the panel
       went blank the moment the date moved back too far, and the terms typed
       beside it looked ignored. */
    if (!result) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('calendar', 26) }),
        el('h2', {}, '该日期尚无在册股本'),
        el('p', {}, `截至 ${dateLong(inputs.asOf)}，股权架构表中尚无股份、激励授予或期权池预留，因此无法测算稀释。请将模拟日期调整至首次签发日或之后。`)
      )));
      return;
    }
    /* Post-money SAFE caps that together promise ~100%+ of the company have
       no meaningful model - almost always a mistyped cap. Say so instead of
       rendering runaway numbers (and offering to close on them). */
    /* A right or election the dated terms cannot honour, said where the
       terms are typed; the breakdown beneath names the allocation at fault. */
    if (result.unsupported) {
      resultWrap.append(el('div.card', { style: { marginBottom: '16px' } }, el('div.empty', {},
        el('div.empty-icon', { html: icon('alert', 26) }),
        el('h2', {}, '请检查融资条款'),
        el('p', {}, result.unsupported))));
      const breakdown = financingBreakdown(result, db);
      if (breakdown) resultWrap.append(breakdown);
      return;
    }
    if (result.overclaim) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('alert', 26) }),
        el('h2', {}, '这些 SAFE 无法全部转股'),
        el('p', {}, `当前带投后估值上限的 SAFE 合计承诺了公司 ${pct(result.overclaim)} 的股权，已无任何合理轮次股价可满足转股条件。请在「证券管理」中核对各 SAFE 的估值上限与本金（通常是因为少输入了几个零）。`)
      )));
      return;
    }
    /* Same refusal for the discount leg: conversions that absorb (nearly)
       the whole pre-money leave no price that satisfies the model. */
    if (result.valueClaim) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('alert', 26) }),
        el('h2', {}, '可转债/SAFE 折算价值超出投前估值'),
        el('p', {}, `按折扣率折算后，未转股的 SAFE 与可转债至少占用了投前估值的 ${pct(result.valueClaim)}，已无法得出有效股价。请提高投前估值，或在「证券管理」中核对相关本金与折扣条款。`)
      )));
      return;
    }
    if (result.unpriceable) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('alert', 26) }),
        el('h2', {}, '当前条款无法计算出有效股价'),
        el('p', {}, '期权池补足、可转换工具转股及反稀释调整合计所需的新增股份超出了投前估值所能承载的范围。请提高投前估值、调低投后期权池目标，或检查优先股的反稀释条款。')
      )));
      return;
    }

    /* The price can be right and the cheque still buy nothing whole: on a
       one-share company a $250,000 investment at $875,000 a share rounds to
       no shares, and the summary offered a close the close sheet then
       refuses. Said here, where the terms are typed. */
    if (result.investorShares < 1) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('alert', 26) }),
        el('h2', {}, '该投资额不足以认购 1 整股'),
        el('p', {}, `按每股 ${sharePrice(result.pps)} 计算，${moneyWhole(investment)} 取整后为 0 股，无法签发股份。请调低投前估值、增加投资额，或先记录一次拆股。`)
      )));
      return;
    }

    /* A model dated before a round already on the books reads the instruments
       that round converted as live again (see convertedAfter), and lists them
       converting a second time. The store refuses that close, but only at the
       sheet's last press - after the review had shown the conversion. Said
       here, with Close disabled, like the split and closed-ID cases above. */
    const reopened = blocked ? null : convertedAfter(result, inputs.asOf, db);
    if (reopened) {
      blocked = `${reopened.label} 已于 ${dateLong(reopened.convertedAt)}（晚于当前模拟日期）完成转股，若在此日期交割将导致重复转股。请将模拟日期调整至该次转股当日或之后。`;
      resultWrap.append(el('div.card', { style: { marginBottom: '16px' } }, el('p.warn', {}, blocked)));
    }

    /* An optional second line under the label, for the one figure on the
       card that needs a word of explanation beside it. */
    const metric = (label, value, sub = null) => el('div.round-metric', {},
      el('div', {}, label, sub ? el('div.small.muted', {}, sub) : null),
      el('span.v', {}, value));

    // The helper, not the DOM method: a skipped card is null, and the DOM
    // method would render it as the literal text "null".
    append(resultWrap, [
      el('div.card', { style: { marginBottom: '16px' } },
        el('div.card-head', {},
          el('div', {}, el('h2.card-title', {}, '本轮融资摘要'),
            blocked ? el('p.card-sub', {}, closedOn ? '该轮次已交割' : splitAfter ? '模拟日期早于拆股日' : adjustedLater ? '模拟日期早于反稀释调整' : reopened ? '模拟日期早于已记录轮次' : '交割前请先刷新保存方案') : null),
          el('button.btn.btn-primary', {
            html: icon('check', 15, 2.2), disabled: !!blocked,
            title: blocked,
            onclick: () => openCloseRound({
              result,
              terms: { ...inputs, name: nameInput.value, investment: result.financing?.investment ?? investment },
              onClosed: () => { draft = { ...EMPTY_DRAFT }; },
            }),
          }, ' 完成本轮交割')),
        el('div', {},
          metric('每股价格', sharePrice(result.pps)),
          metric('投后估值', moneyWhole(result.postMoney)),
          metric('新投资人获配股数', shares(result.investorShares)),
          metric('新投资人持股比例', pct(result.investorPct)),
          result.conversionShares > 0 ? metric('SAFE / 可转债转股股数', shares(result.conversionShares)) : null,
          /* Its own line, never folded into the new money: these shares are
             minted for existing preferred holders, and they dilute everyone
             else - which is the thing a founder needs to see before signing. */
          result.antiDilutionShares > 0
            ? metric('反稀释调整增发股数', shares(result.antiDilutionShares))
            : null,
          result.poolAdd > 0 ? metric('期权池补足（投前增发）', shares(result.poolAdd)) : null,
          /* The pool after close, top-up or not. A target under what the pool
             already holds asks for nothing, and with the top-up line gone the
             card said nothing at all about the number that had just been
             typed - it read as though the field were being ignored. */
          result.poolAfter > 0
            ? metric('交割后未分配期权池',
              `${shares(result.poolAfter)}（${pct(result.poolAfter / result.postFD)}）`,
              poolPct > 0 && result.poolAdd === 0
                ? `当前已高于 ${round2(poolPct * 100)}% 目标，无需额外补足`
                : null)
            : null,
          metric('交割后完全稀释总股本', shares(result.postFD))
        )
      ),
      financingBreakdown(result, db),
      result.conversions.length ? conversionsCard(result) : null,
      result.antiDilution.length ? antiDilutionCard(result) : null,
      dilutionCard(result),
    ]);
  }

  function conversionsCard(result) {
    return el('div.card', { style: { marginBottom: '16px' } },
      el('h2.card-title', {}, '可转换工具转股明细'),
      el('p.card-sub', { style: { marginBottom: '10px' } },
        '每项工具均按估值上限折算价与折扣价中的较低者进行转股'),
      el('div.table-wrap', {
        tabindex: 0, role: 'region', 'aria-label': '可转换工具转股明细表', style: { border: 'none' },
      },
        el('table.data', { style: { minWidth: '460px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '工具'),
            el('th.num', { scope: 'col' }, '转股金额'),
            el('th.num', { scope: 'col' }, '转股价格'),
            el('th.num', { scope: 'col' }, '转股股数')
          )),
          el('tbody', {}, result.conversions.map((c) => el('tr', {},
            el('td', {},
              el('div', {}, `${c.label} · ${store.stakeholder(c.stakeholderId)?.name || '未知股东'}`),
              c.kind === 'safe'
                ? el('div.small.muted', {}, `${c.safeType === 'post' ? '投后' : '投前'} SAFE`)
                : null),
            el('td.num', {}, moneyWhole(c.value)),
            el('td.num', {}, sharePrice(c.price)),
            el('td.num', {}, shares(c.shares))
          )))
        ))
    );
  }

  /* What a down round does to protected classes: the conversion price falls,
     which mints shares for the holders who already own them. */
  function antiDilutionCard(result) {
    const TERM = { broad: '广义加权平均', ratchet: '完全棘轮' };
    return el('div.card', { style: { marginBottom: '16px' } },
      el('h2.card-title', {}, '反稀释调整'),
      el('p.card-sub', { style: { marginBottom: '10px' } },
        `本轮定价低于上述股份类别的原发行价，因此其转换价格下调并获配补偿股份。新增的 ${shares(result.antiDilutionShares)} 股将稀释所有未受保护的股东。`),
      el('div.table-wrap', {
        tabindex: 0, role: 'region', 'aria-label': '反稀释调整明细表', style: { border: 'none' },
      },
        el('table.data', { style: { minWidth: '520px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '股份类别'),
            el('th', { scope: 'col' }, '保护条款'),
            el('th.num', { scope: 'col' }, '转换价格'),
            el('th.num', { scope: 'col' }, '新增股数'))),
          el('tbody', {}, result.antiDilution.map((a) => el('tr', {},
            el('td', { style: { fontWeight: '570' } }, a.name),
            el('td.small.muted', {}, TERM[a.terms] || a.terms),
            el('td.num', {}, el('div', {},
              el('div', {}, `${sharePrice(a.conversionPriceBefore)} → ${sharePrice(a.conversionPriceAfter)}`),
              el('div.small.muted', {}, `原发行价 ${sharePrice(a.issuePrice)}`))),
            el('td.num', { style: { fontWeight: '620' } }, shares(a.shares))
          ))))));
  }

  /* Before → after ownership, one dumbbell row per holder. */
  function dilutionCard(result) {
    const maxPct = Math.max(...result.dilution.map((d) => Math.max(d.before, d.after)), 0.0001);
    const x = (v) => `${(v / maxPct) * 100}%`;
    return el('div.card', {},
      el('h2.card-title', { style: { marginBottom: '4px' } }, '股权稀释对比'),
      el('div.dilution-legend', {},
        el('span.key', {}, el('i', { style: { background: 'var(--series-mute)' } }), '融资前'),
        el('span.key', {}, el('i', { style: { background: 'var(--accent)' } }), '融资后')),
      /* A sized container, so the rows lay themselves out for the width they
         actually have - see .dilution-list in charts.css. */
      el('div.dilution-list', {}, result.dilution.map((d) => {
        const delta = d.after - d.before;
        /* Rounded to the two decimals shown before the sign and colour are
           chosen from it: a move of a few thousandths of a point read as
           "(-0.00)" in red, or "(+0.00)" in green. */
        const points = Math.round(delta * 10000) / 100;
        const left = Math.min(d.before, d.after);
        const width = Math.abs(d.after - d.before);
        return el('div.dilution-row', {},
          el('span.name', { title: d.name }, d.name),
          el('div.dilution-track', {
            role: 'img',
            'aria-label': `${d.name}：融资前 ${pct(d.before)}，融资后 ${pct(d.after)}`,
          },
            el('span.rail'),
            el('span.link', { style: { left: x(left), width: `calc(${x(width)})` } }),
            el('span.dot.before', { style: { left: x(d.before) } }),
            el('span.dot.after', { style: { left: x(d.after) } })),
          el('span.delta', {},
            `${pct(d.after)} `,
            el('span', { className: points > 0 ? 'pos' : points < 0 ? 'neg' : null },
              `(${points > 0 ? '+' : ''}${points.toFixed(2)})`))
        );
      }))
    );
  }

  async function saveScenario() {
    const problem = termProblems()[0];
    if (problem) {
      toast(problem.message, { icon: 'alert' });
      problem.input.focus();
      return;
    }
    let inputs;
    try { inputs = currentInputs(); } catch (err) { toast(err.message, { icon: 'alert' }); return; }
    const { preMoney, investment, poolPct } = inputs;
    if (preMoney <= 0 || investment <= 0) {
      // Flagged and focused like every other refusal here, not toasted alone.
      const input = preMoney <= 0 ? preInput : investInput;
      flagInvalid(input);
      input.focus();
      toast('请先输入投前估值与本轮融资额', { icon: 'alert' });
      return;
    }
    /* Saving under a name already on the strip revises that scenario rather
       than minting a second one. Loading a saved round, moving the pre-money,
       and pressing Save is the ordinary way this form is used - and every one
       of those presses used to leave another chip behind, identically named,
       until the strip was a row of "Series A" nobody could tell apart. Rename
       first to keep both. */
    const name = nameInput.value.trim() || '未命名轮次';
    const existing = store.scenarios.find((s) => s.name.toLowerCase() === name.toLowerCase());
    // Each save of a new name mints an id, so a second click before the first
    // write lands saves the same terms twice.
    /* Disabling a focused button drops focus to the document body, and the
       write then re-renders the view - so the shell's focus-key hand-off
       never sees this button. Remembered here and put back by hand. */
    const hadFocus = document.activeElement === saveBtn;
    saveBtn.disabled = true;
    /* Saved against the table as it stands, which is what a refresh is. Set
       before the write: the store's change event re-renders this view while
       the save is still in flight, and a draft still carrying the old
       fingerprint drew the stale notice again over a scenario just saved. */
    const previousDigest = draft.basisDigest;
    draft.basisDigest = capTableDigest(store.db);
    try {
      await store.saveScenario({ id: existing?.id, name, ...inputs });
      toast(existing ? '已更新融资方案' : '已保存融资方案');
    } catch (err) {
      draft.basisDigest = previousDigest;
      console.error(err);
      toast(isRefusal(err) ? err.message : '无法保存，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
    }
    saveBtn.disabled = false;
    if (hadFocus) document.querySelector('[data-focus-key="rounds:save"]')?.focus();
  }

  function scenarioChips() {
    if (!store.scenarios.length) return null;
    return el('div', { style: { marginBottom: '14px' } },
      el('p.small.muted', { style: { marginBottom: '8px' } }, '已保存的融资方案'),
      el('div.row', { style: { flexWrap: 'wrap' } },
        store.scenarios.map((s) => {
          /* A scenario whose financing has closed says so on its chip. Loaded,
             it can only show its terms - the view blocks a second close under
             that ID - and nothing on the strip told the two kinds apart. */
          const closedOn = s.financing?.id
            ? store.securities.filter((sec) => sec.roundId === s.financing.id).map((sec) => sec.date).sort()[0] : null;
          return el('span.scenario-chip', {},
          el('button.scenario-load', {
            type: 'button',
            title: closedOn ? `「${s.name}」已于 ${dateLong(closedOn)} 交割，点击载入查看条款` : `载入「${s.name}」到测算表单`,
            onclick: () => {
              const loaded = draftFromScenario(s);
              draft = loaded;
              assumptions = financingEditor(store.db, loaded, () => sync());
              assumptionsWrap.replaceChildren(assumptions.node);
              nameInput.value = loaded.name;
              preInput.value = loaded.preMoney;
              investInput.value = loaded.investment;
              poolInput.value = loaded.poolPct;
              sync();
            },
          },
            el('span', { html: icon(closedOn ? 'check' : 'trending-up', 13, 2), style: { display: 'inline-flex' } }),
            ` ${s.name} · 投前 ${moneyCompact(s.preMoney)}${closedOn ? ' · 已交割' : ''}`),
          el('button.scenario-x', {
            type: 'button',
            'aria-label': `删除融资方案 ${s.name}`,
            html: icon('x', 13, 2.2),
            onclick: async () => {
              const ok = await confirmDialog({ title: `删除「${s.name}」？`, message: '该已保存的融资方案将被移除。', confirmLabel: '删除' });
              if (!ok) return;
              try {
                const { undo } = await store.deleteScenario(s.id);
                /* Said, and undoable, as every other delete in the app is: the
                   chip vanished without a word, and a saved round is a few
                   figures someone typed that a Save cannot bring back. The
                   store's undo, not a fresh save: pressed after a company
                   switch, a save put the round into the other company. */
                toast('已删除融资方案', {
                  icon: 'trash',
                  action: {
                    label: '撤销',
                    onClick: () => undo().catch((err) => toast(
                      isRefusal(err) ? err.message : '无法撤销，请检查网络连接',
                      { icon: isRefusal(err) ? 'alert' : 'wifiOff' })),
                  },
                });
              } catch (err) {
                console.error(err);
                toast(isRefusal(err) ? err.message : '无法删除，请检查网络连接',
                  { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
              }
            },
          }));
        }))
    );
  }

  /* The save re-renders the whole view; the focus key is how the shell hands
     focus back to this button afterwards rather than to the document body. */
  const saveBtn = el('button.btn.btn-primary.btn-block', {
    onclick: saveScenario, style: { padding: '11px' }, dataset: { focusKey: 'rounds:save' },
  }, '保存方案');

  const form = el('div.card', {},
    el('h2.card-title', { style: { marginBottom: '12px' } }, '融资条款'),
    field('轮次名称', nameInput),
    field(`投前估值（${currencySymbol()}）`, preInput),
    field(`本轮融资额（${currencySymbol()}）`, investInput),
    field('投后期权池比例（%）', poolInput, poolHint()),
    assumptionsWrap,
    saveBtn
  );

  const root = el('div', {},
    viewHead('融资模拟', '签署条款清单前先看清股权稀释'),
    scenarioChips(),
    el('div.round-layout', {}, form, resultWrap)
  );
  renderResult();
  if (coverRequested) {
    /* A microtask later either way: the shell appends this view once it is
       returned, and focus() on a field that is not in the document yet is a
       no-op - so with terms already typed, the pool target was filled and the
       toast fired while focus stayed on the document body. */
    queueMicrotask(() => {
      const { preMoney, investment } = currentInputs();
      if (preMoney > 0 && investment > 0) coverHiringPlan();
      else {
        // Said, as the in-page button says it: landing here with nothing typed left focus on a field and no word why.
        toast('请先输入投前估值与本轮融资额，再按招聘计划设定目标', { icon: 'alert' });
        preInput.focus();
      }
    });
  }
  return root;
}
