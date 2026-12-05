/**
 * The product form and the category manager, shared by the Products view and
 * by the register (an unknown barcode offers to create the product with its
 * SKU already filled in).
 */

import { el, clear, keepFocus } from './dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { openCameraScanner } from './scanner.js';
import { openStockAdjust } from './stock-adjust.js';
import { photoBlob } from './image.js';
import { productPhotoUrl } from './product-photos.js';
import { store, PRODUCT_SLOTS, DEFAULT_LOW_STOCK } from '../lib/store.js';
import { parseAmount } from '../lib/money.js';
import { cameraScanSupported, findBySku } from '../lib/scan.js';
import { groupSummary } from '../lib/options.js';
import { marginPercent } from '../lib/profit.js';
import { formatMoney } from '../lib/money.js';
import { uid, plural } from '../lib/util.js';
import { todayISO, formatDay, formatTime } from '../lib/dates.js';

/** How a ledger entry names itself in the product's history list. */
const MOVEMENT_LABELS = {
  sale: '销售', refund: '退款', void: '作废',
  received: '采购入库', recount: '盘点调整', damage: '损耗 / 报废',
  stocktake: '库存盘点', other: '手动调整',
};

function movementLabel(m) {
  const base = MOVEMENT_LABELS[m.reason] || '手动调整';
  const name = m.receiptNumber ? `${base} #${m.receiptNumber}` : base;
  return m.note ? `${name} · ${m.note}` : name;
}

/** Other products already using this SKU - a scan of it would be ambiguous. */
export function skuClashes(sku, selfId = null) {
  return findBySku(store.products, sku).filter((p) => p.id !== selfId);
}

/**
 * openProductForm(existing?, { prefill, onSaved })
 *
 * `prefill` seeds a new product (currently { sku }); `onSaved(product)` fires
 * after a successful write, which is how a scan-to-create lands the new
 * product straight in the cart.
 */
