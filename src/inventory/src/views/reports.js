/**
 * Reports: what the numbers have been doing, from data the app already
 * keeps — a daily snapshot series, the activity log, and the products
 * themselves. Movement figures state their own window, since the log
 * only reaches so far back.
 */

import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store } from '../lib/store.js';
import { lineChart, barList } from '../ui/chart.js';
import {
  snapshotSeries, topMovers, deadStock, valueByCategory, valueByLocation,
  marginRows, averageMargin, logReach, reportRows,
  shrinkageRows, shrinkageTotals, unspecifiedRemovals,
  salesRows, salesTotals, topEarners, untrackedSales,
} from '../lib/reports.js';
import { reasonLabel } from '../lib/activity.js';
import { stocktakeHistory, countVarianceTotals, countLabel } from '../lib/stocktake.js';
import { inventoryStats, activeProducts } from '../lib/inventory.js';
import { EACH, formatQtyIn, unitLabel } from '../lib/units.js';
import { formatMoney, formatQty, timeAgo, downloadFile, dateStamp } from '../lib/util.js';
import { toCSV } from '../lib/csv.js';
import { printView } from '../ui/print.js';
import { toast } from '../ui/toast.js';
import { productHref } from './product.js';

const RANGES = [
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
];

const MEASURES = [
  { key: 'value', label: '库存货值' },
  { key: 'units', label: '在库数量' },
];

