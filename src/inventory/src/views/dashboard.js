import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store } from '../lib/store.js';
import { inventoryStats, alertProducts, STATUS_LABELS } from '../lib/inventory.js';
import { stocktakeProgress } from '../lib/stocktake.js';
import { expiringProducts, lotDateLabel } from '../lib/lots.js';
import { activityLabel, kindIcon } from '../lib/activity.js';
import { EACH, formatQtyIn, qtyWithUnit, unitLabel } from '../lib/units.js';
import { productThumb, resetLazyThumbs } from '../ui/photo.js';
import { onOrderQty, reorderAlerts } from '../lib/reorder.js';
import { demandRates } from '../lib/demand.js';
import { replenishRows, replenishTotals } from '../lib/replenish.js';
import { formatMoney, formatQty, timeAgo } from '../lib/util.js';
import { openStockForm } from '../ui/stockform.js';
import { openProductForm } from '../ui/productform.js';
import { openImporter } from '../ui/importer.js';
import { openLocationForm } from '../ui/locationform.js';
import { productHref } from './product.js';
import { openSupplierForm } from '../ui/supplierform.js';

export function dashboardView() {
  const root = el('div.main-inner');
  const render = () => renderInto(root);
  store.addEventListener('change', render);
  render();
  root.destroy = () => {
    store.removeEventListener('change', render);
    // Alert rows that never scrolled into view are still held by the
    // lazy-thumbnail observer; leaving the view has to release them.
    resetLazyThumbs();
  };
  return root;
}

