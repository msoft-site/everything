/**
 * Reorder: the alerts, grouped by who you buy them from, with a
 * suggested quantity per line and one tap to turn a group into an order
 * sheet — copied, downloaded, or emailed. Placed orders move to "On
 * order" and can be received in one go when the delivery lands.
 */

import { el, clear, append } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store } from '../lib/store.js';
import { reorderGroups, onOrderQty, lineRemaining, orderToText, orderRows, packNote } from '../lib/reorder.js';
import { demandRates, coverLabel, rateLabel } from '../lib/demand.js';
import { codeFor } from '../lib/sources.js';
import { STATUS_LABELS } from '../lib/inventory.js';
import { formatQtyIn, unitLabel, roundQty, isCountUnit } from '../lib/units.js';
import { toCSV } from '../lib/csv.js';
import { formatMoney, downloadFile, dateStamp, timeAgo } from '../lib/util.js';
import { productHref } from './product.js';
import { openReceiveForm } from '../ui/receiveform.js';
import { printSheet, printTable } from '../ui/print.js';
import { confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';

export function reorderView() {
  const root = el('div.main-inner');

  /* Edited quantities, by product id, so typing survives a re-render. */
  const edits = new Map();
  /* Lines the user took out of this order. */
  const dropped = new Set();
  /* Lines switched to another supplier before the sheet is made, by
     product id. The choice is the user's and lives until it's used. */
  const sourcePick = new Map();

  const render = () => renderInto();
  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);

  function qtyFor(line) {
    return edits.has(line.product.id) ? edits.get(line.product.id) : line.suggested;
  }

  function renderInto() {
    clear(root);
    const currency = store.settings.currency;
    const demand = demandRates(store.activity);
    const groups = reorderGroups(store.products, {
      defaultLow: store.settings.defaultLowStock,
      suppliers: store.suppliers,
      incoming: onOrderQty(store.orders),
      // What the log knows: the list is ordered by how soon each shelf
      // empties, and — with a coverage horizon set — the suggested
      // quantity aims at that many days of demand instead of twice a
      // threshold.
      rates: demand.rates,
      coverageDays: store.settings.coverageDays,
      safetyDays: store.settings.safetyDays,
      sources: sourcePick,
    }).map((g) => ({ ...g, lines: g.lines.filter((l) => !dropped.has(l.product.id)) }))
      .filter((g) => g.lines.length);
    const open = store.openOrders();

    root.append(el('div.view-head', {},
      el('div', {},
        el('h1.view-title', {}, '补货采购'),
        el('p.view-sub', {}, '按供应商汇总待补货清单并追踪在途采购单')
      )
    ));

    if (!groups.length && !open.length) {
      root.append(el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('check', 26) }),
        el('h3', {}, dropped.size ? '已暂缓全部待补货项' : '暂无需要补货的商品'),
        el('p', {}, dropped.size
          ? '本页所有低库存商品均已暂时移出本次采购。下次访问或点击下方按钮可重新恢复。'
          : '所有商品目前均高于低库存预警阈值，触发预警的商品会自动汇总于此。')
      )));
      if (!dropped.size) return;
    }

    if (groups.length) {
      const total = groups.reduce((n, g) => n + g.lines.length, 0);
      root.append(el('h2.section-title', {}, '待补货商品', el('span.badge.low', {}, String(total))));
      for (const group of groups) root.append(groupCard(group, currency));
      const horizon = Math.max(0, Math.round(Number(store.settings.coverageDays) || 0));
      root.append(el('p.small.muted', { style: { margin: '10px 2px' } }, [
        '按紧急程度排序：已缺货商品优先，其次按预计可售天数由短到长排列。',
        horizon ? `在有历史销速记录的情况下，建议采购量按覆盖 ${horizon} 天需求估算。` : null,
      ].filter(Boolean).join(' ')));
    }

    if (dropped.size) {
      root.append(el('p.small.muted', { style: { margin: '10px 2px' } },
        `已暂缓 ${dropped.size} 项商品。`,
        el('button.link-btn', { type: 'button', onclick: () => { dropped.clear(); render(); } }, '恢复显示')
      ));
    }

    if (open.length) {
      root.append(el('h2.section-title', {}, '在途采购单'));
      for (const order of open) root.append(orderCard(order));
    }
  }

  /* --- A supplier's draft order --- */

  function groupCard(group, currency) {
    const name = group.supplierId ? group.name : '未指定供应商';
    const supplier = group.supplierId ? store.supplierById(group.supplierId) : null;
    const meta = el('div.small.muted');
    const minWarn = el('p.order-min-warning', { hidden: true, html: icon('alert', 14, 2) });
    const minWarnText = el('span');
    minWarn.append(minWarnText);
    const mailLink = supplier?.email
      ? el('a.btn.btn-secondary', { html: icon('send', 15, 2) }, ' 发邮件')
      : null;

    const unitPrice = (l) => (l.source?.price ?? (Number(l.product.cost) || 0));
    const priced = group.lines.filter((l) => l.source?.price !== null && l.source?.price !== undefined).length;
    const basis = priced === group.lines.length
      ? '按供应商报价'
      : (priced ? '部分按供应商报价' : '按采购成本估算');

    function syncTotals() {
      const total = group.lines.reduce((n, l) => n + qtyFor(l) * unitPrice(l), 0);
      meta.textContent = [
        `${group.lines.length} 项商品`,
        `约 ${formatMoney(total, currency)}（${basis}）`,
        supplier?.leadTimeDays ? `常规交期约 ${supplier.leadTimeDays} 天` : null,
        supplier?.email,
      ].filter(Boolean).join(' · ');
      if (mailLink) mailLink.href = mailtoFor(group, name, supplier);
      const min = Number(supplier?.minOrder) || 0;
      minWarn.hidden = !min || total >= min;
      if (!minWarn.hidden) {
        minWarnText.textContent = ` 距 ${name} 要求的最低起订额（${formatMoney(min, currency)}）还差约 ${formatMoney(min - total, currency)}。`;
      }
    }
    syncTotals();

    return el('div.card.order-card', {},
      el('div.order-head', {},
        el('span.item-ic.accent', { html: icon('truck', 18) }),
        el('div.grow', {},
          el('h3', {}, name),
          meta
        )
      ),
      el('div.order-lines', {}, group.lines.map((line) => lineRow(line, syncTotals))),
      minWarn,
      el('div.order-actions', {},
        el('button.btn.btn-secondary', { type: 'button', html: icon('copy', 15, 2), onclick: () => copyOrder(group, name) }, ' 复制'),
        el('button.btn.btn-secondary', { type: 'button', html: icon('fileDown', 15, 2), onclick: () => downloadOrder(group, name) }, ' CSV'),
        el('button.btn.btn-secondary', { type: 'button', html: icon('printer', 15, 2), onclick: () => printOrder(group, name) }, ' 打印'),
        mailLink,
        el('div.grow'),
        el('button.btn.btn-primary', { type: 'button', html: icon('cart', 15, 2), onclick: () => placeOrder(group, name) }, ' 标记为已下单')
      )
    );
  }

  function lineRow(line, onQtyChange) {
    const p = line.product;
    const qty = qtyFor(line);
    const input = el('input.input.order-qty', {
      type: 'number', min: 0,
      step: isCountUnit(p.unit) ? 1 : 'any',
      inputmode: isCountUnit(p.unit) ? 'numeric' : 'decimal',
      value: String(qty),
      'aria-label': `${p.name} 的采购数量`,
      oninput: () => {
        const n = input.valueAsNumber;
        edits.set(p.id, Number.isFinite(n) && n > 0 ? roundQty(n, p.unit) : 0);
        note.textContent = packNote(edits.get(p.id), p, line.source);
        onQtyChange();
      },
    });
    const note = el('span.small.muted', {}, packNote(qty, p, line.source));

    const sourceSelect = line.sources.length > 1
      ? el('select.select.order-source', {
        'aria-label': `选择 ${p.name} 的采购供应商`,
        onchange: () => {
          sourcePick.set(p.id, sourceSelect.value);
          render();
        },
      }, line.sources.map((s) => {
        const supplier = store.supplierById(s.supplierId);
        const price = s.price === null ? null : formatMoney(s.price, store.settings.currency);
        const best = line.cheapest && line.cheapest.supplierId === s.supplierId && line.sources.some((x) => x.price !== null && x.supplierId !== s.supplierId);
        return el('option', { value: s.supplierId, selected: s.supplierId === line.source?.supplierId },
          [supplier?.name || '无供应商', price, best ? '最低价' : null].filter(Boolean).join(' · '));
      }))
      : null;

    return el('div.order-line.row-stacks', {},
      el('div.grow', {},
        el('a.cell-link', { href: productHref(p.id) }, el('div.cell-main', {}, p.name)),
        el('div.cell-sub', {}, [
          STATUS_LABELS[line.status],
          `现有 ${formatQtyIn(p.quantity, p.unit)} ${unitLabel(p.unit, p.quantity)}`,
          line.cover > 0
            ? `${coverLabel(line.cover)}（${rateLabel(line.perDay, p.unit)}）`
            : (line.perDay ? `销速 ${rateLabel(line.perDay, p.unit)}` : null),
          line.incoming ? `已有 ${formatQtyIn(line.incoming, p.unit)} 在途` : null,
          line.source?.code ? `货号 ${line.source.code}` : p.sku,
        ].filter(Boolean).join(' · ')),
        sourceSelect ? el('div.select-wrap.order-source-wrap', {}, sourceSelect) : null
      ),
      note,
      el('div.order-qty-wrap', {}, input, el('span.small.muted', {}, unitLabel(p.unit, qty))),
      el('button.icon-btn', {
        type: 'button',
        html: icon('x', 16),
        'aria-label': `本次暂不采购 ${p.name}`,
        title: '本次暂不采购',
        onclick: () => { dropped.add(p.id); render(); },
      })
    );
  }

  /** The group as an order object the sheet builders understand. */
  function sheetFor(group, name) {
    return {
      supplierName: group.supplierId ? name : '',
      lines: group.lines
        .map((l) => ({
          name: l.product.name,
          sku: l.product.sku,
          code: l.source?.code || codeFor(l.product, group.supplierId),
          unit: l.product.unit,
          qty: qtyFor(l),
        }))
        .filter((l) => l.qty > 0),
    };
  }

  async function copyOrder(group, name) {
    const text = orderToText(sheetFor(group, name), { title: '采购单', date: Date.now() });
    try {
      await navigator.clipboard.writeText(text);
      toast('采购单已复制到剪贴板', { icon: 'copy' });
    } catch {
      downloadFile(`order-${dateStamp()}.txt`, text, 'text/plain');
      toast('无法写入剪贴板，已自动下载为文本文件', { icon: 'fileDown' });
    }
  }

  function downloadOrder(group, name) {
    downloadFile(`order-${slug(name)}-${dateStamp()}.csv`, toCSV(orderRows(sheetFor(group, name))));
    toast('采购单 CSV 已下载', { icon: 'fileDown' });
  }

  /** A paper order sheet: what to hand the supplier rep. */
  function printOrder(group, name) {
    const sheet = sheetFor(group, name);
    if (!sheet.lines.length) {
      toast('暂无可打印的商品', { icon: 'info' });
      return;
    }
    const supplier = group.supplierId ? store.supplierById(group.supplierId) : null;
    const date = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
    printSheet(
      printTable(
        [{ label: '数量', num: true }, { label: '单位' }, { label: '商品名称' },
          { label: '供应商货号' }, { label: '我方 SKU' }],
        sheet.lines.map((l) => [formatQtyIn(l.qty, l.unit), unitLabel(l.unit, l.qty), l.name, l.code || '', l.sku || ''])
      ),
      {
        title: `采购单${sheet.supplierName ? `：${sheet.supplierName}` : ''}`,
        subtitle: [date, `共 ${sheet.lines.length} 项`, supplier?.email].filter(Boolean).join(' · '),
        foot: supplier?.leadTimeDays ? `常规交期约 ${supplier.leadTimeDays} 天。` : '',
      }
    );
  }

  function mailtoFor(group, name, supplier) {
    const sheet = sheetFor(group, name);
    const subject = `采购订单：共 ${sheet.lines.length} 项商品`;
    const body = orderToText(sheet, { title: '采购单', date: Date.now() });
    return `mailto:${encodeURIComponent(supplier.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  async function placeOrder(group, name) {
    const lines = group.lines.map((l) => ({ productId: l.product.id, qty: qtyFor(l) })).filter((l) => l.qty > 0);
    if (!lines.length) {
      toast('没有可下单的商品', { icon: 'info' });
      return;
    }
    try {
      const order = await store.placeOrder({ supplierId: group.supplierId, lines });
      for (const l of lines) { edits.delete(l.productId); sourcePick.delete(l.productId); }
      toast(`采购单 ${order.reference} 已生成`, { icon: 'cart' });
    } catch (err) {
      console.error(err);
      toast('保存采购单失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  /* --- A placed order --- */

  function expectedNote(order) {
    const days = Number(store.supplierById(order.supplierId)?.leadTimeDays) || 0;
    if (!days || !order.orderedAt) return null;
    const eta = new Date(order.orderedAt);
    eta.setDate(eta.getDate() + days);
    return `预计 ${eta.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })} 左右到货`;
  }

  function orderCard(order) {
    const partial = order.status === 'partial';
    const touched = order.lines.some((l) => (Number(l.received) || 0) > 0);
    return el('div.card.order-card', {},
      el('div.order-head', {},
        el('span.item-ic', { html: icon('cart', 18) }),
        el('div.grow', {},
          el('h3', {}, `${order.reference}${order.supplierName ? `：${order.supplierName}` : ''}`),
          el('div.small.muted', {}, [
            `下单于 ${timeAgo(order.orderedAt)}`,
            `共 ${order.lines.length} 项`,
            expectedNote(order),
          ].filter(Boolean).join(' · '))
        ),
        partial ? el('span.badge.low', { title: '尚有部分商品未到货' }, '部分收货') : null
      ),
      el('div.order-lines', {}, order.lines.map((l) => {
        const live = store.productById(l.productId);
        const got = Number(l.received) || 0;
        const remaining = lineRemaining(l);
        return el('div.order-line.row-stacks', {},
          el('div.grow', {},
            el('div.cell-main', {}, l.name),
            el('div.cell-sub', {}, [
              live
                ? `现有 ${formatQtyIn(live.quantity, live.unit)} ${unitLabel(live.unit, live.quantity)}`
                : '已从商品档案中删除',
              got ? `已收 ${formatQtyIn(got, l.unit)} / ${formatQtyIn(l.qty, l.unit)}` : null,
            ].filter(Boolean).join(' · '))
          ),
          remaining > 0
            ? el('strong', {}, `${got ? '待收 ' : ''}${formatQtyIn(remaining, l.unit)} ${unitLabel(l.unit, remaining)}`)
            : el('span.badge.ok', {}, '已收齐')
        );
      })),
      el('div.order-actions', {},
        touched
          ? el('button.btn.btn-ghost', { type: 'button', onclick: () => closeShort(order) }, '短缺结单')
          : el('button.btn.btn-ghost', { type: 'button', onclick: () => cancel(order) }, '取消采购单'),
        el('div.grow'),
        el('button.btn.btn-primary', {
          type: 'button', html: icon('packagePlus', 15, 2), onclick: () => openReceiveForm(order.id),
        }, ' 收货入库…')
      )
    );
  }

  async function closeShort(order) {
    const short = order.lines.filter((l) => lineRemaining(l) > 0).length;
    const ok = await confirmDialog({
      title: '确认短缺结单？',
      message: `${order.reference} 将标记为已结单（共 ${short} 项未到货）。已入库部分保持不变，未到货部分将重新回到待补货清单中。`,
      confirmLabel: '确认结单',
      danger: false,
    });
    if (!ok) return;
    try {
      await store.closeOrderShort(order.id);
      toast(`${order.reference} 已短缺结单`, { icon: 'cart' });
    } catch (err) {
      console.error(err);
      toast('结单失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  async function cancel(order) {
    const ok = await confirmDialog({
      title: '取消该采购单？',
      message: `${order.reference} 将留存为已取消记录，所涉商品重新回到待补货清单中，不会影响现有库存。`,
      confirmLabel: '取消采购单',
      cancelLabel: '保留采购单',
    });
    if (!ok) return;
    try {
      await store.cancelOrder(order.id);
      toast('采购单已取消', { icon: 'trash' });
    } catch (err) {
      console.error(err);
      toast('取消失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  render();
  return root;
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'order';
