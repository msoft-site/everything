/**
 * Reports: the three things an auditor, a tax preparer, or counsel asks a
 * cap table for at year end, computed from records the app already holds.
 *
 *  - Stock-based compensation (ASC 718): what every option grant and RSU
 *    award was worth on its grant date, and how much of that cost belongs to
 *    the fiscal period being reported.
 *  - Rule 701: whether the last twelve months of compensatory grants fit the
 *    exemption they were sold under, and whether the enhanced-disclosure
 *    threshold has been crossed.
 *  - Form 3921: one row per ISO exercise in a calendar year, in the shape the
 *    form's boxes ask for, with the deadlines that follow.
 *
 * Each tab keeps its controls out of the part it re-renders, the way the cap
 * table view does, so changing a period never takes focus with it. The
 * period, as-of date, and year are module state so they survive the store-
 * driven re-render a save triggers, and reset when the dataset changes.
 */

import { el, append } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { viewHead, segmented, statTile, holderCell, emptyState } from '../ui/bits.js';
import { openSecurityForm } from '../ui/securityform.js';
import { openCertifyForm } from '../ui/grantactions.js';
import { openReportingForm, MONTH_NAMES } from '../ui/reportingform.js';
import { openValuationForm } from '../ui/valuationform.js';
import { store } from '../lib/store.js';
import {
  reportingOf, expenseReady, expenseReport, fiscalPeriod, fiscalYearOf, fiscalYearsAvailable,
  rule701Report, compensatorySales, form3921Report, RULE_701, DEFAULT_CONTRACT_YEARS,
} from '../lib/reports.js';
import {
  money, moneyWhole, moneyCompact, sharePrice, shares, sharesLabel, dateLong, currencyCode,
} from '../lib/format.js';
import { toCSV, downloadFile, todayISO, round2, monthsBetween } from '../lib/util.js';

const TABS = [
  { value: 'expense', label: '股权激励费用' },
  { value: 'rule701', label: 'Rule 701 合规' },
  { value: 'form3921', label: 'Form 3921 申报' },
];

/* Rule 701's figures are written in US dollars whatever the company banks
   in, so they are printed as dollars rather than run through the company's
   own currency formatter - which would relabel a $1,000,000 floor as
   £1,000,000 and mean something the rule never said. */
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1,
});

let tab = 'expense';
let fyYear = null;
let quarter = 0;
let asOfInput = '';
let year3921 = null;
let epoch = null;

export function reportsView() {
  if (epoch !== store.dataEpoch) {
    epoch = store.dataEpoch;
    fyYear = null;
    quarter = 0;
    asOfInput = '';
    year3921 = null;
  }

  /* One export button for the view; each tab hands it the spreadsheet it
     currently shows, or nothing with the reason on the button. */
  let exporter = null;
  const exportBtn = el('button.btn.btn-ghost', {
    html: icon('download', 15, 2), onclick: () => exporter?.(),
  }, ' 导出 CSV');
  const setExporter = (fn, reason = '暂无可导出的数据') => {
    exporter = fn;
    exportBtn.disabled = !fn;
    if (fn) exportBtn.removeAttribute('title');
    else exportBtn.title = reason;
  };

  const body = el('div');
  const tabs = segmented(TABS, {
    label: '报表类型', value: tab, extraClass: 'seg-scroll',
    onSelect: (value) => { tab = value; render(); },
  });

  function render() {
    const ctx = { setExporter };
    // A tab hands back a node or a list of them; append flattens either.
    body.replaceChildren();
    append(body, [
      tab === 'expense' ? expenseTab(ctx)
        : tab === 'rule701' ? rule701Tab(ctx)
          : form3921Tab(ctx),
    ]);
  }

  render();
  /* The controls stay off the paper: a printed report carried its Export
     button, its tabs, its period pickers and its Edit button, the way no
     other printable page here does. */
  return el('div', {},
    viewHead('财务与合规报表', '股权激励费用、Rule 701 与 Form 3921', el('div.no-print', {}, exportBtn)),
    el('div.no-print', { style: { marginBottom: '14px' } }, tabs),
    body,
    el('p.small.muted', { style: { textAlign: 'center', margin: '18px 0 20px' } },
      '股权架构表仅作管理工具使用，不构成会计、税务或法律意见。重要事项请与您的审计师及法律顾问核实。'));
}

/* ---------- Shared pieces ---------- */

