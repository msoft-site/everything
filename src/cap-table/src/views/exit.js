import { el, append, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { viewHead, emptyState, field, segmented, flagInvalid } from '../ui/bits.js';
import { confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { store, isRefusal } from '../lib/store.js';
import { exitWaterfall, exitBreakevenPoints, fullyDiluted } from '../lib/captable.js';
import { capTableDigest, termDate } from '../lib/financing.js';
import {
  money, moneyWhole, moneyCompact, sharePrice, shares, sharesLabel, pct, currencySymbol, amountValue, percentValue,
} from '../lib/format.js';
import { parseNum, stillTyping, todayISO, takeHashParam } from '../lib/util.js';
import { ownershipChart } from '../charts/ownership.js';

/* Draft survives store-driven re-renders (module scope, not persisted). */
let draft = { name: '', exitValue: '' };
/* But not across a change of dataset: a sale price typed against one cap
   table would arrive over another one's waterfall, already distributed. Same
   reason the round model drops its terms. */
let draftEpoch = null;

/* Deal-structure assumptions, module scope like the draft. Unvested options
   participate by default - the historical behavior, and the right one when
   the deal rolls awards over. */
let changeOfControl = false;
let unvestedOptions = 'participate';

/**
 * Put a saved scenario back into the form - every input that decides its
 * waterfall, not only the two that show in its chip. The assumptions were
 * never saved and never restored, so a scenario modeled with unvested awards
 * cancelled came back with them participating and paid the whole option pool
 * out of a price that had been set on the understanding it would not.
 */
function loadScenario(scenario) {
  draft = { name: scenario.name, exitValue: amountValue(scenario.exitValue), asOf: scenario.asOf, basisDigest: scenario.basisDigest };
  unvestedOptions = scenario.unvestedOptions === 'cancel' ? 'cancel' : 'participate';
  changeOfControl = !!scenario.changeOfControl;
}

/**
 * Breakeven points depend on the cap table, not on the sale price being typed -
 * but finding them bisects the whole waterfall once per preferred class, which
 * is by far the most expensive thing on this view. So they are computed once
 * per cap table and reused while the exit value changes.
 *
 * The store replaces its collections rather than mutating them, so identity is
 * a sound cache key: a write of any kind produces new objects and a fresh
 * result.
 *
 * Every input the waterfall reads has to be in that key, the company record
 * included: a dated view unwinds the company's stock splits, which restate
 * every count and price the waterfall prices. The pool it holds no longer
 * enters - a SAFE's cap divides by the liquidity capitalization at an exit,
 * which leaves the unissued pool out - but the record did once, and keyed on
 * the collections alone this card quoted the breakevens of the table before
 * a change to it.
 *
 * And computed a point at a time, off the render path: every point is a
 * bisection of the whole waterfall, and a cap table with twenty SAFEs has
 * twenty of them, seconds of work that froze the view on the way in. The
 * view paints with the points found so far and a line saying more are
 * coming; the card fills in as they land, and stops asking for more the
 * moment nothing is showing them.
 */
let breakevenJob = null;
function breakevenJobFor(db, asOf) {
  const j = breakevenJob;
  if (j && j.company === db.company && j.classes === db.classes && j.securities === db.securities
    && j.asOf === asOf && j.changeOfControl === changeOfControl && j.unvestedOptions === unvestedOptions) {
    return j;
  }
  clearTimeout(j?.timer);
  breakevenJob = {
    company: db.company, classes: db.classes, securities: db.securities, asOf,
    changeOfControl, unvestedOptions,
    iterator: exitBreakevenPoints(db, { asOf, changeOfControl, unvestedOptions }),
    points: [], done: false, timer: null, watchers: new Set(),
  };
  return breakevenJob;
}
function stepBreakevens(job) {
  if (job.done || job.timer || !job.watchers.size) return;
  job.timer = setTimeout(() => {
    job.timer = null;
    /* The generator yields nothing between waterfall evaluations, so a
       point is taken in slices of about a frame: one bisection ran whole in
       a single tick, 400-650 ms at 5,000 securities, and the view stuttered
       for as long as the card took to fill. */
    const started = Date.now();
    let landed = false;
    while (!job.done && !landed && Date.now() - started < 12) {
      const { value, done } = job.iterator.next();
      if (done) job.done = true;
      else if (value) {
        job.points.push(value);
        job.points.sort((a, b) => a.exitValue - b.exitValue);
        landed = true;
      }
    }
    for (const watch of [...job.watchers]) watch();
    stepBreakevens(job);
  }, 0);
}

export function exitView() {
  if (draftEpoch !== store.dataEpoch) {
    draftEpoch = store.dataEpoch;
    draft = { name: '', exitValue: '' };
    // These terms belong to the same draft as its price. Carrying them
    // across companies applies the previous company's deal to a fresh one.
    changeOfControl = false;
    unvestedOptions = 'participate';
  }
  /* `#/exit?scenario=:id` loads that saved exit into the form - see the same
     hash on the round model. */
  const requested = takeHashParam('scenario');
  if (requested) {
    const scenario = store.exits.find((s) => s.id === requested);
    if (scenario) loadScenario(scenario);
  }

  const resultWrap = el('div');

  /* The day the sale closes: notes have accrued to it, dividends have
     accrued to it, and a certificate dated after it is not on the table. */
  const dateInput = el('input.input', { type: 'date', value: draft.asOf || todayISO(), 'aria-label': '退出模拟日期', onchange: () => sync() });
  const nameInput = el('input.input', {
    type: 'text', value: draft.name, placeholder: '例如：并购退出方案', maxlength: 80, 'aria-label': '方案名称',
  });
  const exitInput = el('input.input', {
    type: 'text', inputmode: 'numeric', value: draft.exitValue, placeholder: '60,000,000',
    'aria-label': '退出总价',
  });

  const sync = () => {
    draft = { ...draft, name: nameInput.value, exitValue: exitInput.value, asOf: dateInput.value };
    renderResult();
  };
  for (const i of [nameInput, exitInput]) i.addEventListener('input', sync);

  const exitValue = () => Math.max(0, parseNum(exitInput.value) ?? 0);

  function priceProblem() {
    const raw = exitInput.value.trim();
    const n = raw ? parseNum(raw) : 0;
    let message = null;
    if (n === null && !stillTyping(raw)) {
      message = `退出总价必须为数字，例如 ${exitInput.placeholder}`;
    } else if (n < 0) {
      message = '退出总价不能为负数';
    }
    if (message) exitInput.setAttribute('aria-invalid', 'true');
    else exitInput.removeAttribute('aria-invalid');
    return message;
  }

  function setExit(value) {
    exitInput.value = amountValue(Math.ceil(value));
    const key = resultWrap.contains(document.activeElement)
      ? document.activeElement.dataset?.focusKey : null;
    sync();
    if (key) resultWrap.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
  }

  function renderResult() {
    const db = store.db;
    resultWrap.replaceChildren();
    try {
      termDate(dateInput.value, '模拟日期');
    } catch (err) {
      resultWrap.append(el('div.card', {}, el('p.warn', {}, err.message)));
      return;
    }
    if (draft.basisDigest && draft.basisDigest !== capTableDigest(store.db)) {
      resultWrap.append(el('div.card', { style: { marginBottom: '16px' } },
        el('p.warn', { style: { marginBottom: '10px' } },
          '自保存该方案以来股权架构表已发生变更，以下结果已按当前最新股权表实时重算。'),
        el('button.btn', { type: 'button', onclick: saveScenario }, '刷新并保存方案')));
    }
    const problem = priceProblem();

    if (fullyDiluted(db.securities, 0) <= 0) {
      resultWrap.append(el('div.card', {}, emptyState({
        icon: 'scale',
        title: '暂无可分配股权',
        text: '请先签发股份。退出瀑布模型将按各股东所持权益分配退出总价。',
      })));
      return;
    }
    if (problem) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('alert', 26) }),
        el('h2', {}, '请检查退出总价'),
        el('p', {}, `${problem}。`)
      )));
      return;
    }

    const value = exitValue();
    if (value <= 0) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('scale', 26) }),
        el('h2', {}, '按指定退出总价测算各方分配'),
        el('p', {}, '请输入拟定出售总价。系统将先清偿可转债与各顺位清算优先权，再按比例分配剩余款项，并为每类优先股及 SAFE 自动择优。')
      )));
      return;
    }

    const result = exitWaterfall(db, {
      exitValue: value, asOf: dateInput.value, changeOfControl, unvestedOptions,
    });
    if (result.unsupported) {
      resultWrap.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('alert', 26) }),
        el('h2', {}, '请核对退出条款'),
        el('p', {}, result.unsupported))));
      return;
    }
    const metric = (label, v) => el('div.round-metric', {}, el('span', {}, label), el('span.v', {}, v));

    append(resultWrap, [
      el('div.card', { style: { marginBottom: '16px' } },
        el('h2.card-title', { style: { marginBottom: '6px' } }, '清算瀑布汇总'),
        el('div', {},
          metric('退出总价', moneyWhole(result.exitValue)),
          result.debtRepaid > 0
            ? metric('可转债债务清偿', moneyWhole(result.debtRepaid)) : null,
          metric('清算优先权兑付总额', moneyWhole(result.preferencePaid)),
          result.cashedOut > 0
            ? metric('SAFE 选择现金赎回总额', moneyWhole(result.cashedOut)) : null,
          metric('剩余可分配金额', moneyWhole(result.residual)),
          metric('参与分配每股价格', sharePrice(result.pricePerShare)))),
      result.classes.length ? classesCard(result) : null,
      ...result.classes.filter((c) => c.dividendBreakdown?.some((d) => d.balance || d.paid || d.declared)).map(dividendsCard),
      result.unallocated > 0.005
        ? el('div.card', { style: { marginBottom: '16px' } }, el('p.warn', {},
          `当前条款下有 ${moneyWhole(result.unallocated)} 尚无合格受偿方：所有参与分配股东均已触发上限，且无其他主体参与剩余分配。`))
        : null,
      result.convertibles.length ? convertiblesCard(result) : null,
      result.awards.length ? awardsCard(result) : null,
      proceedsCard(result),
      db.classes.some((c) => c.preferredTerms?.length) || db.securities.some((s) => s.dividendEvents?.length)
        ? null : breakevensCard(db),
    ]);
  }

  function classesCard(result) {
    const classes = result.classes.filter((c) => c.shares > 0);
    if (!classes.length) return null;
    const took = (c) => c.proceeds ?? (c.converted
      ? c.asConverted
      : c.paid + (c.participating ? c.asConverted : 0));
    return el('div.card', { style: { marginBottom: '16px' } },
      el('h2.card-title', {}, '优先股受偿明细'),
      el('p.card-sub', { style: { marginBottom: '10px' } },
        '每类优先股自动选择收益更高的路径：行使清算优先权，或转为普通股参与分配'),
      el('div.table-wrap', {
        tabindex: 0, role: 'region', 'aria-label': '优先股受偿明细表', style: { border: 'none' },
      },
        el('table.data', { style: { minWidth: '560px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '股份类别'),
            el('th', { scope: 'col' }, '条款'),
            el('th.num', { scope: 'col' }, '清算优先额'),
            el('th.num', { scope: 'col' }, '转普通股所得'),
            el('th.num', { scope: 'col' }, '实际获配'),
            el('th', { scope: 'col' }, '择优结果'))),
          el('tbody', {}, classes.map((c) => el('tr', {},
            el('td', { style: { fontWeight: '570' } }, c.name),
            el('td.small.muted', {},
              `${c.multiple}x${c.participating ? ' 参与分配' : ''} · 顺位 ${c.seniority}${c.capBound ? ' · 触发上限' : ''}${c.dividendClaim ? ` · 应计股息 ${moneyWhole(c.dividendClaim)}` : ''}`),
            el('td.num', {}, el('div', {},
              el('div', {}, moneyWhole(c.preference)),
              !c.converted && c.preference - c.paid > 0.5
                ? el('div.small.warn', {}, `缺口 ${moneyWhole(c.preference - c.paid)}`)
                : null)),
            el('td.num', {}, moneyWhole(c.asConverted)),
            el('td.num', { style: { fontWeight: '620' } }, moneyWhole(took(c))),
            el('td', {}, el('span.badge', {},
              c.converted ? '转为普通股'
                : c.participating ? '优先权 + 参与分配'
                  : '行使清算优先权'))
          ))))));
  }

  function awardsCard(result) {
    const AWARD_LABEL = { option: '期权', rsu: 'RSU', warrant: '认股权证' };
    return el('div.card', { style: { marginBottom: '16px' } },
      el('h2.card-title', {}, '期权、RSU 与认股权证收益'),
      el('p.card-sub', { style: { marginBottom: '10px' } },
        '期权与认股权证需扣除行权成本后计入净收益；RSU 按退出每股价格零成本结算'),
      el('div.table-wrap', {
        tabindex: 0, role: 'region', 'aria-label': '期权、RSU 与认股权证明细表', style: { border: 'none' },
      },
        el('table.data', { style: { minWidth: '560px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '证券'),
            el('th', { scope: 'col' }, '持有人'),
            el('th.num', { scope: 'col' }, '股数'),
            el('th.num', { scope: 'col' }, '行权价'),
            el('th.num', { scope: 'col' }, '行权成本'),
            el('th.num', { scope: 'col' }, '净收益'))),
          el('tbody', {}, result.awards.map((a) => el('tr', {},
            el('td', {},
              el('div', { style: { fontWeight: '570' } }, a.label),
              el('span.kind-pill', {}, AWARD_LABEL[a.kind] || a.kind)),
            el('td', {}, a.name),
            el('td.num', {}, shares(a.shares)),
            el('td.num', {}, a.kind === 'rsu' ? el('span.small.muted', {}, '无') : sharePrice(a.strike)),
            el('td.num', {}, a.cost > 0 ? moneyWhole(a.cost) : '-'),
            el('td.num', { style: { fontWeight: '620' } }, a.inMoney
              ? moneyWhole(a.proceeds)
              : el('span.small.muted', {}, '价外（无收益）'))
          ))))));
  }

  function proceedsCard(result) {
    if (!result.rows.length) {
      return el('div.card', { style: { marginBottom: '16px' } },
        el('h2.card-title', {}, '股东分配结果'),
        el('p.card-sub', {}, '该退出总价下普通及优先股权持有人暂无可分配款项。'));
    }
    return el('div.card', { style: { marginBottom: '16px' } },
      el('h2.card-title', {}, '按股东分配明细'),
      el('p.card-sub', { style: { marginBottom: '12px' } },
        `合计向 ${result.rows.length} 位持股人分配 ${moneyWhole(result.distributed)} · “优先清偿”含可转债偿还、清算优先权及 SAFE 现金赎回`),
      ownershipChart(
        result.rows.map((r) => ({ name: r.name, shares: r.proceeds, pct: r.pct })),
        { formatValue: moneyCompact, label: '退出分配占比' }),
      el('div.table-wrap', {
        tabindex: 0, role: 'region', 'aria-label': '按股东分配明细表',
        style: { border: 'none', marginTop: '14px' },
      },
        el('table.data', { style: { minWidth: '520px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '股东/持股人'),
            el('th.num', { scope: 'col' }, '股数'),
            el('th.num', { scope: 'col' }, '优先清偿'),
            el('th.num', { scope: 'col' }, '剩余参与分配'),
            el('th.num', { scope: 'col' }, '合计获配'),
            el('th.num', { scope: 'col' }, '分配占比'))),
          el('tbody', {}, result.rows.map((r) => el('tr', {},
            el('td', {}, r.name),
            el('td.num', {}, shares(r.shares)),
            el('td.num', {}, r.preference > 0 ? moneyWhole(r.preference) : '-'),
            el('td.num', {}, r.participation > 0 ? moneyWhole(r.participation) : '-'),
            el('td.num', { style: { fontWeight: '620' } }, moneyWhole(r.proceeds)),
            el('td.num', {}, pct(r.pct))
          ))))));
  }

  function convertiblesCard(result) {
    const OUTCOME = {
      repaid: '按债务清偿',
      cash: '现金赎回本金',
      converted: '转为股份参与分配',
    };
    return el('div.card', { style: { marginBottom: '16px' } },
      el('h2.card-title', {}, 'SAFE 与可转债处置'),
      el('p.card-sub', { style: { marginBottom: '10px' } },
        '可转债优先按债务还本付息；每笔 SAFE 自动比较现金赎回与按退出价转股，取较高者'),
      el('div.table-wrap', {
        tabindex: 0, role: 'region', 'aria-label': 'SAFE 与可转债处置表', style: { border: 'none' },
      },
        el('table.data', { style: { minWidth: '560px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '证券'),
            el('th', { scope: 'col' }, '持有人'),
            el('th.num', { scope: 'col' }, '现金赎回/偿债额'),
            el('th.num', { scope: 'col' }, '转股所得'),
            el('th.num', { scope: 'col' }, '实际获配'),
            el('th', { scope: 'col' }, '择优结果'))),
          el('tbody', {}, result.convertibles.map((c) => el('tr', {},
            el('td', {},
              el('div', { style: { fontWeight: '570' } }, c.label),
              el('span.kind-pill', {}, c.kind === 'safe' ? 'SAFE' : '可转债')),
            el('td', {}, c.name),
            el('td.num', {}, el('div', {},
              el('div', {}, moneyWhole(c.value)),
              c.elected !== 'converted' && c.value - c.proceeds > 0.5
                ? el('div.small.warn', {}, `缺口 ${moneyWhole(c.value - c.proceeds)}`)
                : null)),
            el('td.num', {}, c.kind === 'note'
              ? el('span.small.muted', {}, '债权（不转股）')
              : el('div', {},
                el('div', {}, moneyWhole(c.asConverted)),
                c.shares > 0
                  ? el('div.small.muted', {}, `${sharesLabel(c.shares)} · ${sharePrice(c.conversionPrice)}/股`)
                  : null)),
            el('td.num', { style: { fontWeight: '620' } }, moneyWhole(c.proceeds)),
            el('td', {}, el('span.badge', {}, OUTCOME[c.elected]))
          ))))));
  }

  function dividendsCard(c) {
    return el('details.card', { style: { marginBottom: '16px' } },
      el('summary', {}, `${c.name}：股息计提明细`),
      ...c.dividendBreakdown.map((d) => el('div', { style: { margin: '10px 0' } },
        el('p', {}, `${d.label || d.securityId}：计息本金 ${moneyWhole(d.principal)}。`
          + `累计应计 ${money(d.accrued)}，已宣派 ${money(d.declared)}，已支付 ${money(d.paid)}；本次退出尚欠 ${money(d.balance)}。`),
        ...d.breakdown.map((b) => el('p.small.muted', {},
          `${b.from} 至 ${b.to}：年率 ${percentValue(b.rate)}%（${b.convention === 'compound' ? '复利' : '单利'}），计息 ${money(b.amount)}`)))));
  }

  function breakevensCard(db) {
    const job = breakevenJobFor(db, dateInput.value);
    if (job.done && !job.points.length) return null;
    const rows = el('div');
    const status = el('p.small.muted', { role: 'status', style: { marginTop: '8px' } });
    const card = el('div.card', {}, rows, status);
    let progressShown = false;
    const paint = () => {
      const key = rows.contains(document.activeElement) ? document.activeElement.dataset?.focusKey : null;
      append(clear(rows), breakevenRows(job));
      if (key) rows.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
      const n = job.points.length;
      if (!job.done) {
        progressShown = true;
        status.textContent = n ? '正在计算其余关键转折点…' : '正在计算关键转折点…';
      } else {
        status.className = 'visually-hidden';
        status.textContent = progressShown ? `共发现 ${n} 个关键转折点` : '';
      }
      if (job.done && !n) card.remove();
    };
    const watch = () => {
      if (!card.isConnected) { job.watchers.delete(watch); return; }
      paint();
      if (job.done) job.watchers.delete(watch);
    };
    paint();
    if (!job.done) {
      job.watchers.add(watch);
      stepBreakevens(job);
    }
    return card;
  }

  function breakevenRows(job) {
    const { points } = job;
    return [
      el('h2.card-title', {}, '关键转折估值点'),
      el('p.card-sub', { style: { marginBottom: '4px' } },
        '触发清算瀑布结构变化的临界出售总价（点击可一键代入测算）'),
      points.map((p) => el('button.check-item', {
        type: 'button',
        title: `以 ${moneyWhole(Math.ceil(p.exitValue))} 模拟退出`,
        dataset: { focusKey: `breakeven:${p.type}:${p.classId || p.securityId || ''}` },
        onclick: () => setExit(p.exitValue),
      },
        el('span.grow', {},
          el('div', {}, p.name),
          el('div.small.muted', {}, p.detail)),
        el('span.small', { style: { fontWeight: '620', whiteSpace: 'nowrap' } }, moneyWhole(Math.ceil(p.exitValue))))),
    ];
  }

  async function saveScenario() {
    const problem = priceProblem();
    if (problem) {
      toast(problem, { icon: 'alert' });
      exitInput.focus();
      return;
    }
    const value = exitValue();
    if (value <= 0) {
      flagInvalid(exitInput);
      toast('请先输入退出总价', { icon: 'alert' });
      exitInput.focus();
      return;
    }
    const name = nameInput.value.trim() || '未命名退出方案';
    const existing = store.exits.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const hadFocus = document.activeElement === saveBtn;
    saveBtn.disabled = true;
    const previousDigest = draft.basisDigest;
    draft.basisDigest = capTableDigest(store.db);
    try {
      await store.saveExitScenario({
        id: existing?.id, name, exitValue: value, unvestedOptions, changeOfControl, asOf: dateInput.value,
      });
      toast(existing ? '退出方案已更新' : '退出方案已保存');
    } catch (err) {
      draft.basisDigest = previousDigest;
      console.error(err);
      toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
    }
    saveBtn.disabled = false;
    if (hadFocus) document.querySelector('[data-focus-key="exit:save"]')?.focus();
  }

  function scenarioChips() {
    if (!store.exits.length) return null;
    return el('div', { style: { marginBottom: '14px' } },
      el('p.small.muted', { style: { marginBottom: '8px' } }, '已保存的退出方案'),
      el('div.row', { style: { flexWrap: 'wrap' } },
        store.exits.map((s) => el('span.scenario-chip', {},
          el('button.scenario-load', {
            type: 'button',
            title: `载入方案“${s.name}”`,
            onclick: () => {
              loadScenario(s);
              nameInput.value = draft.name;
              exitInput.value = draft.exitValue;
              dateInput.value = draft.asOf || todayISO();
              cocCheck.checked = changeOfControl;
              unvestedSeg.select(unvestedOptions);
              syncCocNote();
              sync();
            },
          },
            el('span', { html: icon('scale', 13, 2), style: { display: 'inline-flex' } }),
            ` ${s.name} · ${moneyCompact(s.exitValue)}`),
          el('button.scenario-x', {
            type: 'button',
            'aria-label': `删除方案 ${s.name}`,
            html: icon('x', 13, 2.2),
            onclick: async () => {
              const ok = await confirmDialog({ title: `删除“${s.name}”？`, message: '该已保存的退出方案将被移除。', confirmLabel: '删除' });
              if (!ok) return;
              try {
                const { undo } = await store.deleteExitScenario(s.id);
                toast('退出方案已删除', {
                  icon: 'trash',
                  action: {
                    label: '撤销',
                    onClick: () => undo().catch((err) => toast(
                      isRefusal(err) ? err.message : '撤销失败，请检查网络连接',
                      { icon: isRefusal(err) ? 'alert' : 'wifiOff' })),
                  },
                });
              } catch (err) {
                console.error(err);
                toast(isRefusal(err) ? err.message : '删除失败，请检查网络连接',
                  { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
              }
            },
          }))))
    );
  }

  const cocCheck = el('input', {
    type: 'checkbox', checked: changeOfControl,
    onchange: (e) => { changeOfControl = e.target.checked; renderResult(); },
  });
  const cocNote = el('p.field-hint', { style: { marginBottom: '14px' } });
  const syncCocNote = () => {
    cocNote.textContent = unvestedOptions === 'participate'
      ? '应用各证券已记录的加速归属条款。上方设为“全部参与分配”时结果不变；切换为“交割时作废”即可观察加速归属的影响。'
      : '应用各证券已记录的加速归属条款（双触发默认假设持有人在交割时遭解聘）；加速归属的份额即使在作废模式下仍可参与分配。';
  };

  const unvestedSeg = segmented([
    { value: 'participate', label: '全部参与分配' },
    { value: 'cancel', label: '交割时作废' },
  ], {
    label: '未归属激励在交割时的处理', value: unvestedOptions, wide: true,
    onSelect: (value) => {
      unvestedOptions = value;
      syncCocNote();
      renderResult();
    },
  });
  syncCocNote();

  const saveBtn = el('button.btn.btn-primary.btn-block', {
    onclick: saveScenario, style: { padding: '11px' }, dataset: { focusKey: 'exit:save' },
  }, '保存方案');

  const form = el('div.card', {},
    el('h2.card-title', { style: { marginBottom: '12px' } }, '退出假设'),
    field('方案名称', nameInput),
    field('模拟基准日期', dateInput),
    field(`退出总价（${currencySymbol()}）`, exitInput,
      '交易总对价（未扣除托管留存金、中介费用及税费）。'),
    field('未归属激励处理方式', unvestedSeg,
      '未归属的期权与 RSU 是按置换/兑现口径参与分配，还是于交割时作废且不获分配。'),
    el('label.check-row', { style: { margin: '2px 0 4px' } }, cocCheck,
      el('span', {}, '假设触发控制权变更（加速归属）')),
    cocNote,
    saveBtn
  );

  const root = el('div', {},
    viewHead('退出模拟', '测算并购或清算退出时各股份类别与股东的实际分配'),
    scenarioChips(),
    el('div.round-layout', {}, form, resultWrap)
  );
  renderResult();
  return root;
}
