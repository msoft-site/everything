/** Reports: the standard list, and the report viewer with its toolbar. */
import { el, swap } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { selectInput, dateInput, segmented } from '../ui/fields.js';
import { download } from '../ui/dom.js';
import { navigate, setQuery } from '../ui/router.js';
import { toastError } from '../ui/toast.js';
import { pageHead, searchBox, viewState, emptyState, freshQuery } from './page.js';
import { openTxn } from '../forms/index.js';
import { store } from '../lib/store.js';
import { REPORTS, reportMeta, reportControls, runReport } from '../lib/reports.js';
import { PERIODS, periodRange, today, formatDate, formatRange } from '../lib/dates.js';
import { formatMoney } from '../lib/money.js';
import { toCSV } from '../lib/csv.js';

export function renderReportList(main) {
  const st = viewState('reports', { q: '' });
  const favs = new Set(store.settings.favoriteReports || []);
  const q = st.q.trim().toLowerCase();
  const toggleFav = (id) => {
    const next = favs.has(id) ? [...favs].filter((x) => x !== id) : [...favs, id];
    store.saveSettings({ favoriteReports: next });
  };
  const item = (r) => el('li.report-item', {},
    el('a.report-link', { href: `#/report/${r.id}` }, el('span', {}, r.title), el('span.cell-sub', {}, r.desc)),
    el('button.icon-btn.fav-btn', { type: 'button', 'aria-pressed': String(favs.has(r.id)), 'aria-label': `${favs.has(r.id) ? '取消收藏' : '收藏'} ${r.title}`, html: icon('star', 18), onclick: () => toggleFav(r.id) }));
  const groups = [...new Set(REPORTS.map((r) => r.group))];
  const list = REPORTS.filter((r) => !q || `${r.title} ${r.desc} ${r.group}`.toLowerCase().includes(q));
  const favList = REPORTS.filter((r) => favs.has(r.id));
  swap(main, el('div.page', {},
    pageHead({ title: '财务报表', crumbs: [['财务报表']] }),
    el('div.toolbar', {}, searchBox({ value: st.q, placeholder: '输入报表名称搜索', label: '查找报表', onInput: (v) => { st.q = v; renderReportList(main); main.querySelector('input[type="search"]')?.focus(); } })),
    !q && favList.length ? el('section.report-group', { 'aria-labelledby': 'rg-fav' }, el('h2', { id: 'rg-fav' }, '常用收藏'), el('ul.report-items', {}, favList.map(item))) : null,
    groups.map((g, i) => {
      const items = list.filter((r) => r.group === g);
      if (!items.length) return null;
      return el('section.report-group', { 'aria-labelledby': `rg-${i}` }, el('h2', { id: `rg-${i}` }, g), el('ul.report-items', {}, items.map(item)));
    }),
    !list.length ? emptyState({ iconName: 'reports', title: '无匹配的报表', text: '请尝试其他名称。' }) : null));
}

function defaultsFor(id) {
  return {
    period: id === 'pnlMonthly' ? 'thisYearToDate' : 'thisFiscalYearToDate',
    from: null, to: null,
    asOf: today(),
    asOfPeriod: 'today',
    basis: store.settings.accountingMethod || 'accrual',
    columns: 'total',
    compare: null,
    collapsed: new Set(),
  };
}