/** The assumptions in force, one row each, with the sheet that edits them. */
function assumptionsCard(rows) {
  const editBtn = el('button.btn.btn-ghost.no-print', {
    html: icon('pencil', 15, 2), onclick: () => openReportingForm(),
    'aria-label': '编辑报表假设',
    dataset: { focusKey: 'reports:assumptions' },
  }, ' 编辑');
  return el('div.settings-card', { style: { marginBottom: '16px' } },
    rows.map(([title, sub], i) => el('div.settings-row', {},
      el('div.grow', {}, el('div.t', {}, title), sub ? el('div.s', {}, sub) : null),
      i === 0 ? editBtn : null)));
}

const th = (label, num = false) => el(num ? 'th.num' : 'th', { scope: 'col' }, label);

function holderLink(stakeholderId, sub = null) {
  const holder = store.stakeholder(stakeholderId);
  return holderCell(holder, sub, {
    href: holder ? `#/stakeholders/${encodeURIComponent(holder.id)}` : null,
  });
}

const holderName = (id) => store.stakeholder(id)?.name || '未知股东';

const plural = (n, unit) => `${n} ${unit}`;

/* replaceChildren() writes a null child out as the word "null"; append()
   skips it, the way every other view here builds optional cards. */
function fill(node, ...children) {
  node.replaceChildren();
  append(node, children);
}

/* ---------- Stock-based compensation ---------- */