export function openProductForm(existing = null, { prefill = null, onSaved = null } = {}) {
  // The visible .label sits beside the field rather than wrapping it, so it
  // names nothing for a screen reader; every field carries its own name, as
  // the rest of the app's inputs do.
  const nameInput = el('input.input', {
    type: 'text', value: existing?.name || '', maxLength: 60, required: true, 'aria-label': '商品名称',
  });
  const priceInput = el('input.input', {
    type: 'text', inputmode: 'decimal', 'aria-label': '售价',
    // Two decimals, like every other place this app shows money: a $3.80
    // product opened its own price field reading "3.8", the one screen where
    // a price didn't look like one - and a lost trailing digit is exactly
    // what that reads as. The option editor's deltas already do this.
    value: existing ? (Number(existing.price) || 0).toFixed(2) : '', placeholder: '0.00',
  });
  /* Cost: optional, and invisible in its consequences until it's filled in.
     The margin is spelled out live under the two fields, because "is 4.20 on
     1.10 a good price?" is the question this field exists to answer. */
  const costInput = el('input.input', {
    type: 'text', inputmode: 'decimal', 'aria-label': '成本',
    value: existing?.cost !== null && existing?.cost !== undefined
      ? (Number(existing.cost) || 0).toFixed(2) : '',
    placeholder: '选填',
  });
  const marginNote = el('p.small.field-note.margin-note', { 'aria-live': 'polite' });
  const renderMargin = () => {
    const price = parseAmount(priceInput.value);
    const costText = String(costInput.value).trim();
    const cost = costText ? parseAmount(costText) : null;
    const cash = (n) => formatMoney(n, store.settings.currency);
    clear(marginNote);
    marginNote.classList.remove('field-note-warn');
    if (!costText) {
      marginNote.append(el('span', {}, '成本为选填项。填写后可在「报表」中查看毛利与毛利率。'));
      return;
    }
    if (cost === null || price === null) {
      marginNote.classList.add('field-note-warn');
      marginNote.append(el('span', {}, '请以纯数字输入成本，或清空此项。'));
      return;
    }
    const pct = marginPercent(price, cost);
    const per = soldBy === 'measure' ? ` / ${unit}` : '';
    if (pct === null) {
      marginNote.append(el('span', {}, `成本 ${cash(cost)}${per}。设置大于 0 的售价即可查看毛利率。`));
      return;
    }
    const profit = Math.round((price - cost) * 100) / 100;
    marginNote.classList.toggle('field-note-warn', profit <= 0);
    marginNote.append(el('span', {}, profit < 0
      ? `${cash(price)} − ${cash(cost)} = −${cash(Math.abs(profit))}${per}（低于成本销售）。`
      : profit === 0
        ? `${cash(price)} − ${cash(cost)} = ${cash(0)}${per}（按成本平价销售）。`
        : `${cash(price)} − ${cash(cost)} = ${cash(profit)}${per} · 毛利率 ${pct}%`));
  };
  priceInput.addEventListener('input', renderMargin);
  costInput.addEventListener('input', renderMargin);

  // The length cap matches Store.#cleanProduct's, and the camera path
  // below applies it too - a code the store would shorten must not look
  // scannable in full here.
  const skuInput = el('input.input', {
    type: 'text', value: existing?.sku || prefill?.sku || '', maxLength: 128, placeholder: '选填',
    'aria-label': 'SKU 或条码',
  });

  /* SKU: warn about clashes as they happen, and offer the camera where it works. */
  const skuNote = el('p.small.field-note');
  const renderSkuNote = () => {
    const clashes = skuClashes(skuInput.value, existing?.id);
    clear(skuNote);
    skuNote.classList.toggle('field-note-warn', clashes.length > 0);
    if (clashes.length) {
      skuNote.append(el('span', {},
        `与 ${clashes.length === 1 ? `「${clashes[0].name}」` : `另外 ${clashes.length} 件商品`} 条码重复，扫码时将无法自动区分。`));
    }
  };
  skuInput.addEventListener('input', renderSkuNote);

  const skuField = el('div.field', {},
    el('label.label', {}, 'SKU / 条码'),
    cameraScanSupported()
      ? el('div.row', {},
        el('div.grow', {}, skuInput),
        el('button.icon-btn.input-side-btn', {
          type: 'button', html: icon('scan', 18, 1.8),
          title: '扫描条码填入此栏',
          'aria-label': '扫描条码填入此栏',
          onclick: () => openCameraScanner({
            title: '扫描 SKU 条码',
            // Programmatic assignment bypasses maxLength; cap like the store does.
            onCode: (code) => { skuInput.value = code.slice(0, 128); renderSkuNote(); skuInput.focus(); },
          }),
        }))
      : skuInput,
    skuNote
  );
  renderSkuNote();

  let categoryId = existing?.categoryId || null;
  const catSelect = el('select.select', {
    'aria-label': '商品分类',
    onchange: (e) => {
      if (e.target.value === '__new') {
        renderCatOptions(); // snap back while the dialog is open
        const input = el('input.input', { type: 'text', placeholder: '例如：饮品', 'aria-label': '分类名称' });
        const mini = openModal({
          title: '新建分类',
          content: el('form', {
            onsubmit: async (ev) => {
              ev.preventDefault();
              if (!input.value.trim()) {
                input.focus();
                toast('请输入分类名称', { icon: 'alert' });
                return;
              }
              const btn = ev.target.querySelector('button[type=submit]');
              btn.disabled = true;
              let cat;
              try {
                cat = await store.addCategory(input.value);
              } catch (err) {
                console.error(err);
                btn.disabled = false;
                toast('无法添加分类，请检查网络连接', { icon: 'wifiOff' });
                return;   // leave the dialog up with the name still typed in
              }
              if (cat) categoryId = cat.id;
              mini.close();
              renderCatOptions();
            },
          },
            el('div.field', {}, input),
            el('button.btn.btn-primary.btn-block', { type: 'submit' }, '添加分类')
          ),
        });
        input.focus();
      } else {
        categoryId = e.target.value || null;
      }
    },
  });
  const renderCatOptions = () => {
    clear(catSelect);
    catSelect.append(
      el('option', { value: '', selected: !categoryId }, '未分类'),
      ...store.categories.map((c) => el('option', { value: c.id, selected: c.id === categoryId }, c.name)),
      el('option', { value: '__new' }, '+ 新建分类…')
    );
  };
  renderCatOptions();

  let taxId = existing?.taxId ?? null;
  const defaultTax = store.tax(store.settings.defaultTaxId);
  const taxSelect = el('select.select', {
    'aria-label': '税率',
    onchange: (e) => { taxId = e.target.value === 'default' ? null : e.target.value; },
  },
    el('option', { value: 'default', selected: taxId === null },
      defaultTax ? `默认 · ${defaultTax.name} ${defaultTax.rate}%` : '默认 · 免税'),
    ...store.taxes.map((t) => el('option', { value: t.id, selected: taxId === t.id }, `${t.name} · ${t.rate}%`)),
    el('option', { value: 'none', selected: taxId === 'none' }, '免税')
  );

  /* Photo: picked now, written to fs only after the product itself saves -
     a new product has no id to file it under until then. undefined means
     untouched; null means "remove"; a Blob is the new picture. */
  let pendingPhoto;
  let pendingPhotoUrl = null;
  const photoField = el('div.field');
  // Removing or replacing the picture rebuilds the row those buttons are in.
  function renderPhotoField() {
    keepFocus(photoField, paintPhotoField);
  }

  function paintPhotoField() {
    clear(photoField);
    const hasStored = !!existing?.photo && pendingPhoto === undefined;
    const hasNew = pendingPhoto instanceof Blob;
    const preview = el('span.photo-preview', {},
      hasNew ? el('img', { src: pendingPhotoUrl, alt: '' })
        : el('span', { html: icon('image', 20, 1.6) }));
    if (hasStored) {
      productPhotoUrl(existing)?.then((url) => {
        if (url && preview.isConnected && pendingPhoto === undefined) {
          preview.replaceChildren(el('img', { src: url, alt: '' }));
        }
      });
    }
    const pick = () => {
      // No `capture`: it would jump straight to the live camera on phones
      // and tablets, with no way to pick a photo the shop already has. The
      // picker's own sheet still offers the camera as one of the options.
      const input = el('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
      const done = () => input.remove();
      input.addEventListener('cancel', done, { once: true });
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        done();
        if (!file) return;
        let blob;
        try {
          blob = await photoBlob(file);
        } catch (err) {
          toast(err.message || '无法读取该图片', { icon: 'alert', duration: 5000 });
          return;
        }
        if (pendingPhotoUrl) URL.revokeObjectURL(pendingPhotoUrl);
        pendingPhoto = blob;
        pendingPhotoUrl = URL.createObjectURL(blob);
        renderPhotoField();
      }, { once: true });
      document.body.append(input);
      input.click();
    };
    photoField.append(
      el('label.label', {}, '商品图片'),
      el('div.row', {},
        preview,
        el('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: pick },
          hasStored || hasNew ? '更换图片' : '添加图片'),
        (hasStored || hasNew) && el('button.btn.btn-ghost.btn-sm.btn-danger-ghost', {
          type: 'button',
          onclick: () => {
            if (pendingPhotoUrl) URL.revokeObjectURL(pendingPhotoUrl);
            pendingPhotoUrl = null;
            pendingPhoto = existing?.photo ? null : undefined;
            renderPhotoField();
          },
        }, '移除')),
      el('p.small.field-note', {},
        '显示在收银台按钮与商品目录中；未上传图片时将显示色块。图片不包含在 JSON 备份中。')
    );
  }
  renderPhotoField();

  let slot = existing?.slot || PRODUCT_SLOTS[(store.products.length) % PRODUCT_SLOTS.length];
  const slotRow = el('div.slot-row', { role: 'radiogroup', 'aria-label': '色块颜色' });
  const renderSlots = () => keepFocus(slotRow, () => {
    clear(slotRow);
    for (const s of PRODUCT_SLOTS) {
      slotRow.append(el('button.slot-swatch', {
        type: 'button',
        className: `slot-swatch slot-${s}${slot === s ? ' active' : ''}`,
        role: 'radio', 'aria-checked': slot === s ? 'true' : 'false', 'aria-label': `颜色 ${s}`,
        onclick: () => { slot = s; renderSlots(); },
      }, slot === s ? el('span', { html: icon('check', 14, 3) }) : null));
    }
  });
  renderSlots();

  /* Sold by: the each (default), or a measure - weight, volume, length.
     Measured products price per unit, take decimal quantities at the
     register, and have no option groups (a per-kilo delta has no honest
     meaning), so the options editor hides when measure is picked. */
  const UNITS = ['kg', 'g', 'lb', 'oz', 'L', 'm'];
  let soldBy = existing?.soldBy === 'measure' ? 'measure' : 'each';
  let unit = existing?.unit || UNITS[0];
  const soldBySeg = el('div.seg', { role: 'group', 'aria-label': '计价方式' });
  const renderSoldBy = () => keepFocus(soldBySeg, () => {
    clear(soldBySeg);
    for (const [v, label] of [['each', '按件'], ['measure', '称重 / 计量']]) {
      soldBySeg.append(el('button.seg-btn', {
        type: 'button',
        className: `seg-btn${soldBy === v ? ' active' : ''}`,
        'aria-pressed': soldBy === v ? 'true' : 'false',
        onclick: () => { soldBy = v; renderSoldBy(); syncSoldBy(); },
      }, label));
    }
  });
  renderSoldBy();

  const customUnit = !existing || UNITS.includes(unit) ? false : soldBy === 'measure';
  const unitText = el('input.input', {
    type: 'text', maxLength: 12, placeholder: '例如：斤',
    value: customUnit ? unit : '', 'aria-label': '自定义单位',
    style: { display: customUnit ? '' : 'none' },
  });
  unitText.addEventListener('input', () => { unit = unitText.value.trim() || '单位'; });
  const unitSelect = el('select.select', {
    'aria-label': '计量单位',
    onchange: (e) => {
      const v = e.target.value;
      if (v === '__custom') {
        unitText.style.display = '';
        unit = unitText.value.trim() || '单位';
        unitText.focus();
      } else {
        unitText.style.display = 'none';
        unit = v;
      }
    },
  },
    UNITS.map((u) => el('option', { value: u, selected: !customUnit && unit === u }, u)),
    el('option', { value: '__custom', selected: customUnit }, '其他…')
  );
  const unitField = el('div.field', {},
    el('label.label', {}, '单位'),
    el('div.row', {}, el('div.select-wrap', {}, unitSelect), el('div.grow', {}, unitText)));

  const soldByField = el('div.field', {},
    el('label.label', {}, '计价方式'),
    el('div.row', {}, soldBySeg),
    el('p.small.field-note', {},
      '按计量销售时，收银台将提示输入数量（如按每公斤单价输入 0.735 kg）。'));

  /* Option groups live in a dedicated editor - a menu's worth of sizes and
     add-ons needs room, and most products never open it. */
  let options = structuredClone(existing?.options || []);
  const optionsBtn = el('button.btn.btn-ghost.btn-block.options-btn', {
    type: 'button',
    onclick: () => openOptionsEditor(options, (next) => { options = next; renderOptionsBtn(); }),
  });
  const renderOptionsBtn = () => {
    clear(optionsBtn);
    const choices = options.reduce((a, g) => a + g.choices.length, 0);
    optionsBtn.append(
      el('span.options-btn-ic', { html: icon('sliders', 17, 1.9) }),
      el('span.options-btn-text', {},
        el('span.options-btn-title', {}, options.length ? groupSummary(options) : '添加规格选项'),
        el('span.options-btn-sub', {}, options.length
          ? `${options.length} 个选项组 · ${choices} 个选项`
          : '杯型、奶底、加料等可加价的规格选项')),
      el('span.options-btn-go', { html: icon('chevR', 16, 2) })
    );
  };
  renderOptionsBtn();

  const tracked = existing?.stock !== null && existing?.stock !== undefined;
  const trackToggle = el('input', {
    type: 'checkbox', id: 'track-stock',
    checked: tracked,
  });
  const stockInput = el('input.input', {
    type: 'text', inputmode: 'numeric',
    value: existing?.stock ?? '', placeholder: '0',
    'aria-label': '当前库存',
  });
  // Whether the human actually retyped the count. The prefill is a snapshot
  // from when the form opened; the register keeps selling while it's open,
  // and only a deliberate entry may overwrite the live level.
  let stockEdited = false;
  stockInput.addEventListener('input', () => { stockEdited = true; });
  const stockLabel = el('label.label', {}, '当前库存');
  const lowInput = el('input.input', {
    type: 'text', inputmode: 'numeric',
    value: existing?.lowStock ?? '', placeholder: String(DEFAULT_LOW_STOCK),
    'aria-label': '低库存预警阈值',
  });

  /* An existing tracked product adjusts its count through the ledger, and
     shows the last few movements - "why is this number wrong?" answered. */
  const movementsWrap = el('div.movement-list', { style: { marginTop: '10px' } });
  async function renderMovements() {
    clear(movementsWrap);
    let moves;
    try {
      moves = await store.stockMovementsFor(existing.id, { limit: 5 });
    } catch (err) {
      console.error(err);
      return;
    }
    if (!moves.length) {
      movementsWrap.append(el('p.small.muted', {}, '暂无库存流水记录。销售、退款与手动调整都会记录在此。'));
      return;
    }
    for (const m of moves) {
      movementsWrap.append(el('div.movement-row', {},
        el('span.movement-time', {}, `${formatDay(todayISO(new Date(m.at)))} ${formatTime(m.at)}`),
        el('span.grow', {}, movementLabel(m)),
        el('span.movement-amount', {
          className: `movement-amount${m.delta < 0 ? ' out' : ''}`,
        }, `${m.delta > 0 ? '+' : '−'}${Math.abs(m.delta)}${m.unit ? ` ${m.unit}` : ''} → ${m.level}`)
      ));
    }
  }
  const stockExtras = existing && tracked
    ? el('div.field', {},
      el('button.btn.btn-ghost.btn-sm', {
        type: 'button', html: icon('package', 15, 2),
        onclick: () => openStockAdjust(store.product(existing.id) || existing, {
          onDone: () => {
            const live = store.product(existing.id);
            if (live) stockInput.value = String(live.stock ?? '');
            renderMovements();
          },
        }),
      }, ' 调整库存…'),
      movementsWrap)
    : null;
  if (stockExtras) renderMovements();

  const stockField = el('div', {},
    el('div.form-grid', {},
      el('div.field', {}, stockLabel, stockInput),
      el('div.field', {}, el('label.label', {}, '低库存预警阈值'), lowInput)
    ),
    stockExtras);
  const syncStock = () => { stockField.style.display = trackToggle.checked ? '' : 'none'; };
  trackToggle.addEventListener('change', syncStock);
  syncStock();

  /* Everything that changes when the product is sold by measure. */
  const priceLabel = el('label.label', {}, '售价');
  const costLabel = el('label.label', {}, '成本');
  const optionsField = el('div.field', {}, el('label.label', {}, '规格选项'), optionsBtn);
  const syncSoldBy = () => {
    const measured = soldBy === 'measure';
    unitField.style.display = measured ? '' : 'none';
    optionsField.style.display = measured ? 'none' : '';
    priceLabel.textContent = measured ? `每 ${unit} 售价` : '售价';
    priceInput.setAttribute('aria-label', priceLabel.textContent);
    costLabel.textContent = measured ? `每 ${unit} 成本` : '成本';
    costInput.setAttribute('aria-label', costLabel.textContent);
    renderMargin();
    stockLabel.textContent = measured ? `当前库存 (${unit})` : '当前库存';
    stockInput.inputMode = measured ? 'decimal' : 'numeric';
    lowInput.inputMode = measured ? 'decimal' : 'numeric';
  };
  unitSelect.addEventListener('change', syncSoldBy);
  unitText.addEventListener('input', syncSoldBy);
  syncSoldBy();

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const price = parseAmount(priceInput.value);
      // A name of nothing but spaces satisfies the browser's own `required`
      // check, so this is all that stands between it and a nameless product.
      // It used to hand the field back without a word, which on a tablet -
      // where the keyboard covers the field it just focused - is a Save
      // button that simply doesn't work.
      if (!nameInput.value.trim()) {
        nameInput.focus();
        toast('请填写商品名称', { icon: 'alert' });
        return;
      }
      if (price === null) { priceInput.focus(); toast('请输入有效的售价', { icon: 'alert' }); return; }
      // An empty cost field is a real answer - most shops keep no costs. A
      // figure that can't be read is not: stored as nothing, it would report
      // the product's whole price as margin and say nothing about it.
      const costText = String(costInput.value).trim();
      const cost = costText ? parseAmount(costText) : null;
      if (costText && cost === null) {
        costInput.focus();
        toast('请以纯数字输入成本，或清空此项', { icon: 'alert' });
        return;
      }

      // A duplicate SKU makes barcode lookup ambiguous - say so, but let the
      // shopkeeper decide; they may be mid-way through renumbering.
      const clashes = skuClashes(skuInput.value, existing?.id);
      if (clashes.length) {
        const ok = await confirmDialog({
          title: 'SKU 条码已被使用',
          message: `${clashes.length === 1 ? `「${clashes[0].name}」` : `已有 ${clashes.length} 件商品`} 正在使用条码 ${skuInput.value.trim()}。扫码时将显示筛选列表而非直接加入购物车。`,
          confirmLabel: '仍要保存',
          danger: false,
        });
        if (!ok) { skuInput.focus(); return; }
      }

      // Not parseAmount: that's for money and refuses signs, and stock can
      // legitimately be negative (an oversell is recorded, never blocked).
      const stockText = String(stockInput.value).trim().replace(/,/g, '.');
      const typedStock = stockText === '' ? NaN : Number(stockText);
      // A tracked count that doesn't parse ('4o', a stray unit suffix, a
      // cleared field) is re-asked, never quietly written as zero.
      if (trackToggle.checked && stockText !== '' && !Number.isFinite(typedStock)) {
        stockInput.focus();
        toast('请为当前库存输入有效数字', { icon: 'alert' });
        return;
      }
      // The threshold gets the same treatment as the count beside it. A
      // figure that isn't a number (or a negative one) was stored as "no
      // threshold", so the product quietly went back to warning at the app
      // default and nothing said the typed figure had been thrown away.
      const lowText = String(lowInput.value).trim().replace(/,/g, '.');
      const typedLow = lowText === '' ? NaN : Number(lowText);
      if (trackToggle.checked && lowText !== '' && !(Number.isFinite(typedLow) && typedLow >= 0)) {
        lowInput.focus();
        toast('请为低库存预警输入有效数字', { icon: 'alert' });
        return;
      }
      const input = {
        name: nameInput.value, price, cost, categoryId, sku: skuInput.value,
        taxId, slot, options, soldBy, unit,
        // The stamp is managed by set/removeProductPhoto below; edits must
        // carry the current value through so a plain save can't drop it.
        photo: existing?.photo ?? null,
        trackStock: trackToggle.checked,
        // A count the human retyped is a recount and lands as typed. An
        // untouched (or emptied) field means "whatever it is now" - the
        // *live* level, not the prefill: a sale rung up while this form sat
        // open must not be put back on the shelf by saving a rename.
        stock: Number.isFinite(typedStock) && (stockEdited || !existing)
          ? typedStock
          : (existing ? (store.product(existing.id)?.stock ?? existing.stock) : 0),
        // Empty means "use the app default", which cleanProduct stores as null.
        lowStock: typedLow,
      };
      // Disabled while the write is out - a double-tap on a tablet must not
      // put the same product in the catalog twice.
      const btn = e.target.querySelector('button[type=submit]');
      btn.disabled = true;
      let saved;
      try {
        saved = existing
          ? await store.updateProduct(existing.id, input)
          : await store.addProduct(input);
      } catch (err) {
        console.error(err);
        btn.disabled = false;
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      // The picture rides after the product: a photo that fails to upload
      // costs a retry from the form, never the sale of the product itself.
      if (saved && pendingPhoto instanceof Blob) {
        try {
          saved = await store.setProductPhoto(saved.id, pendingPhoto);
        } catch (err) {
          console.error(err);
          toast('商品已保存，但图片上传失败，请从商品编辑页重试。', { icon: 'alert', duration: 6000 });
        }
      } else if (saved && pendingPhoto === null && existing?.photo) {
        try {
          await store.removeProductPhoto(saved.id);
        } catch (err) {
          console.error(err);
        }
      }
      modal.close();
      toast(existing ? '商品已更新' : '商品已添加');
      if (saved) onSaved?.(saved);
    },
  },
    el('div.field', {}, el('label.label', {}, '商品名称'), nameInput),
    el('div.form-grid', {},
      el('div.field', {}, priceLabel, priceInput),
      el('div.field', {}, costLabel, costInput)
    ),
    marginNote,
    skuField,
    el('div.form-grid', {},
      soldByField,
      unitField
    ),
    el('div.form-grid', {},
      el('div.field', {}, el('label.label', {}, '分类'), el('div.select-wrap', {}, catSelect)),
      el('div.field', {}, el('label.label', {}, '税率'), el('div.select-wrap', {}, taxSelect))
    ),
    el('div.field', {}, el('label.label', {}, '色块颜色'), slotRow),
    photoField,
    optionsField,
    el('div.field.check-field', {},
      trackToggle,
      el('label', { htmlFor: 'track-stock' }, '开启库存追踪')
    ),
    stockField,
    el('div.row.form-actions', {},
      existing && el('button.btn.btn-ghost.btn-danger-ghost', {
        type: 'button',
        onclick: async () => {
          const ok = await confirmDialog({
            title: '删除商品？',
            message: `「${existing.name}」将从商品目录中移除，历史小票记录不受影响。`,
          });
          if (!ok) return;
          let undo;
          try {
            ({ undo } = await store.deleteProduct(existing.id));
          } catch (err) {
            console.error(err);
            toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
            return;
          }
          modal.close();
          toast('商品已删除', {
            icon: 'trash',
            action: {
              label: '撤销',
              onClick: () => undo().catch((err) => {
                console.error(err);
                toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
              }),
            },
          });
        },
      }, '删除'),
      el('button.btn.btn-primary.grow', { type: 'submit' }, existing ? '保存修改' : '添加商品')
    )
  );
  const modal = openModal({
    title: existing ? '编辑商品' : '新增商品',
    content: form,
    // The preview URL pins the picked blob in memory; the form closing (save
    // or cancel) is the last moment anything can still show it.
    onClose: () => { if (pendingPhotoUrl) URL.revokeObjectURL(pendingPhotoUrl); },
  });
  if (prefill?.sku && !existing) nameInput.focus();
  return modal;
}