export function renderReport(main, route) {
  const id = route.params[0];
  const meta = reportMeta(id);
  if (!meta) {
    swap(main, el('div.page', {}, emptyState({ title: '未找到该报表', action: el('a.btn', { href: '#/reports' }, '返回报表中心') })));
    return;
  }
  const st = viewState(`report:${id}`, defaultsFor(id));
  const ctrl = reportControls(id);
  const query = freshQuery(route);
  if (query.from) { st.period = 'custom'; st.from = query.from; st.to = query.to || today(); }
  if (query.accounts) st.accounts = query.accounts.split(',');
  if (query.contact) st.contact = query.contact;
  const rerender = () => renderReport(main, { ...route, query: {} });

  let from = null; let to = null;
  if (st.period === 'custom') { from = st.from; to = st.to; }
  else ({ from, to } = periodRange(st.period, { now: today(), fiscalStartMonth: store.settings.fiscalStartMonth }));
  if (!st.from && st.period !== 'custom') { st.from = from; st.to = to; }

  // ---------------------------------------------------------- controls
  const periodSel = selectInput({ options: PERIODS, value: st.period, ariaLabel: '报表期间', onChange: (v) => {
    st.period = v;
    if (v !== 'custom') { const r = periodRange(v, { now: today(), fiscalStartMonth: store.settings.fiscalStartMonth }); st.from = r.from; st.to = r.to; }
    rerender();
  } });
  const fromIn = dateInput({ value: from, ariaLabel: '开始日期', onChange: (v) => { st.period = 'custom'; st.from = v; st.to = st.to || to; rerender(); } });
  const toIn = dateInput({ value: to, ariaLabel: '结束日期', onChange: (v) => { st.period = 'custom'; st.to = v; st.from = st.from || from; rerender(); } });
  const asOfIn = dateInput({ value: st.asOf, ariaLabel: '截至日期', onChange: (v) => { st.asOf = v || today(); rerender(); } });
  const basis = segmented({ options: [['cash', '收付实现制'], ['accrual', '权责发生制']], value: st.basis, ariaLabel: '记账基础', onChange: (v) => { st.basis = v; rerender(); } });
  const cols = selectInput({ options: id === 'bs' ? [['total', '仅显示合计'], ['month', '按月分列'], ['quarter', '按季分列']] : [['total', '仅显示合计'], ['month', '按月分列'], ['quarter', '按季分列'], ['year', '按年分列']], value: st.columns, ariaLabel: '分列方式', onChange: (v) => { st.columns = v; rerender(); } });
  const compare = selectInput({ options: id === 'bs' ? [['', '不对比'], ['prevYear', '去年同期']] : [['', '不对比'], ['prevPeriod', '上一期间'], ['prevYear', '去年同期']], value: st.compare || '', ariaLabel: '同比/环比', onChange: (v) => { st.compare = v || null; rerender(); } });

  const controls = el('div.report-controls', {},
    ctrl.range ? [
      el('div.field', {}, el('label.field-label', {}, '报表期间'), periodSel),
      el('div.field', {}, el('label.field-label', {}, '开始日期'), fromIn.root),
      el('div.field', {}, el('label.field-label', {}, '结束日期'), toIn.root),
    ] : el('div.field', {}, el('label.field-label', {}, '截至日期'), asOfIn.root),
    ctrl.basis ? el('div.field', {}, el('span.field-label', {}, '记账基础'), basis.root) : null,
    ctrl.columns ? [
      el('div.field', {}, el('label.field-label', {}, '分列方式'), cols),
      el('div.field', {}, el('label.field-label', {}, '对比分析'), compare),
    ] : null);

  // ----------------------------------------------------------- report
  let report;
  const t0 = performance.now();
  try {
    report = runReport(store, id, { from, to, asOf: st.asOf, basis: st.basis, columns: st.columns, compare: st.compare, accountIds: st.accounts || null });
  } catch (err) {
    toastError(err);
    report = { title: meta.title, subtitle: '', columns: [{ key: 'label', label: '' }], rows: [] };
  }
  if (st.contact) report = filterByContact(report, st.contact);
  const ms = Math.round(performance.now() - t0);

  const sheet = reportSheet(report, st, rerender, { from, to });
  const exportCsv = () => download(toCSV(reportToRows(report)), `${report.id || 'report'}-${today()}.csv`, 'text/csv');
  const fav = (store.settings.favoriteReports || []).includes(id);

  swap(main, el('div.page.wide', {},
    el('div.report-top', {},
      el('a.back-link', { href: '#/reports' }, el('span', { html: icon('chevL', 16) }), '返回报表中心'),
      el('div.spacer'),
      el('button.icon-btn', { type: 'button', 'aria-pressed': String(fav), 'aria-label': fav ? '取消收藏' : '添加到常用收藏', title: fav ? '取消收藏' : '添加到常用收藏', class: 'fav-btn', html: icon('star', 18), onclick: () => store.saveSettings({ favoriteReports: fav ? store.settings.favoriteReports.filter((x) => x !== id) : [...(store.settings.favoriteReports || []), id] }) })),
    controls,
    el('div.report-tools', {},
      st.accounts ? el('button.chip', { type: 'button', 'aria-pressed': 'true', onclick: () => { st.accounts = null; rerender(); } }, `${st.accounts.length === 1 ? store.accountName(st.accounts[0]) : `${st.accounts.length} 个科目`}`, el('span', { html: icon('x', 14) }), el('span.sr-only', {}, '移除科目筛选')) : null,
      st.contact ? el('button.chip', { type: 'button', 'aria-pressed': 'true', onclick: () => { st.contact = null; rerender(); } }, store.contactName(st.contact), el('span', { html: icon('x', 14) }), el('span.sr-only', {}, '移除筛选')) : null,
      el('span.muted', { style: { fontSize: '12px' } }, `生成耗时 ${ms} 毫秒`),
      el('div.spacer'),
      el('button.btn.btn-sm', { type: 'button', onclick: () => { for (const r of report.rows) if (r.group && r.kind === 'section') st.collapsed.add(r.group); rerender(); } }, '全部折叠'),
      el('button.btn.btn-sm', { type: 'button', onclick: () => { st.collapsed.clear(); rerender(); } }, '全部展开'),
      el('button.icon-btn', { type: 'button', 'aria-label': '导出为 CSV', title: '导出为 CSV', html: icon('download', 18), onclick: exportCsv }),
      el('button.icon-btn', { type: 'button', 'aria-label': '打印或另存为 PDF', title: '打印或另存为 PDF', html: icon('printer', 18), onclick: () => window.print() })),
    sheet));
}