function expenseTab({ setExporter }) {
  const db = store.db;
  const reporting = reportingOf(db.company);
  const today = todayISO();
  const awards = db.securities.filter((s) => s.kind === 'option' || s.kind === 'rsu');

  const assumptions = assumptionsCard([
    ['期权估值假设', reporting.volatility > 0
      ? [
        `波动率 ${reporting.volatility}%`,
        `无风险利率 ${reporting.riskFreeRate}%`,
        reporting.expectedTermYears > 0
          ? `预期期限 ${reporting.expectedTermYears} 年`
          : '采用简化法计算预期期限',
      ].join(' · ')
      : '尚未设置波动率与无风险利率'],
    ['费用摊销方式', `${reporting.attribution === 'graded' ? '分批加速摊销（按归属期）' : '直线法摊销（按授予总额）'}`
      + ` · 财年截止于${MONTH_NAMES[reporting.fiscalYearEnd - 1]}`],
  ]);

  if (!awards.length) {
    setExporter(null, '请先授予期权或 RSU');
    return [assumptions, el('div.card', {}, emptyState({
      icon: 'chart',
      title: '暂无可计提费用的激励授予',
      text: '期权授予和 RSU 奖励会在授予日确定公允价值，并在归属期内分摊确认费用。签发一笔授予后，明细将显示于此。',
      cta: '签发证券',
      onCta: () => openSecurityForm(),
    }))];
  }
  if (!expenseReady(db)) {
    setExporter(null, '请先设置估值假设');
    return [assumptions, el('div.card', {}, emptyState({
      icon: 'landmark',
      title: '设置估值假设',
      text: '期权采用 Black-Scholes 模型估值，需要设置预期波动率与无风险利率。您的审计师或 409A 估值机构可提供这两项参数。',
      cta: '设置假设',
      onCta: () => openReportingForm(),
    }))];
  }

  const years = fiscalYearsAvailable(db, today, reporting.fiscalYearEnd);
  if (!years.includes(fyYear)) fyYear = fiscalYearOf(today, reporting.fiscalYearEnd);
  if (!years.includes(fyYear)) fyYear = years[years.length - 1];

  const resultWrap = el('div');

  function renderResult() {
    const period = fiscalPeriod(fyYear, reporting.fiscalYearEnd, quarter);
    const report = expenseReport(db, period);
    const t = report.totals;
    const forfeitedRows = report.rows.filter((r) => r.forfeitedInPeriod > 0).length;
    const code = currencyCode();

    /* Two words per caveat, with the whole sentence on hover and in the CSV:
       a column of full sentences stacked the table three lines tall per row. */
    const FLAG_LABEL = {
      'strike-as-fmv': '以行权价作股价',
      'term-assumed': `默认 ${DEFAULT_CONTRACT_YEARS} 年期限`,
      unvalued: '授予日无 409A',
      'service-at-grant': '默认授予日起算服务期',
    };
    /* What the cumulative column is through: the period's end, which is
       ahead of today for the current fiscal year, behind it for an earlier
       one - and "to date" only when the two coincide. Said either way, since
       a past period's figure is not what has been recognized by today. */
    const recognized = period.end > today ? '期末累计已确认'
      : period.end < today ? '截至期末已确认' : '截至今日已确认';
    const rows = report.rows.map((r) => {
      const s = r.security;
      const caveats = r.flags.map((f, i) => el('div.small.muted', { title: r.notes[i] || null }, FLAG_LABEL[f] || f));
      /* One line per forfeiture, with its size: "Forfeited Jun 1" on a
         grant that lost 10,000 of 90,000 read as the whole award gone, and
         a second cancellation was filed under the first one's date. The
         period's own forfeitures are the ones flagged. */
      for (const f of r.forfeitures) {
        const inPeriod = f.date >= period.start && f.date <= period.end;
        caveats.push(el(`div.small${inPeriod ? '.warn' : '.muted'}`, {},
          `${dateLong(f.date)} 失效 ${shares(f.quantity)} 股`));
      }
      return el('tr', {},
        el('td', {}, holderLink(r.stakeholderId)),
        el('td', { style: { minWidth: '170px' } },
          el('div', {}, el('span.kind-pill', {}, s.kind === 'rsu' ? 'RSU' : '期权'), ` ${s.label}`),
          caveats),
        el('td', { style: { whiteSpace: 'nowrap' } }, dateLong(r.granted)),
        el('td.num', {}, shares(r.units)),
        el('td.num', {}, r.perUnit === null ? el('span.warn', {}, '未估值') : sharePrice(r.perUnit)),
        el('td.num', {}, money(r.fairValue)),
        el(`td.num${r.expense < -0.005 ? '.neg' : ''}`, {}, money(r.expense)),
        el('td.num', {}, money(r.cumulative)),
        el('td.num', {}, money(r.unrecognized)));
    });

    fill(resultWrap,
      el('div.stat-grid', {},
        statTile({
          label: `本期费用 · ${period.label}`, icon: 'coins',
          value: moneyCompact(t.expense),
          sub: forfeitedRows
            ? `${money(t.expense)} · 本期有 ${plural(forfeitedRows, '笔失效冲回')}`
            : `${money(t.expense)} · ${dateLong(period.start)} 至 ${dateLong(period.end)}`,
        }),
        /* The current fiscal year is the default period and runs past
           today, so the figure is what will have been recognized by its end,
           not what has been: a "to date" tile through a future date said
           otherwise. */
        statTile({
          label: recognized, icon: 'check',
          value: moneyCompact(t.cumulative),
          sub: period.end > today
            ? `截至 ${dateLong(period.end)} · 距期末尚余 ${plural(Math.max(1, monthsBetween(today, period.end)), '个月')}`
            : `截至 ${dateLong(period.end)}`,
        }),
        statTile({
          label: '未确认费用', icon: 'clock',
          value: moneyCompact(t.unrecognized),
          sub: t.unrecognized > 0
            ? `加权平均剩余 ${t.remainingYears.toFixed(1)} 年`
            : report.rows.length ? '全部已授予激励费用已确认完毕'
              : `截至 ${dateLong(period.end)} 尚无激励授予`,
        }),
        statTile({
          label: '授予日公允价值', icon: 'pie',
          value: moneyCompact(t.fairValue),
          sub: `截至期末共授予 ${plural(report.rows.length, '笔激励')}`,
        })),
      el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': '股权激励费用明细表' },
        el('table.data', { style: { minWidth: '900px' } },
          el('caption.visually-hidden', {}, `股权激励费用明细（${period.label}）`),
          el('thead', {}, el('tr', {},
            th('持有人'), th('授予项目'), th('授予日'), th('股数', true),
            th('单位公允价值', true), th('授予日总价值', true),
            th(`${period.label} 费用`, true), th(recognized, true), th('未确认费用', true))),
          el('tbody', {}, rows.length ? rows : el('tr', {}, el('td.muted', { colSpan: 9 },
            `截至 ${dateLong(period.end)} 尚无激励授予`))),
          el('tfoot', {}, el('tr', {},
            el('td', { colSpan: 5 }, '合计'),
            el('td.num', {}, money(t.fairValue)),
            el(`td.num${t.expense < -0.005 ? '.neg' : ''}`, {}, money(t.expense)),
            el('td.num', {}, money(t.cumulative)),
            el('td.num', {}, money(t.unrecognized)))))),
      el('p.small.muted', { style: { marginTop: '12px' } },
        '授予日公允价值计算规则：期权采用 Black-Scholes 模型（以授予日生效的 409A 估值作标的股价，假设无股息），RSU 直接采用授予日 409A 估值。'
        + `若未单独设定预期期限，则按简化法测算；未设到期日的授予默认按 ${DEFAULT_CONTRACT_YEARS} 年合同期计算。费用自授予日起开始分摊，作废或失效时将冲回未归属部分的累计费用。`
        + `本表暂未包含条款修改/重新定价、业绩归属条件、RSU 流动性触发条件及税务影响。金额单位：${code}。`));

    // Nothing to hand anyone for a period with no awards: the file would be
    // a header and a row of zeros.
    setExporter(report.rows.length ? () => exportExpense(report, period, reporting) : null,
      `截至 ${dateLong(period.end)} 尚无激励授予`);
  }

  /* Named after the caption it sits beside, the way the cap table's date
     field starts with "As of": the bar's one visible word is "Period", and a
     select announced as "Fiscal year" alone had no name a voice-control user
     could read off the screen. */
  const yearSelect = el('select.select', {
    'aria-label': '会计期间，财年',
    onchange: (e) => { fyYear = Number(e.target.value); renderResult(); },
  }, years.map((y) => el('option', { value: String(y), selected: y === fyYear }, `FY${y}`)));
  const quarterSeg = segmented([
    { value: 0, label: '全年' },
    { value: 1, label: 'Q1' }, { value: 2, label: 'Q2' }, { value: 3, label: 'Q3' }, { value: 4, label: 'Q4' },
  ], {
    label: '会计期间', value: quarter, extraClass: 'seg-scroll',
    onSelect: (value) => { quarter = value; renderResult(); },
  });

  renderResult();
  return [
    assumptions,
    el('div.asof-bar.no-print', {},
      el('span.small.muted.asof-label', {}, '会计期间'),
      el('div.select-wrap', {}, yearSelect),
      quarterSeg),
    resultWrap,
  ];
}