function renderInto(root) {
  // The alert rows about to be replaced take their pending thumbnails
  // with them, or every store change leaves nodes behind in the observer.
  resetLazyThumbs();
  clear(root);
  const s = store.settings;
  const stats = inventoryStats(store.products, s.defaultLowStock);
  const alerts = alertProducts(store.products, s.defaultLowStock);

  root.append(el('div.view-head', {},
    el('div', {},
      el('h1.view-title', {}, '概览'),
      el('p.view-sub', {}, greeting())
    )
  ));

  /* A basket half-scanned is the most interruptible thing in the app —
     a customer walks up, the phone locks — so it gets the same
     resume-me card a count does. */
  if (store.takeout) {
    const lines = store.takeout.lines.length;
    root.append(el('div.card', { style: { marginBottom: '16px' } }, el('div.row.row-stacks', {},
      el('span.item-ic.accent', { html: icon('packageMinus', 18) }),
      el('div.grow', {},
        el('div', { style: { fontWeight: 600, fontSize: '14.5px' } }, '出库领用进行中'),
        el('div.small.muted', {},
          `出库篮已有 ${lines} 项商品 · 开始于 ${timeAgo(store.takeout.startedAt)}`)
      ),
      el('a.btn.btn-primary', { href: '#/takeout' }, '继续处理')
    )));
  }

  /* A count in progress is the day's main thread; keep it in reach. */
  if (store.stocktake) {
    const progress = stocktakeProgress(store.stocktake);
    root.append(el('div.card', { style: { marginBottom: '16px' } }, el('div.row.row-stacks', {},
      el('span.item-ic.accent', { html: icon('clipboard', 18) }),
      el('div.grow', {},
        el('div', { style: { fontWeight: 600, fontSize: '14.5px' } }, '库存盘点进行中'),
        el('div.small.muted', {},
          `${store.stocktake.scope.label} · 已盘 ${formatQty(progress.counted)} / ${formatQty(progress.total)} 项 · 开始于 ${timeAgo(store.stocktake.startedAt)}`)
      ),
      el('a.btn.btn-primary', { href: '#/stocktake' }, '继续盘点')
    )));
  }

  /* Stat tiles */
  root.append(el('div.stat-grid', {},
    stat('package', '商品种数', formatQty(stats.products),
      `现有 ${formatQty(stats.units)} ${unitLabel(EACH, stats.units)}${stats.measured ? ` · 另含 ${formatQty(stats.measured)} 种计量` : ''}`),
    stat('boxes', '库存货值', formatMoney(stats.value, s.currency), '按采购成本核算'),
    stat('alert', '库存预警', formatQty(stats.low), stats.low ? '低于或等于预警阈值' : '全部高于预警阈值', stats.low ? 'attention' : ''),
    stat('circleAlert', '已缺货', formatQty(stats.out), stats.out ? '需尽快补货' : '暂无缺货商品', stats.out ? 'critical' : '')
  ));

  /* Getting started (empty state) */
  if (!store.products.length) {
    root.append(
      el('h2.section-title', {}, '快速开始'),
      el('div.item-list', {},
        starterRow('plus', '添加第一件商品', '填写名称、SKU、采购成本与存放库位', () => openProductForm()),
        starterRow('fileUp', '导入 CSV 表格', '直接导入现有库存表，自动识别列头', () => openImporter()),
        starterRow('pin', '创建存放库位', '设置仓库、门店、货架或备货间', () => openLocationForm()),
        starterRow('truck', '添加供应商', '集中管理供货商联系信息与采购备注', () => openSupplierForm())
      )
    );
    return;
  }

  /* Stock in the wrong place — the daily job of moving things forward,
     which no total can show: a shelf can be empty while the stockroom is
     full, and both are "in stock". */
  const short = replenishRows(store.products);
  if (short.length) {
    const shortTotals = replenishTotals(short);
    const movable = short.filter((r) => r.moves.length).length;
    root.append(el('div.card', { style: { marginBottom: '16px' } }, el('div.row.row-stacks', {},
      el('span.item-ic.warn', { html: icon('move', 18) }),
      el('div.grow', {},
        el('div', { style: { fontWeight: 600, fontSize: '14.5px' } },
          `有 ${formatQty(short.length)} 处库位低于最低备货量`),
        el('div.small.muted', {}, [
          movable ? `其中 ${formatQty(movable)} 处可直接从其他库位调拨补足` : '其他库位暂无可调拨余量',
          shortTotals.buyRows ? `${formatQty(shortTotals.buyRows)} 处需要采购补货` : null,
        ].filter(Boolean).join(' · '))
      ),
      el('a.btn.btn-secondary', { href: '#/locations' }, '前往补货')
    )));
  }

  /* Low-stock alerts */
  root.append(el('h2.section-title', {},
    '需关注商品',
    alerts.length ? el('span.badge.low', {}, String(alerts.length)) : null
  ));
  if (!alerts.length) {
    root.append(el('div.card', {},
      el('div.row', {},
        el('span.item-ic.ok', { html: icon('check', 19) }),
        el('div.grow', {},
          el('div', { style: { fontWeight: 600, fontSize: '14.5px' } }, '全部商品库存充足'),
          el('div.small.muted', {}, '当前没有任何商品达到或低于低库存预警阈值。')
        )
      )
    ));
  } else {
    const incoming = onOrderQty(store.orders);
    const stillWanted = new Set(reorderAlerts(store.products, {
      defaultLow: s.defaultLowStock,
      incoming,
      rates: demandRates(store.activity).rates,
      coverageDays: s.coverageDays,
    }).map((line) => line.product.id));
    root.append(el('div.item-list', {},
      alerts.slice(0, 6).map(({ product: p, status }) => {
        const loc = store.locationById(p.locationId);
        const tone = status === 'out' ? 'danger' : 'warn';
        const inbound = incoming.get(p.id) || 0;
        const covered = inbound > 0 && !stillWanted.has(p.id);
        return el('div.item-row.row-stacks', {},
          p.imagePath
            ? productThumb(p, { size: 36, tone })
            : el('span.item-ic', { className: `item-ic ${tone}`, html: icon(status === 'out' ? 'circleAlert' : 'alert', 18) }),
          el('div.grow', {},
            el('a.cell-link', { href: productHref(p.id) }, el('div.title', {}, p.name)),
            el('div.sub', {}, [
              STATUS_LABELS[status],
              inbound ? `在途采购 ${formatQtyIn(inbound, p.unit)}` : null,
              loc?.name,
              p.sku,
            ].filter(Boolean).join(' · '))
          ),
          el('span.alert-row-qty', {}, `剩余 ${qtyWithUnit(p.quantity, p.unit)}`),
          covered
            ? el('span.badge.ordered', { title: '已有在途采购单覆盖该缺口' }, '已下单')
            : el('button.btn.btn-secondary', {
              style: { padding: '6px 12px', fontSize: '13px' },
              'aria-label': `为 ${p.name} 补货入库`,
              onclick: () => openStockForm(p.id, { mode: 'add' }),
            }, '补货入库')
        );
      }),
      alerts.length > 6 && el('a.item-row', { href: '#/reorder', style: { justifyContent: 'center', color: 'var(--accent-text)', fontWeight: 600, fontSize: '13.5px' } },
        `在补货采购页查看全部 ${alerts.length} 项`)
    ));
  }

  /* Expiring soon — dated stock that needs selling or tossing. */
  const expiring = expiringProducts(store.products, { days: 30 });
  if (expiring.length) {
    root.append(el('h2.section-title', {},
      '临期与过期库存',
      el('span.badge.low', {}, String(expiring.length))
    ));
    root.append(el('div.item-list', {},
      expiring.slice(0, 6).map(({ product: p, expired, soon, soonest, value }) => el('div.item-row.row-stacks', {},
        el('span.item-ic', { className: `item-ic ${expired > 0 ? 'danger' : 'warn'}`, html: icon('alert', 18) }),
        el('div.grow', {},
          el('div.title', {}, p.name),
          el('div.sub', {}, [
            expired > 0 ? `已过期 ${qtyWithUnit(expired, p.unit)}` : null,
            soon > 0 ? `30 天内到期 ${qtyWithUnit(soon, p.unit)}` : null,
            expired <= 0 && soonest ? `最早到期 ${lotDateLabel(soonest)}` : null,
            formatMoney(value, s.currency),
          ].filter(Boolean).join(' · '))
        ),
        el('button.btn.btn-secondary', {
          style: { padding: '6px 12px', fontSize: '13px' },
          'aria-label': `核销 ${p.name} 的临期/过期库存`,
          // Straight into a write-off, pre-tagged as expired.
          onclick: () => openStockForm(p.id, { mode: 'remove', reason: 'expired' }),
        }, '出库核销…')
      )),
      expiring.length > 6 && el('a.item-row', { href: '#/products?status=expiring', style: { justifyContent: 'center', color: 'var(--accent-text)', fontWeight: 600, fontSize: '13.5px' } },
        `在商品档案中查看全部 ${expiring.length} 项`)
    ));
  }

  /* Recent activity */
  root.append(el('h2.section-title', {}, '最近动态'));
  if (!store.activity.length) {
    root.append(el('div.card', {}, el('p.small.muted', {}, '库存变动记录将显示在此处。')));
  } else {
    root.append(el('div.item-list', {},
      store.activity.slice(0, 8).map((a) => {
        const exists = a.productId && store.productById(a.productId);
        const open = exists ? () => openStockForm(a.productId) : null;
        return el(open ? 'button.item-row' : 'div.item-row', { onclick: open },
          el('span.item-ic', { html: icon(kindIcon(a.kind), 17) }),
          el('div.grow', {},
            el('div.title', {}, a.name),
            el('div.sub', {}, [activityLabel(a), a.note].filter(Boolean).join(' · '))
          ),
          a.delta ? el('span.activity-delta', { className: `activity-delta ${a.delta > 0 ? 'pos' : 'neg'}` },
            `${a.delta > 0 ? '+' : ''}${formatQtyIn(a.delta, a.unit)}`) : null,
          el('span.small.muted', { style: { whiteSpace: 'nowrap' } }, timeAgo(a.at))
        );
      }),
      el('a.item-row', { href: '#/history', style: { justifyContent: 'center', color: 'var(--accent-text)', fontWeight: 600, fontSize: '13.5px' } },
        '查看全部历史记录')
    ));
  }
}

function stat(ic, label, value, sub, tone = '') {
  return el('div.stat', { className: `stat ${tone}`.trim() },
    el('div.label', { html: icon(ic, 14, 2) }, el('span', {}, label)),
    el('div.value', {}, value),
    el('div.sub', {}, sub)
  );
}

function starterRow(ic, title, sub, onclick) {
  return el('button.item-row', { type: 'button', onclick },
    el('span.item-ic.accent', { html: icon(ic, 18) }),
    el('div.grow', {},
      el('div.title', {}, title),
      el('div.sub', {}, sub)
    ),
    el('span', { html: icon('chevR', 18), style: { color: 'var(--ink-3)' } })
  );
}

function greeting() {
  const h = new Date().getHours();
  const day = new Date().toLocaleDateString('zh-CN', { weekday: 'long', month: 'long', day: 'numeric' });
  const part = h < 12 ? '上午好' : h < 18 ? '下午好' : '晚上好';
  return `${part}，今天是 ${day}。`;
}
