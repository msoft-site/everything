/**
 * Reconciliation: import a statement, review suggested matches, confirm or
 * match by hand, and create expenses for charges nobody filed.
 */

import { el, clear, field } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store } from '../lib/store.js';
import { formatMoney } from '../lib/money.js';
import { formatDate, friendlyDay } from '../lib/dates.js';
import { parseCSV, detectStatementColumns, rowsToStatementLines } from '../lib/csv.js';
import { suggestMatches, reconcileSummary, scoreMatch, isDuplicateLine } from '../lib/reconcile.js';
import { CURRENCIES } from '../lib/currencies.js';
import { emptyState, skeletonList, expenseRow, sectionHead } from '../ui/common.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { openExpenseForm } from '../ui/expenseform.js';
import { normalizeText } from '../lib/util.js';

export function reconcileView({ navigate }) {
  const root = el('section.view.reconcile', { 'aria-labelledby': 'rec-title' });
  const body = el('div', { 'aria-busy': 'true' }, skeletonList(4));
  root.append(
    el('div.page-head', {},
      el('div', {}, el('h1.page-title', { id: 'rec-title' }, '对账'), el('p.page-sub', {}, '将银行或信用卡账单记录与费用逐笔匹配')),
      el('div.page-actions', {}, el('button.btn.btn-primary', { type: 'button', html: icon('fileUp', 16, 2.2), onclick: () => openImport() }, '导入账单'))),
    body
  );

  let alive = true;
  let tab = 'open';
  let suggestions = [];
  const dismissed = new Set();

  async function render() {
    let lines; let expenses;
    try { [lines, expenses] = await Promise.all([store.loadStatements(), store.loadAll()]); } catch (err) {
      console.error(err);
      if (!alive) return;
      clear(body);
      body.append(emptyState({ icon: 'wifiOff', title: '加载失败', text: '请检查网络连接后重试。', action: { label: '重试', onClick: render } }));
      return;
    }
    if (!alive) return;
    body.setAttribute('aria-busy', 'false');
    clear(body);
    const s = reconcileSummary(lines, expenses);
    if (!lines.length) {
      body.append(emptyState({
        icon: 'scale', title: '尚未导入账单',
        text: '从您的信用卡或银行导出 CSV 账单并在此导入，系统将按金额、日期和商家自动匹配费用。',
        action: { label: '导入账单', icon: 'fileUp', onClick: () => openImport() },
      }));
      return;
    }
    suggestions = suggestMatches(lines, expenses).filter((m) => !dismissed.has(`${m.lineId}:${m.expenseId}`));

    body.append(
      el('div.stats', {},
        tile('账单记录', String(s.total)),
        tile('已匹配', String(s.matched), s.total ? `已完成 ${Math.round((s.matched / s.total) * 100)}%` : ''),
        tile('待匹配账单', String(s.unmatchedLines)),
        tile('未对账费用', String(s.unreconciled))),
      el('div.meter', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': s.total, 'aria-valuenow': s.matched, 'aria-label': '对账进度', style: { marginBottom: '18px' } },
        el('span', { style: { width: `${s.total ? (s.matched / s.total) * 100 : 0}%` } }))
    );

    if (suggestions.length) body.append(suggestionsCard(lines, expenses));

    const seg = el('div.segmented', { role: 'group', 'aria-label': '筛选对账记录' },
      [['open', `待匹配（${s.unmatchedLines}）`], ['matched', `已匹配（${s.matched}）`], ['expenses', `未对账费用（${s.unreconciled}）`]].map(([k, label]) =>
        el('button', { type: 'button', 'aria-pressed': String(k === tab), onclick: () => { tab = k; render(); } }, label)));
    const batches = [...new Map(lines.map((l) => [l.batchId, l])).values()];
    body.append(el('div.filter-bar', {}, seg, el('span.grow'), batches.length > 0 && el('button.btn.btn-ghost.btn-sm', { type: 'button', html: icon('trash', 14, 2.2), onclick: () => manageBatches(lines) }, '已导入账单')));

    if (tab === 'expenses') {
      const open = expenses.filter((e) => !e.reconciled);
      body.append(open.length ? el('div.list', {}, open.map((e) => expenseRow(e, {
        onClick: () => pickLineFor(e, lines),
        trail: el('div.trail', {}, el('div.amount', {}, formatMoney(e.amount, e.currency)), el('span.badge', {}, '匹配')),
      }))) : emptyState({ icon: 'circleCheck', title: '所有费用均已完成对账' }));
      return;
    }
    const shown = lines.filter((l) => (tab === 'open' ? !l.matchedExpenseId : !!l.matchedExpenseId)).sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!shown.length) {
      body.append(emptyState({ icon: tab === 'open' ? 'circleCheck' : 'circleDashed', title: tab === 'open' ? '所有账单记录均已匹配' : '暂无已匹配的账单记录' }));
      return;
    }
    body.append(el('div.list', {}, shown.map((l) => lineRow(l, expenses))));
  }

  function tile(label, value, delta) {
    return el('div.stat', {}, el('span.label', {}, label), el('span.value', {}, value), delta && el('span.delta', {}, delta));
  }

  function lineRow(l, expenses) {
    const exp = l.matchedExpenseId ? expenses.find((e) => e.id === l.matchedExpenseId) : null;
    return el('div.list-row.static.line-row', {},
      el('span.cat-dot', { style: { '--cat': exp ? 'var(--ok)' : 'var(--ink-3)' }, html: icon(exp ? 'circleCheck' : 'card', 18, 1.9), 'aria-hidden': 'true' }),
      el('div.grow', {},
        el('div.title.truncate', {}, l.description || '无交易描述'),
        el('div.sub', {}, el('span', {}, formatDate(l.date)), el('span.sep', {}, l.source),
          exp && el('span.sep.truncate', {}, `已匹配至 ${exp.merchant}`))),
      el('div.trail', {},
        el('div.amount', {}, formatMoney(l.amount, l.currency)),
        exp
          ? el('button.icon-btn', { type: 'button', html: icon('unlink', 17, 2), 'aria-label': '取消匹配', title: '取消匹配', onclick: () => store.unmatchLine(l.id).then(() => toast('已取消匹配')).catch(() => toast('取消匹配失败', { icon: 'wifiOff' })) })
          : el('div.row', {},
            el('button.btn.btn-sm.btn-outline', { type: 'button', onclick: () => pickExpenseFor(l, expenses) }, '匹配'),
            el('button.btn.btn-sm.btn-ghost', { type: 'button', html: icon('plus', 14, 2.2), 'aria-label': '根据此账单记录新建费用', title: '新建费用', onclick: () => createFromLine(l) }),
            el('button.icon-btn.danger', { type: 'button', html: icon('x', 16, 2.2), 'aria-label': '删除此条记录', title: '删除记录', onclick: async () => {
              await store.deleteStatementLine(l.id).catch(() => toast('删除失败', { icon: 'wifiOff' }));
            } }))
      ));
  }

  function suggestionsCard(lines, expenses) {
    const byLine = new Map(lines.map((l) => [l.id, l]));
    const byExp = new Map(expenses.map((e) => [e.id, e]));
    const confirmAll = el('button.btn.btn-primary.btn-sm', { type: 'button', html: icon('checkCheck', 14, 2.2), onclick: async () => {
      confirmAll.disabled = true;
      let n = 0;
      for (const m of suggestions) { try { await store.matchLine(m.lineId, m.expenseId); n += 1; } catch (err) { console.error(err); } }
      toast(`已确认 ${n} 条匹配`);
    } }, `全部确认（${suggestions.length}）`);
    return el('div.card.suggestions', {},
      sectionHead(`智能推荐匹配（${suggestions.length}）`, confirmAll),
      el('div.stack', {}, suggestions.map((m) => {
        const l = byLine.get(m.lineId); const e = byExp.get(m.expenseId);
        if (!l || !e) return null;
        return el('div.match', {},
          el('div.match-side', {}, el('div.title.truncate', {}, l.description || '账单记录'), el('div.sub', {}, `${formatDate(l.date)}，${formatMoney(l.amount, l.currency)}`)),
          el('span.match-link', { html: icon('link', 16, 2.2), 'aria-hidden': 'true' }),
          el('div.match-side', {}, el('div.title.truncate', {}, e.merchant), el('div.sub', {}, `${formatDate(e.date)}，${formatMoney(e.amount, e.currency)}`)),
          el('div.match-actions', {},
            el('span.badge', { className: `badge ${m.score >= 85 ? 'ok' : 'warn'}`, title: m.reasons.join('，') }, `${m.score}%`),
            el('button.btn.btn-sm.btn-primary', { type: 'button', onclick: (ev) => { ev.currentTarget.disabled = true; store.matchLine(m.lineId, m.expenseId).then(() => toast('匹配成功')).catch(() => toast('匹配失败', { icon: 'wifiOff' })); } }, '确认'),
            el('button.icon-btn', { type: 'button', html: icon('x', 16, 2.2), 'aria-label': '忽略此建议', onclick: () => { dismissed.add(`${m.lineId}:${m.expenseId}`); render(); } }))
        );
      })));
  }

  /* Pick an expense for a statement line, ranked by likeness. */
  function pickExpenseFor(line, expenses) {
    const open = expenses.filter((e) => !e.reconciled);
    const ranked = open.map((e) => ({ e, s: scoreMatch(line, e, { days: 30, amount: 0.02, amountPct: 0.15 }) })).sort((a, b) => (b.s?.score || 0) - (a.s?.score || 0));
    const search = el('input.input', { type: 'search', placeholder: '搜索费用', 'aria-label': '搜索费用' });
    const list = el('div');
    const draw = () => {
      const q = normalizeText(search.value);
      const shown = ranked.filter(({ e }) => !q || normalizeText(`${e.merchant} ${e.amount} ${e.date}`).includes(q)).slice(0, 40);
      clear(list);
      list.append(shown.length ? el('div.list', {}, shown.map(({ e, s }) => expenseRow(e, {
        onClick: async () => { try { await store.matchLine(line.id, e.id); modal.close(); toast('匹配成功'); } catch (err) { console.error(err); toast('匹配失败', { icon: 'wifiOff' }); } },
        trail: el('div.trail', {}, el('div.amount', {}, formatMoney(e.amount, e.currency)), s && el('span.badge.ok', {}, `${s.score}%`)),
      }))) : el('p.muted.small', {}, '没有匹配的未对账费用'));
    };
    search.oninput = draw;
    draw();
    const modal = openModal({ title: '匹配至已有费用', content: el('div', {},
      el('div.line-summary', {}, el('div.title', {}, line.description || '账单记录'), el('div.sub', {}, `${formatDate(line.date)}，${formatMoney(line.amount, line.currency)}`)),
      el('div.search-wrap', { html: icon('search', 17, 2), style: { marginBottom: '12px' } }, search),
      list,
      el('div.row.end', {}, el('button.btn.btn-outline', { type: 'button', html: icon('plus', 14, 2.2), onclick: () => { modal.close(); createFromLine(line); } }, '改为新建费用'))) });
  }

  /* Pick a statement line for an expense. */
  function pickLineFor(exp, lines) {
    const open = lines.filter((l) => !l.matchedExpenseId);
    const ranked = open.map((l) => ({ l, s: scoreMatch(l, exp, { days: 30, amount: 0.02, amountPct: 0.15 }) })).sort((a, b) => (b.s?.score || 0) - (a.s?.score || 0)).slice(0, 40);
    const modal = openModal({ title: `为「${exp.merchant}」匹配账单`, content: el('div', {},
      ranked.length ? el('div.list', {}, ranked.map(({ l, s }) => el('button.list-row', { type: 'button', onclick: async () => { try { await store.matchLine(l.id, exp.id); modal.close(); toast('匹配成功'); } catch (err) { console.error(err); toast('匹配失败', { icon: 'wifiOff' }); } } },
        el('div.grow', {}, el('div.title.truncate', {}, l.description || '账单记录'), el('div.sub', {}, formatDate(l.date))),
        el('div.trail', {}, el('div.amount', {}, formatMoney(l.amount, l.currency)), s && el('span.badge.ok', {}, `${s.score}%`)))))
        : el('p.muted', {}, '暂无待匹配的账单记录，请先导入账单。')) });
  }

  function createFromLine(line) {
    openExpenseForm({
      prefill: { merchant: titleCase(line.description), amount: line.amount, currency: line.currency, date: line.date, paymentMethod: 'Card' },
      onSaved: async (exp) => { try { await store.matchLine(line.id, exp.id); } catch (err) { console.error(err); } },
    });
  }

  function manageBatches(lines) {
    const groups = new Map();
    for (const l of lines) { if (!groups.has(l.batchId)) groups.set(l.batchId, { source: l.source, importedAt: l.importedAt, n: 0, matched: 0 }); const g = groups.get(l.batchId); g.n += 1; if (l.matchedExpenseId) g.matched += 1; }
    const modal = openModal({ title: '已导入的账单', content: el('div.list', {}, [...groups].map(([id, g]) => el('div.list-row.static', {},
      el('div.grow', {}, el('div.title', {}, g.source), el('div.sub', {}, `共 ${g.n} 条记录，已匹配 ${g.matched} 条，导入于 ${formatDate(new Date(g.importedAt).toISOString().slice(0, 10))}`)),
      el('button.icon-btn.danger', { type: 'button', html: icon('trash', 17, 2), 'aria-label': `删除 ${g.source}`, onclick: async () => {
        const ok = await confirmDialog({ title: '删除此批次导入的账单？', message: '该批次所有账单记录将被移除，已匹配的费用将恢复为未对账状态。', confirmLabel: '删除账单' });
        if (!ok) return;
        try { await store.deleteStatementBatch(id); modal.close(); toast('已删除该批次账单', { icon: 'trash' }); } catch (err) { console.error(err); toast('删除失败', { icon: 'wifiOff' }); }
      } })))) });
  }

  const onChange = () => render();
  store.addEventListener('change', onChange);
  root.destroy = () => { alive = false; store.removeEventListener('change', onChange); };
  render();
  return root;
}

