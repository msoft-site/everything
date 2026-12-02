import { el, clear, append, keepingFocus } from '../ui/dom.js';
import { store } from '../lib/store.js';
import {
  forecastByMonth, weightedPipeline, pipelineValue, stageSummary,
  winRate, avgSalesCycle, isTerminalStage, stageVelocity, isOpen,
  closeReasonBreakdown, winRateBy, avgClosedValue, goalProgress, pipelineCoverage,
} from '../lib/forecast.js';
import { formatMonth, formatMoney, compactMoney } from '../lib/util.js';
import { isRecurring } from '../lib/recurring.js';
import { monthlyFlows, winRateTrend, salesCycleTrend } from '../lib/trends.js';
import { funnelReport, FUNNEL_WINDOWS, matchesFunnelWindow } from '../lib/funnel.js';
import { pageHead, emptyState, statTile, section, stageBadge } from '../ui/bits.js';
import { forecastChart } from '../charts/forecast-chart.js';
import { flowsChart, miniTrend } from '../charts/trends-chart.js';
import { funnelChart } from '../charts/funnel-chart.js';
import { openDealForm } from '../ui/forms.js';

const HORIZON = 6;

/** One side of the why-deals-close comparison: reasons ranked by count. */
function reasonColumn(title, tone, breakdown, max, currency) {
  const total = breakdown.rows.reduce((n, r) => n + r.count, 0);
  return el('div.wl-col', {},
    el('h3.wl-col-title', {},
      el('span.stage-badge', { dataset: { stage: tone } },
        el('span.stage-dot', { 'aria-hidden': 'true' }), title),
      el('span.wl-col-count', {}, `${total} 笔已记录原因`)
    ),
    breakdown.rows.length
      ? el('div.stage-bars', {}, breakdown.rows.map((r) => el('div.wl-bar-row', {},
          el('span.wl-bar-label', {}, r.reason),
          el('div.stage-bar-track', {},
            el('div.stage-bar-fill', {
              className: `stage-bar-fill ${tone}`,
              style: { width: `${Math.max(4, (r.count / max) * 100)}%` },
            })),
          el('span.stage-bar-value', {}, String(r.count),
            el('span.stage-bar-sub', {}, ` · ${compactMoney(r.value, currency)}`))
        )))
      : el('p.card-empty.flush', {}, breakdown.unrecorded
          ? '暂无原因记录。'
          : `暂无${title}记录。`)
  );
}

/** Win rate for one grouping (lead source, industry…), most-closed first. */
function rateTable(label, rows, currency) {
  return el('div.wl-table', {},
    el('h3.wl-col-title', {}, label),
    el('div.table-wrap.flush', {},
      el('table.data-table', {},
        el('thead', {}, el('tr', {},
          el('th', { scope: 'col' }, label),
          el('th.num', { scope: 'col' }, '赢单'),
          el('th.num', { scope: 'col' }, '输单'),
          el('th.num', { scope: 'col' }, '赢单率'),
          el('th.num', { scope: 'col' }, '赢单金额')
        )),
        el('tbody', {}, rows.map((r) => el('tr', {},
          el('th', { scope: 'row' }, r.key),
          el('td.num', {}, String(r.won)),
          el('td.num', {}, String(r.lost)),
          el('td.num', {}, `${Math.round(r.rate * 100)}%`),
          el('td.num', {}, r.wonValue ? formatMoney(r.wonValue, currency) : '–')
        )))
      )
    )
  );
}

