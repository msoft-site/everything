/** Reports: totals over a range, grouped by client, project, or task. */

import { el, clear, keepFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/modal.js';
import {
  openCreateInvoice, openInvoiceView, openPaymentSheet, openNewInvoice, openInvoiceForClient,
  invoiceNumber, STATE_LABEL, dueText,
} from '../ui/invoice.js';
import { openTimesheetSheet } from '../ui/timesheetprint.js';
import { moneyValue } from '../ui/stats.js';
import { store, invoiceState, paidAmount, outstandingAmount, invoiceLocksOf } from '../lib/store.js';
import { entriesToCSV } from '../lib/csv.js';
import {
  todayISO, weekStartOf, addDays, monthKeyOf, monthDays, shiftMonth, dateOf, isoOf, daysApart,
  fmtDuration, fmtDay, fmtMonth,
} from '../lib/time.js';
import { fmtMoney, fmtMoneyList, downloadFile, round2 } from '../lib/util.js';

const MODES = [
  { key: 'report', label: '报表' },
  { key: 'insights', label: '洞察' },
  { key: 'invoices', label: '发票' },
];

const RANGES = [
  { key: 'week', label: '本周' },
  { key: 'lastweek', label: '上周' },
  { key: 'month', label: '本月' },
  { key: 'lastmonth', label: '上月' },
  { key: 'custom', label: '自定义' },
];

const GROUPS = [
  { key: 'client', label: '客户' },
  { key: 'project', label: '项目' },
  { key: 'task', label: '任务' },
];

const BILLING = [
  { key: 'all', label: '全部' },
  { key: 'unbilled', label: '未开票' },
  { key: 'invoiced', label: '已开票' },
];

/* Invoice list filters. "Open" is everything not settled, overdue
   included, because that is the whole of what is owed; "Overdue" narrows
   it to the part that is late. */
const INVOICE_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'open', label: '待收款' },
  { key: 'overdue', label: '已逾期' },
  { key: 'paid', label: '已结清' },
];

/* The tab can be addressed from outside the view (#/reports?view=invoices),
   so a reminder about unbilled time can land on the list that shows it. */
function initialMode() {
  const [route, query] = location.hash.split('?');
  if (!query) return 'report';
  const want = new URLSearchParams(query).get('view');
  /* Consumed once and cleared, like the URL actions are: a reload should
     land where the tabs were left, not back on a tab a month-old toast
     asked for. replaceState fires no hashchange, so the view being built
     right now is not torn down by the cleanup. */
  history.replaceState(null, '', route || '#/reports');
  return MODES.some((m) => m.key === want) ? want : 'report';
}

