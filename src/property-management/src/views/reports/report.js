/** One report: parameters, summary, tables, print and CSV export. */
import { h, rafThrottle } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { pageHeader, emptyState, stat, spinner } from '../../ui/components.js';
import { toast } from '../../ui/toast.js';
import { reportById, CATEGORIES } from './catalog.js';
import { readParams, describeParams, paramBar } from './params.js';
import { sectionTable, downloadCSV } from './table.js';
import { favorites, toggleFavorite } from './favorites.js';

const financials = () => import('../../core/financials.js');

export function render(ctx) {
  const report = reportById(ctx.params.id);
  if (!report) {
    return h(
      'div.page',
      pageHeader({ title: '未找到该报表', crumbs: [{ label: '报表', href: '#/reports' }] }),
      emptyState({ icon: 'search', title: '该报表不存在', text: '该报表可能已被重命名，请从报表列表中重新选择。', actions: [h('a.btn.primary', { href: '#/reports' }, '全部报表')], headingLevel: 2 }),
    );
  }
  const store = app.store;
  const p = readParams(report, ctx.query, app.today());
  const category = CATEGORIES.find((c) => c.id === report.category);
  let result = null;
  let token = 0;

  const sheet = h('article.report-sheet', { 'aria-busy': 'true', 'aria-labelledby': 'report-sheet-title' });
  const live = h('div.sr-only', { role: 'status', 'aria-live': 'polite' });

  function header() {
    const company = app.settings().company?.name;
    return h(
      'header.report-head',
      company ? h('div.report-company', company) : null,
      h('h2#report-sheet-title.report-title', report.title),
      h('div.report-meta', [...describeParams(report, p), `生成于 ${new Date().toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}`].map((t) => h('span', t))),
    );
  }

  async function draw() {
    const my = ++token;
    sheet.setAttribute('aria-busy', 'true');
    if (!result) sheet.replaceChildren(header(), h('div.report-loading', spinner(18), '正在生成报表'));
    let content;
    try {
      const out = await report.run(p, { store, today: app.today(), ledger: app.ledger(), financials });
      if (my !== token) return;
      const sections = out.sections || [];
      content = [
        out.summary?.length ? h('div.stats.report-stats', out.summary.map((s) => stat(s))) : null,
        sections.length ? sections.map((s) => sectionTable(s)) : h('p.report-empty', out.empty || '当前条件下暂无可显示的数据。'),
      ];
      result = out;
    } catch (err) {
      console.error('[reports]', err);
      if (my !== token) return;
      result = null;
      content = emptyState({ compact: true, icon: 'alert', title: '报表生成失败', text: '读取记录时发生错误，请稍后重试。', actions: [h('button.btn', { type: 'button', onClick: draw }, icon('refresh', 16), '重试')], headingLevel: 3 });
    }
    sheet.removeAttribute('aria-busy');
    sheet.replaceChildren(header(), ...[content].flat(2).filter(Boolean));
    live.textContent = `${report.title} 已更新`;
  }

  function exportCSV() {
    if (!result?.sections?.length) return toast('当前条件下没有可导出的数据。', { type: 'error' });
    const company = app.settings().company?.name;
    const head = [company, report.title, ...describeParams(report, p)].filter(Boolean);
    const stamp = p.asOf || p.to || app.today();
    downloadCSV(`${report.id}-${stamp}.csv`, result.sections, head);
  }

  // Printing shows only #print-root (see print.css). Build it from the
  // report sheet for the print button and for the browser's own print.
  function beforePrint() {
    const existing = document.getElementById('print-root');
    if (existing?.childElementCount) return;
    existing?.remove();
    const root = h('div#print-root.report-print', sheet.cloneNode(true));
    document.body.append(root);
    document.body.classList.add('print-sheet');
  }
  function afterPrint() {
    if (!document.querySelector('#print-root.report-print')) return;
    document.querySelector('#print-root.report-print').remove();
    document.body.classList.remove('print-sheet');
  }
  window.addEventListener('beforeprint', beforePrint);
  window.addEventListener('afterprint', afterPrint);
  ctx.onDispose(() => {
    window.removeEventListener('beforeprint', beforePrint);
    window.removeEventListener('afterprint', afterPrint);
    afterPrint();
  });

  const star = h('button.icon-btn.bordered.fav-btn', { type: 'button' });
  const paintStar = (on) => {
    star.setAttribute('aria-pressed', String(on));
    star.setAttribute('aria-label', on ? '取消收藏' : '添加收藏');
    star.title = on ? '取消收藏' : '添加收藏';
    star.replaceChildren(icon('star', 18));
  };
  paintStar(favorites().has(report.id));
  star.addEventListener('click', () => paintStar(toggleFavorite(report.id)));

  const redraw = rafThrottle(draw);
  ctx.onDispose(store.subscribe((changed) => [...changed].some((c) => c !== 'sync') && redraw()));
  draw();

  return {
    node: h(
      'div.page.report-page',
      pageHeader({
        title: report.title,
        crumbs: [{ label: '报表', href: '#/reports' }, { label: category?.label || '报表', href: `#/reports?category=${report.category}` }],
        subtitle: report.description,
        actions: [
          star,
          h('button.btn', { type: 'button', onClick: exportCSV }, icon('file-down', 16), h('span.hide-mobile', '导出 CSV'), h('span.show-mobile', 'CSV')),
          h('button.btn', { type: 'button', onClick: () => window.print() }, icon('printer', 16), '打印'),
        ],
      }),
      paramBar(report, p, () => {
        redraw();
      }),
      live,
      sheet,
    ),
    title: report.title,
  };
}
