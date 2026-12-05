import { el, clear, append, keepFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { store, cleanRegistrations, cleanQuickNotes, STORE_TEXT_MAX } from '../lib/store.js';
import { CURRENCIES, parseAmount, parseRate, formatMoney, discountTypeChoices } from '../lib/money.js';
import { logoDataUrl } from '../ui/image.js';
import { validPin, makePinRecord } from '../lib/pin.js';
import { requirePin, pinUnlocked, grantPinGrace, relockPin } from '../ui/pin-gate.js';
import { applyTheme, currentTheme } from '../ui/theme.js';
import { isPuterApp } from '../lib/env.js';
import { todayISO, formatMonth, formatDay, formatDayFull, formatTime } from '../lib/dates.js';
import { readBackupFile, BackupError, summarizeBackup } from '../lib/backup.js';
import {
  SNAPSHOT_REASONS, formatBytes, snapshotHolds, KEEP_RECENT, KEEP_WEEKS,
} from '../lib/snapshots.js';
import { plural } from '../lib/util.js';
import { loyaltyScheme, LOYALTY_MONTHS } from '../lib/loyalty.js';
import {
  printerSupport, printerConfig, setPrinterConfig, choosePrinter,
  kickDrawer, testDoc, printDocBytes, TRANSPORTS, PAPER_WIDTHS, PrinterError,
} from '../lib/printer.js';
import { downloadBlob } from '../ui/download.js';
import { openCsvExport } from '../ui/csv-export.js';
import { openProductImport, exportCatalogCsv } from '../ui/product-import.js';

export async function confirmSignOut() {
  // "Your data is safe in your account" is not yet true of sales still in
  // the offline outbox - those exist only on this device until they sync.
  const pending = store.pendingSync;
  const ok = await confirmDialog({
    title: '确认退出登录？',
    message: pending
      ? `尚有 ${pending} 笔销售记录未同步。`
        + '这些记录将保留在本设备中，待您重新登录此账号后自动完成同步；'
        + '您也可以等待顶部同步提示消失后再退出。'
      : '您的数据会安全保存在本地账号中，重新登录后即可继续使用。',
    confirmLabel: '退出登录',
    danger: pending > 0,
  });
  if (!ok) return;
  // The offline-boot snapshot holds the whole store - catalog, customers,
  // the PIN record - and must not outlive the account that wrote it. (The
  // outbox stays: it is account-scoped, and queued sales finish syncing
  // when this account signs back in.)
  store.clearBootCache();
  puter.auth.signOut();
  location.reload();
}

/**
 * Settings itself sits behind the PIN when one is set: it's where the PIN,
 * the dataset, and the money rules live. The gate prompts on arrival, and
 * a dismissal leaves an honest locked screen rather than a blank page.
 */
export function settingsView() {
  const wrap = el('div');
  let inner = null;
  const mount = () => {
    inner?.destroy?.();
    clear(wrap);
    inner = buildSettings();
    wrap.append(inner.node);
  };
  if (pinUnlocked()) {
    mount();
  } else {
    // The PIN prompt resolves long after this function returned. If the
    // route changed in the meantime, the view is detached - mounting into
    // it would register a store listener nothing will ever remove (the
    // shell's destroy() reaches the *current* view, not this one).
    const tryUnlock = () => requirePin('打开设置').then((ok) => { if (ok && wrap.isConnected) mount(); });
    clear(wrap);
    wrap.append(el('div.view', {},
      el('header.view-head', {}, el('div', {}, el('h1.view-title', {}, '设置'))),
      el('div.empty', {},
        el('div.empty-icon', { html: icon('lock', 28) }),
        el('h3', {}, '已锁定'),
        el('p', {}, '进入设置需要输入店长 PIN 码。'),
        el('button.btn.btn-primary', { onclick: tryUnlock }, '解锁')
      )
    ));
    tryUnlock();
  }

  /**
   * A wholesale dataset replacement rewrites the very settings these controls
   * were built from - and it can be started from the sample banner sitting
   * directly above this page. The tax and preset lists follow the store's
   * change event, but the store name, address, footer, registrations, logo,
   * currency and the tax-inclusive and tips toggles are snapshots taken when
   * the page was built: after a wipe they went on showing the old shop next
   * to an emptied tax list, and blurring a field nobody had touched wrote
   * that stale value straight back over the fresh one.
   */
  const onReplace = () => { if (inner && wrap.isConnected) mount(); };
  store.addEventListener('replace', onReplace);

  return {
    node: wrap,
    destroy: () => {
      store.removeEventListener('replace', onReplace);
      inner?.destroy?.();
    },
  };
}

function buildSettings() {
  const money = (n) => formatMoney(n, store.settings.currency);

  /**
   * A rejected write has already been rolled back in the store, so the change
   * is not saved anywhere - saying nothing would leave the shopkeeper believing
   * a rate or a currency had been set. `after` re-renders the control that was
   * touched, since it is showing the value that just went away.
   */
  const saved = (promise, after = null) => promise
    .then(() => toast('已保存'))
    .catch((err) => {
      console.error(err);
      after?.();
      toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
    });

  /* ---------- Store details ---------- */

  function textSetting(label, key, placeholder, { multi = false } = {}) {
    // Capped from STORE_TEXT_MAX, the one place those ceilings live: a
    // restored backup is held to the same figure this field is, so the two
    // can't drift apart.
    // textarea.type is a read-only property, so only inputs get `type`.
    const maxLength = STORE_TEXT_MAX[key] ?? 60;
    const input = multi
      ? el('textarea.input', { value: store.settings[key] || '', placeholder, rows: 2, maxLength, 'aria-label': label })
      : el('input.input', { type: 'text', value: store.settings[key] || '', placeholder, maxLength, 'aria-label': label });
    input.addEventListener('change', () => {
      saved(store.updateSettings({ [key]: input.value.trim() }),
        () => { input.value = store.settings[key] || ''; });
    });
    return el('div.field', {}, el('label.label', {}, label), input);
  }

  /* Registration numbers: label + number pairs printed under the address.
     Two rows, saved together on any change; a row without a number is not a
     registration and quietly drops out. */
  function registrationRows() {
    const stored = (i) => cleanRegistrations(store.settings.registrations)[i] || { label: '', number: '' };
    const rows = [0, 1].map((i) => {
      const labelInput = el('input.input', {
        type: 'text', value: stored(i).label, maxLength: 40,
        placeholder: i === 0 ? '例如：税号' : '标签',
        'aria-label': `登记号 ${i + 1} 标签`,
      });
      const numberInput = el('input.input', {
        type: 'text', value: stored(i).number, maxLength: 60,
        placeholder: '需打印在小票上的编号',
        'aria-label': `登记号 ${i + 1} 编号`,
      });
      return { labelInput, numberInput };
    });
    const restore = () => rows.forEach((row, i) => {
      row.labelInput.value = stored(i).label;
      row.numberInput.value = stored(i).number;
    });
    const commit = () => {
      const registrations = cleanRegistrations(rows.map((row) => ({
        label: row.labelInput.value, number: row.numberInput.value,
      })));
      saved(store.updateSettings({ registrations }), restore);
    };
    for (const row of rows) {
      row.labelInput.addEventListener('change', commit);
      row.numberInput.addEventListener('change', commit);
    }
    return el('div.field', {},
      el('label.label', {}, '税号 / 登记编号'),
      ...rows.map((row) => el('div.row', { style: { marginBottom: '8px' } },
        el('div', { style: { width: '140px' } }, row.labelInput),
        el('div.grow', {}, row.numberInput))),
      el('p.small.muted', {},
        '小票上需展示的税务登记号或营业执照编号（如“税号”、“统一社会信用代码”），将打印在门店地址下方。')
    );
  }

  /* Logo: picked, downscaled client-side, stored inline with the settings. */
  const logoField = el('div.field');
  // Add / Replace / Remove all rebuild the row they sit in.
  function renderLogoField() {
    keepFocus(logoField, paintLogoField);
  }

  function paintLogoField() {
    clear(logoField);
    const logo = store.settings.logo;
    const pick = () => {
      const input = el('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
      const done = () => input.remove();
      input.addEventListener('cancel', done, { once: true });
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        done();
        if (!file) return;
        let dataUrl;
        try {
          dataUrl = await logoDataUrl(file);
        } catch (err) {
          toast(err.message || '无法读取该图片', { icon: 'alert', duration: 5000 });
          return;
        }
        saved(store.updateSettings({ logo: dataUrl }), renderLogoField).then(renderLogoField);
      }, { once: true });
      document.body.append(input);
      input.click();
    };
    logoField.append(
      el('label.label', {}, '门店徽标'),
      el('div.row', {},
        logo
          ? el('img.logo-preview', { src: logo, alt: '小票徽标' })
          : el('span.logo-preview.logo-empty', { html: icon('image', 20, 1.6) }),
        el('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: pick },
          logo ? '更换' : '上传徽标'),
        logo && el('button.btn.btn-ghost.btn-sm.btn-danger-ghost', {
          type: 'button',
          onclick: () => saved(store.updateSettings({ logo: null }), renderLogoField).then(renderLogoField),
        }, '移除')
      ),
      el('p.small.muted', { style: { marginTop: '6px' } },
        '打印在小票顶部及分享给顾客的电子小票上。简洁小巧的图形打印效果最佳，系统会自动压缩并随设置一同保存。')
    );
  }
  renderLogoField();

  const storeCard = el('section.card', { 'aria-label': '门店信息' },
    el('div.card-head', {}, el('h2.card-title', {}, '门店信息')),
    textSetting('门店名称', 'storeName', '显示在小票与侧边栏中'),
    textSetting('门店地址', 'address', '选填，将打印在小票上', { multi: true }),
    textSetting('小票页脚', 'receiptFooter', '打印在小票底部的致谢语或提示'),
    registrationRows(),
    logoField,
    el('div.field', {},
      el('label.label', {}, '货币单位'),
      el('div.select-wrap', {}, el('select.select', {
        'aria-label': '货币单位',
        onchange: (e) => {
          const select = e.currentTarget;
          saved(store.updateSettings({ currency: select.value }),
            () => { select.value = store.settings.currency; });
        },
      }, CURRENCIES.map((c) => el('option', {
        value: c.code, selected: c.code === store.settings.currency,
      }, `${c.code} · ${c.name}`)))),
      el('p.small.muted', {}, '仅影响后续新订单的记账与显示方式，历史小票仍保留原币种。')
    )
  );

  /* ---------- Appearance ---------- */

  const themeSeg = el('div.seg.seg-block', { role: 'group', 'aria-label': '界面主题' });
  function renderThemeSeg() {
    clear(themeSeg);
    // What this device is actually wearing (the stamp applyTheme sets), not
    // the pre-write settings value: reading the store here marked the OLD
    // theme active until the view was rebuilt, because the re-render runs
    // before the settings write and nothing repaints the control after it.
    const current = currentTheme();
    for (const [v, label, ic] of [['light', '浅色', 'sun'], ['system', '跟随系统', 'monitor'], ['dark', '深色', 'moon']]) {
      themeSeg.append(el('button.seg-btn', {
        type: 'button',
        className: `seg-btn${current === v ? ' active' : ''}`,
        'aria-pressed': current === v ? 'true' : 'false',
        html: icon(ic, 15, 2),
        onclick: () => {
          applyTheme(v);
          renderThemeSeg();
          // The pressed button was just rebuilt; keep keyboard focus on it.
          themeSeg.querySelector('.seg-btn.active')?.focus();
          // The theme also lives in localStorage, so it holds on this device
          // whatever the cloud says; only the sync across devices is missed.
          store.updateSettings({ theme: v }).catch((err) => console.error(err));
        },
      }, ` ${label}`));
    }
  }
  renderThemeSeg();

  const appearanceCard = el('section.card', { 'aria-label': '外观设置' },
    el('div.card-head', {}, el('h2.card-title', {}, '外观设置')),
    themeSeg
  );

  /* ---------- Taxes ---------- */

  const taxList = el('div');
  // Making a rate the default (or deleting one) rebuilds this list from the
  // store's change event, taking the pressed button with it - focus goes to
  // its replacement instead of to <body>. Same for the preset list below.
  function renderTaxes() {
    keepFocus(taxList, paintTaxes);
  }

  function paintTaxes() {
    clear(taxList);
    if (!store.taxes.length) {
      taxList.append(el('p.small.muted', { style: { marginBottom: '12px' } },
        '暂无税率设置。未配置税率时，所有订单默认按免税记账。'));
    }
    for (const t of store.taxes) {
      const isDefault = store.settings.defaultTaxId === t.id;
      taxList.append(el('div.row.setting-row', {},
        el('button.default-pick', {
          type: 'button',
          className: `default-pick${isDefault ? ' active' : ''}`,
          'aria-pressed': isDefault ? 'true' : 'false',
          title: isDefault ? '默认税率' : '设为默认',
          html: icon(isDefault ? 'circleCheck' : 'check', 16, 2),
          onclick: () => saved(store.updateSettings({ defaultTaxId: t.id })),
        }),
        el('div.grow', {},
          el('div.card-title', {}, `${t.name} · ${t.rate}%`),
          isDefault && el('div.card-sub', {}, '新商品默认税率')),
        el('button.icon-btn', {
          html: icon('pencil', 16, 2), 'aria-label': `编辑 ${t.name}`,
          onclick: () => openTaxForm(t),
        }),
        el('button.icon-btn', {
          html: icon('trash', 16, 2), 'aria-label': `删除 ${t.name}`,
          onclick: async () => {
            const ok = await confirmDialog({
              title: '确认删除该税率？',
              message: `使用“${t.name}”的商品将回退至默认税率，历史小票不受影响。`,
            });
            if (ok) saved(store.deleteTax(t.id));
          },
        })
      ));
    }
  }

  function openTaxForm(existing = null) {
    // The visible .label sits beside the field, so it names nothing for a
    // screen reader; both carry their own, like the rest of the app's inputs.
    const nameInput = el('input.input', { type: 'text', value: existing?.name || '', placeholder: '例如：增值税', maxLength: 40, 'aria-label': '税率名称' });
    const rateInput = el('input.input', { type: 'text', inputmode: 'decimal', value: existing?.rate ?? '', placeholder: '0', 'aria-label': '税率百分比' });
    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const rate = parseRate(rateInput.value);
        if (rate === null) {
          toast('请输入 0 到 100 之间的税率', { icon: 'alert' });
          rateInput.focus();
          return;
        }
        // A double-tap must not create the same rate twice.
        const btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          if (existing) await store.updateTax(existing.id, { name: nameInput.value, rate });
          else await store.addTax({ name: nameInput.value, rate });
        } catch {
          btn.disabled = false;
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        modal.close();
      },
    },
      el('div.form-grid', {},
        el('div.field', {}, el('label.label', {}, '名称'), nameInput),
        el('div.field', {}, el('label.label', {}, '税率 (%)'), rateInput)
      ),
      el('button.btn.btn-primary.btn-block', { type: 'submit' }, existing ? '保存修改' : '添加税率')
    );
    const modal = openModal({ title: existing ? '编辑税率' : '新增税率', content: form });
  }

  const inclToggle = el('input', { type: 'checkbox', id: 'incl-tax', checked: !!store.settings.pricesIncludeTax });
  inclToggle.addEventListener('change', () => {
    // Whether prices carry tax changes every total on the register, so a
    // failed write has to take the tick back with it.
    saved(store.updateSettings({ pricesIncludeTax: inclToggle.checked }),
      () => { inclToggle.checked = !!store.settings.pricesIncludeTax; });
  });

  const taxCard = el('section.card', { 'aria-label': '税率设置' },
    el('div.card-head', {},
      el('h2.card-title', {}, '税率设置'),
      el('button.btn.btn-ghost.btn-sm', { html: icon('plus', 14, 2.2), onclick: () => openTaxForm() }, ' 添加税率')),
    taxList,
    el('div.field.check-field', { style: { marginTop: '4px' } },
      inclToggle,
      el('label', { htmlFor: 'incl-tax' }, '商品售价已含税（税额按含税价拆算展示，不再额外加收）')
    )
  );

  /* ---------- Discount presets ---------- */

  const discList = el('div');
  function renderDiscounts() {
    keepFocus(discList, paintDiscounts);
  }

  function paintDiscounts() {
    clear(discList);
    if (!store.discounts.length) {
      discList.append(el('p.small.muted', { style: { marginBottom: '12px' } },
        '预设折扣会以快捷标签形式显示在结账界面，点按即可应用。'));
    }
    for (const d of store.discounts) {
      discList.append(el('div.row.setting-row', {},
        el('span.disc-ic', { html: icon('badgePercent', 17, 1.8) }),
        el('div.grow', {}, el('div.card-title', {},
          `${d.name} · ${d.type === 'percent' ? `${d.value}%` : money(d.value)}`)),
        el('button.icon-btn', {
          html: icon('trash', 16, 2), 'aria-label': `删除 ${d.name}`,
          onclick: () => saved(store.deleteDiscount(d.id)),
        })
      ));
    }
  }

  function openDiscountForm() {
    const nameInput = el('input.input', { type: 'text', placeholder: '例如：员工折扣', maxLength: 40, 'aria-label': '折扣名称' });
    const valueInput = el('input.input', { type: 'text', inputmode: 'decimal', placeholder: '0', 'aria-label': '折扣数值' });
    let type = 'percent';
    const typeSeg = el('div.seg', { role: 'group', 'aria-label': '折扣类型' });
    const renderSeg = () => keepFocus(typeSeg, () => {
      clear(typeSeg);
      for (const { value, label, name } of discountTypeChoices(store.settings.currency)) {
        typeSeg.append(el('button.seg-btn', {
          type: 'button',
          className: `seg-btn${type === value ? ' active' : ''}`,
          'aria-pressed': type === value ? 'true' : 'false',
          'aria-label': name,
          onclick: () => { type = value; renderSeg(); },
        }, label));
      }
    });
    renderSeg();
    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const value = parseAmount(valueInput.value);
        // Same as everywhere else a figure is typed: say why the form didn't
        // move, rather than let Add look broken.
        if (!value) {
          toast('请输入大于 0 的有效数字', { icon: 'alert' });
          valueInput.focus();
          return;
        }
        // A double-tap must not create the same preset twice.
        const btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          await store.addDiscount({ name: nameInput.value, type, value });
        } catch {
          btn.disabled = false;
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        modal.close();
      },
    },
      el('div.field', {}, el('label.label', {}, '名称'), nameInput),
      el('div.field', {},
        el('label.label', {}, '折扣数值'),
        el('div.row', {}, typeSeg, el('div.grow', {}, valueInput))),
      el('button.btn.btn-primary.btn-block', { type: 'submit' }, '添加预设')
    );
    const modal = openModal({ title: '新增折扣预设', content: form });
    nameInput.focus();
  }

  const discCard = el('section.card', { 'aria-label': '折扣预设' },
    el('div.card-head', {},
      el('h2.card-title', {}, '折扣预设'),
      el('button.btn.btn-ghost.btn-sm', { html: icon('plus', 14, 2.2), onclick: openDiscountForm }, ' 添加预设')),
    discList
  );

  /* ---------- Tips ---------- */

  const tipToggle = el('input', { type: 'checkbox', id: 'tips-on', checked: !!store.settings.tipsEnabled });
  tipToggle.addEventListener('change', () => {
    saved(store.updateSettings({ tipsEnabled: tipToggle.checked }),
      () => { tipToggle.checked = !!store.settings.tipsEnabled; });
  });

  const tipsCard = el('section.card', { 'aria-label': '小费设置' },
    el('div.card-head', {}, el('h2.card-title', {}, '小费设置')),
    el('div.field.check-field', {},
      tipToggle,
      el('label', { htmlFor: 'tips-on' }, '结账时记录小费')
    ),
    el('p.small.muted', { style: { marginTop: '4px' } },
      '支持刷卡结账时输入小费，或现金收款时一键将找零记为小费。'
      + '小费仅随支付方式统计，不计入销售额与税额；'
      + '留在钱箱中的现金小费会计入日结时的应有现金。')
  );

  /* ---------- Manager PIN ---------- */

  const pinBody = el('div');

  function openPinForm(existingChange = false) {
    const pinInput = el('input.input', {
      type: 'password', inputmode: 'numeric', maxLength: 6, autocomplete: 'off',
      placeholder: '4–6 位数字', 'aria-label': '新 PIN 码',
    });
    const confirmInput = el('input.input', {
      type: 'password', inputmode: 'numeric', maxLength: 6, autocomplete: 'off',
      placeholder: '再次输入', 'aria-label': '确认 PIN 码',
    });
    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!validPin(pinInput.value)) {
          toast('PIN 码必须为 4–6 位数字', { icon: 'alert' });
          pinInput.focus();
          return;
        }
        if (pinInput.value !== confirmInput.value) {
          toast('两次输入的 PIN 码不一致', { icon: 'alert' });
          confirmInput.focus();
          return;
        }
        const btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        // Hashing can fail too (crypto.subtle only exists in secure
        // contexts) - it must re-enable the form, not strand it disabled.
        let record;
        try {
          record = await makePinRecord(pinInput.value);
        } catch (err) {
          console.error(err);
          btn.disabled = false;
          toast('当前浏览器无法加密保护 PIN 码', { icon: 'alert' });
          return;
        }
        try {
          await store.updateSettings({ pin: record });
        } catch (err) {
          console.error(err);
          btn.disabled = false;
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        // Whoever just typed the PIN twice doesn't need it a third time.
        grantPinGrace();
        modal.close();
        renderPinCard();
        toast(existingChange ? 'PIN 码已修改' : '店长 PIN 码已设置', { icon: 'lock' });
      },
    },
      el('p.small.muted', { style: { marginBottom: '14px' } },
        '在退款、作废、钱箱存取、日结关账、数据导出及进入设置时需要验证；日常收银开单无需输入。'),
      el('div.form-grid', {},
        el('div.field', {}, el('label.label', {}, '新 PIN 码'), pinInput),
        el('div.field', {}, el('label.label', {}, '确认 PIN 码'), confirmInput)
      ),
      el('button.btn.btn-primary.btn-block', { type: 'submit' }, existingChange ? '修改 PIN 码' : '设置 PIN 码')
    );
    const modal = openModal({ title: existingChange ? '修改店长 PIN 码' : '设置店长 PIN 码', content: form });
    pinInput.focus();
  }

  // Setting, changing, or removing the PIN rebuilds the card's own buttons.
  function renderPinCard() {
    keepFocus(pinBody, paintPinCard);
  }

  function paintPinCard() {
    clear(pinBody);
    const has = !!store.settings.pin?.hash;
    // append() (not pinBody.append) so the recovery note drops out with no
    // PIN set, instead of stringifying under the button that sets one.
    append(pinBody, [
      el('p.small.muted', { style: { marginBottom: '12px' } },
        has
          ? '已开启。退款、作废、钱箱存取、日结、导出与设置均需输入 PIN 码，验证通过后 5 分钟内免重复输入；日常收银、挂单与查看小票不受影响。'
          : '使用 4–6 位数字 PIN 码保护退款、作废、钱箱存取、日结关账、数据导出与系统设置；日常收银开单保持畅通无阻。'),
      el('div.row.wrap', {},
        has
          ? [
            el('button.btn.btn-ghost', {
              onclick: async () => { if (await requirePin('修改 PIN 码')) openPinForm(true); },
            }, '修改 PIN 码'),
            el('button.btn.btn-ghost.btn-danger-ghost', {
              onclick: async () => {
                if (!(await requirePin('移除 PIN 码'))) return;
                try {
                  await store.updateSettings({ pin: null });
                } catch (err) {
                  console.error(err);
                  toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
                  return;
                }
                relockPin();
                renderPinCard();
                toast('已移除 PIN 码', { icon: 'lock' });
              },
            }, '移除 PIN 码'),
          ]
          : el('button.btn.btn-ghost', {
            html: icon('lock', 16, 2), onclick: () => openPinForm(false),
          }, ' 设置店长 PIN 码')),
      has && el('p.small.muted', { style: { marginTop: '12px' } },
        '忘记 PIN 码？退出当前账号后重新登录即可清除 PIN 码。账号本身拥有最高权限，PIN 码仅用于门店前台日常防误操作保护。'),
    ]);
  }
  renderPinCard();

  const pinCard = el('section.card', { 'aria-label': '店长 PIN 码' },
    el('div.card-head', {}, el('h2.card-title', {}, '店长 PIN 码')),
    pinBody
  );

  /* ---------- Data & session ---------- */

  async function downloadExport() {
    const data = await store.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `point-of-sale-${todayISO()}.json`);
  }

  async function exportData(e) {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await downloadExport();
      toast('备份文件已下载', { icon: 'fileDown' });
    } catch (err) {
      console.error(err);
      toast('导出失败，请检查网络连接', { icon: 'wifiOff' });
    }
    btn.disabled = false;
  }

  /* Restore: pick a file, validate it, preview it, then replace everything. */

  function pickBackup() {
    const input = el('input', {
      type: 'file', accept: 'application/json,.json', style: { display: 'none' },
    });
    const done = () => input.remove();
    input.addEventListener('cancel', done, { once: true });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      done();
      if (!file) return;
      try {
        const { data, summary } = await readBackupFile(file);
        openRestorePreview(file, data, summary);
      } catch (err) {
        if (err instanceof BackupError) {
          toast(err.message, { icon: 'alert', duration: 6000 });
        } else {
          console.error(err);
          toast('无法读取该文件', { icon: 'alert' });
        }
      }
    }, { once: true });
    document.body.append(input);
    input.click();
  }

  function monthSpan(months) {
    if (!months.length) return null;
    const first = formatMonth(months[0]);
    const last = formatMonth(months[months.length - 1]);
    return first === last ? first : `${first} – ${last}`;
  }

  function openRestorePreview(file, data, sum) {
    const row = (label, value) => el('div.kv-row', {},
      el('span', {}, label), el('span.kv-value', {}, value));
    /**
     * Dismissal is refused while the replacement is out, exactly as the
     * payment, hold and refund sheets refuse it. This is the one write that
     * rewrites the whole account: an Escape that looked like a cancel would
     * leave it finishing behind a Settings page the shopkeeper is free to
     * navigate away from, or to start a second restore from.
     */
    let restoring = false;

    const span = monthSpan(sum.months);
    const salesText = sum.receipts
      ? `${sum.receipts} 笔小票 · ${sum.months.length} 个月`
      : '无';

    // What restoring costs *here* - an empty account has nothing to warn about.
    // Months still waiting to sync count: a restore discards them too. So do
    // customers: a directory-only account is not one where "nothing" is lost.
    const held = store.monthsWithSales().length;
    const empty = !store.products.length && !held && !store.customers.length;
    const losingParts = [
      store.products.length ? `${store.products.length} 件商品` : null,
      store.customers.length ? `${store.customers.length} 位客户` : null,
      held ? `${held} 个月的销售记录` : null,
    ].filter(Boolean);
    const losing = losingParts.join('、');

    const body = el('div', {},
      el('p.small.muted', { style: { marginBottom: '14px' } },
        el('strong', {}, file.name), ` · ${formatBytes(file.size)}`),
      el('div.kv-list', { style: { marginBottom: '16px' } },
        row('门店名称', sum.storeName || '未命名门店'),
        row('货币单位', sum.currency),
        row('商品数量', String(sum.products)),
        row('商品分类', String(sum.categories)),
        row('税率数量', String(sum.taxes)),
        row('折扣预设', String(sum.discounts)),
        sum.customers > 0 && row('客户数量', String(sum.customers)),
        sum.creditEntries > 0 && row('储值变动记录', String(sum.creditEntries)),
        row('销售记录', salesText),
        sum.drawerDays > 0 && row('钱箱日结天数', String(sum.drawerDays)),
        sum.stockMoves > 0 && row('库存流水', String(sum.stockMoves)),
        sum.stocktakes > 0 && row('盘点记录', String(sum.stocktakes)),
        span && row('时间跨度', span),
        sum.exportedAt && row('导出日期', formatDayFull(todayISO(new Date(sum.exportedAt)))),
        sum.nextReceipt && row('下一小票号', `#${sum.nextReceipt}`)
      ),
      sum.sampleData && el('p.small.muted', { style: { marginBottom: '14px' } },
        '该备份创建于示例数据模式下，恢复后顶部示例横幅也会一并恢复。'),
      sum.photos > 0 && el('p.small.muted', { style: { marginBottom: '14px' } },
        `JSON 备份不包含商品图片（共 ${sum.photos} 件商品配有图片）。`
        + '若当前账号文件中已有对应图片则可正常显示；在其他账号恢复时，商品卡片将回退为纯色样式。'),
      empty
        ? el('div.callout.callout-accent', {},
          el('span.callout-ic', { html: icon('circleCheck', 16, 2) }),
          el('span', {}, '当前账号暂无商品、客户或销售记录，不会覆盖任何已有数据。'))
        : el('div.callout.callout-danger', {},
          el('span.callout-ic', { html: icon('alert', 16, 2) }),
          el('span', {},
            el('strong', {}, '此操作将替换当前账号的全部数据'), '：',
            `现有的 ${losing} 将被清除且无法恢复。`)),
      el('div.row.form-actions', {},
        el('button.btn.btn-ghost', {
          type: 'button', html: icon('fileDown', 16, 2),
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await downloadExport();
              toast('当前数据已备份下载', { icon: 'fileDown' });
            } catch (err) {
              console.error(err);
              toast('导出失败，请检查网络连接', { icon: 'wifiOff' });
            }
            btn.disabled = false;
          },
        }, ' 备份当前数据'),
        el('button.btn.btn-danger.grow', {
          type: 'button',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            restoring = true;
            try {
              await store.importAll(data);
            } catch (err) {
              console.error(err);
              restoring = false;
              btn.disabled = false;
              // Not "nothing was changed": a restore writes the data files,
              // then the indexes that name them, then the collections, then
              // the settings, and a failure part-way through leaves the
              // account somewhere along that line. Running it again is the
              // way out - it replaces everything from the top.
              toast('恢复未能完成，请检查网络连接后重试',
                { icon: 'wifiOff', duration: 6000 });
              return;
            }
            restoring = false;
            // The backup carries its own theme and currency; adopt them, then
            // land on a freshly built register rather than a stale settings view.
            applyTheme(store.settings.theme || 'system');
            modal.close();
            toast(`已恢复 ${sum.products} 件商品与 ${sum.receipts} 笔小票`, { icon: 'circleCheck', duration: 5000 });
            location.hash = '#/';
          },
        }, '替换全部数据')
      )
    );
    const modal = openModal({ title: '从备份恢复', content: body, canClose: () => !restoring });
  }

  /* ---------- Loyalty ---------- */

  const loyaltyBody = el('div');
  /** The working copy the controls edit; written on every change. */
  const loyaltyOf = () => ({
    enabled: false, type: 'stamps', stamps: 10, percent: 5, threshold: 5,
    rewardName: '', productId: null, categoryId: null,
    ...(store.settings.loyalty || {}),
  });

  const saveLoyalty = (patch) => {
    const next = { ...loyaltyOf(), ...patch };
    saved(store.updateSettings({ loyalty: next }), renderLoyalty).then(renderLoyalty);
  };

  // Every toggle and every field rebuilds this card (the shape of the form
  // depends on the scheme), so focus is handed to the replacement.
  function renderLoyalty() {
    keepFocus(loyaltyBody, paintLoyalty);
  }

  function paintLoyalty() {
    clear(loyaltyBody);
    const l = loyaltyOf();
    const onToggle = el('input', { type: 'checkbox', id: 'loyalty-on', checked: !!l.enabled });
    onToggle.addEventListener('change', () => saveLoyalty({ enabled: onToggle.checked }));

    const parts = [
      el('div.field.check-field', {}, onToggle,
        el('label', { htmlFor: 'loyalty-on' }, '启用会员积分/集点卡')),
    ];

    if (l.enabled) {
      const typeSeg = el('div.seg.seg-block', { role: 'group', 'aria-label': '积分方案' });
      for (const [value, label] of [['stamps', '消费集点'], ['spend', '消费返额']]) {
        typeSeg.append(el('button.seg-btn', {
          type: 'button',
          className: `seg-btn${l.type === value ? ' active' : ''}`,
          'aria-pressed': l.type === value ? 'true' : 'false',
          onclick: () => saveLoyalty({ type: value }),
        }, label));
      }
      parts.push(el('div.field', {}, el('label.label', {}, '方案类型'), typeSeg));

      const rewardInput = el('input.input', {
        type: 'text', value: l.rewardName || '', maxLength: 40,
        placeholder: l.type === 'stamps' ? '例如：免费咖啡一杯' : '例如：会员满减金',
        'aria-label': '奖励名称',
      });
      rewardInput.addEventListener('change', () => saveLoyalty({ rewardName: rewardInput.value.trim() }));

      if (l.type === 'stamps') {
        /* What earns a stamp: one product, or a whole category. */
        const scopeSelect = el('select.select', {
          'aria-label': '可集点商品或分类',
          onchange: (e) => {
            const [kind, id] = e.target.value.split(':');
            saveLoyalty(kind === 'cat'
              ? { categoryId: id, productId: null }
              : { productId: id, categoryId: null });
          },
        },
          el('option', { value: '', selected: !l.productId && !l.categoryId }, '请选择商品或分类…'),
          ...store.categories.map((c) => el('option', {
            value: `cat:${c.id}`, selected: l.categoryId === c.id,
          }, `任意「${c.name}」`)),
          ...[...store.products]
            .sort((a, b) => String(a.name).localeCompare(String(b.name)))
            .map((p) => el('option', { value: `prod:${p.id}`, selected: l.productId === p.id }, p.name))
        );
        const stampsInput = el('input.input', {
          type: 'text', inputmode: 'numeric', value: l.stamps ?? 10,
          'aria-label': '兑换所需点数',
        });
        stampsInput.addEventListener('change', () => {
          const n = Math.round(Number(String(stampsInput.value).trim()));
          if (!Number.isFinite(n) || n < 2 || n > 50) {
            stampsInput.value = l.stamps ?? 10;
            toast('请输入 2 到 50 之间的整数', { icon: 'alert' });
            return;
          }
          saveLoyalty({ stamps: n });
        });
        parts.push(
          el('div.field', {}, el('label.label', {}, '集点范围'), el('div.select-wrap', {}, scopeSelect)),
          el('div.form-grid', {},
            el('div.field', {}, el('label.label', {}, '集满点数'), stampsInput),
            el('div.field', {}, el('label.label', {}, '奖励名称'), rewardInput))
        );
      } else {
        const percentInput = el('input.input', {
          type: 'text', inputmode: 'decimal', value: l.percent ?? 5,
          'aria-label': '消费返还比例',
        });
        percentInput.addEventListener('change', () => {
          const v = parseRate(percentInput.value);
          if (v === null || v < 0.5 || v > 50) {
            percentInput.value = l.percent ?? 5;
            toast('请输入 0.5 到 50 之间的百分比', { icon: 'alert' });
            return;
          }
          saveLoyalty({ percent: v });
        });
        const thresholdInput = el('input.input', {
          type: 'text', inputmode: 'decimal', value: (l.threshold ?? 0).toFixed
            ? Number(l.threshold ?? 0).toFixed(2) : l.threshold,
          'aria-label': '满额可用门槛',
        });
        thresholdInput.addEventListener('change', () => {
          const v = parseAmount(thresholdInput.value);
          if (v === null) {
            thresholdInput.value = Number(l.threshold ?? 0).toFixed(2);
            toast('请输入有效的数字金额', { icon: 'alert' });
            return;
          }
          saveLoyalty({ threshold: v });
        });
        parts.push(
          el('div.form-grid', {},
            el('div.field', {}, el('label.label', {}, '返额比例 (%)'), percentInput),
            el('div.field', {}, el('label.label', {}, '起用门槛'), thresholdInput)),
          el('div.field', {}, el('label.label', {}, '奖励名称'), rewardInput)
        );
      }

      const scheme = loyaltyScheme({ ...store.settings, loyalty: l }, store);
      parts.push(scheme
        ? el('div.callout.callout-accent', {},
          el('span.callout-ic', { html: icon('circleCheck', 16, 2) }),
          el('span', {}, scheme.type === 'stamps'
            ? `每集满 ${scheme.target} 点即可兑换「${scheme.rewardName}」。结账时关联客户即可查看进度并核销。`
            : `每笔消费返还 ${scheme.percent}%，累计满 ${money(scheme.threshold)} 即可抵扣使用。`))
        : el('div.callout.callout-warn', {},
          el('span.callout-ic', { html: icon('alert', 16, 2) }),
          el('span', {}, '尚未生效：请先选择可参与集点的商品或分类。')));
    }

    append(loyaltyBody, parts);
  }

  const loyaltyCard = el('section.card', { 'aria-label': '会员集点卡' },
    el('div.card-head', {}, el('h2.card-title', {}, '会员集点卡')),
    el('p.small.muted', { style: { marginBottom: '12px' } },
      '回馈老顾客的轻量化积分方案。系统会根据客户最近 '
      + `${LOYALTY_MONTHS} 个月的关联消费自动核算进度，无需手工维护；`
      + '订单退款后对应点数也会自动扣回，且所有奖励均需在结账时手动点按核销。'),
    loyaltyBody
  );

  /* ---------- Quick notes ---------- */

  const notesList = el('div');
  // Adding or removing a note rebuilds the chip row it was pressed in.
  function renderQuickNotes() {
    keepFocus(notesList, paintQuickNotes);
  }

  function paintQuickNotes() {
    clear(notesList);
    const notes = cleanQuickNotes(store.settings.quickNotes);
    if (!notes.length) {
      notesList.append(el('p.small.muted', { style: { marginBottom: '10px' } },
        '暂无快捷备注。在此添加的常用短语会以快捷标签显示在收银台，一键即可填入。'));
    } else {
      const row = el('div.chip-row', {});
      for (const note of notes) {
        row.append(el('span.chip.chip-static', {},
          note,
          el('button.chip-x', {
            type: 'button',
            html: icon('x', 13, 2.4),
            'aria-label': `移除快捷备注 ${note}`,
            onclick: () => {
              const next = notes.filter((n) => n !== note);
              saved(store.updateSettings({ quickNotes: next }), renderQuickNotes)
                .then(renderQuickNotes);
            },
          })));
      }
      notesList.append(row);
    }
    const input = el('input.input', {
      type: 'text', maxLength: 32, placeholder: '例如：打包带走',
      'aria-label': '新增快捷备注',
    });
    notesList.append(el('form.row', {
      style: { marginTop: '10px' },
      onsubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) {
          input.focus();
          toast('请先输入备注内容', { icon: 'alert' });
          return;
        }
        if (notes.length >= 12) {
          toast('最多可添加 12 条快捷备注', { icon: 'alert' });
          return;
        }
        if (notes.some((n) => n.toLowerCase() === text.toLowerCase())) {
          input.value = '';
          toast('该快捷备注已存在', { icon: 'alert' });
          return;
        }
        saved(store.updateSettings({ quickNotes: [...notes, text] }), renderQuickNotes)
          .then(renderQuickNotes);
      },
    },
      el('div.grow', {}, input),
      el('button.btn.btn-primary', { type: 'submit' }, '添加')
    ));
  }

  const notesCard = el('section.card', { 'aria-label': '快捷备注' },
    el('div.card-head', {}, el('h2.card-title', {}, '快捷备注')),
    el('p.small.muted', { style: { marginBottom: '12px' } },
      '前台高频使用的备注短语（如“打包带走”、“去冰”、“礼品包装”），'
      + '会显示在商品备注与整单备注栏中供一键点选。后续修改预设不会影响历史小票。'),
    notesList
  );

  /* ---------- Receipt printer and cash drawer ---------- */

  const printerBody = el('div');
  // Choosing, forgetting, and every toggle rebuild this card.
  function renderPrinter() {
    keepFocus(printerBody, paintPrinter);
  }

  const savePrinter = (patch) => {
    setPrinterConfig({ ...printerConfig(), ...patch });
    renderPrinter();
  };

  function paintPrinter() {
    clear(printerBody);
    const support = printerSupport();
    const config = printerConfig();

    // Honest first: browser hardware access is uneven, and a shop should be
    // told what *this* device can do rather than shown a button that fails.
    if (!support.any) {
      append(printerBody, [
        el('div.callout.callout-warn', {},
          el('span.callout-ic', { html: icon('alert', 16, 2) }),
          el('span', {},
            el('strong', {}, '当前设备不支持直连热敏打印机'),
            '。Safari 与 iPadOS 暂不支持浏览器直连外设，其他浏览器需在 HTTPS 安全环境下使用。'
            + '您仍可通过浏览器自带的打印弹窗打印小票，兼容设备已连接的任意打印机。')),
      ]);
      return;
    }

    if (!config) {
      append(printerBody, [
        el('p.small.muted', { style: { marginBottom: '12px' } },
          '无需系统弹窗或预览，直接发送至热敏小票打印机，并可联动开启连接的钱箱。请选择连接方式：'),
        el('div.row.wrap', {}, TRANSPORTS.filter((t) => support[t.value]).map((t) =>
          el('button.btn.btn-ghost', {
            html: icon('printer', 16, 2),
            onclick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              try {
                await choosePrinter(t.value);
              } catch (err) {
                btn.disabled = false;
                // Dismissing the browser's own picker is not an error.
                if (!(err instanceof PrinterError) || !err.cancelled) {
                  console.error(err);
                  toast(err.message || '无法连接该打印机', { icon: 'alert', duration: 6000 });
                }
                return;
              }
              renderPrinter();
              toast('打印机已连接，可点击测试打印', { icon: 'printer' });
            },
          }, ` ${t.label}`))),
        el('p.small.muted', { style: { marginTop: '12px' } },
          '打印机配置仅保存在当前设备中，不随账号同步，方便门店不同收银台各自连接对应设备。'
          + '未配置直连打印机时，将默认使用浏览器打印弹窗。'),
      ]);
      return;
    }

    const widthSelect = el('select.select', {
      'aria-label': '打印纸宽',
      onchange: (e) => savePrinter({ columns: Number(e.target.value) }),
    }, PAPER_WIDTHS.map((w) => el('option', {
      value: String(w.columns), selected: config.columns === w.columns,
    }, w.label)));

    const autoToggle = el('input', { type: 'checkbox', id: 'auto-print', checked: config.autoPrint });
    autoToggle.addEventListener('change', () => savePrinter({ autoPrint: autoToggle.checked }));
    const kickToggle = el('input', { type: 'checkbox', id: 'kick-drawer', checked: config.kickOnCash });
    kickToggle.addEventListener('change', () => savePrinter({ kickOnCash: kickToggle.checked }));

    append(printerBody, [
      el('div.callout.callout-accent', {},
        el('span.callout-ic', { html: icon('printer', 16, 2) }),
        el('span', {},
          el('strong', {}, config.name || '热敏打印机'), ' · ',
          TRANSPORTS.find((t) => t.value === config.transport)?.label || config.transport)),
      el('div.field', { style: { marginTop: '14px' } },
        el('label.label', {}, '打印纸宽'), el('div.select-wrap', {}, widthSelect)),
      el('div.field.check-field', {},
        autoToggle,
        el('label', { htmlFor: 'auto-print' }, '每笔订单完成后自动打印小票')),
      el('div.field.check-field', {},
        kickToggle,
        el('label', { htmlFor: 'kick-drawer' }, '现金收款时自动弹出钱箱')),
      el('div.row.wrap', {},
        el('button.btn.btn-ghost', {
          html: icon('printer', 16, 2),
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await printDocBytes(testDoc(store.settings.storeName, config.columns));
              toast('已发送测试打印任务', { icon: 'printer' });
            } catch (err) {
              console.error(err);
              toast(err.message || '打印机未响应', { icon: 'alert', duration: 6000 });
            }
            btn.disabled = false;
          },
        }, ' 测试打印'),
        el('button.btn.btn-ghost', {
          html: icon('coins', 16, 2),
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await kickDrawer();
              toast('已发送开钱箱指令', { icon: 'coins' });
            } catch (err) {
              console.error(err);
              toast(err.message || '打印机未响应', { icon: 'alert', duration: 6000 });
            }
            btn.disabled = false;
          },
        }, ' 测试钱箱'),
        el('button.btn.btn-ghost.btn-danger-ghost', {
          onclick: async () => {
            const ok = await confirmDialog({
              title: '确认移除此打印机？',
              message: '移除后，本设备将恢复通过浏览器打印弹窗打印小票，其他设置不变。',
              confirmLabel: '确认移除',
            });
            if (!ok) return;
            setPrinterConfig(null);
            renderPrinter();
            toast('已移除打印机配置', { icon: 'printer' });
          },
        }, '移除打印机'),
      ),
      el('p.small.muted', { style: { marginTop: '14px' } },
        '非销售场景开启钱箱可在钱箱面板中点击“无销售开箱”，系统会自动记入当日流水。'
        + '若打印机无响应，将自动回退至浏览器打印弹窗，绝不阻塞收银流程。'),
    ]);
  }

  const printerCard = el('section.card', { 'aria-label': '小票打印机' },
    el('div.card-head', {}, el('h2.card-title', {}, '小票打印机')),
    printerBody
  );

  /* ---------- Catalog (CSV in, CSV out) ---------- */

  const catalogCard = el('section.card', { 'aria-label': '商品目录' },
    el('div.card-head', {}, el('h2.card-title', {}, '商品目录')),
    el('p.small.muted', { style: { marginBottom: '12px' } },
      '通过表格文件批量导入商品，省去逐条录入的繁琐——支持导入本系统导出的文件或其他收银系统清单。'
      + '已有商品将按 SKU 自动匹配更新，批量调价只需改表重导即可。'),
    el('div.row.wrap', {},
      el('button.btn.btn-ghost', {
        html: icon('fileUp', 16, 2),
        onclick: () => openProductImport(),
      }, ' 导入商品 (CSV)'),
      el('button.btn.btn-ghost', {
        html: icon('fileSheet', 16, 2),
        onclick: exportCatalogCsv,
      }, ' 导出目录 (CSV)')
    ),
    el('p.small.muted', { style: { marginTop: '14px' } },
      `当前目录共有 ${store.products.length} 件商品。导出的 CSV 文件可直接作为导入模板使用；`
      + '商品图片、规格选项与销售历史不包含在 CSV 导入导出范围内。')
  );

  /* ---------- Restore points (automatic snapshots) ---------- */

  const snapshotBody = el('div');
  function renderSnapshots() {
    keepFocus(snapshotBody, paintSnapshots);
  }

  function paintSnapshots() {
    clear(snapshotBody);
    const on = store.snapshotsOn;
    const failure = store.snapshotError();
    const toggle = el('input', { type: 'checkbox', id: 'auto-snapshot', checked: on });
    toggle.addEventListener('change', () => {
      saved(store.updateSettings({ autoSnapshot: toggle.checked }),
        () => { toggle.checked = store.snapshotsOn; }).then(renderSnapshots);
    });

    const rows = el('div.card-list', { style: { margin: '12px 0 0' } });
    for (const entry of store.snapshots) {
      rows.append(el('div.snapshot-row', {},
        el('span.pay-ic', { html: icon('cloudUp', 18, 1.8) }),
        el('span.card-main', {},
          // The time, not only the date: a busy day holds a daily snapshot
          // and one before every destructive act, and four rows reading
          // "Friday, August 21" tell a shopkeeper nothing about which is which.
          el('span.card-title', {},
            `${formatDay(todayISO(new Date(entry.at)))} · ${formatTime(entry.at)}`),
          el('span.card-sub', {}, [
            SNAPSHOT_REASONS[entry.reason],
            snapshotHolds(entry),
            formatBytes(entry.bytes),
          ].join(' · '))),
        el('button.btn.btn-ghost.btn-sm', {
          type: 'button',
          onclick: () => openSnapshotRestore(entry),
        }, '恢复'),
        el('button.icon-btn', {
          type: 'button',
          html: icon('trash', 16, 2),
          'aria-label': `删除 ${formatDay(todayISO(new Date(entry.at)))} ${formatTime(entry.at)} 的还原点`,
          onclick: async () => {
            const ok = await confirmDialog({
              title: '确认删除此还原点？',
              message: '仅删除该快照文件，不会影响当前正在使用的数据。',
            });
            if (!ok) return;
            try {
              await store.deleteSnapshot(entry.file);
            } catch (err) {
              console.error(err);
              toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
              return;
            }
            renderSnapshots();
          },
        })
      ));
    }

    append(snapshotBody, [
      el('div.field.check-field', {},
        toggle,
        el('label', { htmlFor: 'auto-snapshot' }, '自动保留数据还原点')),
      el('p.small.muted', { style: { margin: '-6px 0 0' } },
        `系统每天自动创建一次快照，并在每次日结关账及高风险操作（数据恢复、批量导入、盘点过账）前自动留存。`
        + `默认保留最近 ${KEEP_RECENT} 份快照，以及过去 ${KEEP_WEEKS} 周内每周 1 份，超出部分自动清理。`
        + '快照文件保存在本地工作区的 pos-data/snapshots 目录中。'),
      // A backup that quietly stopped working is worse than none.
      failure && el('div.callout.callout-warn', { style: { marginTop: '14px' } },
        el('span.callout-ic', { html: icon('alert', 16, 2) }),
        el('span', {},
          el('strong', {}, '自动快照异常'), '：', failure.why,
          `（上次尝试：${formatDayFull(todayISO(new Date(failure.at)))}）。`)),
      store.snapshots.length
        ? el('p.small.muted', { style: { marginTop: '14px' } },
          `共 ${store.snapshots.length} 个还原点 · 占用 ${formatBytes(store.snapshotBytes())} 存储空间`)
        : el('p.small.muted', { style: { marginTop: '14px' } }, on
          ? '暂无还原点。打开应用后系统会在稍后自动创建首个快照。'
          : '暂无还原点。开启自动保留后，每次启动应用都会按策略自动备份。'),
      store.snapshots.length ? rows : null,
      el('div.row.wrap', { style: { marginTop: '14px' } },
        el('button.btn.btn-ghost', {
          html: icon('cloudUp', 16, 2),
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await store.takeSnapshot('manual');
              toast('还原点已保存', { icon: 'circleCheck' });
            } catch (err) {
              console.error(err);
              toast('无法保存还原点，请检查网络连接', { icon: 'wifiOff' });
            }
            btn.disabled = false;
            renderSnapshots();
          },
        }, ' 立即创建还原点')),
    ]);
  }

  /**
   * Restoring from a snapshot goes through the same previewed, validated path
   * a file restore does - the same summary, the same warning, the same
   * replacement. A restore point is only worth having if restoring it is the
   * safe, boring operation the file restore already is.
   */
  async function openSnapshotRestore(entry) {
    let data;
    try {
      data = await store.readSnapshot(entry.file);
    } catch (err) {
      console.error(err);
      toast('无法读取该还原点，请检查网络连接', { icon: 'wifiOff' });
      return;
    }
    let summary;
    try {
      summary = summarizeBackup(data);
    } catch (err) {
      toast(err instanceof BackupError ? err.message : '该还原点文件已损坏',
        { icon: 'alert', duration: 6000 });
      return;
    }
    openRestorePreview(
      {
        name: `${SNAPSHOT_REASONS[entry.reason]} · ${formatDayFull(todayISO(new Date(entry.at)))} ${formatTime(entry.at)}`,
        size: entry.bytes,
      },
      data,
      summary,
    );
  }

  const snapshotCard = el('section.card', { 'aria-label': '数据还原点' },
    el('div.card-head', {}, el('h2.card-title', {}, '数据还原点')),
    snapshotBody
  );

  const dataCard = el('section.card', { 'aria-label': '数据管理' },
    el('div.card-head', {}, el('h2.card-title', {}, '数据管理')),
    el('p.small.muted', { style: { marginBottom: '12px' } },
      `所有数据均保存在本地存储中。下一张小票编号：#${store.settings.nextReceipt}。`),
    el('div.row.wrap', {},
      el('button.btn.btn-ghost', { html: icon('fileDown', 16, 2), onclick: exportData }, ' 导出 JSON 备份'),
      el('button.btn.btn-ghost', { html: icon('fileUp', 16, 2), onclick: pickBackup }, ' 恢复备份')
    ),
    el('p.small.muted', { style: { margin: '16px 0 12px' } },
      '如需交给财务记账或用于税务申报，可按日期范围导出为 CSV 表格文件。'),
    el('div.row.wrap', {},
      el('button.btn.btn-ghost', {
        html: icon('fileSheet', 16, 2),
        onclick: () => openCsvExport({ from: `${todayISO().slice(0, 7)}-01`, to: todayISO() }),
      }, ' 导出 CSV 报表')
    ),
    // Inside a Puter app window the platform owns the session - no sign-out.
    !isPuterApp() && el('div.card-divider'),
    !isPuterApp() && el('div.row.wrap', {},
      el('button.btn.btn-ghost', { html: icon('logout', 16, 2), onclick: confirmSignOut }, ' 退出登录')
    ),
    el('p.small.muted', { style: { marginTop: '14px' } },
      '收银系统 · 本地驱动')
  );

  const node = el('div.view.settings', {},
    el('header.view-head', {},
      el('div', {},
        el('h1.view-title', {}, '设置'),
        el('p.view-sub', {}, store.user?.username ? `当前账号：${store.user.username}` : ''))
    ),
    storeCard, appearanceCard, taxCard, discCard, loyaltyCard, notesCard,
    tipsCard, printerCard, catalogCard, pinCard, snapshotCard, dataCard
  );

  /** The catalog count in the card's footnote follows the catalog. */
  const catalogNote = catalogCard.lastElementChild;
  const renderCatalogNote = () => {
    catalogNote.textContent = `当前目录共有 ${store.products.length} 件商品。导出的 CSV 文件可直接作为导入模板使用；`
      + '商品图片、规格选项与销售历史不包含在 CSV 导入导出范围内。';
  };

  const onChange = () => {
    renderTaxes();
    renderDiscounts();
    renderCatalogNote();
    renderSnapshots();
  };
  store.addEventListener('change', onChange);
  renderTaxes();
  renderDiscounts();
  renderLoyalty();
  renderQuickNotes();
  renderPrinter();
  renderSnapshots();

  return { node, destroy: () => store.removeEventListener('change', onChange) };
}
