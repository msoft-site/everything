/**
 * The tax summary as a printable document.
 *
 * Built from the same .rcpt markup as a receipt and the Z-report, so the
 * print stylesheet already knows how to put it on paper - and a shop can hand
 * the slip to its bookkeeper as it stands.
 */

import { el } from './dom.js';
import { formatMoney } from '../lib/money.js';
import { formatDayFull } from '../lib/dates.js';
import { taxRowLabel } from '../lib/tax-report.js';
import { cleanRegistrations } from '../lib/store.js';
import { printDocument } from './receipt.js';

const row = (label, value, cls = '') => el(`div.rcpt-row${cls}`, {},
  el('span', {}, label), el('span', {}, value));

/**
 * taxDocNode(summary, { from, to }, store)
 *
 * `summary` is lib/tax-report.js's taxSummary for the period. Each rate gets
 * its base and its tax; a tax-inclusive shop also gets the gross, because
 * that is the figure its own receipts show and its return is filed on.
 */
export function taxDocNode(summary, { from, to }, store) {
  const s = store.settings;
  const money = (n) => formatMoney(n, s.currency);
  const period = from === to
    ? formatDayFull(from)
    : `${formatDayFull(from)} — ${formatDayFull(to)}`;
  const registrations = cleanRegistrations(s.registrations)
    .map((r) => (r.label ? `${r.label} ${r.number}` : r.number));

  return el('div.rcpt.rcpt-tax', { 'aria-label': `${period} 税务汇总` },
    el('div.rcpt-head', {},
      el('div.rcpt-store', {}, s.storeName || '收银系统'),
      s.address && el('div.rcpt-addr', {}, s.address),
      // A filing document without the registration number it is filed under
      // is not much use to a bookkeeper. Sanitized the way the receipt path
      // does it, so the two documents a shop hands out can't state the
      // registration differently.
      registrations.length
        ? el('div.rcpt-reg', {}, registrations.map((line) => el('div', {}, line)))
        : null
    ),
    el('div.rcpt-kind.rcpt-kind-z', {}, '税务汇总'),
    el('div.rcpt-meta', {},
      el('span', {}, period),
      el('span', {}, summary.inclusive
        ? `商品售价已含税 · ${s.currency}`
        : `结账时另加税费 · ${s.currency}`)
    ),

    /* One block per rate, so a row's base and tax can't be read off the
       wrong line the way a three-column table on 58mm paper invites. */
    ...summary.rows.map((r) => el('div.rcpt-totals', {},
      el('div.rcpt-section', {}, taxRowLabel(r)),
      row('应税销售额', money(r.base)),
      row('税额', money(r.tax)),
      row('含税总额', money(r.gross))
    )),
    !summary.rows.length ? el('div.rcpt-totals', {}, row('该时段无销售记录', money(0))) : null,

    el('div.rcpt-totals', {},
      el('div.rcpt-section', {}, '合计'),
      row('应税销售额', money(summary.base)),
      row('已收税额', money(summary.tax), '.rcpt-total'),
      row('含税总收入', money(summary.gross))
    ),
    summary.mixed
      ? el('div.rcpt-note', {},
        '该时段内修改过含税定价设置，每笔订单均按开单时的设置计算。')
      : null,
    el('div.rcpt-footer', {}, '已扣除退款 · 不含已作废订单')
  );
}

export function printTaxDoc(summary, period, store) {
  printDocument(taxDocNode(summary, period, store));
}