export function forecastView() {
  const root = el('div.view');
  const body = el('div');
  /* The conversion cohort: which deals the funnel below is about. Kept on
     the view so switching it doesn't reset the page. */
  let cohort = 'all';

  function render() {
    clear(body);
    const { currency, stageProbabilities: overrides } = store.settings;
    const stageList = store.stages();
    const open = store.deals.filter((d) => !isTerminalStage(d.stage));

    if (!store.deals.length) {
      body.append(emptyState({
        icon: 'chart',
        title: '暂无业绩预测数据',
        message: '为商机填写金额和预计成交日期后，这里将自动生成按月度统计的业绩与回款预测。',
        action: el('button.btn.btn-primary', { onclick: () => openDealForm() }, '添加商机'),
      }));
      return;
    }

    const rows = forecastByMonth(store.deals, { months: HORIZON, overrides, stages: stageList });
    const weighted = weightedPipeline(store.deals, overrides, stageList);
    const goal = goalProgress(store.deals, store.settings.revenueGoal);
    const coverage = pipelineCoverage(weighted, goal.remaining);
    const rate = winRate(store.deals);
    const cycle = avgSalesCycle(store.deals);

    /* Per-stage contribution: how the weighted number is built. */
    const stages = stageSummary(open, overrides, stageList).filter((s) =>
      !isTerminalStage(s.stage) && s.count > 0);
    const maxStage = Math.max(...stages.map((s) => s.weighted), 1);

    const velocity = stageVelocity(store.deals, stageList);
    const maxVelocity = Math.max(...velocity.map((v) => v.days || 0), 1);

    /* Trajectory: everything derived at render time from createdAt,
       closedAt, and values - no snapshots, no new stored data. */
    const flows = monthlyFlows(store.deals);
    const anyFlow = flows.some((r) => r.added.count || r.won.count || r.lost.count);
    const rateTrend = winRateTrend(flows);
    const cycleTrend = salesCycleTrend(store.deals);

    /* Win/loss analysis over everything that has closed. */
    const closed = store.deals.filter((d) => !isOpen(d));
    const wonReasons = closeReasonBreakdown(closed, 'won');
    const lostReasons = closeReasonBreakdown(closed, 'lost');
    const maxReason = Math.max(
      ...wonReasons.rows.map((r) => r.count), ...lostReasons.rows.map((r) => r.count), 1);
    const averages = avgClosedValue(closed);
    const bySource = winRateBy(closed, (d) => store.contactById(d.contactId)?.source);
    const byIndustry = winRateBy(closed, (d) => store.companyById(d.companyId)?.industry);

    append(body, [
      el('div.stat-grid', { className: `stat-grid${coverage === null ? '' : ' wide'}` },
        statTile({
          label: '加权管道总额',
          value: compactMoney(weighted, currency),
          sub: '金额 × 阶段概率',
        }),
        coverage !== null && statTile({
          label: '目标覆盖倍数',
          value: `${coverage}×`,
          sub: `加权总额 / 本月剩余目标 ${compactMoney(goal.remaining, currency)}`,
        }),
        statTile({
          label: '乐观预测总额',
          value: compactMoney(pipelineValue(store.deals), currency),
          sub: `${open.length} 个进行中商机`,
        }),
        statTile({
          label: '赢单率',
          value: rate.rate === null ? '暂无' : `${Math.round(rate.rate * 100)}%`,
          sub: rate.rate === null ? '暂无已结单商机' : `赢单 ${rate.won} · 输单 ${rate.lost}`,
        }),
        statTile({
          label: '平均成交周期',
          value: cycle === null ? '暂无' : `${cycle} 天`,
          sub: cycle === null ? '结单后将自动统计' : '从创建到赢单的平均天数',
        })
      ),

      section(`未来 ${HORIZON} 个月预测`, null,
        el('div.settings-body', {},
          forecastChart(rows, currency, { goal: goal.goal }),
          // Say it where the shape of the chart depends on it: a
          // subscription is not a spike in its close month.
          store.deals.some(isRecurring) && el('p.settings-note.mt-sm', {},
            '周期性订阅商机已按合同期分摊至各计费月份，而非全部计入预计成交当月。')
        )
      ),

      section('月度预测明细', null,
        el('div.table-wrap', {},
          el('table.data-table', {},
            el('thead', {}, el('tr', {},
              el('th', { scope: 'col' }, '月份'),
              el('th.num', { scope: 'col' }, '商机数'),
              el('th.num', { scope: 'col' }, '乐观预测'),
              el('th.num', { scope: 'col' }, '加权预测'),
              el('th.num', { scope: 'col' }, '已赢单')
            )),
            el('tbody', {}, rows.map((r) => el('tr', {},
              el('th', { scope: 'row' }, formatMonth(r.key)),
              el('td.num', {}, String(r.count)),
              el('td.num', {}, formatMoney(r.best, currency)),
              el('td.num', {}, formatMoney(r.weighted, currency)),
              el('td.num', {}, r.won ? formatMoney(r.won, currency) : '–')
            )))
          )
        )
      ),

      /* The trajectory: is the top of the funnel keeping up with the
         bottom? Visible months before it hits revenue. */
      anyFlow && section('商机趋势 · 近 12 个月', null,
        el('div.settings-body', {},
          flowsChart(flows, currency),
          el('div.trend-minis', {},
            el('div', {},
              el('h3.wl-col-title', {}, '各结单月份赢单率'),
              miniTrend(rateTrend.map((r) => ({
                key: r.key,
                value: r.rate === null ? null : Math.round(r.rate * 100),
              })), {
                format: (v) => `${v}%`,
                series: '赢单率',
                ariaLabel: '各结单月份赢单率',
              })
            ),
            el('div', {},
              el('h3.wl-col-title', {}, '各结单月份成交周期'),
              miniTrend(cycleTrend.map((r) => ({ key: r.key, value: r.days })), {
                format: (v) => `${v}天`,
                series: '创建 → 赢单平均天数',
                ariaLabel: '各结单月份平均成交周期',
              })
            )
          ),
          el('p.settings-note.mt-sm', {},
            '“新增”按商机创建月份统计；“赢单”、“输单”、“赢单率”与“成交周期”按实际结单月份统计。')
        )
      ),

      /* Where deals leak. Win rate says how often you close; this says
         which step loses them, which is the number that changes how you
         sell. Everything here is derived from stageHistory at render
         time. */
      (() => {
        const cohortDeals = store.deals.filter((d) => matchesFunnelWindow(d, cohort));
        const funnel = funnelReport(cohortDeals, stageList);
        const worst = [...funnel.rows].sort((a, b) => b.lostHere - a.lostHere)[0];
        const anyJourney = funnel.rows.some((r) => r.entered > 0);

        const windowSelect = el('select.select', {
          'aria-label': '选择统计范围',
          dataset: { focusKey: 'funnel-window' },
          onchange: keepingFocus((e) => { cohort = e.target.value; render(); }),
        }, FUNNEL_WINDOWS.map((w) =>
          el('option', { value: w.value, selected: w.value === cohort }, w.label)));

        return section('漏斗转化分析',
          el('div.select-wrap.close-window', {}, windowSelect),
          el('div.settings-body', {},
            anyJourney
              ? el('div', {},
                  el('div.funnel-summary', {},
                    el('div.funnel-summary-item', {},
                      el('span.stat-label', {}, '整体赢单转化率'),
                      el('span.funnel-summary-value', {},
                        funnel.totals.wonRate === null ? '暂无'
                          : `${Math.round(funnel.totals.wonRate * 100)}%`),
                      el('span.stat-sub', {},
                        `共 ${funnel.totals.deals} 个商机进入，赢单 ${funnel.totals.won} 个`
                        + (funnel.totals.open ? ` · ${funnel.totals.open} 个仍在跟进` : ''))
                    ),
                    worst?.lostHere > 0 && el('div.funnel-summary-item', {},
                      el('span.stat-label', {}, '主要流失环节'),
                      el('span.funnel-summary-value', {}, worst.label),
                      el('span.stat-sub', {},
                        `在此阶段输单 ${worst.lostHere} 个`
                        + (worst.lossShare ? ` · 占全部输单 ${Math.round(worst.lossShare * 100)}%` : ''))
                    )
                  ),
                  funnelChart(funnel.rows, stageList),
                  el('p.settings-note.mt-sm', {},
                    '仅当商机实际经过某阶段时才计入该阶段，并仅在推进至后续阶段后计为转化。',
                    funnel.untracked > 0
                      ? `另有 ${funnel.untracked} 个商机在启用阶段追踪前已结单，已从统计中排除。`
                      : '仍在推进中的商机按当前所在阶段统计，不计为流失。')
                )
              : el('p.card-empty.flush', {}, cohort === 'all'
                  ? '暂无阶段流转记录。在看板中推进商机后，这里将自动生成漏斗数据。'
                  : '该时间段内暂无进入漏斗的商机，请尝试选择更宽的时间范围。')
          )
        );
      })(),

      /* How long each stage actually takes, from accumulated history. */
      velocity.some((v) => v.days !== null) && section('各阶段平均停留时长', null,
        el('div.settings-body', {},
          el('div.stage-bars', {}, velocity.map((v) => el('div.stage-bar-row', {},
            stageBadge(v.stage, stageList),
            el('div.stage-bar-track', {},
              v.days !== null && el('div.stage-bar-fill', {
                style: { width: `${Math.max(2, (v.days / maxVelocity) * 100)}%` },
              })),
            el('span.stage-bar-value', {},
              v.days === null ? '–' : `${v.days} 天`,
              el('span.stage-bar-sub', {}, v.count
                ? ` · ${v.count} 个商机`
                : ' · 暂无数据'))
          ))),
          el('p.settings-note.mt-sm', {},
            '统计商机在推进至下一阶段前在各阶段停留的平均天数，当前仍停留在该阶段的商机暂不计入。')
        )
      ),

      /* Win/loss analysis: only worth a section once something has closed. */
      closed.length > 0 && section('赢单与输单原因分析', null,
        el('div.settings-body', {},
          el('div.wl-cols', {},
            reasonColumn('赢单', 'won', wonReasons, maxReason, currency),
            reasonColumn('输单', 'lost', lostReasons, maxReason, currency)
          ),
          el('div.wl-averages', {},
            el('div.wl-average', {},
              el('span.stat-label', {}, '平均赢单金额'),
              el('span.wl-average-value', {}, averages.won === null ? '–' : formatMoney(averages.won, currency))),
            el('div.wl-average', {},
              el('span.stat-label', {}, '平均输单金额'),
              el('span.wl-average-value', {}, averages.lost === null ? '–' : formatMoney(averages.lost, currency)))
          ),
          (wonReasons.unrecorded + lostReasons.unrecorded) > 0 && el('p.settings-note.mt-sm', {},
            `尚有 ${wonReasons.unrecorded + lostReasons.unrecorded} 个已结单商机未记录原因，可在商机详情页补充以完善复盘分析。`)
        )
      ),

      (bySource.length > 0 || byIndustry.length > 0) && section('赢单来源分布', null,
        el('div.settings-body', {},
          bySource.length > 0 && rateTable('线索来源', bySource, currency),
          byIndustry.length > 0 && rateTable('所属行业', byIndustry, currency)
        )
      ),

      stages.length > 0 && section('加权预测构成明细', null,
        el('div.settings-body', {},
          el('div.stage-bars', {}, stages.map((s) => el('div.stage-bar-row', {},
            stageBadge(s.stage, stageList),
            el('div.stage-bar-track', {},
              el('div.stage-bar-fill', { style: { width: `${Math.max(2, (s.weighted / maxStage) * 100)}%` } })),
            el('span.stage-bar-value', {},
              `${compactMoney(s.weighted, currency)}`,
              el('span.stage-bar-sub', {}, ` / ${compactMoney(s.value, currency)}`))
          ))),
          el('p.settings-note.mt-sm', {},
            '随着实际转化率数据的积累，您可以在“系统设置”中微调各阶段的赢单权重。')
        )
      ),
    ]);
  }

  const renderOnChange = keepingFocus(render);
  store.addEventListener('change', renderOnChange);
  render();

  root.append(pageHead('业绩预测'), body);
  root.destroy = () => store.removeEventListener('change', renderOnChange);
  return root;
}