function exportExpense(report, period, reporting) {
  const code = currencyCode();
  const term = reporting.expectedTermYears > 0 ? `预期期限 ${reporting.expectedTermYears} 年` : '简化法预期期限';
  const rows = [
    [`${store.company.name || '公司'} - 股权激励费用 (ASC 718) - ${period.label} - ${period.start} 至 ${period.end} - 币种 ${code}`],
    [`估值假设：波动率 ${reporting.volatility}%，无风险利率 ${reporting.riskFreeRate}%，${term}，${reporting.attribution === 'graded' ? '分批加速摊销' : '直线法摊销'}，失效按实际发生冲回`],
    [],
    ['持有人', '授予项目', '类型', '授予日', '股数', `单位公允价值 (${code})`, `授予日公允价值 (${code})`,
      `${period.label} 费用 (${code})`, `截至 ${period.end} 累计已确认 (${code})`, `未确认费用 (${code})`,
      '剩余摊销年限', '失效日期', '备注'],
  ];
  for (const r of report.rows) {
    rows.push([
      holderName(r.stakeholderId),
      r.security.label,
      r.security.kind === 'rsu' ? 'RSU' : (r.security.optionType === 'iso' ? '期权 (ISO)' : '期权 (NSO)'),
      r.granted,
      r.units,
      r.perUnit === null ? '' : r.perUnit.toFixed(4),
      r.fairValue.toFixed(2),
      /* A number, not a fixed-decimal string: the expense is the one column
         here that can be negative (a forfeiture reversal), and the CSV
         writer prefixes a string that opens with a minus sign with an
         apostrophe to defuse formulas - which would turn the figure into
         text a spreadsheet cannot sum. */
      round2(r.expense),
      r.cumulative.toFixed(2),
      r.unrecognized.toFixed(2),
      r.unrecognized > 0 ? r.remainingYears.toFixed(2) : '',
      r.forfeitures.map((f) => `${f.date} (${f.quantity})`).join('; '),
      r.notes.join('; '),
    ]);
  }
  const t = report.totals;
  rows.push(['合计', '', '', '', '', '', t.fairValue.toFixed(2), round2(t.expense), t.cumulative.toFixed(2),
    t.unrecognized.toFixed(2), t.unrecognized > 0 ? t.remainingYears.toFixed(2) : '', '', '']);
  downloadFile(`stock-comp-${period.label.replace(/\s+/g, '-')}.csv`, toCSV(rows), 'text/csv');
}

/* ---------- Rule 701 ---------- */