function filterByContact(report, contactId) {
  return { ...report, rows: report.rows.filter((r) => !r.txnId || store.txn(r.txnId)?.contactId === contactId || r.kind !== 'row') };
}

function cellText(col, v) {
  if (v === null || v === undefined || v === '') return '';
  if (col.date) return formatDate(v);
  if (col.integer) return String(v);
  if (col.number) return Number.isInteger(v) ? String(v) : v.toFixed(2);
  if (col.percent) return `${(v / 100).toFixed(1)}%`;
  if (typeof v === 'number') return formatMoney(v);
  return String(v);
}

function reportSheet(report, st, rerender, { from, to }) {
  const company = store.settings.company?.name || '我的公司';
  const cols = report.columns;
  const visible = cols.filter((c) => !c.hidden);
  const hasLabel = !cols[0].hidden;
  const table = el('table.report-table', { 'aria-label': report.title, class: visible.length > 5 ? 'many-cols' : '' });
  table.append(el('thead', {}, el('tr', {}, visible.map((c, i) => el(`th${c.align === 'right' ? '.num' : ''}`, { scope: 'col' }, i === 0 && hasLabel ? el('span.sr-only', {}, '项目') : c.label)))));
  const tb = el('tbody');
  const hiddenGroups = st.collapsed;
  // Very long reports (a general ledger over years) show their first rows
  // and say so, with the rest a click away; the CSV always has every row.
  const MAX = st.showAll ? Infinity : 4000;
  let shown = 0;
  let notShown = 0;
  let skipping = null;
  for (const r of report.rows) {
    // A collapsed section hides its rows down to its own total.
    if (skipping) {
      if ((r.kind === 'total' || r.kind === 'subtotal') && r.group === skipping) skipping = null;
      else continue;
    }
    if (shown >= MAX) { notShown++; continue; }
    shown++;
    const collapsed = r.kind === 'section' && r.group && hiddenGroups.has(r.group);
    const tr = el(`tr.rk-${r.kind}`, { class: `${r.emphasis ? 'rk-emph' : ''} ${r.muted ? 'muted' : ''}` });
    const cells = hasLabel ? [r.label, ...r.values] : r.values;
    cells.forEach((v, i) => {
      const col = hasLabel ? cols[i] : cols[i + 1];
      const td = el(`td${col.align === 'right' ? '.num' : ''}`);
      if (i === 0 && hasLabel) {
        td.style.paddingLeft = `${(r.kind === 'section' && r.group ? 4 : 28) + (r.depth || 0) * 18}px`;
        if (r.kind === 'section' && r.group) {
          const b = el('button.collapse-btn', { type: 'button', 'aria-expanded': String(!collapsed), 'aria-label': `${collapsed ? '展开' : '折叠'} ${r.label}`, html: icon(collapsed ? 'chevR' : 'chevDown', 14) });
          b.addEventListener('click', () => { if (collapsed) hiddenGroups.delete(r.group); else hiddenGroups.add(r.group); rerender(); });
          td.append(b);
        }
        if (r.txnId) td.append(el('button.row-link', { type: 'button', onclick: () => openTxn(r.txnId) }, v || ''));
        else td.append(v || '');
      } else {
        const text = cellText(col, v);
        const drillable = typeof v === 'number' && !col.date && !col.integer && !col.number && !col.percent && (r.drill?.accountId || r.drill?.contactId || r.drill?.report);
        if (drillable) {
          const b = el('button.drill', { type: 'button', title: '查看明细交易' }, text);
          b.addEventListener('click', () => drill(r, col, { from, to, basis: st.basis, asOf: st.asOf }));
          td.append(b);
        } else if (r.txnId && i === 1 && !hasLabel) {
          td.append(el('button.row-link', { type: 'button', onclick: () => openTxn(r.txnId) }, text));
        } else td.textContent = text;
        if (typeof v === 'number' && v < 0 && !col.integer) td.classList.add('neg');
      }
      tr.append(td);
    });
    tb.append(tr);
    if (collapsed) skipping = r.group;
  }
  table.append(tb);
  const more = notShown ? el('p.banner.banner-info.report-more', { role: 'status' },
    el('span', { html: icon('info', 18) }),
    el('span', {}, `当前仅显示前 ${shown.toLocaleString()} 行（共 ${(shown + notShown).toLocaleString()} 行）。`,
      el('button.btn-link', { type: 'button', onclick: () => { st.showAll = true; rerender(); } }, '显示全部行'),
      ' 或导出为 CSV 查看完整报表。')) : null;
  const note = report.balanced === false ? el('p.banner.banner-error', { role: 'alert' }, el('span', { html: icon('warn', 18) }), '此报表借贷不平衡，请检查是否存在缺少科目的交易。') : null;
  return el('div.report-sheet', {},
    el('header.report-header', {},
      el('div.report-company', {}, company),
      el('h1.report-title', { tabIndex: -1 }, report.title),
      el('div.report-sub', {}, report.subtitle || formatRange(from, to)),
      report.basis ? el('div.report-basis', {}, report.basis === 'cash' ? '收付实现制' : '权责发生制') : null),
    note,
    report.rows.length ? [el('div.report-scroll', {}, table), more] : emptyState({ iconName: 'reports', title: '暂无报表数据', text: '当前筛选条件下没有任何交易记录。' }),
    report.notes?.length ? el('footer.report-notes', {}, report.notes.map((n) => el('p', {}, n))) : null,
    el('footer.report-foot', {}, `${report.basis === 'cash' ? '收付实现制' : '权责发生制'} · ${new Date().toLocaleString()}`));
}