function titleCase(s) {
  return String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\s+/g, ' ').trim().slice(0, 80);
}

/* ------------------------------------------------------------ import */

const COL_LABELS = {
  dateCol: '日期列',
  descCol: '交易描述列',
  amountCol: '金额列',
  debitCol: '支出列',
  creditCol: '收入列',
};

export function openImport() {
  const body = el('div');
  const modal = openModal({ title: '导入账单', content: body, wide: true });
  let rows = null;
  let mapping = null;
  let text = '';
  const sourceInput = el('input.input', { type: 'text', placeholder: '例如：公司信用卡 8 月账单', maxlength: 60 });
  const currencySel = el('select.select', {}, CURRENCIES.map((c) => el('option', { value: c.code, selected: c.code === store.settings.baseCurrency }, `${c.name}（${c.code}）`)));

  function renderPick() {
    clear(body);
    const fileInput = el('input', { type: 'file', accept: '.csv,text/csv,text/plain', className: 'visually-hidden', tabindex: -1, onchange: async () => { const f = fileInput.files?.[0]; if (f) { if (!sourceInput.value) sourceInput.value = f.name.replace(/\.[^.]+$/, ''); loadText(await f.text()); } } });
    const paste = el('textarea.textarea', { rows: 5, placeholder: '或在此直接粘贴 CSV 文本行', 'aria-label': '粘贴 CSV 内容' });
    const drop = el('div.dropzone', {
      role: 'button', tabindex: 0, 'aria-label': '选择 CSV 文件', onclick: () => fileInput.click(),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } },
      ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'),
      ondrop: async (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer?.files?.[0]; if (f) { if (!sourceInput.value) sourceInput.value = f.name.replace(/\.[^.]+$/, ''); loadText(await f.text()); } },
    }, el('div.empty-icon', { html: icon('sheet', 26) }), el('h3', {}, '拖放 CSV 账单文件到此处'), el('p', {}, '支持信用卡或银行导出的 CSV 文件，系统会自动识别列并支持手动调整。'),
    el('div.dropzone-actions', {}, el('button.btn.btn-primary', { type: 'button', onclick: (e) => { e.stopPropagation(); fileInput.click(); } }, '选择文件')));
    body.append(fileInput, drop, el('div.field', { style: { marginTop: '14px' } }, paste),
      el('div.row.end', {}, el('button.btn.btn-outline', { type: 'button', onclick: () => { if (paste.value.trim()) loadText(paste.value); } }, '使用粘贴的文本')));
  }

  function loadText(t) {
    text = t;
    rows = parseCSV(text);
    if (rows.length < 1) { toast('该文件不包含任何有效行', { icon: 'warn' }); return; }
    mapping = detectStatementColumns(rows);
    renderReview();
  }

  function renderReview() {
    clear(body);
    const cols = rows[0].length;
    const colOptions = (current, allowNone = true) => [allowNone && el('option', { value: -1, selected: current === -1 || current == null }, '不选择'), ...Array.from({ length: cols }, (_, i) => el('option', { value: i, selected: i === current }, mapping.hasHeader ? (mapping.headers[i] || `第 ${i + 1} 列`) : `第 ${i + 1} 列`))];
    const sel = (key, allowNone = true) => el('div.select-wrap', {}, el('select.select', { 'aria-label': COL_LABELS[key] || key, onchange: (e) => { mapping[key] = Number(e.target.value); if (key === 'amountCol' && mapping.amountCol >= 0) { mapping.debitCol = -1; mapping.creditCol = -1; } renderReview(); } }, colOptions(mapping[key], allowNone)));
    const { lines, skipped } = rowsToStatementLines(rows, mapping, { currency: currencySel.value });
    const preview = lines.slice(0, 8);

    body.append(
      el('div.field-row', {},
        field('账单来源名称', sourceInput, { hint: '（显示在每条账单记录上）' }),
        field('币种', el('div.select-wrap', {}, currencySel))),
      el('div.mapping', {},
        field('日期列', sel('dateCol', false)),
        field('交易描述列', sel('descCol', false)),
        field('金额列', sel('amountCol')),
        mapping.amountCol < 0 && field('支出列（借方）', sel('debitCol')),
        mapping.amountCol < 0 && field('收入列（贷方）', sel('creditCol'))),
      el('div.row.wrap', { style: { marginBottom: '14px' } },
        checkRow('首行为表头', mapping.hasHeader, (v) => { mapping.hasHeader = v; renderReview(); }),
        checkRow('日期为日/月/年格式（如 31/12）', mapping.dayFirst, (v) => { mapping.dayFirst = v; renderReview(); }),
        mapping.amountCol >= 0 && checkRow('消费支出以正数表示', mapping.negate, (v) => { mapping.negate = v; renderReview(); })),
      el('p.small.muted', {}, `共解析 ${lines.length} 条记录${skipped.length ? `，已跳过 ${skipped.length} 条（缺少日期或金额）` : ''}。退款与还款将以负数显示。`),
      el('div.table-wrap', {}, el('table.table', {},
        el('thead', {}, el('tr', {}, el('th', {}, '日期'), el('th', {}, '交易描述'), el('th.num', {}, '金额'))),
        el('tbody', {}, preview.map((l) => el('tr', {}, el('td', {}, l.date), el('td', {}, el('span.truncate', { style: { maxWidth: '340px', display: 'inline-block' } }, l.description)), el('td.num', { className: `num${l.amount < 0 ? ' neg' : ''}` }, formatMoney(l.amount, l.currency))))))),
      el('div.row.end', {},
        el('button.btn.btn-ghost', { type: 'button', onclick: renderPick }, '返回'),
        el('button.btn.btn-primary', { type: 'button', disabled: !lines.length, onclick: () => doImport(lines) }, `导入 ${lines.length} 条记录`))
    );
    currencySel.onchange = renderReview;
  }

  function checkRow(label, checked, onChange) {
    const input = el('input.check', { type: 'checkbox', checked, onchange: (e) => onChange(e.target.checked) });
    return el('label.check-row', {}, input, el('span', {}, label));
  }

  async function doImport(lines) {
    const existing = await store.loadStatements();
    const fresh = lines.filter((l) => !isDuplicateLine(l, existing));
    const dupes = lines.length - fresh.length;
    if (!fresh.length) { toast('所有记录均已导入，无新增内容', { icon: 'info' }); modal.close(); return; }
    try {
      await store.addStatementLines(fresh, { source: sourceInput.value.trim() || '账单' });
      modal.close();
      toast(`已导入 ${fresh.length} 条记录${dupes ? `，已跳过 ${dupes} 条重复记录` : ''}`);
    } catch (err) { console.error(err); toast('导入失败，请检查网络连接', { icon: 'wifiOff' }); }
  }

  renderPick();
  return modal;
}