function rule701Tab({ setExporter }) {
  const db = store.db;
  const reporting = reportingOf(db.company);
  const today = todayISO();
  const asOf = () => asOfInput || today;

  const assumptions = assumptionsCard([
    ['总资产', reporting.totalAssets > 0
      ? `上一财年末总资产 ${moneyWhole(reporting.totalAssets)} · 财年截止于${MONTH_NAMES[reporting.fiscalYearEnd - 1]}`
      : `尚未设置（将跳过总资产 15% 上限测试）· 财年截止于${MONTH_NAMES[reporting.fiscalYearEnd - 1]}`],
  ]);

  if (!compensatorySales(db).length) {
    setExporter(null, '暂无可申报的薪酬性股权授予记录');
    return [assumptions, el('div.card', {}, emptyState({
      icon: 'landmark',
      title: '暂无薪酬性股权授予',
      text: 'Rule 701 统计授予员工和顾问的期权（按行权价）、RSU（按 409A 估值）以及直接售股。签发一笔后，滚动 12 个月的数据将显示于此。',
      cta: '签发证券',
      onCta: () => openSecurityForm(),
    }))];
  }

  const resultWrap = el('div');

  function renderResult() {
    const report = rule701Report(db, { asOf: asOf() });
    const { limits, passes } = report;
    const foreign = report.currency !== 'USD';
    const via = passes.floor ? `低于 ${usd.format(RULE_701.floor)} 豁免下限`
      : passes.assets ? '低于总资产的 15%'
        : passes.classShares ? '低于该类别已发行股本的 15%'
          : '已超出全部上限';

    const check = (ok, text, detail) => el('div.activity-item', {},
      el(`span.activity-ic${ok === null ? '' : ok ? '.pos' : '.neg'}`, {
        html: icon(ok === null ? 'info' : ok ? 'check' : 'x', 15, 2.2),
      }),
      el('span.grow', {}, el('div', {}, text), detail ? el('div.small.muted', {}, detail) : null),
      el(`span.activity-time${ok === false ? '.warn' : ''}`, {}, ok === null ? '未设置' : ok ? '符合' : '已超出'));

    const salesRows = report.sales.map((s) => el('tr', {},
      el('td', {}, dateLong(s.date)),
      el('td', {}, holderLink(s.stakeholderId)),
      el('td', {},
        el('span.kind-pill', {}, s.security.kind === 'option' ? '期权' : s.security.kind === 'rsu' ? 'RSU' : '股份'),
        ` ${s.security.label}`),
      el('td.num', {}, shares(s.shares)),
      el('td.num', {}, s.price === null ? el('span.warn', {}, '授予日无 409A') : money(s.price)),
      el('td', {}, s.basis === 'strike' ? '授予日行权价' : s.basis === 'fmv' ? '授予日 409A 估值' : '发行价')));

    const flagged = report.history.filter((h) => !h.compliant || h.disclosureRequired);

    fill(resultWrap,
      el('div.stat-grid', {},
        statTile({
          label: '近 12 个月累计发售总额', icon: 'coins',
          value: moneyCompact(report.salesPrice),
          sub: `${sharesLabel(report.sharesSold)} · ${dateLong(report.windowStart)} 至 ${dateLong(report.asOf)}`,
        }),
        statTile({
          label: '豁免合规状态', icon: 'shield',
          value: report.compliant ? '符合' : '已超出',
          sub: via,
        }),
        statTile({
          label: '增强披露门槛', icon: 'alert',
          value: report.disclosureRequired ? '已触发' : usdCompact.format(Math.max(0, RULE_701.disclosure - report.salesPrice)),
          sub: report.disclosureRequired
            ? '需向每位受让人提供财务报表与风险因素披露'
            : `距离任意 12 个月 ${usdCompact.format(RULE_701.disclosure)} 门槛的剩余额度`,
        }),
        report.peak ? statTile({
          label: '历史滚动 12 个月峰值', icon: 'trending-up',
          value: moneyCompact(report.peak.salesPrice),
          sub: `截至 ${dateLong(report.peak.date)} 的 12 个月`,
        }) : null),

      el('div.card', { style: { marginBottom: '16px' } },
        el('h2.card-title', {}, '合规上限测试'),
        el('p.card-sub', { style: { marginBottom: '6px' } },
          '满足以下任意一项即可。按规则要求，已发行股份类别按上一财年末口径计量'),
        el('div.activity-list', {},
          check(passes.floor, `任意 12 个月不超过 ${usd.format(RULE_701.floor)}`,
            `累计发售总价 ${money(report.salesPrice)}`),
          check(limits.assets === null ? null : passes.assets, '不超过总资产的 15%',
            limits.assets === null
              ? '请在报表假设中录入总资产以启用此项测试'
              : `上限 ${moneyWhole(limits.assets)}，当前已发售 ${money(report.salesPrice)}`),
          check(passes.classShares, '不超过该类别已发行股本的 15%',
            `上限 ${sharesLabel(limits.classShares)}，当前已发售 ${shares(report.sharesSold)} 股 · `
            + `截至 ${dateLong(report.measuredAt)} 已发行 ${shares(report.classOutstanding)} 股（含认股权证，不含 Rule 701 期权）`)),
        foreign ? el('p.small.warn', { style: { marginTop: '10px' } },
          `当前数据币种为 ${report.currency}，而 Rule 701 法定门槛以美元计价，此处未做汇率换算。`) : null,
        report.unpriced > 0 ? el('p.small.warn', { style: { marginTop: '10px' } },
          `统计窗口内有 ${plural(report.unpriced, '笔 RSU')} 在授予日无有效 409A 估值，上述金额暂按 0 计入。`) : null),

      el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': '薪酬性股权发售明细表' },
        el('table.data', { style: { minWidth: '720px' } },
          el('caption.visually-hidden', {}, `截至 ${report.asOf} 的 12 个月薪酬性股权发售明细`),
          el('thead', {}, el('tr', {},
            th('日期'), th('持有人'), th('证券'), th('股数', true), th('发售总价', true), th('计量依据'))),
          el('tbody', {}, salesRows.length ? salesRows : el('tr', {}, el('td.muted', { colSpan: 6 },
            '该统计窗口内无薪酬性股权发售记录'))),
          el('tfoot', {}, el('tr', {},
            el('td', { colSpan: 3 }, '近 12 个月合计'),
            el('td.num', {}, shares(report.sharesSold)),
            el('td.num', {}, money(report.salesPrice)),
            el('td', {}, ''))))),

      flagged.length ? el('div.card', { style: { marginTop: '16px' } },
        el('h2.card-title', {}, '需关注的统计窗口'),
        el('p.card-sub', { style: { marginBottom: '6px' } },
          'Rule 701 适用于任意连续 12 个月期间，因此每笔发售日都会形成一个滚动窗口'),
        el('div.activity-list', {}, flagged.map((h) => el('div.activity-item', {},
          el('span.activity-ic.neg', { html: icon('alert', 15, 2.2) }),
          el('span.grow', {}, `截至 ${dateLong(h.date)} 的 12 个月 · ${money(h.salesPrice)} · ${sharesLabel(h.sharesSold)}`),
          el('span.activity-time.warn', {}, [
            !h.compliant ? '超出全部上限' : null,
            h.disclosureRequired ? '需增强披露' : null,
          ].filter(Boolean).join(' · ')))))) : null,

      el('p.small.muted', { style: { marginTop: '12px' } },
        '期权按授予日行权价计量（而非行权日）；RSU 按授予日生效的 409A 估值计量；直接向员工及顾问出售的股份按发行价计量。'
        + '创始人股份与机构融资轮次不计入薪酬性发售；SAFE 与可转债在定价融资前无明确股数，因此不计入已发行类别基数。'
        + '一旦超出增强披露门槛，期权持有人必须在行权前的合理时间内收到财务与风险披露文件。'));

    setExporter(() => exportRule701(report));
  }

  // Said when the date moves, as the cap table's as-of date is: the report
  // rebuilt under a screen reader with nothing to say which window it covers.
  const status = el('div.visually-hidden', { role: 'status', 'aria-live': 'polite' });
  const setAsOf = (value) => {
    // A keystroke inside the year, not a date - see the cap table's as-of field.
    if (value && !/^(19|2\d)\d\d-\d\d-\d\d$/.test(value)) return;
    asOfInput = value && value !== today ? value : '';
    dateInput.value = asOf();
    status.textContent = asOfInput ? `截至 ${dateLong(asOfInput)} 的 12 个月` : '截至今日的 12 个月';
    /* The button hides itself once today is back in force, and a hidden
       control cannot hold focus: pressed by keyboard, it dropped focus on
       the document body. The date field it puts right is where focus goes. */
    if (!asOfInput && document.activeElement === todayBtn) dateInput.focus();
    todayBtn.hidden = !asOfInput;
    renderResult();
  };
  const dateInput = el('input.input.asof-input', {
    type: 'date', value: asOf(), 'aria-label': '12 个月统计截止日期',
    onchange: (e) => setAsOf(e.target.value),
  });
  /* Built once and shown only while a past date is in force: deciding at
     build time left the way back invisible after the first date picked. */
  const todayBtn = el('button.btn.btn-ghost', {
    hidden: !asOfInput, onclick: () => setAsOf(''),
  }, '回到今日');

  renderResult();
  return [
    assumptions,
    el('div.asof-bar.no-print', {},
      el('span.small.muted.asof-label', {}, '统计截止日（近 12 个月）'),
      dateInput,
      todayBtn),
    status,
    resultWrap,
  ];
}