/**
 * Build a product's option groups: "Size — required, choose one: Small,
 * Medium +$0.50, Large +$1.00".
 *
 * Edits apply to a working copy and are handed back on Done, so backing out
 * leaves the product untouched. Empty groups and nameless choices are dropped
 * on the way out (the store enforces the same rule), which is what makes the
 * "add a blank row and type into it" flow safe.
 */
export function openOptionsEditor(initial, onDone) {
  const groups = structuredClone(initial || []);
  const body = el('div');

  // Every toggle, every "Add choice", every removal rebuilds the editor, so
  // focus follows the pressed control's replacement instead of falling to
  // <body> between edits.
  const render = () => keepFocus(body, paint);

  /** '+0.70' / '-0.40' / '' - a delta reads as the money it moves. */
  const showDelta = (d) => (d ? `${d > 0 ? '+' : ''}${d.toFixed(2)}` : '');

  const newGroup = () => ({
    id: uid(), name: '', required: true, multi: false,
    choices: [{ id: uid(), name: '', delta: 0 }],
  });

  /** Drop what a register could not ask about. */
  const usable = () => groups
    .map((g) => ({ ...g, choices: g.choices.filter((c) => String(c.name).trim()) }))
    .filter((g) => String(g.name).trim() && g.choices.length);

  function paint() {
    clear(body);

    if (!groups.length) {
      body.append(el('div.empty', { style: { padding: '18px 10px 10px' } },
        el('div.empty-icon', { html: icon('sliders', 24) }),
        el('h3', {}, '暂无规格选项'),
        el('p', {}, '每个选项组在结账时对应一个选择项（如“杯型”、“奶底”、“加料”），每个选项均可设置加价或减价。')
      ));
    }

    for (const [gi, group] of groups.entries()) {
      const nameInput = el('input.input', {
        type: 'text', value: group.name, maxLength: 30, placeholder: '例如：杯型',
        'aria-label': `选项组 ${gi + 1} 名称`,
      });
      nameInput.addEventListener('input', () => { group.name = nameInput.value; });

      const toggle = (label, on, onToggle) => el('button.chip', {
        type: 'button',
        className: `chip${on ? ' active' : ''}`,
        'aria-pressed': on ? 'true' : 'false',
        onclick: () => { onToggle(); render(); },
      }, label);

      const choiceRows = group.choices.map((choice, ci) => {
        const cName = el('input.input', {
          type: 'text', value: choice.name, maxLength: 30, placeholder: '选项名称',
          'aria-label': `选项 ${ci + 1} 名称`,
        });
        cName.addEventListener('input', () => { choice.name = cName.value; });
        const cDelta = el('input.input', {
          type: 'text', inputmode: 'decimal', value: showDelta(choice.delta),
          placeholder: '+0.00', 'aria-label': `选项 ${ci + 1} 差价`,
        });
        // Signed on purpose: "-0.40" is a smaller size that costs less. The
        // magnitude still goes through parseAmount, so a delta obeys the same
        // cap as every other typed amount - cent math must stay exact.
        cDelta.addEventListener('change', () => {
          const raw = String(cDelta.value).trim().replace(/,/g, '.').replace(/^\+/, '');
          const sign = raw.startsWith('-') ? -1 : 1;
          const magnitude = parseAmount(raw.replace(/^-/, ''));
          choice.delta = magnitude ? sign * magnitude : 0;
          cDelta.value = showDelta(choice.delta);
        });
        return el('div.row.opt-choice-row', {},
          el('div.grow', {}, cName),
          el('div.opt-delta', {}, cDelta),
          el('button.icon-btn', {
            type: 'button', html: icon('x', 16, 2),
            'aria-label': `移除选项 ${ci + 1}`,
            disabled: group.choices.length <= 1,
            onclick: () => { group.choices.splice(ci, 1); render(); },
          })
        );
      });

      body.append(el('section.opt-editor-group', {},
        el('div.row', {},
          el('div.grow', {}, nameInput),
          el('button.icon-btn', {
            type: 'button', html: icon('trash', 17, 2),
            'aria-label': `移除 ${group.name || `选项组 ${gi + 1}`}`,
            onclick: () => { groups.splice(gi, 1); render(); },
          })
        ),
        el('div.chip-row', {},
          toggle('必选', group.required, () => { group.required = !group.required; }),
          toggle('可多选', group.multi, () => { group.multi = !group.multi; })
        ),
        ...choiceRows,
        el('button.btn.btn-ghost.btn-sm', {
          type: 'button', html: icon('plus', 14, 2.2),
          onclick: () => { group.choices.push({ id: uid(), name: '', delta: 0 }); render(); },
        }, ' 添加选项')
      ));
    }

    body.append(
      el('button.btn.btn-ghost.btn-block', {
        type: 'button', html: icon('plus', 16, 2.2), style: { marginTop: '4px' },
        onclick: () => { groups.push(newGroup()); render(); },
      }, ' 添加选项组'),
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { marginTop: '10px' },
        onclick: () => { onDone(usable()); modal.close(); },
      }, '完成')
    );
  }

  const modal = openModal({ title: '规格选项', content: body, wide: true });
  render();
  return modal;
}

