/**
 * The vesting forecast card, shared by the dashboard (company-wide) and the
 * holder page (that holder's own awards, and the statement it prints as).
 *
 * `vestedQuantity` answers one date and the coming-up list answers the next
 * twelve months; this is the curve between them - how much vests in each of
 * the next two years, and how the vested share of what is on a schedule grows.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { segmented } from './bits.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { vestingForecast, FORECAST_MONTHS } from '../lib/captable.js';
import { shares, pct, monthLabel } from '../lib/format.js';
import { toCSV, downloadFile, todayISO } from '../lib/util.js';
import { monthlyVestingChart, cumulativeVestingChart } from '../charts/vesting.js';

/* Module scope, so the choice survives the store-driven re-renders that
   rebuild the whole view - the same way the ownership card's toggle does. */
let mode = 'monthly';

/**
 * `securities` is whatever slice the caller is forecasting: the company's
 * whole array, or one holder's. `scope` names it in the file and the copy.
 */
export function vestingForecastCard({ securities, scope = 'company', months = FORECAST_MONTHS } = {}) {
  const from = todayISO();
  const forecast = vestingForecast(securities, { from, months });

  if (!forecast.granted) {
    return el('div.card', {},
      el('h2.card-title', {}, '归属预测'),
      el('p.card-sub', {}, scope === 'company'
        ? '暂无处于归属计划中的证券。附带归属条件的创始人限制性股票、期权及 RSU 将在此展示归属曲线。'
        : '该持股人当前没有仍在归属中的证券。'));
  }

  const chartWrap = el('div');
  const caption = el('p.small.muted', { style: { marginTop: '10px' } });

  const renderChart = () => {
    chartWrap.replaceChildren(mode === 'monthly'
      ? monthlyVestingChart(forecast)
      : cumulativeVestingChart(forecast));
    const { peak, vestingTotal, granted, vestedNow, rows } = forecast;
    const last = rows[rows.length - 1];
    const highs = peak && peak.vesting > 0 ? rows.filter((r) => r.vesting === peak.vesting).length : 0;
    const shape = !highs ? ''
      : highs === rows.length ? `，每月 ${shares(peak.vesting)} 股`
        : highs > 1 ? `，单月最高 ${shares(peak.vesting)} 股`
          : `，峰值出现在 ${monthLabel(peak.month)}（${shares(peak.vesting)} 股）`;
    caption.textContent = mode === 'monthly'
      ? `未来 ${rows.length} 个月预计共归属 ${shares(vestingTotal)} 股${shape}`
      : `截至今日已归属 ${shares(vestedNow)} / ${shares(granted)} 股（${pct(vestedNow / granted, 0)}）；`
        + `至 ${monthLabel(last.month)} 预计累计归属 ${shares(last.vested)} 股（${pct(last.vested / granted, 0)}）`;
  };

  const seg = segmented([
    { value: 'monthly', label: '按月新增' },
    { value: 'cumulative', label: '累计归属' },
  ], {
    label: '归属预测视图', value: mode,
    onSelect: (value) => { mode = value; renderChart(); },
  });
  renderChart();

  function exportCSV() {
    const label = scope === 'company' ? (store.company.name || 'company') : scope;
    const slug = String(label).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-|-$/g, '') || 'forecast';
    const rows = [
      [`${label} - 自 ${from} 起未来 ${forecast.rows.length} 个月归属预测`],
      [],
      ['月份', '当月归属股数', '累计已归属股数', '尚未归属股数', '纳入归属计划总股数'],
      ...forecast.rows.map((r) => [r.month, r.vesting, r.vested, r.unvested, forecast.granted]),
    ];
    downloadFile(`vesting-forecast-${slug}-${from}.csv`, toCSV(rows), 'text/csv');
    toast('归属预测表已导出');
  }

  return el('div.card', {},
    el('div.card-head', {},
      el('div', {},
        el('h2.card-title', {}, '归属预测'),
        el('p.card-sub', {}, scope === 'company'
          ? `未来 ${forecast.rows.length} 个月逐月归属股数`
          : `未来 ${forecast.rows.length} 个月预计陆续归属的份额`)),
      el('div.no-print', {}, seg)),
    chartWrap,
    caption,
    el('div.row.row-end.no-print', { style: { marginTop: '10px' } },
      el('button.btn.btn-ghost', {
        html: icon('file-down', 15, 2), onclick: exportCSV,
      }, ' 导出归属计划')));
}