export function reportsView() {
  const root = el('div.view');
  let mode = initialMode();
  let range = 'week';
  let groupBy = 'client';
  let billing = 'all';
  let customFrom = addDays(todayISO(), -29);
  let customTo = todayISO();
  let invoiceFilter = 'all';
  let invoicesSeq = 0;
  let lastEntries = [];
  let lastRange = null; // the range lastEntries were fetched for

  const modeSeg = el('div.segmented.report-mode', { role: 'group', 'aria-label': '报表视图' });
  const rangeSeg = el('div.segmented.seg-scroll', { role: 'group', 'aria-label': '日期范围' });
  const customRow = el('div.custom-range', { hidden: true });
  const groupSeg = el('div.segmented', { role: 'group', 'aria-label': '分组方式' });
  const billingSeg = el('div.segmented', { role: 'group', 'aria-label': '开票状态' });
  const summary = el('div.stat-row.stat-row-4');
  const rangeNote = el('p.page-sub');
  const list = el('div');
  const insightsBody = el('div', { hidden: true });
  const invoicesBody = el('div', { hidden: true });

  const exportBtn = el('button.btn.btn-ghost.btn-slim', {
    html: icon('fileDown', 16, 2),
    onclick: () => {
      if (!lastEntries.length) {
        toast('当前范围内暂无可导出的数据', { icon: 'fileDown' });
        return;
      }
      // Name the file for the range the rows actually came from: with a
      // render still in flight, currentRange() is already the new range
      // while lastEntries still holds the old one's rows.
      const { from, to } = lastRange;
      // BOM: Excel needs it to read UTF-8 CSVs correctly.
      downloadFile('\ufeff' + entriesToCSV(lastEntries, store), `hourly-${from}-to-${to}.csv`, 'text/csv;charset=utf-8');
    },
  }, ' 导出 CSV');

  const printBtn = el('button.btn.btn-ghost.btn-slim', {
    html: icon('printer', 16, 2),
    onclick: () => window.print(),
    title: '打印此报表的可开票汇总',
  }, ' 打印');

  /* The client-facing document for a range: days, tasks, and durations,
     rather than this screen's grouped summary of them. */
  const timesheetBtn = el('button.btn.btn-ghost.btn-slim', {
    html: icon('calendar', 16, 2),
    title: '生成此日期范围的可打印工时表',
    onclick: () => {
      if (!lastEntries.length) {
        toast('当前范围内没有可生成工时表的记录', { icon: 'calendar' });
        return;
      }
      const { from, to } = lastRange;
      openTimesheetSheet({ entries: lastEntries, from, to }).catch(console.error);
    },
  }, ' 工时表');

  /* The Invoices tab has its own action: an invoice that is not made of
     unbilled time (a fixed fee, an expense) has no client row in Report to
     start from. */
  const newInvoiceBtn = el('button.btn.btn-primary.btn-slim', {
    html: icon('plus', 16, 2.2),
    onclick: () => openNewInvoice(),
  }, ' 新建发票');

  const headActions = el('div.row.head-actions', {}, timesheetBtn, printBtn, exportBtn);
  const invoiceActions = el('div.row', { hidden: true }, newInvoiceBtn);
  const controls = el('div.report-controls', {},
    rangeSeg,
    customRow,
    // Each label and the control it names wrap as one unit: loose in the
    // row, "Billing" was left stranded at the end of the first line with
    // its own control alone on the next, reading as part of "Group by".
    el('div.group-row', {},
      el('div.group-pair', {},
        el('span.group-label', { id: 'group-by-label' }, '分组'),
        groupSeg
      ),
      el('div.group-pair', {},
        el('span.group-label', { id: 'billing-label' }, '开票状态'),
        billingSeg
      )
    )
  );

  root.append(
    el('div.page-head.page-head-split', {},
      el('div', {},
        el('h1.page-title', {}, '报表'),
        rangeNote
      ),
      headActions,
      invoiceActions
    ),
    modeSeg,
    controls,
    summary,
    list,
    insightsBody,
    invoicesBody
  );

  /* ---------- report / insights mode ---------- */

  function renderModeSeg() {
    clear(modeSeg);
    for (const m of MODES) {
      modeSeg.append(el('button', {
        type: 'button',
        className: mode === m.key ? 'active' : '',
        'aria-pressed': mode === m.key ? 'true' : 'false',
        onclick: () => {
          if (mode === m.key) return;
          mode = m.key;
          keepFocus(modeSeg, renderModeSeg);
          applyMode();
        },
      }, m.label));
    }
  }

  function applyMode() {
    const report = mode === 'report';
    controls.hidden = !report;
    summary.hidden = !report;
    list.hidden = !report;
    headActions.hidden = !report; // print and CSV act on the report range
    insightsBody.hidden = mode !== 'insights';
    invoicesBody.hidden = mode !== 'invoices';
    invoiceActions.hidden = mode !== 'invoices';
    rerender();
  }

  /* ---------- range handling ---------- */

  function currentRange() {
    const today = todayISO();
    const ws = store.settings.weekStart;
    if (range === 'week') return { from: weekStartOf(today, ws), to: addDays(weekStartOf(today, ws), 6) };
    if (range === 'lastweek') {
      const start = addDays(weekStartOf(today, ws), -7);
      return { from: start, to: addDays(start, 6) };
    }
    if (range === 'month') {
      // The whole calendar month, like "This week" is the whole week;
      // ending at today would hide entries dated later in the month.
      const key = monthKeyOf(today);
      return { from: `${key}-01`, to: monthDays(key).at(-1) };
    }
    if (range === 'lastmonth') {
      const d = dateOf(`${monthKeyOf(today)}-01`);
      d.setMonth(d.getMonth() - 1);
      const from = isoOf(d);
      const end = dateOf(`${monthKeyOf(today)}-01`);
      end.setDate(0);
      return { from, to: isoOf(end) };
    }
    return { from: customFrom, to: customTo };
  }

  function renderControls() {
    clear(rangeSeg);
    for (const r of RANGES) {
      rangeSeg.append(el('button', {
        type: 'button',
        className: range === r.key ? 'active' : '',
        'aria-pressed': range === r.key ? 'true' : 'false',
        onclick: () => { range = r.key; keepFocus(rangeSeg, renderControls); rerender(); },
      }, r.label));
    }
    customRow.hidden = range !== 'custom';

    clear(groupSeg);
    groupSeg.setAttribute('aria-labelledby', 'group-by-label');
    for (const g of GROUPS) {
      groupSeg.append(el('button', {
        type: 'button',
        className: groupBy === g.key ? 'active' : '',
        'aria-pressed': groupBy === g.key ? 'true' : 'false',
        onclick: () => { groupBy = g.key; keepFocus(groupSeg, renderControls); rerender(); },
      }, g.label));
    }

    clear(billingSeg);
    billingSeg.setAttribute('aria-labelledby', 'billing-label');
    for (const b of BILLING) {
      billingSeg.append(el('button', {
        type: 'button',
        className: billing === b.key ? 'active' : '',
        'aria-pressed': billing === b.key ? 'true' : 'false',
        onclick: () => { billing = b.key; keepFocus(billingSeg, renderControls); rerender(); },
      }, b.label));
    }
  }

  const fromInput = el('input.input', {
    type: 'date', value: customFrom, 'aria-label': '开始日期',
    onchange: () => { customFrom = fromInput.value || customFrom; rerender(); },
  });
  const toInput = el('input.input', {
    type: 'date', value: customTo, 'aria-label': '结束日期',
    onchange: () => { customTo = toInput.value || customTo; rerender(); },
  });
  customRow.append(fromInput, el('span.range-sep', { 'aria-hidden': 'true' }, '至'), toInput);

  /* ---------- report body ---------- */

  /* Rapid range/group clicks can finish an older render after a newer
     one; only the newest may write the DOM (or lastEntries, which the
     CSV export reads). */
  let renderSeq = 0;
  const rerender = () => (mode === 'report' ? render()
    : mode === 'insights' ? renderInsights()
      : renderInvoices()).catch(console.error);

  /**
   * The period right before the current preset range, for the quiet
   * comparison line on the stat tiles. Custom ranges have no natural
   * "previous", so they get none.
   *
   * A range that has not finished yet only holds the days elapsed so far,
   * so measuring it against a whole earlier period would report a loss
   * every Monday morning and only stop by Sunday. Cut the earlier period
   * at the same day instead, and name it "to date" so the line says what
   * it compared. Finished ranges (last week, last month) compare in full.
   */
  function previousRange() {
    const cur = currentRange();
    const today = todayISO();
    const partial = today < cur.to;
    if (range === 'week' || range === 'lastweek') {
      return {
        from: addDays(cur.from, -7),
        to: addDays(partial ? today : cur.to, -7),
        label: range === 'week' ? (partial ? '上周同期' : '上周') : '更前一周',
      };
    }
    if (range === 'month' || range === 'lastmonth') {
      const prevKey = shiftMonth(cur.from.slice(0, 7), -1);
      const prevDays = monthDays(prevKey);
      // The same day of the earlier month, or its last day when it is the
      // shorter one (March 31 against February).
      const sameDay = prevDays[Math.min(Number(today.slice(8, 10)), prevDays.length) - 1];
      return {
        from: `${prevKey}-01`,
        to: partial ? sameDay : prevDays.at(-1),
        label: range === 'month' ? (partial ? '上月同期' : '上月') : '更前一月',
      };
    }
    return null;
  }

  function comparison(delta, prevLabel, currency = null) {
    if (delta === 0) return `与${prevLabel}持平`;
    const sign = delta > 0 ? '+' : '−';
    const abs = Math.abs(delta);
    const text = currency ? fmtMoney(abs, currency) : fmtDuration(abs);
    return `较${prevLabel} ${sign}${text}`;
  }

  /**
   * A money delta is only honest inside one currency: compare when both
   * periods bill in (at most) the same single currency, stay quiet when
   * either mixes currencies or they differ.
   */
  function moneyComparison(amounts, prevAmounts, prevLabel) {
    if (amounts.length > 1 || prevAmounts.length > 1) return null;
    const a = amounts[0];
    const b = prevAmounts[0];
    if (!a && !b) return null;
    if (a && b && a.currency !== b.currency) return null;
    const currency = (a || b).currency;
    return comparison(round2((a?.amount || 0) - (b?.amount || 0)), prevLabel, currency);
  }

  async function render() {
    const seq = ++renderSeq;
    let { from, to } = currentRange();
    if (from > to) [from, to] = [to, from];
    rangeNote.textContent = `${fmtDay(from, { year: true })} 至 ${fmtDay(to, { year: true })}`;

    const prev = previousRange();
    const [fetched, prevFetched] = await Promise.all([
      store.entriesBetween(from, to),
      prev ? store.entriesBetween(prev.from, prev.to) : null,
    ]);
    if (seq !== renderSeq) return;
    // Unbilled means billable work not yet invoiced; non-billable entries
    // only appear under All.
    const filterBilling = (all) => (billing === 'all' ? all
      : billing === 'invoiced' ? all.filter((e) => !!e.invoicedAt)
        : all.filter((e) => e.billable && !e.invoicedAt));
    const entries = filterBilling(fetched);
    lastEntries = entries;
    lastRange = { from, to };
    const totals = store.totals(entries);
    const amounts = store.amountsByCurrency(entries);
    // The comparison only speaks when there is something to compare:
    // two empty periods say nothing worth a line of ink.
    const prevEntries = prevFetched ? filterBilling(prevFetched) : null;
    const prevTotals = prevEntries ? store.totals(prevEntries) : null;
    const compare = prevTotals && (prevTotals.seconds > 0 || totals.seconds > 0);

    clear(summary);
    summary.append(
      stat('已记录', fmtDuration(totals.seconds),
        compare && comparison(totals.seconds - prevTotals.seconds, prev.label)),
      stat('可计费', fmtDuration(totals.billableSeconds),
        compare && comparison(totals.billableSeconds - prevTotals.billableSeconds, prev.label)),
      // The share compares tracked time with tracked time: billable
      // seconds carry billing rounding, which can push them past the
      // tracked total and the ratio past 100%.
      stat('计费率', totals.seconds > 0 ? `${Math.round((totals.trackedBillableSeconds / totals.seconds) * 100)}%` : '—',
        totals.seconds > 0 && '可计费占总工时比例'),
      stat('金额', moneyValue(amounts, store.settings.currency),
        compare && moneyComparison(amounts, store.amountsByCurrency(prevEntries), prev.label))
    );

    clear(list);
    if (!entries.length) {
      list.append(el('div.empty', {},
        el('div.empty-icon', { html: icon('chart', 26) }),
        el('p', {}, '该日期范围内暂无工时记录。')
      ));
      return;
    }

    const groups = store.groupEntries(entries, groupBy);
    const maxSeconds = Math.max(...groups.map((g) => g.seconds), 1);

    list.append(el('div.card.report-list', { role: 'list' },
      groups.map((g) => el('div.report-row', { role: 'listitem' },
        el('div.report-row-top', {},
          el('span.color-dot', {
            style: { background: groupBy === 'task' ? 'var(--accent)' : `var(--series-${g.slot || 8})` },
            'aria-hidden': 'true',
          }),
          el('div.report-row-text', {},
            el('span.report-row-label', {}, g.label),
            g.sublabel && el('span.report-row-sub', {}, g.sublabel)
          ),
          // The amount column keeps its width when a group earns nothing
          // (an internal client, non-billable work): dropping the cell
          // let that row's hours slide right, out of line with every
          // other row's.
          el('div.report-row-nums', {},
            el('span.report-row-hours', {}, fmtDuration(g.seconds)),
            el('span.report-row-amount', {}, g.amounts.length > 0 ? fmtMoneyList(g.amounts) : '')
          ),
          // The billing workflow: with a client grouping and unbilled
          // time shown, each client row can become a real invoice...
          groupBy === 'client' && billing === 'unbilled' && g.key !== 'none' && g.entries.length > 0 && el('button.icon-btn.report-mark', {
            html: icon('receipt', 17, 2),
            'aria-label': `为 ${g.label} 创建发票`,
            title: '根据这些工时创建发票',
            onclick: () => openCreateInvoice({ client: store.client(g.key), entries: g.entries }),
          }),
          // ...or plainly flip its shown entries (the pre-invoice flow).
          groupBy === 'client' && billing !== 'all' && g.entries.length > 0 && el('button.icon-btn.report-mark', {
            html: icon(billing === 'unbilled' ? 'checkCheck' : 'reset', 17, 2),
            'aria-label': billing === 'unbilled'
              ? `将 ${g.label} 的已显示工时标记为已开票`
              : `将 ${g.label} 的已显示工时标记为未开票`,
            title: billing === 'unbilled' ? '标记为已开票（锁定费率）' : '标记为未开票（解锁费率）',
            onclick: () => markGroup(g),
          })
        ),
        el('div.report-bar-track', { 'aria-hidden': 'true' },
          el('div.report-bar', {
            style: {
              width: `${Math.max(2, Math.round((g.seconds / maxSeconds) * 100))}%`,
              background: groupBy === 'task' ? 'var(--accent)' : `var(--series-${g.slot || 8})`,
            },
          }))
      ))
    ));
  }

  async function markGroup(g) {
    const invoicing = billing === 'unbilled';
    // Entries an issued invoice covers only reopen by voiding it:
    // unlocking them behind the document's back would corrupt it and
    // put the time back in "unbilled", where it could be billed twice.
    const targets = invoicing ? g.entries : g.entries.filter((e) => !store.invoiceFor(e.id));
    const onInvoices = g.entries.length - targets.length;
    if (!targets.length) {
      toast('这些记录已关联到已开具的发票，请先作废发票后再重新打开。', { icon: 'receipt' });
      return;
    }
    const n = targets.length;
    const ok = await confirmDialog({
      title: invoicing ? `为 ${g.label} 标记已开票？` : `重新打开 ${g.label} 的记录？`,
      message: invoicing
        ? `将把 ${n} 条记录（${fmtDuration(g.seconds)}，${fmtMoneyList(g.amounts, store.settings.currency)}）标记为已开票，并锁定其费率与货币，后续修改不会影响历史账单。`
        : `将把 ${n} 条记录标记为未开票，其费率将解锁并恢复跟随当前费率。${onInvoices ? ` 另有 ${onInvoices} 条记录位于已开具的发票中，仍保持锁定；如需解锁请先作废对应发票。` : ''}`,
      confirmLabel: invoicing ? '标记为已开票' : '标记为未开票',
      danger: false,
    });
    if (!ok) return;
    try {
      const changed = await store.markInvoiced(targets, invoicing);
      /* Undoing a reopen restores what each entry actually held, not a
         fresh markInvoiced: re-marking would re-freeze at today's
         resolution and quietly reprice billed history. Leaving out one of
         the locks does the same damage on its own, so the set comes from
         the store rather than being spelled out again here. */
      const undo = invoicing
        ? () => store.markInvoiced(targets, false)
        : () => store.bulkPatch(targets.map((e) => ({
          id: e.id,
          date: e.date,
          patch: invoiceLocksOf(e),
        })));
      toast(invoicing ? `已标记 ${changed} 条记录为已开票` : `已重新打开 ${changed} 条记录`, {
        icon: 'checkCheck',
        action: {
          label: '撤销',
          onClick: () => undo()
            .catch(() => toast('无法撤销，请检查网络连接', { icon: 'wifiOff' })),
        },
      });
    } catch (err) {
      console.error(err);
      toast('无法更新，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  /* ---------- insights ---------- */

  /* Hand-rolled like every visual in the app: one column per month, the
     tracked total as a light tint of the accent, billable time overlaid
     in the full accent (billable is a subset of tracked, so the overlay
     reads as "how much of the bar earns"). Identity never rides on color
     alone: a legend names the two series and the whole chart carries a
     text summary. */

  const MONTH_SHORT = new Intl.DateTimeFormat('zh-CN', { month: 'short' });
  let insightsSeq = 0;

  async function renderInsights() {
    const seq = ++insightsSeq;
    const today = todayISO();
    const curKey = monthKeyOf(today);
    const monthKeys = Array.from({ length: 12 }, (_, i) => shiftMonth(curKey, i - 11));
    // One fetch covers both the 12-month strip and the year to date:
    // January 1 is never earlier than the strip's first month.
    const entries = await store.entriesBetween(`${monthKeys[0]}-01`, monthDays(curKey).at(-1));
    if (seq !== insightsSeq || mode !== 'insights') return;

    rangeNote.textContent = `${fmtMonth(monthKeys[0])} 至 ${fmtMonth(curKey)}`;

    const cur = store.settings.currency;
    const perMonth = new Map(monthKeys.map((k) => [k, { seconds: 0, billableSeconds: 0, entries: [] }]));
    for (const e of entries) {
      const m = perMonth.get(monthKeyOf(e.date));
      if (!m) continue;
      m.seconds += e.seconds;
      m.billableSeconds += store.billedSeconds(e);
      m.entries.push(e);
    }
    const maxSeconds = Math.max(...[...perMonth.values()].map((m) => m.seconds), 1);
    const twelve = store.totals(entries);

    const year = today.slice(0, 4);
    const ytdEntries = entries.filter((e) => e.date >= `${year}-01-01` && e.date <= today);
    const ytd = store.totals(ytdEntries);
    const ytdAmounts = store.amountsByCurrency(ytdEntries);
    const shares = store.groupEntries(ytdEntries, 'client').filter((g) => g.amount > 0);
    // Share bars and percentages are only honest inside one currency;
    // with several, the split falls back to billable time instead.
    const oneCurrency = new Set(shares.flatMap((g) => g.amounts.map((a) => a.currency))).size <= 1;
    const shareOf = (g) => (oneCurrency ? g.amount : g.billableSeconds);
    // Rank by the same measure the bars and percentages use, or a mixed-
    // currency split would list the rows in one order and draw them in
    // another (a long bar sitting under a short one).
    shares.sort((a, b) => shareOf(b) - shareOf(a));
    const shareTotal = shares.reduce((a, g) => a + shareOf(g), 0) || 1;
    const shareMax = Math.max(...shares.map(shareOf), 1);

    clear(insightsBody);
    insightsBody.append(
      el('h2.section-title', {}, '最近 12 个月'),
      el('div.insight-chart', {
        role: 'img',
        'aria-label': `按月统计的已记录与可计费工时，${fmtMonth(monthKeys[0])} 至 ${fmtMonth(curKey)}：`
          + `共记录 ${fmtDuration(twelve.seconds)}，可计费 ${fmtDuration(twelve.billableSeconds)}，`
          + `合计收入 ${fmtMoneyList(store.amountsByCurrency(entries), cur)}`,
      },
        monthKeys.map((k) => {
          const m = perMonth.get(k);
          return el('div.insight-col', {
            title: `${fmtMonth(k)}：已记录 ${fmtDuration(m.seconds)} · 可计费 ${fmtDuration(m.billableSeconds)} · ${fmtMoneyList(store.amountsByCurrency(m.entries), cur)}`,
          },
            el('span.insight-col-track', {},
              el('span.insight-bar.tracked', {
                style: { height: `${Math.max(m.seconds ? 4 : 2, Math.round((m.seconds / maxSeconds) * 100))}%` },
              }),
              m.billableSeconds > 0 && el('span.insight-bar.billable', {
                style: { height: `${Math.max(3, Math.round((m.billableSeconds / maxSeconds) * 100))}%` },
              })
            ),
            el('span.insight-col-name', {}, MONTH_SHORT.format(dateOf(`${k}-01`)))
          );
        })
      ),
      el('div.insight-legend', { 'aria-hidden': 'true' },
        el('span.insight-legend-item', {}, el('span.legend-dot.tracked', {}), '已记录'),
        el('span.insight-legend-item', {}, el('span.legend-dot.billable', {}), '可计费')
      )
    );

    insightsBody.append(
      el('h2.section-title', {}, `${year} 年至今`),
      el('div.stat-row.stat-row-4', {},
        stat('已记录', fmtDuration(ytd.seconds)),
        stat('可计费', fmtDuration(ytd.billableSeconds)),
        stat('计费率', ytd.seconds > 0 ? `${Math.round((ytd.trackedBillableSeconds / ytd.seconds) * 100)}%` : '—',
          ytd.seconds > 0 && '可计费占总工时比例'),
        stat('总收入', moneyValue(ytdAmounts, cur))
      )
    );

    insightsBody.append(el('h2.section-title', {}, `${year} 年各客户收入占比`));
    if (!shares.length) {
      insightsBody.append(el('div.empty.empty-slim', {},
        el('p', {}, `${year} 年暂无收入记录。`)));
    } else {
      // Native append stringifies false; only real nodes may be passed.
      if (!oneCurrency) {
        insightsBody.append(el('p.search-note', {},
          '各客户使用不同货币计费，因此下方占比按可计费工时对比，金额仍按各自货币显示。'));
      }
      insightsBody.append(
        el('div.card.report-list', { role: 'list' },
          shares.map((g) => el('div.report-row', { role: 'listitem' },
            el('div.report-row-top', {},
              el('span.color-dot', { style: { background: `var(--series-${g.slot || 8})` }, 'aria-hidden': 'true' }),
              el('div.report-row-text', {},
                el('span.report-row-label', {}, g.label)
              ),
              el('div.report-row-nums', {},
                el('span.report-row-hours', {}, fmtMoneyList(g.amounts)),
                el('span.report-row-amount', {}, `${Math.round((shareOf(g) / shareTotal) * 100)}%`)
              )
            ),
            el('div.report-bar-track', { 'aria-hidden': 'true' },
              el('div.report-bar', {
                style: {
                  width: `${Math.max(2, Math.round((shareOf(g) / shareMax) * 100))}%`,
                  background: `var(--series-${g.slot || 8})`,
                },
              }))
          ))
        ));
    }
  }

  /* ---------- invoice list ---------- */

  /* Everything owed to you, in one place: what is open, what is late, and
     how late the oldest of it is, per currency (nothing here is ever
     converted or added across currencies). */
  function outstandingSummary(today) {
    const buckets = store.outstandingByCurrency(today);
    if (!buckets.length) return null;
    const openAmounts = buckets.map((b) => ({ currency: b.currency, amount: b.open }));
    const overdue = buckets.filter((b) => b.overdue > 0);
    const overdueAmounts = overdue.map((b) => ({ currency: b.currency, amount: b.overdue }));
    const oldest = buckets.map((b) => b.oldestOverdue).filter(Boolean).sort()[0] || null;
    const openCount = buckets.reduce((n, b) => n + b.count, 0);
    const overdueCount = buckets.reduce((n, b) => n + b.overdueCount, 0);
    const age = oldest ? Math.abs(daysApart(today, oldest)) : 0;
    return el('div.stat-row', {},
      stat('待收款', moneyValue(openAmounts, store.settings.currency),
        `${openCount} 张未结清发票`),
      stat('已逾期', overdueCount ? moneyValue(overdueAmounts, store.settings.currency) : '—',
        overdueCount ? `${overdueCount} 张已逾期` : '暂无逾期'),
      stat('最长逾期', oldest ? `${age} 天` : '—',
        oldest ? `到期日 ${fmtDay(oldest, { year: true })}` : '暂无逾期')
    );
  }

  /* The unbilled side of what is owed: clients holding tracked time that
     was never invoiced, oldest first, because age is what turns billable
     work into work nobody ends up paying for. */
  function readyToInvoiceSection(ready, today) {
    if (!ready.length) return null;
    const threshold = Number(store.settings.unbilledAgeDays) || 30;
    const wrap = el('div', {},
      el('h2.section-title', {}, '待开票工时'),
      el('div.card.list-card', {}, ready.map((r) => {
        const stale = r.ageDays >= threshold;
        return el('div.entry-row', {},
          el('button.entry-main', {
            type: 'button',
            'aria-label': `为 ${r.client.name} 开票：未开票 ${fmtDuration(r.seconds)}，最早距今 ${r.ageDays} 天`,
            onclick: () => openInvoiceForClient(r.client),
          },
            el('span.color-dot', { style: { background: `var(--series-${r.client.slot || 8})` }, 'aria-hidden': 'true' }),
            el('div.entry-text', {},
              el('div.entry-title', {},
                r.client.name,
                // Age is the signal, so it is said in words, not colour.
                stale && el('span.chip.chip-plain.chip-partial', {}, `已积压 ${r.ageDays} 天`)
              ),
              el('div.entry-sub', {},
                `未开票 ${fmtDuration(r.seconds)} · 最早 ${fmtDay(r.oldest, { year: true })}`
                + (r.count > 1 ? ` · 最新 ${fmtDay(r.newest, { year: true })}` : ''))
            ),
            el('div.entry-nums', {},
              el('div.entry-duration', {}, fmtMoney(r.amount, r.currency)),
              // How much work is waiting, which the age chip and the
              // subtitle do not say anywhere else.
              el('div.entry-amount', {}, `${r.count} 条记录`)
            )
          ),
          el('button.icon-btn.entry-resume', {
            html: icon('receipt', 17, 2),
            'aria-label': `为 ${r.client.name} 创建发票`,
            title: '根据这些工时创建发票',
            onclick: () => openInvoiceForClient(r.client),
          })
        );
      }))
    );
    return wrap;
  }

  async function renderInvoices() {
    const seq = ++invoicesSeq;
    const today = todayISO();
    // Unbilled aging reads month files, so it lands when it lands; the
    // invoices themselves are already in memory and render immediately.
    const ready = await store.readyToInvoice({ now: today }).catch(() => []);
    if (seq !== invoicesSeq || mode !== 'invoices') return;
    clear(invoicesBody);
    const all = [...store.invoices].reverse();
    if (!all.length && !ready.length) {
      rangeNote.textContent = '已开具的发票，按最新优先排序';
      invoicesBody.append(el('div.empty', {},
        el('div.empty-icon', { html: icon('receipt', 26) }),
        el('h3', {}, '暂无发票'),
        el('p', {}, '可在「报表」标签页按客户分组并筛选「未开票」工时来生成发票，或直接在此新建固定费用/报销发票。'),
        el('button.btn.btn-primary', { onclick: () => openNewInvoice() }, '新建发票')
      ));
      return;
    }

    /* The line names what is actually on the screen and nothing else.
       One sentence covered three different states, so a client holding
       unbilled time and no invoice at all was told about "invoices
       waiting to be paid" directly above "No invoices issued yet" — and
       a screen about money is the last place to describe things that are
       not there. */
    const summary = outstandingSummary(today);
    const owed = [
      ready.length > 0 && '待开票工时',
      summary && '待收款发票',
    ].filter(Boolean);
    rangeNote.textContent = owed.length
      ? `应收款项一览：${owed.join('与')}`
      : '所有发票均已结清';
    if (summary) invoicesBody.append(summary);
    const readySection = readyToInvoiceSection(ready, today);
    if (readySection) invoicesBody.append(readySection);
    if (!all.length) {
      invoicesBody.append(el('div.empty.empty-slim', { style: { marginTop: '14px' } },
        el('p', {}, '尚未开具发票，点击上方客户即可为其工时开票。')));
      return;
    }
    invoicesBody.append(el('h2.section-title', {}, '发票列表'));

    /* The filter row only earns its space once there is something to
       filter: one invoice needs no segmented control. */
    if (all.length > 1) {
      const seg = el('div.segmented.seg-scroll', { role: 'group', 'aria-label': '发票状态' });
      const renderSeg = () => {
        clear(seg);
        for (const f of INVOICE_FILTERS) {
          const count = all.filter((inv) => matchesFilter(inv, f.key, today)).length;
          seg.append(el('button', {
            type: 'button',
            className: invoiceFilter === f.key ? 'active' : '',
            'aria-pressed': invoiceFilter === f.key ? 'true' : 'false',
            disabled: count === 0 && invoiceFilter !== f.key,
            onclick: () => {
              if (invoiceFilter === f.key) return;
              invoiceFilter = f.key;
              renderInvoices().catch(console.error);
            },
          }, f.key === 'all' ? f.label : `${f.label} (${count})`));
        }
      };
      renderSeg();
      invoicesBody.append(el('div.invoice-filter-row', {}, seg));
    }

    const shown = all.filter((inv) => matchesFilter(inv, invoiceFilter, today));
    if (!shown.length) {
      invoicesBody.append(el('div.empty.empty-slim', {},
        el('p', {}, invoiceFilter === 'overdue' ? '暂无逾期发票。' : '当前状态下没有发票。')));
      return;
    }

    invoicesBody.append(el('div.card.list-card', {},
      shown.map((inv) => invoiceRow(inv, today))
    ));
  }

  /* What the invoice is made of: hours, or how many manual lines when it
     bills a fixed fee or an expense instead of tracked time. */
  function invoiceSize(inv) {
    if (inv.seconds > 0) return fmtDuration(inv.seconds);
    const n = (inv.lines || []).length;
    return n ? `${n} 项明细` : '—';
  }

  function matchesFilter(inv, filter, today) {
    const state = invoiceState(inv, today);
    if (filter === 'all') return true;
    if (filter === 'paid') return state === 'paid';
    if (filter === 'overdue') return state === 'overdue';
    return state !== 'paid'; // open: everything still owed
  }

  function invoiceRow(inv, today) {
    const client = store.client(inv.clientId);
    const state = invoiceState(inv, today);
    const left = outstandingAmount(inv);
    const paid = paidAmount(inv);
    const due = dueText(inv, today);
    // The sub line answers "when" and "how much is left", in that order,
    // because that is the order the question gets asked.
    const sub = [
      `开票日 ${fmtDay(inv.issueDate, { year: true })}`,
      state === 'paid' ? '已全额结清' : due,
      state === 'partial' ? `待收 ${fmtMoney(left, inv.currency)} / 总额 ${fmtMoney(inv.total, inv.currency)}` : null,
    ].filter(Boolean).join(' · ');

    return el('div.entry-row', {},
      el('button.entry-main', {
        type: 'button',
        'aria-label': `打开发票 ${invoiceNumber(inv.number)}（${inv.billTo.name}，${STATE_LABEL[state]}）`,
        onclick: () => openInvoiceView(inv),
      },
        el('span.color-dot', { style: { background: `var(--series-${client?.slot || 8})` }, 'aria-hidden': 'true' }),
        el('div.entry-text', {},
          el('div.entry-title', {},
            `${invoiceNumber(inv.number)} · ${inv.billTo.name}`,
            // The state is spelled out, never color alone.
            state !== 'open' && el('span', {
              className: `chip chip-plain chip-${state}`,
            }, STATE_LABEL[state])
          ),
          el('div.entry-sub', {}, sub)
        ),
        el('div.entry-nums', {},
          el('div.entry-duration', {}, fmtMoney(inv.total, inv.currency)),
          el('div.entry-amount', {},
            paid > 0 && state !== 'paid' ? `待收 ${fmtMoney(left, inv.currency)}`
              : state !== 'paid' && inv.taxRate > 0 ? `含 ${inv.taxRate}% 税`
                : invoiceSize(inv))
        )
      ),
      // Money in is the action this list exists for, so it sits on the row
      // itself; a settled invoice offers the print it is more likely to
      // need instead.
      state === 'paid'
        ? el('button.icon-btn.entry-resume', {
          html: icon('printer', 17, 2),
          'aria-label': `打印发票 ${invoiceNumber(inv.number)}`,
          title: '打开并打印',
          onclick: () => openInvoiceView(inv),
        })
        : el('button.icon-btn.entry-resume', {
          html: icon('banknote', 17, 2),
          'aria-label': `登记发票 ${invoiceNumber(inv.number)} 的收款`,
          title: '登记收款',
          onclick: () => openPaymentSheet(inv),
        })
    );
  }

  function stat(label, value, sub = null) {
    return el('div.stat-tile', {},
      el('div.stat-label', {}, label),
      el('div.stat-value', {}, value),
      sub && el('div.stat-sub', {}, sub)
    );
  }

  renderModeSeg();
  renderControls();
  store.addEventListener('change', rerender);
  // applyMode rather than rerender: the view can open on any tab, and the
  // panels' hidden flags have to match the one it opened on.
  applyMode();

  root.destroy = () => store.removeEventListener('change', rerender);
  return root;
}