export function openCategoryManager() {
  const body = el('div');
  const modal = openModal({ title: '商品分类管理', content: body });

  // Rejected writes are rolled back in the store, so the change never happened
  // anywhere - re-render from what the store actually holds, and say so.
  const failed = (err) => {
    console.error(err);
    render();
    toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
  };

  function render() {
    clear(body);
    const rows = store.categories.map((c) => {
      const input = el('input.input.cat-input', { type: 'text', value: c.name, 'aria-label': `重命名 ${c.name}` });
      input.addEventListener('change', () => {
        // The store refuses a nameless category, quietly - so clearing the
        // box left it empty on screen while the category kept the name it
        // always had, and the next tap on the register showed a chip the
        // manager thought they had just renamed away. Put the name back and
        // say why it wouldn't take.
        if (!input.value.trim()) {
          input.value = c.name;
          toast('分类名称不能为空', { icon: 'alert' });
          input.focus();
          return;
        }
        store.renameCategory(c.id, input.value).catch(failed);
      });
      return el('div.row.cat-row', {},
        el('div.grow', {}, input),
        el('button.icon-btn', {
          html: icon('trash', 17, 2), 'aria-label': `删除 ${c.name}`,
          onclick: async () => {
            const ok = await confirmDialog({
              title: '删除分类？',
              message: `「${c.name}」下的商品将变为未分类状态。`,
            });
            if (!ok) return;
            try {
              await store.deleteCategory(c.id);
            } catch (err) {
              failed(err);
              return;
            }
            render();
          },
        })
      );
    });
    const newInput = el('input.input', { type: 'text', placeholder: '新分类名称', 'aria-label': '新分类名称' });
    body.append(
      ...(rows.length ? rows : [el('p.muted.small', { style: { marginBottom: '12px' } }, '暂无分类。添加后将在收银台显示为筛选标签。')]),
      el('form.row', {
        onsubmit: async (e) => {
          e.preventDefault();
          if (!newInput.value.trim()) {
            newInput.focus();
            toast('请输入分类名称', { icon: 'alert' });
            return;
          }
          const btn = e.target.querySelector('button[type=submit]');
          btn.disabled = true;
          try {
            await store.addCategory(newInput.value);
          } catch (err) {
            btn.disabled = false;
            failed(err);
            return;
          }
          render();
        },
      },
        el('div.grow', {}, newInput),
        el('button.btn.btn-primary', { type: 'submit' }, '添加')
      )
    );
  }
  render();
  return modal;
}