function exportRule701(report) {
  const code = currencyCode();
  const { limits, passes } = report;
  const rows = [
    [`${store.company.name || '公司'} - Rule 701 - 截至 ${report.asOf} 的 12 个月 (${report.windowStart} 至 ${report.asOf}) - 币种 ${code}`],
    [`累计发售总价 ${report.salesPrice.toFixed(2)}；累计发售股数 ${report.sharesSold}；`
      + `${usd.format(RULE_701.floor)} 豁免下限${passes.floor ? '符合' : '超出'}；`
      + `总资产 15% 上限${limits.assets === null ? '未设置' : `${limits.assets.toFixed(2)}（${passes.assets ? '符合' : '超出'}）`}；`
      + `已发行类别 15% 上限 ${limits.classShares} 股（${report.measuredAt} 已发行 ${report.classOutstanding} 股）${passes.classShares ? '符合' : '超出'}；`
      + `增强披露门槛 ${usd.format(RULE_701.disclosure)} ${report.disclosureRequired ? '已触发' : '未触发'}`],
    [],
    ['日期', '持有人', '证券', '类型', '股数', `发售总价 (${code})`, '计量依据'],
  ];
  for (const s of report.sales) {
    rows.push([
      s.date,
      holderName(s.stakeholderId),
      s.security.label,
      s.security.kind === 'option' ? '期权' : s.security.kind === 'rsu' ? 'RSU' : '股份',
      s.shares,
      s.price === null ? '' : s.price.toFixed(2),
      s.basis === 'strike' ? '授予日行权价' : s.basis === 'fmv' ? '授予日 409A 估值' : '发行价',
    ]);
  }
  if (report.history.length) {
    rows.push([], ['各发售日对应的滚动 12 个月窗口'],
      ['窗口截止日', `发售总价 (${code})`, '发售股数', '是否符合上限', '是否需增强披露']);
    for (const h of report.history) {
      rows.push([h.date, h.salesPrice.toFixed(2), h.sharesSold, h.compliant ? '是' : '否', h.disclosureRequired ? '是' : '否']);
    }
  }
  downloadFile(`rule-701-${report.asOf}.csv`, toCSV(rows), 'text/csv');
}

