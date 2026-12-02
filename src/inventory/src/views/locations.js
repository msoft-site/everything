import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store } from '../lib/store.js';
import { locationTotals } from '../lib/inventory.js';
import { UNASSIGNED, UNASSIGNED_LABEL, NO_LOCATION, bucketKey } from '../lib/stock.js';
import { replenishRows, replenishTotals, rowMoves } from '../lib/replenish.js';
import { EACH, formatQtyIn, unitLabel } from '../lib/units.js';
import { formatMoney, formatQty } from '../lib/util.js';
import { openLocationForm } from '../ui/locationform.js';
import { openStockForm } from '../ui/stockform.js';
import { openProductForm } from '../ui/productform.js';
import { productHref } from './product.js';
import { toast } from '../ui/toast.js';

export function locationsView() {
  const root = el('div.main-inner');
  /* Which bucket the replenish list is filtered to; null is everywhere.
     It can't be '' for that — '' is the unassigned bucket's own key. */
  const state = { locationId: null };
  const render = () => renderInto(root, state, render);
  store.addEventListener('change', render);
  render();
  root.destroy = () => store.removeEventListener('change', render);
  return root;
}

function renderInto(root, state, render) {
  clear(root);

  root.append(el('div.view-head', {},
    el('div', {},
      el('h1.view-title', {}, '库位管理'),
      el('p.view-sub', {}, '查看各仓库与门店的库存分布，以及各库位应保持的最低备货量')
    ),
    el('div.view-actions', {},
      el('button.btn.btn-primary', { html: icon('plus', 16, 2.2), onclick: () => openLocationForm() }, ' 添加库位')
    )
  ));

  if (!store.locations.length) {
    root.append(el('div.card', {}, el('div.empty', {},
      el('div.empty-icon', { html: icon('pin', 26) }),
      el('h3', {}, '暂无库位'),
      el('p', {}, '创建仓库、门店、货架或备货间，并将商品分配到对应库位。'),
      el('button.btn.btn-primary', { onclick: () => openLocationForm() }, '添加库位')
    )));
    return;
  }

  const sorted = [...store.locations].sort((a, b) => a.name.localeCompare(b.name));
  const loose = locationTotals(store.products, UNASSIGNED);
  /* Every shortfall in the account, so each card can count its own
     without asking the same question once per card. */
  const allShort = replenishRows(store.products);
  const shortBy = new Map();
  for (const row of allShort) shortBy.set(row.locationId, (shortBy.get(row.locationId) || 0) + 1);

  /* The card's shortfall count and the replenish list below are the same
     question; the link narrows the list rather than leaving the page. */
  const showShort = (id) => {
    state.locationId = id;
    render();
    document.getElementById('replenish')?.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  };

  root.append(el('div.entity-grid', {},
    sorted.map((l) => card({
      icon: 'warehouse',
      accent: true,
      title: l.name,
      sub: l.note,
      totals: locationTotals(store.products, l.id),
      short: shortBy.get(l.id) || 0,
      onShort: () => showShort(l.id),
      locationId: l.id,
      onEdit: () => openLocationForm(l),
    })),
    loose.products ? card({
      icon: 'circleAlert',
      title: UNASSIGNED_LABEL,
      sub: '尚未分配到具体库位的库存',
      totals: loose,
      short: shortBy.get(UNASSIGNED) || 0,
      onShort: () => showShort(UNASSIGNED),
      locationId: NO_LOCATION,
    }) : null
  ));

  renderReplenish(root, state, render, allShort);
}

/* ---------- Replenish ---------- */

/**
 * What to move where: every place holding less than its minimum, with
 * the transfer that would fix it and a source picked from wherever the
 * stock actually sits. Buying is Reorder's job — a shortfall no shelf
 * can supply says so and links there instead of suggesting an
 * impossible move.
 */
function renderReplenish(root, state, render, allRows) {
  const rows = state.locationId === null
    ? allRows
    : replenishRows(store.products, { locationId: state.locationId });
  const anyMinimums = allRows.length > 0 || store.products.some((p) => p.min && Object.keys(p.min).length);
  if (!anyMinimums) {
    root.append(
      el('h2.section-title', { id: 'replenish' }, '库位补货调拨'),
      el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('move', 26) }),
        el('h3', {}, '尚未设置库位最低备货量'),
        el('p', {}, '在商品编辑页的“各库位货位号与最低备货量”中设置备货下限后，低于下限的库位将自动显示在此并提供调拨建议。')
      ))
    );
    return;
  }

  const totals = replenishTotals(rows);
  const currency = store.settings.currency;

  const filter = el('select.select', {
    'aria-label': '按库位筛选补货调拨列表',
    onchange: () => {
      state.locationId = filter.value === '*' ? null : bucketKey(filter.value);
      render();
    },
  },
    el('option', { value: '*', selected: state.locationId === null }, '全部库位'),
    [...store.locations]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((l) => el('option', { value: l.id, selected: state.locationId === l.id }, l.name)),
    el('option', { value: NO_LOCATION, selected: state.locationId === UNASSIGNED }, UNASSIGNED_LABEL)
  );

  const movable = rows.filter((r) => r.moves.length);
  const moveAll = el('button.btn.btn-primary', {
    type: 'button',
    disabled: !movable.length,
    html: icon('move', 15, 2),
    onclick: () => applyMoves(movable),
  }, ` 一键调拨 ${movable.length ? formatQty(movable.length) : 0} 项`);

  root.append(
    el('h2.section-title', { id: 'replenish' }, '库位补货调拨',
      rows.length ? el('span.badge.low', {}, String(rows.length)) : null,
      el('div.grow'),
      el('div.select-wrap', {}, filter)
    ),
    !rows.length
      ? el('div.card', {}, el('div.empty', {},
        el('div.empty-icon', { html: icon('check', 26) }),
        el('h3', {}, '各库位备货充足'),
        el('p', {}, state.locationId === null
          ? '目前没有任何库位低于最低备货量。'
          : '该库位目前没有低于最低备货量的商品。')
      ))
      : el('div.card', {},
        el('div.report-head', {},
          el('div', {},
            el('h3.report-title', {},
              `共 ${formatQty(totals.rows)} 处库位缺口`),
            el('p.small.muted', {}, [
              totals.units ? `需补足 ${formatQty(totals.units)} ${unitLabel(EACH, totals.units)}` : null,
              `成本货值 ${formatMoney(totals.value, currency)}`,
              totals.buyRows ? `其中 ${totals.buyRows} 项需外部采购` : null,
            ].filter(Boolean).join(' · '))
          ),
          moveAll
        ),
        el('div.item-list', { style: { marginTop: '12px' } }, rows.map(replenishRow))
      )
  );
}

