/**
 * Variant families, in three small sheets:
 *
 *   openMakeFamilyForm(product)  — turn a product into the first variant
 *                                  of a family (conversion, not
 *                                  migration: same id, same stock, same
 *                                  history).
 *   openVariantForm(family)      — add a variant, seeded from the shared
 *                                  half so a second size is two fields.
 *   openFamilyForm(family)       — edit the shared half once instead of
 *                                  four times, or split the family up.
 *
 * Everything else in the app goes on treating a variant as the ordinary
 * product it is.
 */

import { el, clear, CODE_FIELD } from './dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { MAX_AXES, normalizeAxes, variantName, variantLabel } from '../lib/variants.js';
import { normalizeUnit, roundQty, isCountUnit, formatQtyIn, unitLabel } from '../lib/units.js';

/** Axis names people actually use, offered as a starting point. */
const AXIS_SUGGESTIONS = ['尺码', '颜色', '口味', '研磨度', '长度', '规格'];

/* ---------- Make a family out of a product ---------- */

export function openMakeFamilyForm(product, { onSaved } = {}) {
  if (!product || product.familyId) return;

  const nameInput = el('input.input', {
    maxLength: 120,
    value: product.name,
    'aria-label': '系列名称',
    placeholder: '例如：纯棉衬衫',
    oninput: syncPreview,
  });

  /* Up to two axes: a family with an "Add variant" row covers what a
     small shop keeps, and stops this becoming a merchandising system. */
  const axisInputs = [axisInput('尺码'), axisInput('')];
  function axisInput(value) {
    return el('input.input', {
      ...CODE_FIELD,
      maxLength: 24,
      value,
      list: 'family-axes',
      placeholder: '例如：尺码',
      'aria-label': '规格维度名称',
      oninput: () => { renderValues(); syncPreview(); },
    });
  }

  const valuesWrap = el('div.field-grid');
  const valueInputs = new Map();
  function renderValues() {
    const axes = axes_();
    clear(valuesWrap);
    for (const axis of axes) {
      const existing = valueInputs.get(axis);
      const input = existing || el('input.input', {
        maxLength: 40,
        placeholder: axis === '尺码' || axis === 'Size' ? '例如：M' : '例如：藏青色',
        'aria-label': `当前商品的${axis}`,
        oninput: syncPreview,
      });
      valueInputs.set(axis, input);
      valuesWrap.append(el('div.field', {}, el('label', {}, `当前商品的${axis}`), input));
    }
  }

  const axes_ = () => normalizeAxes(axisInputs.map((i) => i.value));
  const values_ = () => {
    const out = {};
    for (const axis of axes_()) out[axis] = valueInputs.get(axis)?.value || '';
    return out;
  };

  const preview = el('p.hint', { 'aria-live': 'polite' });
  function syncPreview() {
    const axes = axes_();
    const family = { name: nameInput.value.trim() || product.name, axes };
    const label = variantLabel(values_(), axes);
    preview.textContent = axes.length
      ? `该商品将命名为“${variantName(family, values_())}”${label ? '' : '，请填写规格值以便区分'}。`
      : '请至少填写一个规格维度，用于区分不同子规格。';
    submit.disabled = !axes.length;
  }

  const submit = el('button.btn.btn-primary.btn-block', { type: 'submit' }, '创建商品系列');
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      try {
        const family = await store.createFamily(product.id, {
          name: nameInput.value,
          axes: axes_(),
          values: values_(),
        });
        modal.close();
        onSaved?.(family);
        toast('商品系列已创建，可继续添加其他规格', {
          icon: 'boxes',
          action: { label: '添加规格', onClick: () => openVariantForm(family) },
        });
      } catch (err) {
        console.error(err);
        submit.disabled = false;
        toast(err?.message || '保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    el('datalist', { id: 'family-axes' }, AXIS_SUGGESTIONS.map((a) => el('option', { value: a }))),
    el('p.confirm-message', { style: { marginBottom: '14px' } },
      el('strong', {}, product.name),
      ' 将保留原有库存、历史记录与编码，自动成为该系列的首个子规格，各规格共用的属性将统一由系列管理。'),
    el('div.field', {}, el('label', {}, '系列名称'), nameInput),
    el('div.field-grid', {},
      el('div.field', {}, el('label', {}, '第一规格维度'), axisInputs[0]),
      el('div.field', {}, el('label', {}, `第二规格维度（可选，最多 ${MAX_AXES} 项）`), axisInputs[1])
    ),
    valuesWrap,
    preview,
    submit
  );

  renderValues();
  syncPreview();
  const modal = openModal({ title: '设为多规格系列', content: form });
}

/* ---------- Add a variant ---------- */

export function openVariantForm(family, { onSaved } = {}) {
  if (!family) return;
  const unit = normalizeUnit(family.unit);
  const counted = isCountUnit(unit);

  const valueInputs = new Map();
  const valuesWrap = el('div.field-grid', {}, family.axes.map((axis) => {
    const input = el('input.input', {
      maxLength: 40,
      'aria-label': axis,
      placeholder: axis === '尺码' || axis === 'Size' ? '例如：L' : '例如：藏青色',
      oninput: syncPreview,
    });
    valueInputs.set(axis, input);
    return el('div.field', {}, el('label', {}, axis), input);
  }));

  const sku = el('input.input', { ...CODE_FIELD, maxLength: 60, placeholder: '例如：SHIRT-L' });
  const barcode = el('input.input', { ...CODE_FIELD, maxLength: 60, inputmode: 'numeric', placeholder: '扫码或输入条码' });
  const cost = el('input.input', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', placeholder: '0.00' });
  const quantity = el('input.input', {
    type: 'number', min: 0, step: counted ? 1 : 'any',
    inputmode: counted ? 'numeric' : 'decimal', value: '0',
  });

  const values_ = () => {
    const out = {};
    for (const axis of family.axes) out[axis] = valueInputs.get(axis)?.value || '';
    return out;
  };

  const preview = el('p.hint', { 'aria-live': 'polite' });
  const skuErr = el('p.field-error', { hidden: true });
  const barcodeErr = el('p.field-error', { hidden: true });
  function syncPreview() {
    const label = variantLabel(values_(), family.axes);
    preview.textContent = label
      ? `将新增“${variantName(family, values_())}”，自动沿用系列的分类、单位、供应商、售价及预警阈值。`
      : `请填写${family.axes.length > 1 ? '各项规格值' : family.axes[0]}，以便与其他规格区分。`;
    submit.disabled = !label;
  }

  const submit = el('button.btn.btn-primary.btn-block', { type: 'submit' }, '添加规格');
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const code = sku.value.trim();
      const clash = code ? store.productBySku(code) : null;
      skuErr.hidden = !clash;
      if (clash) {
        skuErr.textContent = `“${clash.name}”已使用此 SKU 编号。`;
        sku.focus();
        return;
      }
      /* The same rule the product sheet applies: a barcode has to point
         at one product, and a scan resolves against barcodes and SKUs
         alike — so a code another product already answers to, under
         either name, would make one of them unfindable by the code
         printed on it. This sheet let it through. */
      const scanned = barcode.value.trim();
      const owner = scanned ? store.productByCode(scanned) : null;
      barcodeErr.hidden = !owner;
      if (owner) {
        const asBarcode = String(owner.barcode ?? '').trim().toLowerCase() === scanned.toLowerCase();
        barcodeErr.textContent = asBarcode
          ? `“${owner.name}”已使用此条码。`
          : `“${owner.name}”已将该码用作 SKU，扫码会同时匹配两者并造成冲突。`;
        barcode.focus();
        return;
      }
      submit.disabled = true;
      try {
        const created = await store.addVariant(family.id, {
          values: values_(),
          sku: code,
          barcode: barcode.value.trim(),
          cost: cost.value.trim() === '' ? undefined : Math.max(0, cost.valueAsNumber || 0),
          quantity: quantity.value.trim() === '' ? 0 : roundQty(quantity.valueAsNumber, unit),
        });
        toast(`已添加 ${created.name}`, { icon: 'boxes' });
        modal.close();
        onSaved?.(created);
      } catch (err) {
        console.error(err);
        submit.disabled = false;
        toast(err?.message || '保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    el('p.confirm-message', { style: { marginBottom: '14px' } },
      '为 ', el('strong', {}, family.name),
      ' 添加新的子规格。只需填写差异项，其余信息自动继承自系列。'),
    valuesWrap,
    el('div.field-grid', {},
      el('div.field', {}, el('label', {}, 'SKU 编号'), sku, skuErr),
      el('div.field', {}, el('label', {}, '条码'), barcode, barcodeErr)
    ),
    el('div.field-grid', {},
      el('div.field', {}, el('label', {}, '单位采购成本'), cost),
      el('div.field', {}, el('label', {}, '期初库存'), quantity)
    ),
    preview,
    submit
  );

  syncPreview();
  const modal = openModal({
    title: '添加子规格',
    content: form,
    unsaved: () => [...valueInputs.values()].some((i) => i.value.trim() !== '')
      || sku.value.trim() !== '' || barcode.value.trim() !== ''
      || cost.value.trim() !== '' || quantity.value.trim() !== '0',
  });
}

/* ---------- Edit the family ---------- */

export function openFamilyForm(family, { onSaved } = {}) {
  if (!family) return;
  const variants = store.variantsOf(family.id);

  const f = {
    name: el('input.input', { maxLength: 120, value: family.name, required: true }),
    category: el('input.input', { maxLength: 60, value: family.category || '', placeholder: '例如：服装鞋帽' }),
    unit: el('input.input', { ...CODE_FIELD, maxLength: 12, value: isCountUnit(family.unit) ? '件' : normalizeUnit(family.unit), placeholder: '件' }),
    price: el('input.input', {
      type: 'number', min: 0, step: '0.01', inputmode: 'decimal',
      value: family.price ?? '', placeholder: '选填',
    }),
    lowStock: el('input.input', {
      type: 'number', min: 0, step: 1, inputmode: 'numeric',
      value: family.lowStock ?? '', placeholder: `默认值 (${store.settings.defaultLowStock})`,
    }),
    supplier: el('select.select', {}),
    notes: el('textarea.textarea', { maxLength: 500, value: family.notes || '' }),
  };
  f.supplier.append(el('option', { value: '' }, '无供应商'));
  for (const s of store.suppliers) {
    f.supplier.append(el('option', { value: s.id, selected: s.id === family.supplierId }, s.name));
  }

  const axisInputs = [0, 1].map((i) => el('input.input', {
    ...CODE_FIELD, maxLength: 24, value: family.axes[i] || '',
    list: 'family-axes-edit', placeholder: i ? '选填' : '例如：尺码',
    'aria-label': `规格维度 ${i + 1}`,
  }));

  const submit = el('button.btn.btn-primary.btn-block', { type: 'submit' }, `保存（同步至 ${variants.length} 个规格）`);
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const name = f.name.value.trim();
      if (!name) { f.name.focus(); return; }
      submit.disabled = true;
      try {
        await store.updateFamily(family.id, {
          name,
          axes: normalizeAxes(axisInputs.map((i) => i.value)),
          category: f.category.value.trim(),
          unit: normalizeUnit(f.unit.value),
          supplierId: f.supplier.value || null,
          price: f.price.value.trim() === '' ? null : Math.max(0, f.price.valueAsNumber || 0),
          lowStock: f.lowStock.value.trim() === '' ? null : Math.max(0, f.lowStock.valueAsNumber || 0),
          notes: f.notes.value.trim(),
        });
        toast('商品系列已保存，所有子规格已同步更新', { icon: 'boxes' });
        modal.close();
        onSaved?.();
      } catch (err) {
        console.error(err);
        submit.disabled = false;
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    el('datalist', { id: 'family-axes-edit' }, AXIS_SUGGESTIONS.map((a) => el('option', { value: a }))),
    el('p.confirm-message', { style: { marginBottom: '14px' } },
      '以下为系列内所有子规格的共享信息。保存后将一次性同步至全部 ',
      el('strong', {}, `${variants.length} 个规格`),
      '。'),
    el('div.field', {}, el('label', {}, '系列名称'), f.name),
    el('div.field-grid', {},
      el('div.field', {}, el('label', {}, '第一规格维度'), axisInputs[0]),
      el('div.field', {}, el('label', {}, '第二规格维度'), axisInputs[1])
    ),
    el('div.field-grid', {},
      el('div.field', {}, el('label', {}, '分类'), f.category),
      el('div.field', {}, el('label', {}, '计量单位'), f.unit)
    ),
    el('div.field-grid', {},
      el('div.field', {}, el('label', {}, '销售价格'), f.price),
      el('div.field', {}, el('label', {}, '低库存预警阈值'), f.lowStock)
    ),
    el('div.field', {}, el('label', {}, '供应商'), el('div.select-wrap', {}, f.supplier)),
    el('div.field', {}, el('label', {}, '备注'), f.notes),
    variantList(),
    submit,
    el('div.form-actions', {},
      el('button.btn.btn-secondary', {
        type: 'button', html: icon('plus', 16, 2.2),
        onclick: () => { modal.close(); openVariantForm(family, { onSaved }); },
      }, ' 添加规格'),
      el('button.btn.btn-secondary', {
        type: 'button', html: icon('move', 16, 2),
        onclick: dissolve,
      }, ' 拆分系列')
    )
  );

  /** What's in the family now, read-only: the edit is per variant. */
  function variantList() {
    if (!variants.length) return null;
    return el('div.field', {},
      el('label', {}, '包含规格'),
      el('div.stock-split', {}, variants.map((p) => el('div', {},
        el('span.grow', {}, variantLabel(p.axes, family.axes) || p.name,
          p.sku ? el('span.small.muted.mono', {}, ` ${p.sku}`) : null),
        el('strong', {}, `${formatQtyIn(p.quantity, p.unit)} ${unitLabel(p.unit, p.quantity)}`)
      )))
    );
  }

  async function dissolve() {
    const ok = await confirmDialog({
      title: '拆分该商品系列？',
      message: `旗下 ${variants.length} 个子规格将保留各自库存、编码与历史记录，转为独立商品，仅解除系列分组关系。`,
      confirmLabel: '确认拆分',
      danger: false,
    });
    if (!ok) return;
    try {
      const n = await store.dissolveFamily(family.id);
      toast(`已拆分为 ${n} 件独立商品`, { icon: 'boxes' });
      modal.close();
      onSaved?.();
    } catch (err) {
      console.error(err);
      toast('拆分失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  const state = () => JSON.stringify([
    f.name.value, f.category.value, f.unit.value, f.price.value, f.lowStock.value,
    f.supplier.value, f.notes.value, axisInputs.map((i) => i.value),
  ]);
  const opened = state();
  const modal = openModal({
    title: '编辑商品系列',
    content: form,
    unsaved: () => state() !== opened,
  });
}