/** Clicking an amount shows the transactions behind it. */
function drill(r, col, { from, to, basis, asOf }) {
  if (r.drill?.report) { navigate(`report/${r.drill.report}`); return; }
  const range = col.from ? { from: col.from, to: col.to } : asOf && !from ? { from: null, to: asOf } : { from, to };
  if (r.drill?.accountId) {
    const st = viewState('report:gl', defaultsFor('gl'));
    st.period = 'custom';
    st.from = range.from || '1970-01-01';
    st.to = range.to || today();
    st.basis = basis;
    st.accounts = [r.drill.accountId, ...(r.drill.own ? [] : [...store.accounts.values()].filter((a) => a.parentId === r.drill.accountId).map((a) => a.id))];
    navigate('report/gl');
  } else if (r.drill?.contactId !== undefined) {
    navigate(r.drill.contactId ? `${store.contact(r.drill.contactId)?.kind === 'vendor' ? 'vendor' : 'customer'}/${r.drill.contactId}` : 'reports');
  }
}

function reportToRows(report) {
  const cols = report.columns;
  const hasLabel = !cols[0].hidden;
  const head = (hasLabel ? cols : cols.slice(1)).map((c) => c.label);
  const out = [[store.settings.company?.name || ''], [report.title], [report.subtitle || ''], [], head];
  for (const r of report.rows) {
    const cells = hasLabel ? [`${'  '.repeat(r.depth || 0)}${r.label || ''}`, ...r.values] : r.values;
    out.push(cells.map((v, i) => {
      const col = hasLabel ? cols[i] : cols[i + 1];
      if (v === null || v === undefined) return '';
      if (typeof v === 'number' && !col.integer && !col.number && !col.percent) return (v / 100).toFixed(2);
      if (col.percent && typeof v === 'number') return (v / 100).toFixed(1);
      return v;
    }));
  }
  return out;
}

export { setQuery };