function replenishRow(row) {
  const p = row.product;
  const from = row.moves
    .map((m) => `从 ${store.locationName(m.from)} 调拨 ${formatQtyIn(m.qty, p.unit)}`)
    .join(' + ');

  return el('div.item-row.row-stacks.replenish-row', {},
    el('span.item-ic', { className: `item-ic ${row.moves.length ? 'warn' : 'danger'}`, html: icon(row.moves.length ? 'move' : 'cart', 17) }),
    el('div.grow', {},
      el('a.cell-link', { href: productHref(p.id) }, el('div.title', {}, p.name)),
      el('div.cell-sub', {}, [
        `${store.locationName(row.locationId)} 缺 ${formatQtyIn(row.need, p.unit)} ${unitLabel(p.unit, row.need)}`,
        from || null,
        row.buy > 0 ? `另有 ${formatQtyIn(row.buy, p.unit)} 全库无货` : null,
      ].filter(Boolean).join(' · '))
    ),
    row.moves.length
      ? el('button.btn.btn-secondary', {
        type: 'button',
        html: icon('move', 15, 2),
        onclick: () => applyMoves([row]),
      }, ' 调拨')
      : el('a.btn.btn-secondary', { href: '#/reorder', html: icon('cart', 15, 2) }, ' 去采购'),
    el('button.icon-btn', {
      type: 'button',
      html: icon('pencil', 16),
      'aria-label': `编辑 ${p.name}`,
      title: '编辑商品与最低备货量',
      onclick: () => openProductForm(p),
    }),
    el('button.icon-btn', {
      type: 'button',
      html: icon('packagePlus', 16),
      'aria-label': `调整 ${p.name} 库存`,
      title: '调整库存',
      onclick: () => openStockForm(p.id),
    })
  );
}

/** Perform a plan through the store, with one undo for the whole batch. */
async function applyMoves(rows) {
  const moves = rows.flatMap(rowMoves);
  if (!moves.length) {
    toast('当前没有可执行的调拨', { icon: 'info' });
    return;
  }
  try {
    const token = await store.transferMany(moves, { note: '库位补货调拨' });
    if (!token) {
      toast('没有可调拨的库存，对应余量可能已被领用', { icon: 'info' });
      return;
    }
    toast(`已完成 ${token.count} 笔库位调拨`, {
      icon: 'move',
      action: {
        label: '撤销',
        onClick: () => store.undoTransfers(token).catch(() => {
          toast('撤销失败，请检查网络连接', { icon: 'wifiOff' });
        }),
      },
    });
  } catch (err) {
    console.error(err);
    toast('调拨失败，请检查网络连接', { icon: 'wifiOff' });
  }
}

/* ---------- Location cards ---------- */

function card({ icon: ic, accent = false, title, sub, totals, short = 0, onShort = null, locationId, onEdit = null }) {
  return el('div.card.entity-card', {},
    el('div.head', {},
      el('span.item-ic', { className: `item-ic${accent ? ' accent' : ''}`, html: icon(ic, 18) }),
      el('div.grow', {},
        el('h3', {}, title),
        sub ? el('div.small.muted', {}, sub) : null
      ),
      onEdit && el('div.actions', {},
        el('button.icon-btn', {
          html: icon('pencil', 16),
          'aria-label': `编辑 ${title}`,
          onclick: onEdit,
        })
      )
    ),
    el('div.entity-stats', {},
      el('span', {}, el('strong', {}, formatQty(totals.products)), ' 种商品'),
      el('span', {}, el('strong', {}, formatQty(totals.units)), ` ${unitLabel(EACH, totals.units)}`),
      totals.measured ? el('span', {}, el('strong', {}, formatQty(totals.measured)), ' 种计量') : null,
      el('span', {}, el('strong', {}, formatMoney(totals.value, store.settings.currency)), ' 成本货值')
    ),
    short
      ? el('button.entity-link.warn-link', { type: 'button', onclick: onShort },
        el('span', { html: icon('alert', 15) }),
        ` ${formatQty(short)} 项低于备货下限`)
      : null,
    totals.products ? el('a.entity-link', { href: `#/products?location=${encodeURIComponent(locationId)}` },
      '查看库位商品', el('span', { html: icon('chevR', 15) })) : null
  );
}
