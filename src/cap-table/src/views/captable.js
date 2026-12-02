import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { viewHead, holderCell, emptyState, segmented, flagInvalid } from '../ui/bits.js';
import { toast } from '../ui/toast.js';
import { openSecurityForm } from '../ui/securityform.js';
import { splitsSincePhrase } from '../ui/split.js';
import { store } from '../lib/store.js';
import {
  sharesOutstanding, fullyDiluted, optionsDiluted, convertibles,
  convertibleValue, countsInDiluted, dilutedShares,
  grantDiluted, certifiedByGrant, dbAsOf, issuanceHistory, isISO, isClosed,
  ownershipByStakeholder, ownershipByClass, capitalRaised, impliedValuation,
  currentFMV, rsuDiluted, certifiedByRsu, rsusDiluted, certifiedIndexes, planBalances, poolRows,
} from '../lib/captable.js';
import {
  shares, sharesLabel, pct, money, moneyWhole, sharePrice, dateLong, dateShort, currencyCode, decimalValue,
} from '../lib/format.js';
import { toCSV, downloadFile, todayISO } from '../lib/util.js';

/* Module-level so the toggles survive store-driven re-renders.
   `asOfInput` is empty for "today" rather than today's date, so leaving the
   view open overnight doesn't quietly turn into a historical view. */
let base = 'diluted';        // 'outstanding' | 'diluted'
let includePool = true;
let asOfInput = '';
/* The basis and the pool toggle mean the same thing in any company, so they
   travel. The as-of date does not: it was picked against one dataset's own
   history. Carried across a company switch, a wipe, or an import, a cap table
   opened for the first time renders as a snapshot of a date out of someone
   else's past - and its empty state loses the "issue a security" way out,
   because it reads as "nothing had been issued yet" on that date instead of
   "no securities yet". */
let asOfEpoch = null;

/* How many financing dates the jump strip offers before it just gets long. */
const HISTORY_CHIPS = 8;

/* The print report is built just-in-time: beforeprint fires for the Print
   button's window.print() and for the browser's own print command alike.
   One listener, pointed at the live view - building the report during
   ordinary renders would add two ownership tables' worth of work (and a DOM
   row per holder) to every keystroke, for a document nobody sees on screen. */
let prepareReport = null;
window.addEventListener('beforeprint', () => prepareReport?.());

