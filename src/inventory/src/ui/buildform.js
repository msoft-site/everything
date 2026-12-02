/**
 * Build a kit: how many to make, where they land, and what it takes out
 * of stock to do it — spelled out before anything moves, because a build
 * is several removals and a receipt in one action.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { componentRows, componentsFor, buildableQty, kitUnitCost, limitingComponent } from '../lib/kits.js';
import { isCountUnit, roundQty, formatQtyIn, unitLabel, qtyWithUnit } from '../lib/units.js';
import { formatMoney } from '../lib/util.js';
import { UNASSIGNED, UNASSIGNED_LABEL } from '../lib/stock.js';

export function openBuildForm(productId, { onSaved } = {}) {
  const product = store.productById(productId);
  if (!product) return;
  const unit = product.unit;
  const counted = isCountUnit(unit);
  const most = buildableQty(product, store.products);
  const limit = limitingComponent(product, store.products);

  const qtyInput = el('input.input', {
    type: 'number', min: 0,
    step: counted ? 1 : 'any',
    inputmode: counted ? 'numeric' : 'decimal',
    value: String(most > 0 ? 1 : 0),
    'aria-label': '组装数量',
    'data-autofocus': '',
    oninput: update,
  });

  const locSelect = store.locations.length
    ? el('select.select', { 'aria-label': '成品入库库位' },
      [...store.locations.map((l) => ({ id: l.id, name: l.name })), { id: UNASSIGNED, name: UNASSIGNED_LABEL }]
        .map((o) => el('option', { value: o.id, selected: o.id === (product.locationId || UNASSIGNED) }, o.name)))
    : null;

  const noteInput = el('input.input', { maxLength: 120, placeholder: '例如：周末备货组装' });
  const takes = el('div.item-list', { style: { marginTop: '8px' } });
  const summary = el('p.hint', { 'aria-live': 'polite' });
  const submit = el('button.btn.btn-primary.btn-block', { type: 'submit' }, '确认组装');

  const wanted = () => {
    const n = qtyInput.valueAsNumber;
    if (!Number.isFinite(n) || n <= 0) return 0;
    return roundQty(n, unit);
  };

  function update() {
    const n = wanted();
    const parts = componentsFor(product, n || 1, store.products);
    const unitCost = kitUnitCost(product, store.products);
    clear(takes);
    for (const row of componentRows(product, store.products)) {
      const need = parts.find((x) => x.productId === row.productId)?.qty ?? 0;
      const short = row.product && need > row.onHand;
      takes.append(el('div.item-row.row-stacks', {},
        el('span.item-ic', { className: `item-ic${short || row.missing ? ' warn' : ''}`, html: icon(short || row.missing ? 'alert' : 'package', 17) }),
        el('div.grow', {},
          el('div.title', {}, row.product?.name || '已删除商品'),
          el('div.cell-sub', {}, row.missing
            ? '已从商品档案中删除，无法按此配方组装'
            : `现有 ${formatQtyIn(row.onHand, row.product.unit)} · 每${unitLabel(unit, 1)}消耗 ${formatQtyIn(row.qty, row.product.unit)}`)
        ),
        el('strong', { style: short ? { color: 'var(--warn)' } : null },
          `${formatQtyIn(need, row.product?.unit)} ${unitLabel(row.product?.unit, need)}`)
      ));
    }
    const enough = n > 0 && n <= most;
    submit.disabled = !enough;
    summary.textContent = !most
      ? (limit?.missing
        ? '配方中有组件已被删除，暂无法组装。'
        : `组件“${limit?.product?.name || '相关组件'}”库存不足，无法组装。`)
      : n > most
        ? `当前现有组件最多可组装 ${formatQtyIn(most, unit)}，“${limit?.product?.name}”将最先耗尽。`
        : `将消耗价值 ${formatMoney(unitCost * (n || 0), store.settings.currency)} 的组件，`
          + `并按每${unitLabel(unit, 1)} ${formatMoney(unitCost, store.settings.currency)} 的成本入库 ${qtyWithUnit(n, unit)}。`;
  }

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const n = wanted();
      if (!n) return;
      submit.disabled = true;
      try {
        await store.buildKit(product.id, {
          qty: n,
          locationId: locSelect ? locSelect.value : undefined,
          note: noteInput.value,
        });
        toast(`已组装 ${formatQtyIn(n, unit)} × ${product.name}`, { icon: 'boxes' });
        modal.close();
        onSaved?.();
      } catch (err) {
        console.error(err);
        submit.disabled = false;
        toast(err?.message || '组装失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    el('p.confirm-message', { style: { marginBottom: '12px' } },
      el('strong', {}, product.name),
      most > 0
        ? `：当前组件库存最多可组装 ${formatQtyIn(most, unit)}。`
        : '：当前组件库存不足，暂无法组装。'),
    el('div.field', {},
      el('label', { htmlFor: 'build-qty' }, '组装数量'),
      Object.assign(qtyInput, { id: 'build-qty' })
    ),
    locSelect
      ? el('div.field', {},
        el('label', { htmlFor: 'build-loc' }, '入库库位'),
        el('div.select-wrap', {}, Object.assign(locSelect, { id: 'build-loc' }))
      )
      : null,
    el('div.field', {},
      el('label', {}, '需消耗组件'),
      takes
    ),
    el('div.field', {},
      el('label', { htmlFor: 'build-note' }, '备注'),
      Object.assign(noteInput, { id: 'build-note' })
    ),
    summary,
    submit
  );

  update();
  const modal = openModal({
    title: '组装套装',
    content: form,
    unsaved: () => noteInput.value.trim() !== '',
  });
}