/* ---------- Form 3921 ---------- */

function form3921Tab({ setExporter }) {
  const db = store.db;
  const today = todayISO();
  const thisYear = Number(today.slice(0, 4));
  const all = form3921Report(db, { year: thisYear });

  if (!all.years.length && !all.undated.length) {
    setExporter(null, '暂无需要申报的 ISO 行权记录');
    return el('div.card', {}, emptyState({
      icon: 'landmark',
      title: '暂无 ISO 行权记录',
      text: '激励性股票期权 (ISO) 每次行权均需申报 Form 3921。将期权授予标记为 ISO 并签发对应的行权股份凭证后，申报明细将显示于此。',
    }));
  }

  /* The year the form is most likely wanted for: this one while it has
     exercises, otherwise the latest that does - which in January is last
     year, with the filing due at the end of the month. */
  const years = [...new Set([...all.years, thisYear])].sort((a, b) => a - b);
  if (!years.includes(year3921)) {
    year3921 = all.years.includes(thisYear) || !all.years.length ? thisYear : all.years[all.years.length - 1];
  }

  const resultWrap = el('div');

  function renderResult() {
    const report = form3921Report(db, { year: year3921 });
    const d = report.deadlines;
    const furnishPast = today > d.furnish;

    const rows = report.rows.map((r) => el('tr', {},
      el('td', {}, holderLink(r.stakeholderId, store.stakeholder(r.stakeholderId)?.email || null)),
      el('td', {}, el('div', {}, r.grant.label), el('div.small.muted', {}, `授予于 ${dateLong(r.grantDate)}`)),
      el('td', {}, dateLong(r.exerciseDate), r.early ? el('div.small.muted', {}, '提前行权') : null),
      el('td.num', {}, sharePrice(r.strike)),
      el('td.num', {}, r.fmv === null ? el('span.warn', {}, '无 409A 估值') : sharePrice(r.fmv)),
      el('td.num', {}, shares(r.shares)),
      el('td', {}, r.certificate.label)));

    fill(resultWrap,
      el('div.stat-grid', {},
        statTile({
          label: `${report.year} 年 ISO 行权笔数`, icon: 'file-text',
          value: String(report.rows.length),
          sub: report.rows.length ? '每位持有人每次行权对应一份 Form 3921' : '该年度暂无需要申报的记录',
        }),
        statTile({
          label: '行权转让股数', icon: 'table',
          value: shares(report.shares),
          sub: '第 5 栏（全部行权合计）',
        }),
        statTile({
          label: '向持有人提供 Copy B 截止日', icon: 'calendar',
          value: dateLong(d.furnish),
          sub: report.rows.length && furnishPast ? '尚未收到的持有人已逾期' : '发送给每位行权持有人',
        }),
        statTile({
          label: '向 IRS 申报 Copy A 截止日', icon: 'landmark',
          value: dateLong(d.filePaper),
          sub: `纸质申报 · 电子申报截止 ${dateLong(d.fileElectronic)}`,
        })),

      report.missingFmv > 0 ? el('div.card', { style: { marginBottom: '16px' } },
        el('div.row', { style: { justifyContent: 'space-between', flexWrap: 'wrap' } },
          el('div.grow', {},
            el('div', { style: { fontWeight: 560 } },
              `有 ${plural(report.missingFmv, '笔行权')} 在行权日缺少有效的 409A 估值`),
            el('div.small.muted', {}, '第 4 栏需填写行权当日的每股公允市场价值，请补录覆盖该日期的 409A 估值。')),
          el('button.btn.btn-ghost.no-print', { html: icon('scale', 15, 2), onclick: () => openValuationForm() }, ' 记录 409A 估值'))) : null,

      el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': 'Form 3921 申报明细表' },
        el('table.data', { style: { minWidth: '780px' } },
          el('caption.visually-hidden', {}, `${report.year} 年 Form 3921 明细`),
          el('thead', {}, el('tr', {},
            th('持有人'), th('授予 · 第 1 栏'), th('行权 · 第 2 栏'), th('行权价 · 第 3 栏', true),
            th('行权日 FMV · 第 4 栏', true), th('股数 · 第 5 栏', true), th('股份凭证'))),
          el('tbody', {}, rows.length ? rows : el('tr', {}, el('td.muted', { colSpan: 7 },
            `${report.year} 年暂无 ISO 行权记录`))),
          rows.length ? el('tfoot', {}, el('tr', {},
            el('td', { colSpan: 5 }, `共 ${plural(report.rows.length, '笔行权')}`),
            el('td.num', {}, shares(report.shares)),
            el('td', {}, ''))) : null)),

      report.undated.length ? el('div.card', { style: { marginTop: '16px' } },
        el('h2.card-title', {}, '尚未签发凭证的行权记录'),
        el('p.card-sub', { style: { marginBottom: '6px' } },
          '以下行权仅记录在期权授予上，尚无具体行权日期与实付金额。签发股份凭证后即可归入对应年度申报'),
        el('div.activity-list', {}, report.undated.map((u) => el('div.activity-item', {},
          el('span.activity-ic.neg', { html: icon('alert', 15, 2.2) }),
          el('span.grow', {}, `${u.grant.label} · ${holderName(u.grant.stakeholderId)} 已行权 ${shares(u.quantity)} 股`),
          /* The one action that resolves the row: the grant's own edit sheet
             has no exercise fields, so "Open" led nowhere. */
          el('button.btn.btn-ghost.no-print', {
            title: '为此笔行权签发股份凭证',
            onclick: () => openCertifyForm(u.grant),
          }, '签发凭证'))))) : null,

      el('p.small.muted', { style: { marginTop: '12px' } },
        '第 3 栏为凭证签发时的行权价，第 4 栏为行权日生效的 409A 估值；若由公司直接转让股份，第 6 栏留空。'
        + '公司 EIN 及每位持有人的纳税人识别号与地址需从薪酬/人事档案中补充。NSO 行权不通过 Form 3921 申报，其行权价差直接计入薪酬所得。'));

    setExporter(report.rows.length ? () => exportForm3921(report) : null, `${report.year} 年暂无 ISO 行权记录`);
  }

  const yearSelect = el('select.select', {
    'aria-label': '日历年度',
    onchange: (e) => { year3921 = Number(e.target.value); renderResult(); },
  }, years.map((y) => el('option', { value: String(y), selected: y === year3921 }, `${y} 年`)));

  renderResult();
  return [
    el('div.asof-bar.no-print', {},
      el('span.small.muted.asof-label', {}, '日历年度'),
      el('div.select-wrap', {}, yearSelect)),
    resultWrap,
  ];
}