export function capTableView() {
  if (asOfEpoch !== store.dataEpoch) {
    asOfEpoch = store.dataEpoch;
    asOfInput = '';
  }
  const tableWrap = el('div');
  /* A change of date rebuilds the table under a field or chip that keeps
     focus, so a screen reader heard the press and nothing of the snapshot it
     opened. Set only when the date moves; the page's arrival has its heading. */
  const status = el('div.visually-hidden', { role: 'status', 'aria-live': 'polite' });
  /* The board-ready report: only on paper, where the interactive view - one
     basis at a time, controls, scroll containers - would make a poor
     document. Built when printing starts, so it always reflects the as-of
     date and pool toggle in force when the user hits print. */
  const reportWrap = el('div.print-only');
  const root = el('div');

  const asOfDate = () => asOfInput || todayISO();

  // Whether the last render found nothing outstanding on the date in force.
  let nothingToReport = false;
  prepareReport = () => {
    // A newer view instance (or another view entirely) may own the page now.
    if (!root.isConnected) return;
    const asOf = asOfDate();
    const db = dbAsOf(store.db, asOf);
    /* The browser's own print command bypasses the disabled Print button: on
       a cap table with nothing to report it printed the zero summary over two
       tables of column headings. The sentence the view shows goes on paper. */
    if (!db.securities.length || nothingToReport) {
      reportWrap.replaceChildren(el('p', {}, asOfInput
        ? (db.securities.length ? `截至 ${dateLong(asOf)} 无有效存续证券。` : `截至 ${dateLong(asOf)} 尚未签发任何证券。`)
        : (db.securities.length ? '当前无有效存续证券。' : '尚未签发任何证券。')));
      return;
    }
    reportWrap.replaceChildren(...buildReport(db, asOf, { includePool }));
  };

  function denominator(db) {
    return base === 'outstanding'
      ? sharesOutstanding(db.securities)
      : fullyDiluted(db.securities, db.company, { includePool });
  }

  function render() {
    const asOf = asOfDate();
    const db = dbAsOf(store.db, asOf);
    tableWrap.replaceChildren();

    const hidden = store.db.securities.length - db.securities.length;
    if (asOfInput) {
      const units = unitsNote(store.db.company, asOf);
      tableWrap.append(el('div.sample-banner', {},
        el('span.sample-banner-ic', { html: icon('clock', 14, 2.2) }),
        el('span.grow', {}, [
          `基准日：${dateLong(asOf)}`,
          hidden > 0
            ? `已排除此后签发的 ${hidden} 项证券`
            : '归属进度与应计利息均已计算至该日',
          units,
        ].filter(Boolean).join(' · ')),
        el('button', { onclick: () => { setAsOf(''); dateInput.focus(); } }, '返回今日')));
    } else if (hidden > 0) {
      tableWrap.append(el('div.sample-banner', {},
        el('span.sample-banner-ic', { html: icon('clock', 14, 2.2) }),
        el('span.grow', {},
          `另有 ${hidden} 项证券签发日期晚于今日，暂未计入当前统计`)));
    }

    if (!db.securities.length) {
      syncActions(db, asOf);
      tableWrap.append(el('div.card', {}, asOfInput && store.db.securities.length
        ? emptyState({
          icon: 'clock',
          title: '该日期时尚未签发证券',
          text: `${dateLong(asOf)} 尚无在档证券。请选择更晚日期以查看股权架构表演变。`,
        })
        : hidden > 0
          ? emptyState({
            icon: 'clock',
            title: '当前尚无生效证券',
            text: `在档的全部 ${hidden} 项证券日期均晚于今日，因此股权架构表目前为空。可在“证券明细”中查看。`,
          })
          : emptyState({
            icon: 'table',
            title: '暂无证券记录',
            text: '签发创始人股份、授予期权或登记 SAFE 后，系统将自动生成完整股权架构表。',
            cta: '签发证券',
            onCta: () => openSecurityForm(),
          })));
      return;
    }

    const total = denominator(db);
    const rows = [];

    /* Share classes, in creation order, each as its own section. Closed
       certificates are history, not holdings - their successors are the
       rows that count. */
    for (const cls of db.classes) {
      const certs = db.securities.filter((s) => s.kind === 'shares' && s.classId === cls.id && !isClosed(s));
      if (!certs.length) continue;
      const classTotal = certs.reduce((a, s) => a + s.quantity, 0);
      rows.push(el('tr.section-row', {}, el('td', { colSpan: 5 },
        `${cls.name} · ${sharesLabel(classTotal)}`)));
      for (const s of [...certs].sort((a, b) => b.quantity - a.quantity)) {
        rows.push(certRow(db, s, s.quantity, total));
      }
    }

    /* Option grants (count toward the diluted base only). Grants that are
       fully cancelled or fully exercised into certificates contribute
       nothing and would only read as a row of zeroes. */
    if (base === 'diluted') {
      const certified = certifiedByGrant(db.securities);
      const grants = db.securities
        .filter((s) => s.kind === 'option')
        .map((s) => ({ s, n: grantDiluted(s, certified) }))
        .filter((g) => g.n > 0);
      if (grants.length) {
        rows.push(el('tr.section-row', {}, el('td', { colSpan: 5 },
          `已授予期权 · ${shares(optionsDiluted(db.securities))} 股`)));
        for (const g of [...grants].sort((a, b) => b.n - a.n)) {
          rows.push(certRow(db, g.s, g.n, total));
        }
      }
      const certifiedRsu = certifiedByRsu(db.securities);
      const awards = db.securities
        .filter((s) => s.kind === 'rsu')
        .map((s) => ({ s, n: rsuDiluted(s, certifiedRsu) }))
        .filter((a) => a.n > 0);
      if (awards.length) {
        rows.push(el('tr.section-row', {}, el('td', { colSpan: 5 },
          `存续 RSU · ${shares(rsusDiluted(db.securities))} 股`)));
        for (const a of [...awards].sort((x, y) => y.n - x.n)) {
          rows.push(certRow(db, a.s, a.n, total));
        }
      }
      const warrantCertificates = certifiedIndexes(db.securities);
      const warrants = db.securities.filter((s) => s.kind === 'warrant')
        .map((s) => ({ s, n: dilutedShares(s, warrantCertificates) }))
        .filter((w) => w.n > 0);
      if (warrants.length) {
        rows.push(el('tr.section-row', {}, el('td', { colSpan: 5 },
          `认股权证 · ${shares(warrants.reduce((sum, w) => sum + w.n, 0))} 股`)));
        for (const w of [...warrants].sort((a, b) => b.n - a.n)) {
          rows.push(certRow(db, w.s, w.n, total));
        }
      }
      if (includePool) {
        for (const r of poolRows(planBalances(db), total)) {
          rows.push(el('tr', {},
            el('td', {}, el('div.holder-cell', {},
              el('span.avatar', { 'aria-hidden': 'true', style: { background: 'var(--surface-2)', color: 'var(--ink-3)' } }, '-'),
              el('div', {}, el('div.t', {}, r.name), el('div.s', {}, '未分配预留池')))),
            el('td', {}, ''),
            el('td', {}, ''),
            el('td.num', {}, shares(r.shares)),
            el('td.num', {}, pct(r.pct))
          ));
        }
      }
    }

    const convs = convertibles(db.securities);
    const dilutedTotal = base === 'diluted'
      ? total
      : fullyDiluted(db.securities, db.company, { includePool });
    const nothing = !rows.length && !convs.length && dilutedTotal <= 0;
    nothingToReport = nothing;
    syncActions(db, asOf, nothing);
    if (nothing) {
      tableWrap.append(el('div.card', {}, emptyState({
        icon: 'table',
        title: '无有效存续证券',
        text: asOfInput
          ? `截至 ${dateLong(asOf)}，在档的所有凭证均已回购、期权均已注销。请选择其他日期查看此前状态。`
          : '在档的所有凭证均已回购、期权均已注销，当前没有任何存续持股。',
        cta: asOfInput ? null : '签发证券',
        onCta: () => openSecurityForm(),
      })));
      return;
    }
    if (!rows.length) {
      rows.push(el('tr', {}, el('td.muted', { colSpan: 5 }, base === 'outstanding' && dilutedTotal > 0
        ? '当前暂无已发行流通股。期权、RSU 与认股权证计入“完全稀释”口径。'
        : '尚未签发股份。下方的可转证券将在下轮定价融资时转股。')));
    }

    const table = el('table.data', {},
      el('caption.visually-hidden', {}, `股权架构表（${base === 'outstanding' ? '已发行流通股' : '完全稀释'}口径）`),
      el('thead', {}, el('tr', {},
        el('th.col-holder', { scope: 'col' }, '股东/持股人'),
        el('th', { scope: 'col' }, '证券编号'),
        el('th', { scope: 'col' }, '日期'),
        el('th.num', { scope: 'col' }, '股数'),
        el('th.num', { scope: 'col' }, '持股比例')
      )),
      el('tbody', {}, rows),
      el('tfoot', {}, el('tr', {},
        el('td', { colSpan: 3 }, base === 'outstanding' ? '已发行流通股合计' : '完全稀释总股本合计'),
        el('td.num', {}, shares(total)),
        el('td.num', {}, total > 0 ? '100.00%' : '0.00%')
      ))
    );

    tableWrap.append(el('div.table-wrap', {
      tabindex: 0, role: 'region', 'aria-label': '股权持股明细表',
    }, table));

    if (convs.length) {
      tableWrap.append(el('div.card', { style: { marginTop: '16px' } },
        el('h2.card-title', {}, '未转股可转证券'),
        el('p.card-sub', { style: { marginBottom: '10px' } },
          '将在下轮定价融资中自动转股，可在“融资模拟”中测算转股结果'),
        el('div.table-wrap', {
          tabindex: 0, role: 'region', 'aria-label': '可转证券表',
          style: { border: 'none' },
        },
          el('table.data', { style: { minWidth: '480px' } },
            el('thead', {}, el('tr', {},
              el('th', { scope: 'col' }, '持有人'),
              el('th', { scope: 'col' }, '证券'),
              el('th.num', { scope: 'col' }, '账面本息余额'),
              el('th.num', { scope: 'col' }, '估值上限'),
              el('th.num', { scope: 'col' }, '转股折扣')
            )),
            el('tbody', {}, convs.map((s) => el('tr', {},
              el('td', {}, store.stakeholder(s.stakeholderId)?.name || '未知'),
              el('td', { style: { whiteSpace: 'nowrap' } }, el('span.kind-pill', {}, s.kind === 'safe' ? 'SAFE' : '可转债'), ` ${s.label}`),
              el('td.num', {}, moneyWhole(convertibleValue(s, asOf))),
              el('td.num', {}, s.valuationCap > 0
                ? el('div', {},
                  el('div', {}, moneyWhole(s.valuationCap)),
                  s.kind === 'safe'
                    ? el('div.small.muted', {}, s.safeType === 'post' ? '投后口径' : '投前口径')
                    : null)
                : '-'),
              el('td.num', {}, s.discount > 0 ? `${s.discount}%` : '-')
            )))
          ))
      ));
    }
  }

  function certRow(db, s, quantity, total) {
    const holder = store.stakeholder(s.stakeholderId);
    return el('tr', {},
      el('td.col-holder', {}, holderCell(holder)),
      el('td', {}, s.label),
      /* One line, as every other date cell in the app: squeezed on a phone
         this column broke "Jun 1, 2026" across two lines while the same
         date sat whole in the securities list, and the table scrolls inside
         its card either way. */
      el('td', { style: { whiteSpace: 'nowrap' } }, dateLong(s.date || s.grantDate)),
      el('td.num', {}, shares(quantity)),
      el('td.num', {}, pct(total > 0 ? quantity / total : 0))
    );
  }

  function exportCSV() {
    const asOf = asOfDate();
    const db = dbAsOf(store.db, asOf);
    const out = sharesOutstanding(db.securities);
    /* The same basis the table on screen and the printed report are reading.
       Ignoring the pool toggle here handed out a spreadsheet whose ownership
       percentages disagreed with the ones the user was looking at, with
       nothing on the file to say why. */
    const fd = fullyDiluted(db.securities, db.company, { includePool });
    // The date the numbers describe travels with the file, not just its name -
    // a CSV outlives the moment it was exported.
    /* The currency travels with the numbers, in the header line and on every
       money column: a spreadsheet handed to an accountant carries no app
       around it to say which money these figures are in. And so does the
       basis, the way the report's own header carries it. */
    const code = currencyCode();
    const units = unitsNote(store.db.company, asOf);
    const rows = [
      [`${db.company.name || '股权架构表'} - 截至 ${asOf} 股权架构明细 - 币种 ${code}`
        + (includePool ? '' : ' - 不含未分配期权池')
        + (units ? ` - ${units}` : '')],
      [],
      ['股东/持股人', '证券编号', '类型', '股份类别', '日期', '股数', `每股价格（${code}）`, '流通股占比%', '完全稀释占比%'],
    ];
    const CSV_TYPE = { shares: '股份', option: '期权', rsu: 'RSU', warrant: '认股权证' };
    const certified = certifiedIndexes(db.securities);
    for (const s of db.securities) {
      if (!countsInDiluted(s)) continue;
      const n = dilutedShares(s, certified);
      if (n <= 0) continue;
      rows.push([
        store.stakeholder(s.stakeholderId)?.name || '未知',
        s.label,
        s.kind === 'option' ? (isISO(s) ? '期权（ISO）' : '期权（NSO）') : CSV_TYPE[s.kind],
        s.kind === 'option' ? '期权授予' : (store.shareClass(s.classId)?.name || ''),
        s.date || s.grantDate || '',
        n,
        s.kind === 'shares' ? decimalValue(s.pricePerShare) : (s.kind === 'rsu' ? '' : decimalValue(s.strike)),
        out > 0 && s.kind === 'shares' ? ((n / out) * 100).toFixed(4) : '',
        fd > 0 ? ((n / fd) * 100).toFixed(4) : '',
      ]);
    }
    if (includePool) {
      for (const r of poolRows(planBalances(db), fd)) {
        rows.push([`${r.name}（未分配）`, '', '预留池', '', '', r.shares, '', '', fd > 0 ? ((r.shares / fd) * 100).toFixed(4) : '']);
      }
    }

    const convs = convertibles(db.securities);
    if (convs.length) {
      rows.push([], ['未转股可转证券 - 股数待下轮定价融资确定'],
        ['持有人', '证券编号', '类型', '日期', `账面余额（${code}）`, `估值上限（${code}）`, '上限口径', '折扣%', '年利率%', '到期日']);
      for (const s of convs) {
        rows.push([
          store.stakeholder(s.stakeholderId)?.name || '未知',
          s.label,
          s.kind === 'safe' ? 'SAFE' : '可转债',
          s.date || '',
          convertibleValue(s, asOf).toFixed(2),
          s.valuationCap > 0 ? s.valuationCap : '',
          s.kind === 'safe' ? (s.safeType === 'post' ? '投后' : '投前') : '',
          s.discount > 0 ? s.discount : '',
          s.kind === 'note' && s.interestRate > 0 ? s.interestRate : '',
          s.kind === 'note' ? (s.maturityDate || '') : '',
        ]);
      }
    }
    downloadFile(`cap-table-${asOf}.csv`, toCSV(rows), 'text/csv');
  }

  const poolToggle = el('label.check-row', {},
    el('input', {
      type: 'checkbox', checked: includePool, dataset: { focusKey: 'captable-pool' },
      onchange: (e) => { includePool = e.target.checked; render(); },
    }),
    el('span.small', {}, '含未分配期权池'));

  const baseSeg = segmented([
    { value: 'diluted', label: '完全稀释' },
    { value: 'outstanding', label: '已发行流通股' },
  ], {
    label: '股本统计口径', value: base,
    onSelect: (value) => { base = value; syncPoolToggle(); render(); },
  });
  function syncPoolToggle() {
    poolToggle.hidden = base !== 'diluted';
  }
  syncPoolToggle();

  const exportBtn = el('button.btn.btn-ghost', {
    html: icon('file-down', 15, 2), onclick: exportCSV,
  }, ' 导出 CSV');
  const printBtn = el('button.btn.btn-primary', {
    html: icon('printer', 15, 2), onclick: () => window.print(),
  }, ' 打印报告');

  function syncActions(db, asOf, nothing = false) {
    const empty = !db.securities.length || nothing;
    const hidden = store.db.securities.length - db.securities.length;
    for (const b of [exportBtn, printBtn]) {
      b.disabled = empty;
      if (!empty) b.removeAttribute('title');
      else if (db.securities.length) {
        b.title = asOfInput ? `${dateLong(asOf)} 无有效存续证券` : '当前无有效存续证券';
      } else {
        b.title = asOfInput
          ? `${dateLong(asOf)} 尚未签发证券`
          : hidden > 0 ? '当前尚无生效证券' : '请先签发证券';
      }
    }
  }

  const controls = el('div.row', { style: { flexWrap: 'wrap' } },
    baseSeg,
    poolToggle,
    exportBtn,
    printBtn);

  const today = todayISO();
  const restated = (store.db.company.splits || []).length > 0;
  const history = issuanceHistory(store.db)
    .filter((h) => h.date < today)
    .slice(0, HISTORY_CHIPS)
    .map((h) => (restated
      ? issuanceHistory(dbAsOf(store.db, h.date)).find((x) => x.date === h.date) || h
      : h));

  function setAsOf(value) {
    if (value && !/^(19|2\d)\d\d-\d\d-\d\d$/.test(value)) return;
    if (value > today) {
      flagInvalid(dateInput);
      dateInput.value = asOfDate();
      toast('股权架构表支持回溯至任意历史日期，最晚截止至今日',
        { icon: 'clock' });
      return;
    }
    asOfInput = value === today ? '' : value;
    dateInput.value = asOfDate();
    chips.select(asOfInput || today);
    render();
    status.textContent = asOfInput ? `股权架构表基准日：${dateLong(asOfInput)}` : '股权架构表基准日：今日';
  }

  const dateInput = el('input.input.asof-input', {
    type: 'date', value: asOfDate(), max: today, 'aria-label': '选择股权架构表基准日期',
    dataset: { focusKey: 'captable-asof' },
    onchange: (e) => setAsOf(e.target.value || today),
  });
  const chips = segmented([
    { value: today, label: '今日' },
    ...history.map((h) => ({ value: h.date, label: dateShort(h.date, today), title: historyTitle(h) })),
  ], {
    label: '快速跳转至历史签发日期', value: asOfInput || today,
    extraClass: 'seg-scroll', onSelect: setAsOf,
  });

  const asOfBar = el('div.asof-bar', {},
    el('span.small.muted.asof-label', {}, '基准日'),
    dateInput,
    history.length ? chips : null);

  root.append(
    el('div.no-print', {},
      viewHead('股权架构表', '按任意日期与统计口径查看实时股权分布', controls),
      asOfBar,
      tableWrap,
      status),
    reportWrap
  );
  render();
  return root;
}

