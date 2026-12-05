/**
 * "Export CSV" sheet, shared by Reports (prefilled with the range on screen)
 * and Settings (any range at all). One dialog, two files: the range is picked
 * once and both extracts come from the same loaded receipts.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { downloadBlob } from './download.js';
import { store } from '../lib/store.js';
import { receiptsCsv, lineItemsCsv, csvBlob, csvFilename } from '../lib/csv.js';
import { todayISO, formatDay } from '../lib/dates.js';
import { plural } from '../lib/util.js';

export function openCsvExport({ from = todayISO(), to = todayISO() } = {}) {
  let fromISO = from;
  let toISO = to;
  /** Receipts for the range currently in the inputs, or null while unknown. */
  let loaded = null;
  let loadToken = 0;

  const fromInput = el('input.input', { type: 'date', value: fromISO, max: '2999-12-31', 'aria-label': '开始日期' });
  const toInput = el('input.input', { type: 'date', value: toISO, max: '2999-12-31', 'aria-label': '结束日期' });
  const summary = el('div.export-summary', { 'aria-live': 'polite' });
  const actions = el('div.export-actions');

  const invalid = () => !fromISO || !toISO || fromISO > toISO;

  async function load() {
    const token = ++loadToken;
    loaded = null;
    renderActions();
    if (invalid()) {
      clear(summary);
      summary.append(el('span.export-warn', {}, !fromISO || !toISO
        ? '请选择开始日期和结束日期。'
        : '开始日期不能晚于结束日期。'));
      return;
    }
    clear(summary);
    summary.append(el('span.muted', {}, '正在统计销售数据…'));
    let sales;
    try {
      sales = await store.salesInRange(fromISO, toISO);
    } catch (err) {
      console.error(err);
      if (token !== loadToken) return;
      clear(summary);
      summary.append(el('span.export-warn', {}, '无法读取销售记录，请检查网络连接。'));
      return;
    }
    if (token !== loadToken) return;   // a newer range is already loading
    loaded = sales;
    const voided = sales.filter((s) => s.voidedAt).length;
    const lines = sales.reduce((a, s) => a + (s.lines?.length || 0), 0);
    clear(summary);
    summary.append(sales.length
      ? el('span', {},
        el('strong', {}, `${sales.length} 张小票`),
        ` · ${lines} 条商品明细`,
        voided ? ` · ${voided} 笔已作废（已标记，未剔除）` : '')
      : el('span.muted', {}, '该时间范围内无销售记录。'));
    renderActions();
  }

  const commit = () => {
    fromISO = fromInput.value;
    toISO = toInput.value;
    load();
  };
  fromInput.addEventListener('change', commit);
  toInput.addEventListener('change', commit);

  function download(kind) {
    const sales = loaded;
    if (!sales?.length) return;
    const isReceipts = kind === 'receipts';
    const text = isReceipts ? receiptsCsv(sales) : lineItemsCsv(sales, store);
    downloadBlob(csvBlob(text), csvFilename(isReceipts ? 'sales' : 'sale-items', fromISO, toISO));
    toast(`${isReceipts ? '小票汇总' : '商品明细'} CSV 已下载`, { icon: 'fileSheet' });
  }

  function renderActions() {
    clear(actions);
    const ready = !!loaded?.length;
    const option = (kind, title, sub, primary) => el('button.export-opt', {
      type: 'button',
      className: `export-opt${primary ? ' primary' : ''}`,
      disabled: !ready,
      onclick: () => download(kind),
    },
      el('span.export-opt-ic', { html: icon('fileSheet', 18, 1.8) }),
      el('span.export-opt-text', {},
        el('span.export-opt-title', {}, title),
        el('span.export-opt-sub', {}, sub)),
      el('span.export-opt-go', { html: icon('fileDown', 16, 2) })
    );
    actions.append(
      option('receipts', '小票汇总表', '每笔订单一行：总额、分税率税额、支付方式', true),
      option('lines', '商品明细表', '每条售出商品一行：数量、单价、税额', false)
    );
  }

  const body = el('div', {},
    el('p.small.muted', { style: { marginBottom: '14px' } },
      '适用于电子表格与财务记账：标准 ISO 日期、纯小数金额与独立币种列。'),
    el('div.form-grid', {},
      el('div.field', {}, el('label.label', {}, '开始日期'), fromInput),
      el('div.field', {}, el('label.label', {}, '结束日期'), toInput)
    ),
    el('div.chip-row', {}, [
      ['今天', () => [todayISO(), todayISO()]],
      ['本月', () => [`${todayISO().slice(0, 7)}-01`, todayISO()]],
      ['上月', () => {
        const d = new Date();
        const start = new Date(d.getFullYear(), d.getMonth() - 1, 1);
        const end = new Date(d.getFullYear(), d.getMonth(), 0);
        return [todayISO(start), todayISO(end)];
      }],
      ['今年', () => [`${new Date().getFullYear()}-01-01`, todayISO()]],
    ].map(([label, range]) => el('button.chip', {
      type: 'button',
      onclick: () => {
        const [f, t] = range();
        fromInput.value = f;
        toInput.value = t;
        commit();
      },
    }, label))),
    summary,
    actions
  );

  openModal({ title: '导出 CSV', content: body });
  load();
}

/** 'Aug 1 – Aug 31' for a button hint. */
export function rangeLabel(fromISO, toISO) {
  return fromISO === toISO ? formatDay(fromISO) : `${formatDay(fromISO)} – ${formatDay(toISO)}`;
}
