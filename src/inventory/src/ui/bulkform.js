/**
 * Bulk edit sheet: change one or more fields across a selection.
 *
 * Every control defaults to "Leave unchanged", so the dialog can only
 * ever do what was explicitly asked — the safe default when the action
 * lands on forty products at once.
 */

import { el } from './dom.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { categoriesOf } from '../lib/inventory.js';
import { formatQtyIn, isCountUnit } from '../lib/units.js';
import { demandRates, suggestedThreshold } from '../lib/demand.js';

const KEEP = '__keep__';
const NONE = '__none__';
const NEW = '__new__';

export function openBulkEditForm(ids, { onSaved } = {}) {
  const count = ids.length;
  const wanted = new Set(ids);
  const products = store.products.filter((p) => wanted.has(p.id));
  const label = `${count} 件商品`;

  const categorySelect = pick('分类', [
    ...categoriesOf(store.products).map((c) => ({ value: c, label: c })),
    { value: NEW, label: '新建分类…' },
    { value: NONE, label: '无分类' },
  ]);
  const newCategory = el('input.input', {
    // The placeholder alone would be the accessible name — and it
    // disappears the moment the user types.
    maxLength: 60, placeholder: '输入新分类名称', 'aria-label': '新分类名称',
    hidden: true, style: { marginTop: '6px' },
  });
  categorySelect.addEventListener('change', () => {
    newCategory.hidden = categorySelect.value !== NEW;
    if (!newCategory.hidden) newCategory.focus();
  });

  const locationSelect = pick('库位', [
    ...store.locations.map((l) => ({ value: l.id, label: l.name })),
    { value: NONE, label: '未分配库位' },
  ]);
  locationSelect.setAttribute('aria-describedby', 'bulk-location-hint');
  const supplierSelect = pick('供应商', [
    ...store.suppliers.map((s) => ({ value: s.id, label: s.name })),
    { value: NONE, label: '无供应商' },
  ]);

  const measured = products.some((p) => !isCountUnit(p.unit));
  const threshold = el('input.input', {
    type: 'number', min: 0, step: measured ? 'any' : 1,
    inputmode: measured ? 'decimal' : 'numeric',
    placeholder: '保持不变',
  });
  const useDefault = el('input', {
    type: 'checkbox',
    id: 'bulk-default-threshold',
    onchange: () => { threshold.disabled = useDefault.checked || useSuggested.checked; syncThresholdRow(); },
  });

  /* --- Suggested reorder points ---
     One patch per product, because every number is different by
     definition: each product's own rate of sale times its own restock
     time. Products the log can't speak for are left exactly as they
     are, and the sheet says how many that is before anything is
     applied. */
  const demand = demandRates(store.activity);
  const suggestions = new Map();
  /* Products whose threshold is already the suggested one: nothing to
     apply, but a different thing to say than "no suggestion". */
  let matching = 0;
  for (const p of products) {
    const value = suggestedThreshold(p, {
      perDay: demand.rates.get(p.id) || 0,
      leadTimeDays: store.supplierById(p.supplierId)?.leadTimeDays,
      safetyDays: store.settings.safetyDays,
    });
    if (value === null) continue;
    if (value === (p.lowStock ?? null)) matching++;
    else suggestions.set(p.id, value);
  }
  const useSuggested = el('input', {
    type: 'checkbox',
    id: 'bulk-suggest-threshold',
    disabled: !suggestions.size,
    onchange: () => {
      threshold.disabled = useDefault.checked || useSuggested.checked;
      useDefault.disabled = useSuggested.checked;
      syncThresholdRow();
    },
  });
  const suggestHint = el('p.hint');

  /** What the two threshold shortcuts would do, in the sheet's words. */
  function syncThresholdRow() {
    if (!suggestions.size) {
      if (!demand.enough) {
        suggestHint.textContent = '暂无建议：历史出库记录不足，尚无法估算销量速率。';
      } else if (matching) {
        suggestHint.textContent = `无需调整：所选商品中有 ${matching} 件已处于按销量推算的安全补货线。`;
      } else {
        suggestHint.textContent = '暂无建议：所选商品近期均无销售记录，无法推算安全补货线。';
      }
      return;
    }
    const list = products
      .filter((p) => suggestions.has(p.id))
      .slice(0, 3)
      .map((p) => `${p.name} → ${formatQtyIn(suggestions.get(p.id), p.unit)}`)
      .join('、');
    suggestHint.textContent = `共 ${count} 件中有 ${suggestions.size} 件将更新：${list}`
      + (suggestions.size > 3 ? ` 等另外 ${suggestions.size - 3} 件。` : '。');
  }

  function pick(name, options) {
    return el('select.select', { 'aria-label': name },
      el('option', { value: KEEP }, '保持不变'),
      options.map((o) => el('option', { value: o.value }, o.label))
    );
  }

  const submit = el('button.btn.btn-primary.btn-block', { type: 'submit' }, `应用到 ${label}`);

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const patch = {};
      const changes = [];

      if (categorySelect.value !== KEEP) {
        const value = categorySelect.value === NONE ? ''
          : (categorySelect.value === NEW ? newCategory.value.trim() : categorySelect.value);
        if (categorySelect.value === NEW && !value) { newCategory.focus(); return; }
        patch.category = value;
        changes.push(`分类${value ? ` → ${value}` : '已清空'}`);
      }
      if (locationSelect.value !== KEEP) {
        patch.locationId = locationSelect.value === NONE ? null : locationSelect.value;
        changes.push(`库位 → ${store.locationName(patch.locationId)}`);
      }
      if (supplierSelect.value !== KEEP) {
        patch.supplierId = supplierSelect.value === NONE ? null : supplierSelect.value;
        changes.push(`供应商 → ${store.supplierById(patch.supplierId)?.name || '无'}`);
      }
      if (useSuggested.checked) {
        changes.push(`预警阈值 → 按销量建议值（${suggestions.size} 件商品）`);
      } else if (useDefault.checked) {
        patch.lowStock = null;
        changes.push('预警阈值 → 全局默认值');
      } else if (threshold.value.trim() !== '') {
        // Rounded per product by the store, to what each one's unit can
        // hold — one number here reaches pieces and kilos alike.
        patch.lowStock = Math.max(0, Number.isFinite(threshold.valueAsNumber) ? threshold.valueAsNumber : 0);
        changes.push(`预警阈值 → ${patch.lowStock}`);
      }

      if (!changes.length) {
        toast('尚未选择任何需要修改的字段', { icon: 'info' });
        return;
      }

      submit.disabled = true;
      try {
        const summary = changes.join('，');
        // A suggested threshold is a different number per product, so it
        // goes through the per-product path — still one write, still one
        // log entry. Products with no suggestion keep the threshold they
        // have and take only what the rest of the sheet asked for.
        const n = useSuggested.checked
          ? await store.bulkUpdateEach(
            ids.map((id) => ({
              id,
              patch: suggestions.has(id) ? { ...patch, lowStock: suggestions.get(id) } : { ...patch },
            })),
            { summary }
          )
          : await store.bulkUpdateProducts(ids, patch, { summary });
        toast(`已更新 ${n} 件商品`, { icon: 'listChecks' });
        modal.close();
        onSaved?.();
      } catch (err) {
        console.error(err);
        submit.disabled = false;
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    el('p.confirm-message', { style: { marginBottom: '14px' } },
      '正在批量编辑 ', el('strong', {}, label), '。保留为“保持不变”的字段将维持原值。'),
    el('div.field-grid', {},
      el('div.field', {},
        el('label', { htmlFor: 'bulk-category' }, '分类'),
        el('div.select-wrap', {}, Object.assign(categorySelect, { id: 'bulk-category' })),
        newCategory
      ),
      el('div.field', {},
        el('label', { htmlFor: 'bulk-location' }, '默认库位'),
        el('div.select-wrap', {}, Object.assign(locationSelect, { id: 'bulk-location' })),
        // What this pick does to the stock itself, across the whole
        // selection — worth hearing before choosing, not after.
        el('p.hint', { id: 'bulk-location-hint' }, '仅存放在单个库位的商品库存将随之转移。')
      )
    ),
    el('div.field-grid', {},
      el('div.field', {},
        el('label', { htmlFor: 'bulk-supplier' }, '供应商'),
        el('div.select-wrap', {}, Object.assign(supplierSelect, { id: 'bulk-supplier' }))
      ),
      el('div.field', {},
        el('label', { htmlFor: 'bulk-threshold' }, '低库存预警阈值'),
        Object.assign(threshold, { id: 'bulk-threshold' }),
        el('label.check-row', { htmlFor: 'bulk-default-threshold' },
          useDefault, el('span', {}, `使用全局默认值（${store.settings.defaultLowStock}）`)),
        el('label.check-row', { htmlFor: 'bulk-suggest-threshold' },
          useSuggested, el('span', {}, '应用各商品按销量推算的补货线')),
        suggestHint
      )
    ),
    products.length ? el('p.hint', { style: { marginBottom: '14px' } },
      products.slice(0, 6).map((p) => p.name).join('、')
      + (products.length > 6 ? ` 等另外 ${products.length - 6} 件` : '')) : null,
    submit
  );

  syncThresholdRow();

  const modal = openModal({
    title: '批量编辑商品',
    content: form,
    // Anything picked here lands on the whole selection; losing it to a
    // stray tap means setting it all up again.
    unsaved: () => [categorySelect, locationSelect, supplierSelect].some((s) => s.value !== KEEP)
      || useDefault.checked || useSuggested.checked || threshold.value.trim() !== '',
  });
}