export function reportsView() {
  const root = el('div.main-inner');
  let days = 30;
  let measure = 'value';

  const render = () => renderInto();
  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);

  // Looking at the report is as good a moment as any to take today's
  // reading, so the last point is never stale while you read it.
  store.recordSnapshot().catch(() => {});

  function renderInto() {
    clear(root);
    const currency = store.settings.currency;
    const money = (n) => formatMoney(n, currency);
    const stats = inventoryStats(store.products, store.settings.defaultLowStock);

    root.append(el('div.view-head', {},
      el('div', {},
        el('h1.view-title', {}, '统计报表'),
        el('p.view-sub', {}, '全面洞察资金占用与库存动销表现')
      ),
      el('div.view-actions', {},
        segmented('统计周期', RANGES.map((r) => ({ key: r.days, label: r.label })), days, (v) => { days = v; render(); }),
        el('button.btn.btn-secondary', { html: icon('fileDown', 16, 2), onclick: exportCSV }, ' 导出'),
        el('button.btn.btn-secondary', { html: icon('printer', 16, 2), onclick: () => printView() }, ' 打印')
      )
    ));

    if (!store.products.length) {
      root.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('chart', 26) }),
        el('h3', {}, '暂无报表数据'),
        el('p', {}, '添加或导入商品后，系统将根据您的库存与流转记录自动生成统计报表。')
      )));
      return;
    }

    /* --- Stock over time --- */
    const series = snapshotSeries(store.snapshots, { days });
    const points = series.map((s) => ({
      label: shortDate(s.date),
      value: measure === 'value' ? s.value : s.units,
      sub: measure === 'value' ? `${formatQty(s.units)} ${unitLabel(EACH, s.units)}` : money(s.value),
    }));

    root.append(
      el('h2.section-title', {}, '库存趋势',
        el('div.grow'),
        segmented('统计指标', MEASURES.map((m) => ({ key: m.key, label: m.label })), measure, (v) => { measure = v; render(); })
      ),
      el('div.card', {},
        lineChart(points, {
          format: measure === 'value' ? money : formatQty,
          caption: `${measure === 'value' ? '库存货值（按采购成本）' : '在库数量'}，近 ${days} 天`,
        }),
        // Where the inventory stands right now, whether or not there is
        // a line yet. The chart's own empty state already explains the
        // missing line ("this fills in a point a day"); this used to say
        // it a second time, in different words, directly underneath —
        // and today's figure is the one thing a single point can tell you.
        el('p.small.muted', { style: { marginTop: '10px' } },
          `今日汇总：共 ${formatQty(stats.products)} 件商品，总货值 ${money(stats.value)}。`)
      )
    );

    /* --- Movement --- */
    const movers = topMovers(store.activity, { days, limit: 8 });
    const dead = deadStock(store.products, store.activity, { days: Math.max(days, 30), limit: 8 });

    root.append(el('h2.section-title', {}, '库存动销'), el('div.report-grid', {},
      el('div.card', {},
        el('h3.report-title', {}, '热销出库排行'),
        el('p.small.muted', {}, `近 ${days} 天出库数量（不含报损核销）`),
        barList(movers.map((m) => ({
          label: m.name,
          value: m.out,
          display: `${formatQtyIn(m.out, m.unit)} ${unitLabel(m.unit, m.out)}`,
          sub: m.in ? `期间入库 ${formatQtyIn(m.in, m.unit)}` : null,
        })), { empty: '该时间段内暂无出库记录。' }),
        reachNote()
      ),
      el('div.card', {},
        el('h3.report-title', {}, '滞销库存'),
        el('p.small.muted', {}, `当前在库，且近 ${Math.max(days, 30)} 天内无出库记录`),
        dead.length
          ? el('div.item-list.flush', {}, dead.map(({ product: p, value }) => el('a.item-row', {
            href: productHref(p.id),
          },
            el('div.grow', {},
              el('div.title', {}, p.name),
              el('div.sub', {}, `在库 ${formatQtyIn(p.quantity, p.unit)} ${unitLabel(p.unit, p.quantity)}`)
            ),
            el('strong', {}, money(value))
          )))
          : el('p.chart-empty', {}, '所有在库商品近期均有动销流转。')
      )
    ));

    /* --- Sales ---
       The only figures on this page that have seen a real sale: revenue
       at the price recorded on each removal, COGS at the cost frozen on
       the same entry. Removals with no price are counted separately and
       never valued at list price. */
    const sales = salesRows(store.products, store.activity, { days });
    const sold = salesTotals(sales);
    const earners = topEarners(sales);
    const unpriced = untrackedSales(store.activity, { days });
    const listMargin = averageMargin(store.products);

    root.append(el('h2.section-title', {}, '销售与毛利'));
    if (!sales.length) {
      root.append(el('div.card', {},
        el('h3.report-title', {}, '暂无销售记录'),
        el('p.small.muted', { style: { marginTop: '4px' } },
          '出库原因为“销售出库”时，系统会记录每件商品的实际售价，并在此自动汇总销售收入、销售成本与实际毛利。'),
        unpriced.count
          ? el('p.small.muted', { style: { marginTop: '8px' } },
            `该时间段内有 ${formatQty(unpriced.count)} 笔出库未填写售价。`)
          : null
      ));
    } else {
      root.append(
        el('div.stat-grid', {},
          statTile('cart', '销售收入', money(sold.revenue),
            `近 ${days} 天共 ${formatQty(sold.sales)} 笔销售`),
          statTile('boxes', '销售成本', money(sold.cost), '按每笔销售发生时的成本计算'),
          statTile('chart', '销售毛利', money(sold.profit),
            sold.profit < 0 ? '低于成本价售出' : '销售收入减去销售成本',
            sold.profit < 0 ? 'critical' : ''),
          statTile('percent', '实际毛利率', sold.margin === null ? '–' : percent(sold.margin),
            listMargin === null ? '按实际成交价计算' : `标价平均毛利率 ${percent(listMargin)}`)
        ),
        el('div.card', { style: { marginTop: '10px' } },
          el('div.report-head', {},
            el('div', {},
              el('h3.report-title', {}, '毛利贡献排行'),
              el('p.small.muted', {}, `近 ${days} 天实际销售毛利`)
            ),
            sold.units > 0
              ? el('span.badge.ok', { title: '按件计数的累计销量' },
                `售出 ${formatQty(sold.units)} ${unitLabel(EACH, sold.units)}`)
              : null
          ),
          barList(earners.map((r) => ({
            label: r.name,
            value: r.profit,
            display: money(r.profit),
            sub: `${formatQtyIn(r.units, r.unit)} ${unitLabel(r.unit, r.units)} · 营收 ${money(r.revenue)}`,
          })), { empty: '该时间段内暂无记录售价的销售数据。' }),
          sales.length > earners.length
            ? el('p.small.muted', { style: { marginTop: '10px' } }, `已显示毛利最高的 ${earners.length} 项（共 ${sales.length} 项）。`)
            : null,
          unpriced.count
            ? el('p.small.muted', { style: { marginTop: '10px' } },
              `该时间段内另有 ${formatQty(unpriced.count)} 笔出库未填写售价，未计入此处统计。`)
            : null
        )
      );
    }

    /* --- Shrinkage --- */
    const shrink = shrinkageRows(store.products, store.activity, { days });
    const shrinkTotals = shrinkageTotals(shrink);
    const untagged = unspecifiedRemovals(store.activity, { days });

    root.append(el('h2.section-title', {}, '损耗与核销'), el('div.card', {},
      el('div.report-head', {},
        el('div', {},
          el('h3.report-title', {}, shrink.length ? `累计核销 ${money(shrinkTotals.value)}` : '暂无损耗核销'),
          el('p.small.muted', {}, `近 ${days} 天报损、过期与遗失商品（按采购成本计算）`)
        ),
        shrinkTotals.units > 0
          ? el('span.badge.out', { title: '按件计数的损耗总数' }, `${formatQty(shrinkTotals.units)} ${unitLabel(EACH, shrinkTotals.units)}`)
          : null
      ),
      shrink.length
        ? barList(shrink.slice(0, 8).map((r) => ({
          label: r.name,
          value: r.value,
          display: money(r.value),
          sub: Object.entries(r.reasons)
            .map(([k, n]) => `${reasonLabel(k)} ${formatQtyIn(n, r.unit)} ${unitLabel(r.unit, n)}`)
            .join(' · '),
        })))
        : el('p.chart-empty', {}, '该时间段内无报损、过期或遗失记录。出库时选择对应原因后将自动汇总至此。'),
      shrink.length > 8
        ? el('p.small.muted', { style: { marginTop: '10px' } }, `已显示损耗金额最高的 8 项（共 ${shrink.length} 项）。`)
        : null,
      untagged
        ? el('p.small.muted', { style: { marginTop: '10px' } },
          `该时间段内另有 ${formatQty(untagged)} 笔出库未标注原因，未计入损耗统计。`)
        : null
    ));

    /* --- What counting found ---
       A write-off is stock somebody wrote off. A count is the only
       moment the app learns what is genuinely missing, so it is the
       only honest source for that trend. */
    const counts = stocktakeHistory(store.stocktakes, { days });
    if (counts.length) {
      const found = countVarianceTotals(counts);
      root.append(el('div.card', { style: { marginTop: '10px' } },
        el('div.report-head', {},
          el('div', {},
            el('h3.report-title', {}, found.short
              ? `盘点发现盘亏 ${money(found.short)}`
              : '盘点未发现盘亏短缺'),
            el('p.small.muted', {}, `近 ${days} 天共完成 ${formatQty(counts.length)} 次库存盘点`)
          ),
          found.over
            ? el('span.badge.ok', { title: '实盘数量高于账面库存' }, `盘盈 ${money(found.over)}`)
            : null
        ),
        barList(counts.slice(0, 8).map((r) => ({
          label: countLabel(r),
          value: Math.abs(Number(r.value) || 0),
          display: `${r.value > 0 ? '+' : ''}${money(r.value)}`,
          sub: [
            `已盘 ${formatQty(r.counted)} 项`,
            r.skipped ? `跳过 ${formatQty(r.skipped)} 项` : null,
            r.unitsShort ? `盘亏 ${formatQty(r.unitsShort)} ${unitLabel(EACH, r.unitsShort)}` : null,
          ].filter(Boolean).join(' · '),
        })), { empty: '该时间段内暂无盘点记录。' }),
        el('p.small.muted', { style: { marginTop: '10px' } },
          '每次盘点记录当时的盈亏金额（按盘点日采购成本计价），完整历史可在“库存盘点”页查看。')
      ));
    }

    /* --- Where the value sits --- */
    const byCategory = valueByCategory(store.products);
    const byLocation = valueByLocation(store.products, store.locations);

    root.append(el('h2.section-title', {}, '库存货值分布'), el('div.report-grid', {},
      el('div.card', {},
        el('h3.report-title', {}, '按分类'),
        el('p.small.muted', {}, '按采购成本计算'),
        barList(byCategory.slice(0, 8).map((r) => ({
          label: r.label,
          value: r.value,
          display: money(r.value),
          sub: `${formatQty(r.products)} 件商品`,
        })), { empty: '暂无商品分类。' })
      ),
      el('div.card', {},
        el('h3.report-title', {}, '按库位'),
        el('p.small.muted', {}, '按采购成本计算'),
        barList(byLocation.slice(0, 8).map((r) => ({
          label: r.label,
          value: r.value,
          display: money(r.value),
          sub: `${formatQty(r.products)} 件商品`,
        })), { empty: '暂无已分配库位的库存。' })
      )
    ));

    /* --- Margins --- */
    const margins = marginRows(store.products);
    const below = margins.filter((m) => m.belowCost);
    const average = averageMargin(store.products);

    root.append(el('h2.section-title', {}, '定价毛利分析'));
    if (!margins.length) {
      root.append(el('div.card', {}, el('p.small.muted', {},
        '为商品同时填写采购成本与销售单价后，系统将自动在此计算毛利率。')));
    } else {
      // Active products only, like the numerator — and every other
      // number on this page. Archived items can't be priced into the
      // margins list, so counting them here overstated how many
      // products "lack" a price. The noun follows the total and the
      // verb follows the count, so one priced product of one doesn't
      // read "1 of 1 products are priced".
      const priceable = activeProducts(store.products).length;
      const priced = `共 ${formatQty(priceable)} 件在售商品中，已定价 ${margins.length} 件`;
      root.append(el('div.card', {},
        el('div.report-head', {},
          el('div', {},
            el('h3.report-title', {}, `平均毛利率 ${percent(average)}`),
            el('p.small.muted', {}, priced)
          ),
          below.length
            ? el('span.badge.out', { title: '售价低于采购成本' }, `${below.length} 件低于成本`)
            : null
        ),
        el('div.table-wrap', { style: { marginTop: '12px' } }, el('table.table.compact', {},
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '商品名称'),
            el('th.num', { scope: 'col' }, '采购成本'),
            el('th.num', { scope: 'col' }, '销售单价'),
            el('th.num', { scope: 'col' }, '毛利率')
          )),
          el('tbody', {}, margins.slice(0, 12).map((m) => el('tr', {},
            el('td', {},
              el('a.cell-link', { href: productHref(m.product.id) }, el('div.cell-main', {}, m.product.name)),
              m.belowCost ? el('div.cell-sub', { style: { color: 'var(--danger)' } }, '低于成本价') : null
            ),
            el('td.num', {}, money(m.cost)),
            el('td.num', {}, money(m.product.price)),
            el('td.num', { style: m.belowCost ? { color: 'var(--danger)', fontWeight: 650 } : null },
              percent(m.percent))
          )))
        )),
        margins.length > 12
          ? el('p.small.muted', { style: { marginTop: '10px' } }, `已显示毛利率最低的 12 件（共 ${margins.length} 件）。`)
          : null
      ));
    }
  }

  function exportCSV() {
    if (!store.products.length && !store.activity.length) {
      toast('暂无可导出的数据', { icon: 'info' });
      return;
    }
    const rows = reportRows({
      products: store.products,
      snapshots: store.snapshots,
      activity: store.activity,
      locations: store.locations,
      defaultLow: store.settings.defaultLowStock,
      days,
    });
    downloadFile(`inventory-report-${days}d-${dateStamp()}.csv`, toCSV(rows));
    toast('统计报表已导出', { icon: 'fileDown' });
  }

  /** How far back the movement numbers can actually see. */
  function reachNote() {
    const oldest = logReach(store.activity);
    if (!oldest) return null;
    const archived = store.archives.length;
    return el('p.small.muted', { style: { marginTop: '10px' } },
      `统计依据为近期的变动流水（最早追溯至 ${timeAgo(oldest)}）`,
      archived ? '；更早月份的归档记录未计入此处。' : '。');
  }

  function segmented(label, options, current, onPick) {
    const seg = el('div.segmented', { role: 'group', 'aria-label': label },
      options.map((o) => el('button', {
        type: 'button',
        dataset: { key: String(o.key) },
        'aria-pressed': String(o.key === current),
        onclick: () => {
          // onPick rebuilds the whole view — the charts really do have
          // to re-render — taking this button with it. Focus follows
          // to its replacement instead of falling to <body>.
          onPick(o.key);
          root.querySelector(`.segmented[aria-label="${label}"] button[data-key="${o.key}"]`)?.focus();
        },
      }, o.label))
    );
    return seg;
  }

  render();
  return root;
}

/** A stat tile, the same shape the Overview uses for its headline figures. */
function statTile(ic, label, value, sub, tone = '') {
  return el('div.stat', { className: `stat ${tone}`.trim() },
    el('div.label', { html: icon(ic, 14, 2) }, el('span', {}, label)),
    el('div.value', {}, value),
    el('div.sub', {}, sub)
  );
}

/**
 * A margin, always to one decimal. The maths already rounds there, but
 * a whole number printed itself as "54%" among "42.9%" and "51.9%" —
 * one row per column whose decimal point didn't line up with the rest
 * in a right-aligned, tabular-figure column. Intl, not toFixed, so the
 * separator matches every other number on the page.
 */
const PCT_FMT = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = (n) => `${PCT_FMT.format(Number(n) || 0)}%`;

/** "8月4日" — short enough for an axis end. */
function shortDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y) return String(iso);
  return new Date(y, m - 1, d).toLocaleDateString('zh-CN', { day: 'numeric', month: 'short' });
}