function exportForm3921(report) {
  const code = currencyCode();
  const rows = [
    [`${store.company.name || '公司'} - Form 3921 - ${report.year} 年 ISO 行权明细 - 币种 ${code}`],
    [`向持有人提供 Copy B 截止日：${report.deadlines.furnish}；向 IRS 申报 Copy A 截止日：纸质 ${report.deadlines.filePaper} / 电子 ${report.deadlines.fileElectronic}`],
    [],
    ['持有人', '邮箱', '第 1 栏 期权授予日', '第 2 栏 期权行权日',
      `第 3 栏 每股行权价 (${code})`, `第 4 栏 行权日每股公允价值 (${code})`,
      '第 5 栏 转让股数', '期权授予', '股份凭证', '是否提前行权'],
  ];
  for (const r of report.rows) {
    const holder = store.stakeholder(r.stakeholderId);
    rows.push([
      holder?.name || '未知股东',
      holder?.email || '',
      r.grantDate,
      r.exerciseDate,
      r.strike.toFixed(4),
      r.fmv === null ? '' : r.fmv.toFixed(4),
      r.shares,
      r.grant.label,
      r.certificate.label,
      r.early ? '是' : '否',
    ]);
  }
  downloadFile(`form-3921-${report.year}.csv`, toCSV(rows), 'text/csv');
}