/* ---------- The printable report ---------- */

function buildReport(db, asOf, { includePool }) {
  const today = todayISO();
  const out = sharesOutstanding(db.securities);
  const fd = fullyDiluted(db.securities, db.company, { includePool });
  const raised = capitalRaised(db.securities);
  const valuation = impliedValuation(db);
  const fmv = currentFMV(db.company, asOf);
  const reserves = planBalances(db).plans.filter((r) => r.authorized > 0 || r.committed > 0);
  const convs = convertibles(db.securities);
  const history = issuanceHistory(db);

  const metric = (label, value) => el('div.round-metric', {}, el('span', {}, label), el('span.v', {}, value));
  const section = (title, ...children) => el('div', { style: { marginBottom: '18px' } },
    el('h3.card-title', { style: { marginBottom: '8px' } }, title),
    children);
  const th = (label, num = false) => el(num ? 'th.num' : 'th', { scope: 'col' }, label);

  const merged = (dilRows, outRows, key) => {
    const rows = new Map();
    for (const r of dilRows) rows.set(key(r), { name: r.name, dil: r });
    for (const r of outRows) {
      const k = key(r);
      if (rows.has(k)) rows.get(k).out = r;
      else rows.set(k, { name: r.name, out: r });
    }
    return [...rows.values()];
  };

  const ownershipTable = (rows) => el('div.table-wrap', { style: { border: 'none' } },
    el('table.data', {},
      el('thead', {}, el('tr', {},
        th(''), th('已发行流通股', true), th('占比', true),
        th('完全稀释', true), th('占比', true))),
      el('tbody', {}, rows.map((r) => el('tr', {},
        el('td', {}, r.name),
        el('td.num', {}, r.out ? shares(r.out.shares) : '-'),
        el('td.num', {}, r.out ? pct(r.out.pct) : '-'),
        el('td.num', {}, r.dil ? shares(r.dil.shares) : '-'),
        el('td.num', {}, r.dil ? pct(r.dil.pct) : '-'))))));

  const byHolder = merged(
    ownershipByStakeholder(db, { base: 'diluted', includePool }).rows,
    ownershipByStakeholder(db, { base: 'outstanding' }).rows,
    (r) => r.stakeholderId ?? '__pool__');
  const byClass = merged(
    ownershipByClass(db, { base: 'diluted', includePool }).rows,
    ownershipByClass(db, { base: 'outstanding' }).rows,
    (r) => r.classId);

  return [
    el('div.statement-head', {},
      el('div.statement-co', {}, db.company.name || '股权架构表'),
      el('div.statement-meta', {},
        [
          '股权架构表报告',
          `基准日 ${dateLong(asOf)}`,
          db.company.entityType,
          db.company.jurisdiction,
          `币种 ${currencyCode()}`,
          includePool ? null : '不含未分配期权池',
          unitsNote(db.company, asOf),
        ].filter(Boolean).join(' · ')),
      el('div.statement-meta', {}, `生成日期：${dateLong(today)}`)),

    section('核心汇总',
      metric('已发行流通股', shares(out)),
      metric('完全稀释总股本', shares(fd)),
      metric('累计融资总额', moneyWhole(raised)),
      valuation ? metric('隐含估值', moneyWhole(valuation)) : null,
      fmv ? metric('公允市场价值（409A）', `${sharePrice(fmv.fmvPerShare)}/股（估值日 ${dateLong(fmv.date)}）`) : null,
      reserves.map((r) => metric(r.name,
        `总授权 ${shares(r.authorized)} · 已占用 ${shares(r.committed)} · `
        + (r.eligible ? `未分配 ${shares(r.unallocated)}` : `剩余 ${shares(Math.max(0, r.available))}（已停用，不计入稀释）`)))),

    section('按股份类别分布', ownershipTable(byClass)),
    section('按股东/持股人分布', ownershipTable(byHolder)),

    convs.length ? section('未转股可转证券',
      el('div.table-wrap', { style: { border: 'none' } },
        el('table.data', {},
          el('thead', {}, el('tr', {},
            th('持有人'), th('证券'), th('本息余额', true), th('主要条款'))),
          el('tbody', {}, convs.map((s) => el('tr', {},
            el('td', {}, db.stakeholders.find((h) => h.id === s.stakeholderId)?.name || '未知'),
            el('td', {}, `${s.kind === 'safe' ? 'SAFE' : '可转债'} ${s.label}`),
            el('td.num', {}, moneyWhole(convertibleValue(s, asOf))),
            el('td', {}, [
              s.valuationCap > 0 ? `${moneyWhole(s.valuationCap)} ${s.kind === 'safe' ? (s.safeType === 'post' ? '投后' : '投前') : ''}估值上限` : null,
              s.discount > 0 ? `${s.discount}% 折扣` : null,
              s.kind === 'note' && s.interestRate > 0 ? `${s.interestRate}% 年利率` : null,
            ].filter(Boolean).join(' · ') || '-'))))))) : null,

    history.length ? section('证券签发历史',
      history.map((h) => metric(dateLong(h.date), [
        `${h.count} 项证券`,
        h.shares > 0 ? `${sharesLabel(h.shares)}` : null,
        h.amount > 0 ? issuanceAmount(h.amount) : null,
      ].filter(Boolean).join(' · ')))) : null,

    el('p.small.muted.statement-footer', { style: { textAlign: 'center', margin: '18px 0 8px' } },
      '本工具仅用于股权记录管理，不构成法律或税务意见。重要事项请咨询专业律师或会计师。'),
  ].filter(Boolean);
}

function unitsNote(company, asOf) {
  const since = splitsSincePhrase(company, asOf);
  return since ? `拆股前口径（早于${since}）` : '';
}

const issuanceAmount = (amount) => (amount >= 1 ? moneyWhole(amount) : money(amount));

function historyTitle(h) {
  const parts = [];
  if (h.shares > 0) parts.push(`${sharesLabel(h.shares)}`);
  if (h.amount > 0) parts.push(issuanceAmount(h.amount));
  return `${dateLong(h.date)} · ${h.count} 项证券${parts.length ? ` · ${parts.join(' · ')}` : ''}`;
}
