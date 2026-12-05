/**
 * Reports: what was invoiced, what was collected, how much tax came with it,
 * and which clients it came from — for a year, a quarter, or a month.
 *
 * All arithmetic lives in lib/reports.js; this file only picks a period and
 * draws the result. Money is never summed across currencies: the tiles stack
 * one line per currency, and the tables show one currency at a time.
 */

import { el, clear, append } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { emptyState, moneyLines, download, keepFocus } from '../ui/bits.js';
import { store } from '../lib/store.js';
import { fmtMoney } from '../lib/money.js';
import { todayISO, yearOf, fmtDate } from '../lib/dates.js';
import {
  PERIOD_KINDS, reportFor, reportYears, reportCsv, summaryLines, periodLabel,
} from '../lib/reports.js';
import { AGING_BUCKETS, AGING_KEYS, aging } from '../lib/aging.js';

const MONTH_LABELS = Array.from({ length: 12 }, (_, i) => {
  try {
    return new Intl.DateTimeFormat('zh-CN', { month: 'long' }).format(new Date(2026, i, 1));
  } catch {
    return `${i + 1}月`;
  }
});

export function reportsView({ params = {}, replaceParams = () => {} } = {}) {
  const root = el('div.view');
  const today = todayISO();

  // Default to the current year: the period a freelancer is living in — or
  // the period in the address, which is how Back from an aging cell's list
  // finds Q2 2025 still chosen instead of this year again.
  const kind = PERIOD_KINDS.some((k) => k.value === params.kind) ? params.kind : 'year';
  const year = /^\d{4}$/.test(String(params.year || '')) ? Number(params.year) : Number(yearOf(today));
  const index = Number(params.index);
  const period = {
    kind,
    year,
    index: Number.isInteger(index) && index >= 1 && index <= (kind === 'month' ? 12 : 4)
      ? index
      : kind === 'month' ? Number(today.slice(5, 7)) : Math.ceil(Number(today.slice(5, 7)) / 3),
  };
  let currency = /^[A-Z]{3}$/.test(String(params.cur || '')) ? params.cur : null; // which currency the tables show

  /** The period and currency, in the address: what Back comes back to. */
  function syncHash() {
    replaceParams({
      kind: period.kind === 'year' ? undefined : period.kind,
      year: period.year === Number(yearOf(today)) ? undefined : period.year,
      index: period.kind === 'year' ? undefined : period.index,
      cur: currency || undefined,
    });
  }

  // The currency the account thinks in. Read at render time, never snapshotted:
  // Settings can change it while this page is open.
  const baseCurrency = () => store.settings.baseCurrency || store.settings.currency || 'USD';

  const controls = el('div.rep-controls');
  const bodyWrap = el('div');

  function renderControls(years) {
    clear(controls);
    const kindSeg = el('div.segmented', { role: 'group', 'aria-label': '统计周期类型' },
      PERIOD_KINDS.map(({ value, label }) => el('button', {
        type: 'button',
        className: period.kind === value ? 'active' : '',
        'aria-pressed': period.kind === value ? 'true' : 'false',
        onclick: () => {
          if (period.kind === value) return;
          const from = period.kind;
          period.kind = value;
          // Moving to a shorter period keeps the part of "now" it needs —
          // and, in any other year, the part of the period it was on: Q3
          // opens on July, November on Q4. (Q3 used to keep index 3 and open
          // on March; November, past the fourth quarter, fell back to Q1.)
          if (period.year === Number(yearOf(today)) && value !== 'year') {
            const month = Number(today.slice(5, 7));
            period.index = value === 'month' ? month : Math.ceil(month / 3);
          } else if (value === 'month' && from === 'quarter') {
            period.index = (period.index - 1) * 3 + 1;
          } else if (value === 'quarter' && from === 'month') {
            period.index = Math.ceil(period.index / 3);
          } else if (period.index > (value === 'quarter' ? 4 : 12)) {
            period.index = 1;
          }
          render();
        },
      }, label)));

    const yearSelect = el('select.select', {
      'aria-label': '年份',
      onchange: (e) => { period.year = Number(e.target.value); render(); },
    }, years.map((y) => el('option', { value: y, selected: Number(y) === period.year }, `${y}年`)));

    const parts = period.kind === 'quarter'
      ? [1, 2, 3, 4].map((q) => [q, `第 ${q} 季度`])
      : MONTH_LABELS.map((label, i) => [i + 1, label]);
    const partSelect = el('select.select', {
      'aria-label': period.kind === 'quarter' ? '季度' : '月份',
      onchange: (e) => { period.index = Number(e.target.value); render(); },
    }, parts.map(([value, label]) => el('option', { value, selected: value === period.index }, label)));

    append(controls, [
      kindSeg,
      el('div.rep-selects', {},
        period.kind !== 'year' ? el('div.select-wrap', {}, partSelect) : null,
        el('div.select-wrap', {}, yearSelect)),
    ]);
  }

  function render() {
    // Every control here triggers the render that rebuilds it, and a store
    // change (a draft landing in the background) rebuilds it unasked — which
    // would drop keyboard focus to <body>. The shared helper finds the
    // rebuilt twin by name, then by position; its selector covers the aging
    // table's links and the keyboard-scrollable region, which the bespoke
    // version here (buttons and selects only) let fall through.
    const restoreFocus = keepFocus(root);

    const docs = store.docs();
    const years = reportYears(docs, today);
    if (!years.includes(String(period.year))) period.year = Number(years[0]);
    renderControls(years);

    const report = reportFor(docs, store.clients, period, { baseCurrency: baseCurrency() });
    // Aged as of the end of the period, or today when the period has not
    // ended yet: "60 days overdue" has to be counted from a real date, and
    // for the year you are living in that date is today.
    const aged = aging(docs, store.clients, {
      asOf: report.end < today ? report.end : today,
      // The same slice the "Still open" tile counts — everything issued up to
      // the end of the period — or a post-dated invoice sits in that figure
      // and is missing from the table underneath it.
      issuedThrough: report.end,
    });
    if (!currency || !report.currencies.includes(currency)) currency = report.currencies[0] || null;
    syncHash();

    clear(bodyWrap);
    exportBtn.disabled = !report.currencies.length;

    if (!report.currencies.length) {
      bodyWrap.append(emptyState('chart', `${report.label} 暂无数据`,
        '该周期内暂无开票、收款或未结余额记录，请尝试切换其他时间范围。'));
      restoreFocus();
      return;
    }

    const zero = { zero: fmtMoney(0, store.settings.currency) };
    // Counts belong to no currency, so they cover every one the tiles show.
    const invoiceCount = report.currencies.reduce((n, c) => n + report.totals[c].invoiceCount, 0);
    const paymentCount = report.currencies.reduce((n, c) => n + report.totals[c].paymentCount, 0);
    // append(): the currency chips and both cards may be null.
    append(bodyWrap, [
      el(`div.stat-grid${writtenOffAny(report) ? '.five' : ''}`, {},
        tile('开票总额', summaryLines(report, 'invoiced'),
          `${report.label}共开具 ${invoiceCount} 张发票`, zero),
        tile('实收总额', summaryLines(report, 'collected'),
          `共收到 ${paymentCount} 笔付款`, zero),
        tile('已收税额', summaryLines(report, 'taxCollected'), '按实际已收款比例折算', zero),
        tile('待收余额', summaryLines(report, 'open'), `截至 ${fmtDate(report.end)} 仍欠款项`, zero),
        // Only when there is one: a figure that reads $0.00 for every account
        // that has never written anything off is a tile earning no space.
        writtenOffAny(report)
          ? tile('已核销', summaryLines(report, 'writtenOff'),
            `${report.label}内开具但已核销的坏账`, zero)
          : null),
      el('p.rep-note', {},
        '开票总额统计选定周期内开具的发票；实收总额统计选定周期内实际收到的付款。'
        + '已收税额按每张发票已收款项的比例分摊计算。'
        + (writtenOffAny(report)
          ? ' 已核销指已开票但确认无法收回的款项，该金额仍计入开票总额，不再计入待收余额。'
          : '')),
      baseCard(report),
      report.currencies.length > 1 ? currencyChips(report) : null,
      seriesCard(report),
      agingCard(aged, report.end),
      taxCard(report),
      clientsCard(report),
    ]);
    restoreFocus();
  }

  /**
   * The one figure a tax return wants and the per-currency tables cannot
   * give: everything in the user's own money, converted at the rate stored
   * on each document. Only for an account that bills in more than one
   * currency — otherwise it would restate the table above it — and it never
   * hides what it had to leave out.
   */
  function baseCard(report) {
    const b = report.base;
    if (!b?.foreign) return null;
    const row = (label, value) => el('div.rep-client', {},
      el('span.rep-client-main', {}, el('span.rep-client-name', {}, label)),
      el('span.rep-client-amount', {}, fmtMoney(value, b.currency)));
    const missing = [
      b.missingInvoiced && `${b.missingInvoiced} 张开票`,
      b.missingCollected && `${b.missingCollected} 笔收款`,
      b.missingOpen && `${b.missingOpen} 笔待收`,
    ].filter(Boolean).join('、');
    return el('section.card.list-card', {},
      el('div.card-head', {},
        el('h2.card-title', {}, `全币种折合（${b.currency}）`),
        el('span.side-note', {}, '按各单据汇率折算')),
      el('div.rep-rows', {},
        row('开票总额', b.invoiced),
        row('实收总额', b.collected),
        row('已收税额', b.taxCollected),
        row('待收余额', b.open)),
      el('p.rep-note.age-note', {},
        '按每张单据开具外币账单时录入的汇率进行折算，系统不会自动从互联网抓取汇率。',
        missing
          ? el('strong', {}, ` 另有 ${missing} 未设置汇率，未计入以上四项汇总。`)
          : null));
  }

  /**
   * Outstanding by age: buckets across, clients down, per currency. The one
   * table here that changes what you do next — money that is ninety days out
   * is a phone call, not a line in a report — so every cell is a link to the
   * invoices behind it.
   */
  function agingCard(aged, issuedThrough) {
    const rows = aged.clients[currency] || [];
    if (!rows.length) return null;
    const totals = aged.totals[currency];
    // The totals row belongs to no one client, so it carries no name of its
    // own: its cells have to borrow the heading the row shows, or every link
    // on the bottom line announces itself as “… undefined”.
    const ALL = '全部客户';
    const cell = (row, key, isTotal) => {
      const value = row[key];
      const label = AGING_BUCKETS.find((b) => b.key === key).label;
      if (Math.abs(value) <= 0.005) {
        return el('td.age-cell.age-zero', {}, el('span', {}, '—'),
          el('span.sr-only', {}, `${label}：无`));
      }
      const text = fmtMoney(value, currency);
      // Every figure is a way into the invoices it stands for, with the
      // client carried along so a row's cell lands on that client's slice —
      // and, for a period that has ended, the date the table is aged as of.
      // The list buckets by today unless told otherwise, and today's buckets
      // are not last quarter's: an invoice this table shows as not yet due
      // on the last day of July is thirty days late by the time it is looked
      // up, and the cell opened a list that could not find it.
      const asOf = aged.asOf !== today ? `&asof=${aged.asOf}` : '';
      // A period still running is aged as of today but cut at its own end,
      // so an invoice post-dated past the end is in neither the tile nor
      // this table — and was in the list the cell opened, which bounded
      // issue dates only when an as-of date came along.
      const through = issuedThrough !== aged.asOf ? `&through=${issuedThrough}` : '';
      const href = `#/invoices?f=sent&age=${key}${isTotal ? '' : `&client=${encodeURIComponent(row.id)}`}${asOf}${through}`;
      return el('td.age-cell', {},
        el('a.age-link', {
          href, 'aria-label': `${text} ${label}, ${isTotal ? ALL : row.name}`,
        }, text));
    };
    const bodyRow = (row, isTotal) => el(`tr${isTotal ? '.age-total-row' : ''}`, {},
      el(isTotal ? 'th' : 'td', isTotal ? { scope: 'row' } : {},
        isTotal ? ALL : row.name),
      ...AGING_KEYS.map((key) => cell(row, key, isTotal)),
      el('td.age-cell.age-sum', {}, fmtMoney(row.total, currency)));

    return el('section.card.list-card', {},
      el('div.card-head', {},
        el('h2.card-title', {}, `应收账款账龄分析 · ${currency}`),
        el('span.side-note', {}, `截至 ${fmtDate(aged.asOf)}`)),
      // Keyboard-scrollable in its own right: at 320px (or 400% zoom) the
      // last columns are out of view, and nothing inside is focusable.
      el('div.age-scroll', { tabindex: '0', role: 'region', 'aria-label': `应收账款账龄分析，${currency}` },
        el('table.age-table', {},
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '客户'),
            ...AGING_BUCKETS.map((b) => el('th.age-cell', { scope: 'col' }, b.label)),
            el('th.age-cell', { scope: 'col' }, '合计'))),
          el('tbody', {},
            rows.map((r) => bodyRow(r, false)),
            rows.length > 1 ? bodyRow(totals, true) : null))),
      el('p.rep-note.age-note', {},
        '按每张发票的付款截止日（分期付款计划则按各期自身到期日）统计未结余额。草稿、已作废、已核销及已结清的发票不计入此表。'));
  }

  /**
   * Tax collected, one line per named rate — what a GST + PST filer copies
   * into each return. With a single rate the tile already says it all.
   */
  function taxCard(report) {
    const rows = Object.entries(report.totals[currency]?.taxByLabel || {})
      .filter(([, v]) => Math.abs(v) > 0.005);
    if (rows.length < 2) return null;
    return el('section.card.list-card', {},
      el('div.card-head', {},
        el('h2.card-title', {}, `按税率统计已收税额 · ${currency}`),
        el('span.side-note', {}, '按实收比例分摊')),
      el('div.rep-rows', {}, rows.map(([label, v]) => el('div.rep-client', {},
        el('span.rep-client-main', {}, el('span.rep-client-name', {}, label)),
        el('span.rep-client-amount', {}, fmtMoney(v, currency))))));
  }

  /** Has anything in this period been written off? */
  const writtenOffAny = (report) => report.currencies
    .some((c) => Math.abs(report.totals[c].writtenOff) > 0.005);

  function tile(label, lines, sub, zero) {
    return el('div.stat-tile.static', {},
      el('span.stat-label', {}, label),
      el('span.stat-value', {}, moneyLines(lines, zero)),
      el('span.stat-sub', {}, sub));
  }

  function currencyChips(report) {
    const row = el('div.chip-row', { role: 'group', 'aria-label': '币种' });
    for (const code of report.currencies) {
      row.append(el('button.chip', {
        type: 'button',
        className: `chip${code === currency ? ' active' : ''}`,
        'aria-pressed': code === currency ? 'true' : 'false',
        onclick: () => { currency = code; render(); },
      }, code));
    }
    return row;
  }

  /**
   * Month by month, as a table with the bars beside the numbers: two series,
   * so the legend is always there and every value is also written out.
   */
  function seriesCard(report) {
    const rows = report.series[currency] || [];
    if (rows.length < 2) return null;
    const peak = Math.max(...rows.flatMap((r) => [Math.abs(r.invoiced), Math.abs(r.collected)]), 0);
    const width = (v) => (peak > 0 ? `${Math.max(Math.abs(v) / peak * 100, v ? 1.5 : 0)}%` : '0%');

    return el('section.card.list-card', {},
      el('div.card-head', {},
        el('h2.card-title', {}, `月度趋势 · ${currency}`),
        el('div.rep-legend', {},
          el('span.rep-key', {}, el('span.rep-swatch.s1'), '开票'),
          el('span.rep-key', {}, el('span.rep-swatch.s2'), '实收'))),
      el('div.rep-rows', {}, rows.map((r) => el('div.rep-row', {},
        el('span.rep-month', {}, r.label),
        el('span.rep-bars', {},
          el('span.rep-bar.s1', { style: { width: width(r.invoiced) } }),
          el('span.rep-bar.s2', { style: { width: width(r.collected) } })),
        // Which figure is which lived in a title tooltip and in the colour of
        // the bar beside it — nothing a screen reader or a finger can reach.
        // The words go in the cell, the way the aging table's empty cells say
        // "nothing" out loud.
        el('span.rep-val', { title: `${r.label} 开票` },
          el('span.sr-only', {}, '开票 '), fmtMoney(r.invoiced, currency)),
        el('span.rep-val.rep-val-2', { title: `${r.label} 实收` },
          el('span.sr-only', {}, '实收 '), fmtMoney(r.collected, currency))))));
  }

  function clientsCard(report) {
    const rows = report.clients[currency] || [];
    if (!rows.length) return null;
    const peak = Math.max(...rows.map((r) => Math.abs(r.collected)), 0);
    return el('section.card.list-card', {},
      el('div.card-head', {},
        el('h2.card-title', {}, `按客户统计 · ${currency}`),
        el('span.side-note', {}, '按实收金额排序')),
      el('div.rep-rows', {}, rows.map((r) => el('div.rep-client', {},
        el('span.rep-client-main', {},
          el('span.rep-client-name', {}, r.name),
          el('span.rep-client-sub', {},
            `开票 ${fmtMoney(r.invoiced, currency)}`,
            Math.abs(r.open) > 0.005 ? ` · 待收 ${fmtMoney(r.open, currency)}` : ''),
          el('span.rep-client-track', {},
            el('span.rep-bar.s2', {
              style: { width: peak > 0 ? `${Math.max(Math.abs(r.collected) / peak * 100, r.collected ? 1.5 : 0)}%` : '0%' },
            }))),
        el('span.rep-client-amount', {}, fmtMoney(r.collected, currency))))));
  }

  const exportBtn = el('button.btn', {
    html: icon('download', 16, 1.6),
    onclick: () => {
      const docs = store.docs();
      const report = reportFor(docs, store.clients, period, { baseCurrency: baseCurrency() });
      if (!report.currencies.length) {
        toast('该周期内暂无可导出的数据', { icon: 'alert' });
        return;
      }
      const aged = aging(docs, store.clients, {
        asOf: report.end < today ? report.end : today,
        issuedThrough: report.end,
      });
      download(`invoicing-report-${periodLabel(period).replace(/\s+/g, '-')}.csv`,
        reportCsv(report, aged), 'text/csv');
      toast('报表已导出', { icon: 'download' });
    },
  }, ' 导出 CSV');

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '统计报表'),
        el('p.page-sub', {}, '营收总额、已收税额与客户贡献分析')),
      el('div.page-actions', {}, exportBtn)),
    controls,
    bodyWrap);

  render();
  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  return root;
}
