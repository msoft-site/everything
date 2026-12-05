import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/modal.js';
import { field, selectWrap, download, refocus, taxNoteControl } from '../ui/bits.js';
import { store } from '../lib/store.js';
import { clamp } from '../lib/util.js';
import { CURRENCIES } from '../lib/money.js';
import { MAX_TERM_DAYS, settingsTaxes, termDays } from '../lib/doc.js';
import { LOGO_ACCEPT, isLogoDataUri, logoOf, normalizeHexColor, processLogoFile } from '../lib/brand.js';
import {
  parseBackup, restoreSummary, retireSharePages, missingAttachments,
} from '../lib/backup.js';
import { openImportWizard } from '../ui/import-wizard.js';
import {
  DEFAULT_TEMPLATES, TEMPLATE_KEYS, TEMPLATE_LABELS, allTemplates, placeholdersFor,
} from '../lib/message.js';
import { applyTheme, currentTheme } from '../ui/theme.js';
import { paymentLink } from '../lib/paylink.js';
import { paymentRows, paymentsCsv } from '../lib/acct-csv.js';
import { todayISO } from '../lib/dates.js';
import {
  offlineEnabled, setOfflineEnabled, readSnapshot, clearSnapshot,
  serializeSnapshot, writeSnapshot,
} from '../lib/snapshot.js';
import { fileSize } from '../lib/util.js';

export async function confirmSignOut() {
  const ok = await confirmDialog({
    title: '确定退出登录？',
    message: '您的业务数据仍安全保存在本地/云端账户中，随时可重新登录访问。',
    confirmLabel: '退出登录',
    danger: false,
  });
  if (!ok) return;
  // The offline copy is the one place this app puts billing data on a device
  // rather than in the cloud; signing out is exactly when it must go.
  clearSnapshot();
  try {
    await puter.auth.signOut();
  } finally {
    location.reload();
  }
}

export function settingsView({ navigate }) {
  const root = el('div.view');
  const s = store.settings;

  const saveCard = (title, controls, collect, onSaved = null) => {
    const btn = el('button.btn.btn-primary', {
      // Offline, this card is a read-only view of what was last loaded.
      disabled: store.readOnly,
      title: store.readOnly ? '请重新连接网络后再修改设置' : null,
      onclick: async () => {
        // A collector may refuse — with its own explanation — rather than
        // store a state its card does not show; null aborts the save.
        const patch = collect();
        if (!patch) return;
        btn.disabled = true;
        try {
          await store.updateSettings(patch);
          // Only after the write lands: a card whose save failed still
          // shows what the user typed, and must keep it for the retry.
          onSaved?.();
          toast('已保存');
        } catch (err) {
          console.error(err);
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        }
        btn.disabled = false;
        // Disabling the focused button dropped keyboard focus to <body>;
        // give it back so Tab continues from this card, not the page top.
        if (document.activeElement === document.body) btn.focus();
      },
    }, '保存');
    return el('section.card.settings-card', {},
      el('h2.card-title', {}, title), ...controls, el('div.settings-save', {}, btn));
  };

  /* ----- Business profile ----- */
  const bizName = el('input.input', { value: s.business.name, autocomplete: 'organization' });
  const bizEmail = el('input.input', { type: 'email', value: s.business.email, autocomplete: 'email' });
  const bizPhone = el('input.input', { type: 'tel', value: s.business.phone, autocomplete: 'tel' });
  const bizAddress = el('textarea.textarea', { rows: 2, value: s.business.address });
  const bizTaxId = el('input.input', { value: s.business.taxId });

  /* Logo and tint. The logo is persisted the moment it is chosen (an upload
     that needs a second Save is an upload people lose), while the rest of
     the card keeps the explicit Save it always had. Every save re-sends the
     current logo, so editing a name can never drop it. */
  let logo = isLogoDataUri(s.business.logo) ? s.business.logo.trim() : '';
  let brandColor = normalizeHexColor(s.brandColor);

  const logoBox = el('div.logo-preview');
  // Disabling the pressed button while the image is processed and stored
  // drops keyboard focus to <body>. Hand it back once the button works
  // again — or to Upload when the action hid it, which removing a logo
  // does: there is nothing left to remove.
  const handBackLogoFocus = (button) => {
    if (document.activeElement !== document.body) return;
    (button.hidden || button.disabled ? logoBtn : button).focus();
  };
  const logoFile = el('input', {
    type: 'file', accept: LOGO_ACCEPT, hidden: true,
    onchange: async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';          // re-picking the same file must still fire
      if (!file) return;
      logoBtn.disabled = true;
      try {
        const next = await processLogoFile(file);
        await store.updateSettings({ business: { ...store.settings.business, logo: next } });
        logo = next;
        renderLogo();
        toast('徽标已更新', { icon: 'check' });
      } catch (err) {
        console.error(err);
        toast(err?.message || '无法使用该图片', { icon: 'alert' });
      }
      logoBtn.disabled = false;
      handBackLogoFocus(logoBtn);
    },
  });
  const logoBtnLabel = el('span');
  // Unlike every other control on this card, these two persist the moment
  // they are pressed rather than waiting for Save — so there is no disabled
  // Save button to say they cannot land. A device showing a saved copy would
  // otherwise pick a file, resize it, and only then be refused.
  const logoBtn = el('button.btn', {
    type: 'button', html: icon('upload', 15, 1.6),
    disabled: store.readOnly,
    title: store.readOnly ? '请重新连接网络后再更换徽标' : null,
    onclick: () => logoFile.click(),
  }, logoBtnLabel);
  const logoRemove = el('button.btn.btn-ghost', {
    type: 'button',
    disabled: store.readOnly,
    title: store.readOnly ? '请重新连接网络后再移除徽标' : null,
    onclick: async () => {
      logoRemove.disabled = true;
      try {
        await store.updateSettings({ business: { ...store.settings.business, logo: '' } });
        logo = '';
        renderLogo();
        toast('已移除徽标', { icon: 'trash' });
      } catch (err) {
        console.error(err);
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
      logoRemove.disabled = false;
      handBackLogoFocus(logoRemove);
    },
  }, '移除');

  function renderLogo() {
    logoBox.replaceChildren(logo
      ? el('img', { src: logo, alt: '显示在单据上的企业徽标' })
      : el('span.logo-empty', { html: icon('building', 18, 1.5) }));
    logoBtnLabel.textContent = logo ? ' 更换' : ' 上传徽标';
    logoRemove.hidden = !logo;
  }
  renderLogo();

  const colorInput = el('input.color-input', {
    type: 'color', value: brandColor || '#17181c',
    'aria-label': '品牌主题色',
    oninput: (e) => { brandColor = normalizeHexColor(e.target.value); renderTint(); },
  });
  const tintSample = el('span.brand-sample', {},
    el('span.brand-sample-kind', {}, '发票'),
    el('span.brand-sample-rule'));
  const tintNote = el('span.brand-note');
  const tintClear = el('button.btn.btn-ghost', {
    type: 'button',
    onclick: () => { brandColor = ''; colorInput.value = '#17181c'; renderTint(); },
  }, '清除配色');

  function renderTint() {
    tintSample.style.color = brandColor || '#5b5e66';
    tintNote.textContent = brandColor ? '用于单据标题与分隔线着色' : '标题与分隔线保持默认墨色';
    tintClear.hidden = !brandColor;
  }
  renderTint();

  const businessCard = saveCard('企业资料', [
    el('p.card-sub', {}, '将显示在每一张发票、报价单及收款收据的顶部。'),
    field('企业 / 个人名称', bizName),
    el('div.field-grid', {},
      field('电子邮箱', bizEmail, { hint: '（选填）' }),
      field('联系电话', bizPhone, { hint: '（选填）' })),
    field('联系地址', bizAddress, { hint: '（选填）' }),
    field('纳税人识别号', bizTaxId, { hint: '（统一社会信用代码 / 税号）' }),
    // Labelled as a group, not with a for-association: the only labelable
    // control in this row is the file input, which is hidden — so the caption
    // named nothing that is actually on screen or in the accessibility tree,
    // while clicking the word "Logo" quietly opened a file picker, the way a
    // label forwards its clicks to the control it points at.
    field('企业徽标', el('div.logo-row', {}, logoBox, logoBtn, logoRemove, logoFile),
      { hint: '（选填）', group: true }),
    el('p.card-sub.brand-hint', {}, '支持 PNG、JPEG、WebP 或 SVG 格式。大图将自动缩放并内嵌到单据中，分享页无需联网加载外部图片。'),
    field('品牌主题色', el('div.color-row', {}, colorInput, tintSample, tintNote, tintClear),
      { hint: '（选填）' }),
  ], () => ({
    business: {
      name: bizName.value.trim(),
      email: bizEmail.value.trim(),
      phone: bizPhone.value.trim(),
      address: bizAddress.value.trim(),
      taxId: bizTaxId.value.trim(),
      // The logo persists the moment it is picked, not on Save, so Save
      // takes it from the store rather than from this card's own copy: that
      // copy was assigned only after the upload's write settled, and a Save
      // pressed meanwhile wrote the previous logo back over the new one —
      // the card showed the new one until a reload brought the old one back.
      logo: logoOf(store.settings) || '',
    },
    brandColor,
  }));

  /* ----- Defaults ----- */
  const currency = el('select.select', {},
    CURRENCIES.map((c) => el('option', { value: c.code, selected: c.code === s.currency }, `${c.code} · ${c.name}`)));
  // The currency reports consolidate into. Empty follows the default above,
  // which is what almost every account wants; it exists for the ones that
  // bill in one currency and file taxes in another.
  const baseCurrency = el('select.select', {},
    el('option', { value: '', selected: !s.baseCurrency }, '与默认币种一致'),
    CURRENCIES.map((c) => el('option', {
      value: c.code, selected: c.code === s.baseCurrency,
    }, `${c.code} · ${c.name}`)));

  /* Named tax rates: one row per tax every new document starts with, plus
     the treatments a line item can pick from. GST + PST live here as two
     rows; a reduced VAT rate as another. */
  const taxRows = settingsTaxes(s).map((t) => ({ ...t }));
  const taxesWrap = el('div.tax-rows');
  function renderTaxRows() {
    clear(taxesWrap);
    taxRows.forEach((tx, i) => {
      taxesWrap.append(el('div.tax-row', {},
        el('input.input', {
          value: tx.label, placeholder: '如：增值税…',
          'aria-label': `第 ${i + 1} 项税种名称`,
          oninput: (e) => { tx.label = e.target.value; },
        }),
        el('input.input', {
          type: 'number', min: '0', max: '100', step: 'any', value: tx.rate,
          placeholder: '0', inputmode: 'decimal',
          'aria-label': `第 ${i + 1} 项税率 (%)`,
          oninput: (e) => { tx.rate = e.target.value; },
          // Pinned on blur like every other number field: Save stores the
          // clamped rate, so the card must show what will actually apply.
          onchange: (e) => {
            if (e.target.value === '') return;
            e.target.value = clamp(Number(e.target.value) || 0, 0, 100);
            tx.rate = Number(e.target.value);
          },
        }),
        el('button.icon-btn', {
          type: 'button', html: icon('x', 17, 1.6),
          'aria-label': `移除第 ${i + 1} 项税率`,
          onclick: () => {
            taxRows.splice(i, 1);
            renderTaxRows();
            // The re-render destroyed the pressed button: keep focus among
            // the remaining rows, or on Add tax once none are left.
            const removes = taxesWrap.querySelectorAll('.icon-btn');
            (removes[Math.min(i, removes.length - 1)] || taxesWrap.querySelector('.btn-ghost'))?.focus();
          },
        })));
    });
    taxesWrap.append(el('button.btn.btn-ghost', {
      type: 'button', html: icon('plus', 15, 1.8),
      onclick: () => {
        taxRows.push({ label: '', rate: '' });
        renderTaxRows();
        taxesWrap.querySelector('.tax-row:last-of-type input')?.focus();
      },
    }, ' 添加税率'));
  }
  renderTaxRows();
  const maxDays = String(MAX_TERM_DAYS);
  // Day counts get the same left-the-field pinning as the tax rate: Save
  // stores termDays(value), so the field must show what will actually apply
  // rather than keeping 99999 on screen while 3650 is what got saved.
  const pinDays = (e) => {
    if (e.target.value === '') return;
    e.target.value = termDays(e.target.value, 0);
  };
  const terms = el('input.input', {
    type: 'number', min: '0', max: maxDays, step: '1', value: s.paymentTermsDays,
    onchange: pinDays,
  });
  const validDays = el('input.input', {
    type: 'number', min: '0', max: maxDays, step: '1', value: s.quoteValidDays,
    onchange: pinDays,
  });
  const defaultNotes = el('textarea.textarea', { rows: 2, value: s.defaultNotes, placeholder: '例如：感谢您的惠顾与支持。' });
  // Browser printing adapts to the printer's own paper; this is only the
  // geometry of the PDFs the app writes itself.
  const paperSize = el('select.select', {},
    el('option', { value: 'a4', selected: s.paperSize !== 'letter' }, 'A4'),
    el('option', { value: 'letter', selected: s.paperSize === 'letter' }, '美式信纸 (Letter)'));
  const taxInclusiveBox = el('input', { type: 'checkbox', checked: !!s.taxInclusive });
  // The sentence a zero-tax document has to carry. Printed only when the
  // document charges no tax on something, so leaving it set does no harm on
  // an ordinary taxed invoice.
  const taxNote = taxNoteControl(s.taxNote);

  const defaultsCard = saveCard('单据默认设置', [
    el('p.card-sub', {}, '新建单据时的默认初始值，开具每张单据时仍可单独调整。'),
    el('div.field-grid', {},
      field('默认币种', selectWrap(currency)),
      field('报表本位币', selectWrap(baseCurrency), { hint: '用于汇总折算' }),
      field('付款账期', terms, { hint: '天' }),
      field('报价有效期', validDays, { hint: '天' }),
      field('PDF 纸张尺寸', selectWrap(paperSize))),
    el('p.card-sub', {},
      '每张发票始终保持开票时选定的币种。若使用外币开票，编辑器会请您录入当日折合本位币的汇率，报表页将据此生成折合汇总——系统不会从互联网自动抓取汇率。'),
    field('默认税率', taxesWrap, { hint: '每项税率将在单据上单独列示', group: true }),
    el('div.field', {},
      // The label and its note go in one box, the way field() writes them.
      // As two boxes they were two items on the row's flex line, and on a
      // phone each wrapped inside its own narrow column: the sentence read
      // "Prices (documents show the tax / include tax portion inside the
      // total)" down two ladders instead of across one line.
      el('label.check-row', {}, taxInclusiveBox,
        el('span', {}, '单价已含税',
          el('span.field-hint', {}, '（单据总额不变，明细中列示所含税额）')))),
    field('税务声明', taxNote.node, {
      hint: '不计税时显示在单据备注下方',
      group: true,
    }),
    el('p.card-sub', {},
      '如反向征税、出口零税率或小规模纳税人免税声明等。当单据不计税（或存在免税明细行）时，将按单据语言自动打印在备注下方；也可为特定客户单独设置。'),
    field('默认备注', defaultNotes),
  ], () => {
    // A labelled row without a positive rate is content Save would drop
    // while the card kept showing it; refuse, exactly like the late-fee
    // card. Rows with nothing in them at all leave the card instead, so
    // the card always shows what was stored.
    const bad = taxRows.findIndex((t) => (t.label || '').trim() && !(clamp(Number(t.rate) || 0, 0, 100) > 0));
    if (bad >= 0) {
      toast(`请为“${taxRows[bad].label.trim()}”设置大于 0 的税率，或将其移除`, { icon: 'alert' });
      taxesWrap.querySelectorAll('.tax-row input[type="number"]')[bad]?.focus();
      return null;
    }
    // The same tax twice is one tax — every new document would inherit both
    // rows and count them once, printing a rate beside twice the money.
    const key = (t) => `${(t.label || '').trim()}|${clamp(Number(t.rate) || 0, 0, 100)}`;
    const dup = taxRows.findIndex((t, i) => clamp(Number(t.rate) || 0, 0, 100) > 0
      && taxRows.slice(0, i).some((u) => clamp(Number(u.rate) || 0, 0, 100) > 0 && key(u) === key(t)));
    if (dup >= 0) {
      toast(`“${(taxRows[dup].label || '税费').trim()}” (${Number(taxRows[dup].rate)}%) 已存在`, { icon: 'alert' });
      taxesWrap.querySelectorAll('.tax-row input:not([type="number"])')[dup]?.focus();
      return null;
    }
    const keep = taxRows.filter((t) => (t.label || '').trim() || Number(t.rate) > 0);
    if (keep.length !== taxRows.length) {
      taxRows.splice(0, taxRows.length, ...keep);
      renderTaxRows();
    }
    // Blank day counts have nothing to inherit — settings are the base —
    // and saving the coerced 0 would make every new invoice due the day it
    // is issued while the field kept showing blank.
    const blankDays = [
      [terms, '请输入付款账期天数（0 表示见票即付）'],
      [validDays, '请输入报价单有效天数'],
    ].find(([input]) => String(input.value).trim() === '');
    if (blankDays) {
      toast(blankDays[1], { icon: 'alert' });
      blankDays[0].focus();
      return null;
    }
    // A chosen "Custom wording" with an empty box is a state Save would drop
    // while the card kept showing it, exactly like a labelled tax with no rate.
    const note = taxNote.read();
    if (note.error) {
      toast(note.error, { icon: 'alert' });
      note.focus.focus();
      return null;
    }
    const taxes = taxRows
      .map((t) => ({ label: (t.label || '').trim(), rate: clamp(Number(t.rate) || 0, 0, 100) }))
      .filter((t) => t.rate > 0);
    return {
      taxNote: note.value,
      currency: currency.value,
      baseCurrency: baseCurrency.value,
      taxes,
      // The single rate/label pair stays in step with the list's first entry:
      // it is what per-client overrides, old documents' unnamed rows, and any
      // pre-list reader still key off.
      taxRate: taxes[0]?.rate ?? 0,
      taxLabel: taxes[0]?.label || '税费',
      taxInclusive: taxInclusiveBox.checked,
      paymentTermsDays: termDays(terms.value, 0),
      quoteValidDays: termDays(validDays.value, 0),
      paperSize: paperSize.value === 'letter' ? 'letter' : 'a4',
      defaultNotes: defaultNotes.value,
    };
  });

  /* ----- Saved items (the price list) ----- */
  // The list fills itself from every document saved, so this card is about
  // correcting it: the page it opens is where a stale rate or a typo goes.
  const itemsCount = el('p.card-sub');
  const renderItemsCount = () => {
    const n = store.items.length;
    itemsCount.textContent = n
      ? `目前已记住 ${n} 个常用项目。`
      : '暂无记录。保存第一份单据后将自动开始积累。';
  };
  renderItemsCount();
  const savedItemsCard = el('section.card.settings-card', {},
    el('h2.card-title', {}, '常用项目'),
    el('p.card-sub', {},
      '您经常开票的服务或商品名称，及其最新单价、单位与计税方式。输入时编辑器会自动联想建议，每次保存单据都会同步更新。'),
    itemsCount,
    el('div.side-actions', {},
      el('button.btn', {
        html: icon('tag', 15, 1.6),
        onclick: () => navigate('#/items'),
      }, ' 管理常用项目')));

  /* ----- Numbering ----- */
  // Counters save as max(1, round(n)); pin the field on blur so a typed 0 or
  // -5 doesn't sit on screen while 1 is what the next document will use.
  const pinCounter = (e) => {
    if (e.target.value === '') return;
    e.target.value = Math.max(1, Math.round(Number(e.target.value) || 1));
  };
  // Typing into a Next # is a deliberate choice about where the series goes
  // next, and refreshCounters() below leaves such a field alone from then on.
  const markCounterEdited = (e) => { e.target.dataset.edited = '1'; };
  const invPrefix = el('input.input', { value: s.invoicePrefix, placeholder: 'INV-{YYYY}-' });
  // The Next # fields show the counter the next document created today draws
  // from: the current year's counter when that series restarts yearly, the
  // lifetime counter otherwise. Save writes it back to the same place.
  const counterField = (kind) => el('input.input', {
    type: 'number', min: '1', step: '1',
    value: store.nextNumberValue(kind),
    oninput: markCounterEdited,
    onchange: pinCounter,
  });
  const invNext = counterField('invoice');
  const qPrefix = el('input.input', { value: s.quotePrefix });
  const qNext = counterField('quote');
  const rPrefix = el('input.input', { value: s.receiptPrefix });
  const rNext = counterField('receipt');

  // What the regime a checkbox selects has stored: this year's counter under
  // yearly restart, the lifetime counter otherwise. Toggling the checkbox
  // reloads the Next # field — Save writes the visible value into whichever
  // regime is checked, so carrying the old regime's number across would
  // overwrite this one's position and hand out numbers already used.
  const counterFor = (kind, yearly) => {
    const st = store.settings;
    const raw = yearly
      ? st.yearNext?.[kind]?.[String(new Date().getFullYear())]
      : st[{ invoice: 'nextInvoice', quote: 'nextQuote', receipt: 'nextReceipt' }[kind]];
    return Math.max(1, Math.floor(Number(raw) || 1));
  };
  /**
   * The Next # to show for a kind while its checkbox stands as it does. Under
   * the regime that is saved, that is simply its counter. While a switch is
   * pending, the regime being switched to has a counter of its own — a year
   * nobody has numbered in yet starts at 1 — but every number issued so far
   * this year came from the regime being left, so the field continues from
   * whichever of the two is further along. Seeding it from the new regime
   * alone turned on yearly restart in August and offered INV-0001 to an
   * account that had issued eight invoices this year, the first of them
   * INV-0001; Save then wrote it, and the next invoice repeated a number.
   * From next January the series restarts at 1 as the checkbox promises.
   */
  const shownCounter = (kind, yearly) => {
    if (yearly === !!store.settings.numberYearly?.[kind]) return counterFor(kind, yearly);
    return Math.max(counterFor(kind, yearly), counterFor(kind, !yearly));
  };
  const yearlyCheck = (kind, label, nextInput = null) => {
    const box = el('input', {
      type: 'checkbox', checked: !!s.numberYearly?.[kind],
      onchange: () => {
        if (!nextInput) return;
        // Reloaded from the store, so it tracks the store again.
        delete nextInput.dataset.edited;
        nextInput.value = shownCounter(kind, box.checked);
      },
    });
    return { box, row: el('label.check-row', {}, box, el('span', {}, label)) };
  };
  const invYearly = yearlyCheck('invoice', '发票', invNext);
  const qYearly = yearlyCheck('quote', '报价单', qNext);
  const rYearly = yearlyCheck('receipt', '收款收据', rNext);

  /**
   * A counter can move while this page sits open: the recurring invoices
   * drafted at boot reserve numbers of their own. Save writes each visible
   * Next # straight back into its counter, so a field still showing the value
   * read when the page opened would rewind the series onto numbers already
   * issued — two invoices sharing a number. Untouched fields follow the store;
   * one someone typed into is their decision and is left as they left it —
   * until that decision is saved, at which point the field and the counter
   * agree again and it goes back to following, or the very rewind this
   * guards against returns for every later save from the same visit.
   */
  const counterFields = [
    [invNext, 'invoice', invYearly],
    [qNext, 'quote', qYearly],
    [rNext, 'receipt', rYearly],
  ];
  const refreshCounters = () => {
    for (const [input, kind, yearly] of counterFields) {
      if (input.dataset.edited) continue;
      input.value = shownCounter(kind, yearly.box.checked);
    }
  };
  const countersSaved = () => {
    for (const [input] of counterFields) delete input.dataset.edited;
  };

  const numberingCard = saveCard('编号规则', [
    el('p.card-sub', {},
      '单据创建时会自动分配编号且不会重复使用。在前缀中加入 {YYYY} 可包含开票年份，例如 INV-{YYYY}- 将生成 INV-',
      String(new Date().getFullYear()), '-0001。'),
    el('div.field-grid', {},
      field('发票前缀', invPrefix),
      field('下一张发票序号', invNext),
      field('报价单前缀', qPrefix),
      field('下一份报价单序号', qNext),
      field('收据前缀', rPrefix),
      field('下一张收据序号', rNext)),
    el('div.field', {},
      el('span.field-label', {}, '每年重置编号',
        el('span.field-hint', {}, '（每年 1 月从 1 开始重新计数）')),
      el('div.check-group', {}, invYearly.row, qYearly.row, rYearly.row)),
  ], () => {
    // A blank Next # has no meaning to fall back on: the coerced 1 would
    // restart the series onto numbers already issued, while the field kept
    // showing blank — the same refusal the schedule count makes.
    for (const [input, what] of [[invNext, '发票'], [qNext, '报价单'], [rNext, '收据']]) {
      if (String(input.value).trim() === '') {
        toast(`请输入下一张${what}的序号`, { icon: 'alert' });
        input.focus();
        return null;
      }
    }
    // A visible Next # writes back to the counter it was read from — under
    // the yearly regime that is this year's counter, kept beside the others
    // in yearNext so no year's position is ever lost.
    const year = String(new Date().getFullYear());
    const yearly = {
      invoice: invYearly.box.checked,
      quote: qYearly.box.checked,
      receipt: rYearly.box.checked,
    };
    const nextOf = (input) => Math.max(1, Math.round(Number(input.value) || 1));
    const yearNext = { ...(store.settings.yearNext || {}) };
    const patch = {
      invoicePrefix: invPrefix.value,
      quotePrefix: qPrefix.value,
      receiptPrefix: rPrefix.value,
      numberYearly: yearly,
      yearNext,
    };
    if (yearly.invoice) yearNext.invoice = { ...(yearNext.invoice || {}), [year]: nextOf(invNext) };
    else patch.nextInvoice = nextOf(invNext);
    if (yearly.quote) yearNext.quote = { ...(yearNext.quote || {}), [year]: nextOf(qNext) };
    else patch.nextQuote = nextOf(qNext);
    if (yearly.receipt) yearNext.receipt = { ...(yearNext.receipt || {}), [year]: nextOf(rNext) };
    else patch.nextReceipt = nextOf(rNext);
    return patch;
  }, countersSaved);

  /* ----- Payment links ----- */
  const linkPreview = el('p.card-sub.paylink-preview', { 'aria-live': 'polite' });
  const linkValue = el('input.input', {
    value: s.paymentLink.value,
    oninput: updatePreview,
  });
  const linkKind = el('select.select', {
    onchange: () => { syncLinkField(); updatePreview(); },
  },
    el('option', { value: 'none', selected: s.paymentLink.kind === 'none' }, '关闭'),
    el('option', { value: 'paypal', selected: s.paymentLink.kind === 'paypal' }, 'PayPal.me'),
    el('option', { value: 'custom', selected: s.paymentLink.kind === 'custom' }, '自定义 URL 模板'));
  const linkField = field('PayPal.me 用户名或 URL 模板', linkValue);

  function syncLinkField() {
    const kind = linkKind.value;
    linkField.hidden = kind === 'none';
    linkField.querySelector('label').textContent = kind === 'paypal' ? 'PayPal.me 用户名' : 'URL 模板';
    linkValue.placeholder = kind === 'paypal'
      ? 'yourname'
      : 'https://pay.example.com/?amount={amount}&ref={number}';
  }
  function updatePreview() {
    // store.settings, not the snapshot this view opened with: saving a new
    // default currency in the card above replaces the settings object, and an
    // example still quoting the old code contradicts what was just stored.
    const url = paymentLink({ kind: linkKind.value, value: linkValue.value },
      { amount: 1234.5, currency: store.settings.currency, number: 'INV-0042' });
    linkPreview.textContent = url ? `示例链接：${url}` : linkKind.value === 'none'
      ? '' : '请输入内容以预览示例链接。';
  }
  syncLinkField();
  updatePreview();

  const paylinkCard = saveCard('在线支付链接', [
    el('p.card-sub', {},
      '在发票及分享页面添加“在线支付”按钮，并自动预填应付金额。自定义模板支持占位符：{amount}、{currency}、{number}。'),
    el('div.field-grid', {},
      field('支付方式', selectWrap(linkKind))),
    linkField,
    linkPreview,
  ], () => ({
    paymentLink: { kind: linkKind.value, value: linkValue.value.trim() },
  }));

  /* ----- Payment instructions ----- */
  const payInstructions = el('textarea.textarea', {
    rows: 3, value: s.paymentInstructions || '',
    placeholder: '户名：极光设计工作室\n开户行：招商银行上海静安支行\n账号：4802 1234 5678 9012',
  });
  const payInstructionsCard = saveCard('收款账户与支付说明', [
    el('p.card-sub', {},
      '填写客户通过银行转账或对公汇款所需的信息（如户名、开户行、银行账号等）。仅在发票仍有待付余额时显示在单据上；已结清或已作废的发票不会显示。也可为特定客户单独设置。'),
    field('支付说明', payInstructions),
  ], () => ({
    paymentInstructions: payInstructions.value.trim(),
  }));

  /* ----- Late fees ----- */
  const lf = s.lateFee || { type: 'none', value: 0 };
  // Pinned against the currently selected policy — and re-pinned when the
  // policy switches, like the editor's discount: a fixed amount of 150 is
  // out of range the moment the policy becomes a percentage, and Save would
  // store 100 while the field kept showing 150.
  const pinLateFee = () => {
    if (lateFeeValue.value === '') return;
    const max = lateFeeKind.value === 'percent' ? 100 : Infinity;
    lateFeeValue.value = clamp(Number(lateFeeValue.value) || 0, 0, max);
  };
  const lateFeeValue = el('input.input', {
    type: 'number', min: '0', step: 'any', inputmode: 'decimal',
    value: lf.value || '', placeholder: '2',
    onchange: pinLateFee,
  });
  const lateFeeKind = el('select.select', {
    onchange: () => { syncLateFee(); pinLateFee(); },
  },
    el('option', { value: 'none', selected: !lf.type || lf.type === 'none' }, '不收取滞纳金'),
    el('option', { value: 'percent', selected: lf.type === 'percent' }, '按未付余额百分比（每月）'),
    el('option', { value: 'fixed', selected: lf.type === 'fixed' }, '固定金额（每月）'));
  const lateFeeField = field('数值', lateFeeValue);
  function syncLateFee() {
    lateFeeField.hidden = lateFeeKind.value === 'none';
    // Read the currency now, not from the snapshot this view opened with: a
    // fee named in a currency the account no longer bills in is worse than
    // no currency at all.
    lateFeeField.querySelector('label').textContent = lateFeeKind.value === 'fixed'
      ? `金额 (${store.settings.currency}，每月)` : '每月按余额百分比 (%)';
  }
  syncLateFee();

  const lateFeeCard = saveCard('逾期滞纳金', [
    el('p.card-sub', {},
      '会在每张未结清发票上公示（“逾期后每月将加收 … 的滞纳金”）。滞纳金不会自动累加，而是在发票逾期后提供“添加滞纳金”按钮，由您手动确认添加。也可为特定客户单独设置。'),
    el('div.field-grid', {},
      field('计费方式', selectWrap(lateFeeKind)),
      lateFeeField),
  ], () => {
    const kind = lateFeeKind.value;
    const value = kind === 'percent'
      ? clamp(Number(lateFeeValue.value) || 0, 0, 100)
      : Math.max(0, Number(lateFeeValue.value) || 0);
    if (kind !== 'none' && value <= 0) {
      // Saving here would quietly store "no late fee" while the card kept
      // showing a chosen policy with a blank amount.
      toast('请输入滞纳金数值，或选择“不收取滞纳金”', { icon: 'alert' });
      lateFeeValue.focus();
      return null;
    }
    return {
      lateFee: kind === 'none'
        ? { type: 'none', value: 0 }
        : { type: kind, value },
    };
  });

  /* ----- Message templates ----- */
  // All templates are edited in one card with a picker, and saved together:
  // switching between them keeps unsaved edits, because the inputs write
  // straight into the working copy.
  const templates = allTemplates(s);
  let templateKey = TEMPLATE_KEYS[0];

  const tplSubject = el('input.input', {
    oninput: (e) => { templates[templateKey].subject = e.target.value; },
  });
  const tplBody = el('textarea.textarea.compose-body', {
    rows: 9,
    oninput: (e) => { templates[templateKey].body = e.target.value; },
  });
  const tplLegend = el('p.card-sub.tpl-legend');
  const tplPicker = el('select.select', {
    'aria-label': '邮件模板',
    onchange: (e) => { templateKey = e.target.value; renderTemplate(); },
  }, TEMPLATE_KEYS.map((k) => el('option', { value: k }, TEMPLATE_LABELS[k])));

  function renderTemplate() {
    tplSubject.value = templates[templateKey].subject;
    tplBody.value = templates[templateKey].body;
    tplLegend.replaceChildren(
      el('span', {}, '可用占位符：'),
      ...placeholdersFor(templateKey).map(([key, label], i) =>
        el('span', {}, i ? '、' : '', el('code.tpl-ph', {}, `{${key}}`), ` ${label}`)),
      el('span', {}, '。若某行中的占位符为空，整行将自动省略。'));
  }
  renderTemplate();

  const templatesCard = saveCard('邮件模板', [
    el('p.card-sub', {}, '通过邮件发送单据或催款提醒时的默认文案，发送前仍可随时微调。'),
    field('选择模板', selectWrap(tplPicker)),
    field('邮件主题', tplSubject),
    field('邮件正文', tplBody),
    tplLegend,
    el('div.side-actions', {},
      el('button.btn.btn-ghost', {
        type: 'button',
        html: icon('undo', 15, 1.6),
        onclick: () => {
          templates[templateKey] = { ...DEFAULT_TEMPLATES[templateKey] };
          renderTemplate();
          toast('已恢复默认模板文案，请点击“保存”生效');
        },
      }, ' 重置此模板')),
  ], () => {
    // Only wording that differs from the shipped default is stored.
    // Missing keys fall back to lib/message.js by design, so saving an
    // untouched template verbatim would pin today's default text forever
    // and cut it off from improved wording in future builds. This also
    // makes Reset + Save a true reset rather than a copy of the default.
    // A blank subject or message has no meaning here: templateFor() falls
    // back to the shipped default on blank, so Save reported success for
    // wording the card could never show again — reload, and the default was
    // back. Refuse it, on the template that has it.
    for (const key of TEMPLATE_KEYS) {
      const blank = !templates[key].subject.trim() ? 'subject' : !templates[key].body.trim() ? 'body' : null;
      if (!blank) continue;
      if (templateKey !== key) {
        templateKey = key;
        tplPicker.value = key;
        renderTemplate();
      }
      toast(`请为“${TEMPLATE_LABELS[key]}”填写${blank === 'subject' ? '邮件主题' : '邮件正文'}，或点击重置`, { icon: 'alert' });
      (blank === 'subject' ? tplSubject : tplBody).focus();
      return null;
    }
    const next = { ...store.settings.templates };
    for (const key of TEMPLATE_KEYS) {
      const d = DEFAULT_TEMPLATES[key];
      const t = templates[key];
      if (t.subject === d.subject && t.body === d.body) delete next[key];
      else next[key] = { subject: t.subject, body: t.body };
    }
    return { templates: next };
  });

  /* ----- Appearance ----- */
  // Toggle buttons with aria-pressed rather than ARIA radios: the radio
  // pattern demands roving tabindex and arrow-key navigation, and claiming
  // it without those is worse for screen readers than plain buttons.
  const themeSeg = el('div.segmented', { role: 'group', 'aria-label': '外观主题' });
  /**
   * Drawn from the theme that is actually on screen, not from the last value
   * saved: the sidebar carries a light/dark toggle of its own, and pressing
   * it while this page is open used to leave the group showing the theme the
   * app had left behind. `currentTheme()` reads the stamp on the document,
   * which every path — this group, that toggle, a restored backup — goes
   * through, so the two controls cannot disagree.
   */
  let drawnTheme = null;
  const renderTheme = () => {
    const now = currentTheme();
    if (now === drawnTheme) return;
    drawnTheme = now;
    // The repaint below replaces every button in the group, including the
    // pressed one, which drops keyboard focus to <body>. Hand it to the twin
    // that takes its place, exactly as the chip and tax rows do.
    const hadFocus = themeSeg.contains(document.activeElement);
    themeSeg.replaceChildren(...[
      ['system', '跟随系统', 'monitor'],
      ['light', '浅色', 'sun'],
      ['dark', '深色', 'moon'],
    ].map(([value, label, ic]) => el('button', {
      type: 'button',
      className: now === value ? 'active' : '',
      'aria-pressed': now === value ? 'true' : 'false',
      html: icon(ic, 15, 1.6),
      onclick: async () => {
        // Repaint from the chosen value immediately; the settings event will
        // confirm it once persisted.
        applyTheme(value);
        renderTheme();
        try {
          await store.updateSettings({ theme: value });
        } catch { /* applied locally; syncs next save */ }
      },
    }, ` ${label}`)));
    if (hadFocus) themeSeg.querySelector('button.active')?.focus();
  };
  renderTheme();

  const appearanceCard = el('section.card.settings-card', {},
    el('h2.card-title', {}, '外观主题'),
    el('p.card-sub', {}, '选择“跟随系统”将自动适配您的设备外观设置。'),
    themeSeg);

  /* ----- Personal Finance integration ----- */
  const acctCard = el('section.card.settings-card', {},
    el('h2.card-title', {}, '个人财务集成'),
    el('p.card-sub', {},
      '保持账目同步：将所有已收款记录导出为适用于“个人财务”应用的 CSV 格式。在个人财务应用的设置中选择“导入 CSV”即可自动匹配列名。'),
    el('div.side-actions', {},
      el('button.btn', {
        html: icon('download', 15, 1.6),
        onclick: () => {
          // Count what the file will actually hold, not what the receipts
          // ledger shows: the export leaves out void invoices' payments, so
          // an invoice paid, refunded and then voided is in the ledger and
          // not in the CSV. Counting the ledger promised rows that were
          // never written — and with every payment on a void invoice, it
          // would hand over a file with nothing but a header in it.
          // Converted into the account's own money where a rate was recorded,
          // exactly as the receipts page exports it.
          const opts = { baseCurrency: store.settings.baseCurrency || store.settings.currency || 'USD' };
          const rows = paymentRows(store.docs(), store.clients, opts);
          if (!rows.length) {
            toast(store.receipts().length
              ? '暂无可导出记录：所有收款均属于已作废发票'
              : '暂无可导出的收款记录', { icon: 'alert' });
            return;
          }
          download('income-for-personal-finance.csv', paymentsCsv(store.docs(), store.clients, opts), 'text/csv');
          toast(`已导出 ${rows.length} 笔收款记录`, { icon: 'download' });
        },
      }, ' 导出收款记录 CSV')));

  /* ----- Data ----- */
  const isPuterApp = typeof puter !== 'undefined' && puter.env === 'app';

  const restoreFile = el('input', {
    type: 'file', accept: 'application/json,.json', hidden: true,
    onchange: (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';        // re-picking the same file must still fire
      if (file) restore(file);
    },
  });
  // Downloading a backup reads; putting one back writes the whole account.
  // Offline that write is refused after the confirm dialog has already told
  // the user everything they have is about to be replaced — the same reason
  // every Save button on this page is disabled there.
  const restoreBtn = el('button.btn', {
    html: icon('upload', 15, 1.6),
    disabled: store.readOnly,
    title: store.readOnly ? '请重新连接网络后再恢复备份' : null,
    onclick: () => restoreFile.click(),
  }, ' 从备份恢复');

  async function restore(file) {
    restoreBtn.disabled = true;
    try {
      const result = parseBackup(await file.text());
      if (!result.ok) {
        toast(result.error, { icon: 'alert' });
        return;
      }
      const { counts, data, tokens } = result;
      const ok = await confirmDialog({
        title: '确定恢复此备份？',
        message: `该备份包含 ${restoreSummary(counts)}。恢复后将完全覆盖当前账户中的全部数据（包括企业资料和编号设置），且原在线分享页将被下线，恢复后可按需重新分享。`,
        confirmLabel: '覆盖并恢复数据',
      });
      if (!ok) return;

      // Replace the data before touching any share page: retiring pages
      // first meant a failed import had already killed every published
      // link while the toast below still claimed nothing was changed.
      // The current tokens are captured now — restored documents come
      // back unshared, so they are gone from the store afterwards.
      const current = store.docs().map((d) => d.shareToken).filter(Boolean);
      // Hosting belongs to the account, not the backup: keeping this
      // account's own subdomain means restored documents publish to a site
      // that actually exists (and a fresh account simply gets one on its
      // first share).
      await store.importAll({
        ...data,
        settings: { ...data.settings, share: store.settings.share || null },
      });
      const failed = await retireSharePages(store, [...tokens, ...current]);
      applyTheme(store.settings.theme || 'system');
      toast(`已成功恢复：${restoreSummary(counts)}`, { icon: 'circleCheck' });
      if (failed) toast(`有 ${failed} 个旧分享页未能下线`, { icon: 'alert' });
      // A backup carries what each document says it has; the files themselves
      // live in the filesystem and may simply not be there any more. Report
      // that rather than letting a download fail later with no explanation.
      if (counts.attachments) {
        const { missing } = await missingAttachments(store).catch(() => ({ missing: 0 }));
        if (missing) {
          toast(`有 ${missing} 个附件文件已不在云端存储中`, { icon: 'alert' });
        }
      }
      navigate('#/');
    } catch (err) {
      console.error(err);
      toast('恢复备份失败，当前数据未作任何更改', { icon: 'wifiOff' });
    } finally {
      restoreBtn.disabled = false;
      // A restore that went through has already navigated away, and the
      // guard inside refocus() sees the button is gone; one that stopped
      // (a bad file, a refused confirm, a failed write) leaves the user
      // right here, so put them back on the button they pressed.
      refocus(restoreBtn);
    }
  }

  /* ----- Import from another app ----- */
  // The way in for someone arriving with forty clients and a folder of
  // unpaid invoices. Two passes, both mapped by hand, both previewed before
  // anything is written.
  const importCard = el('section.card.settings-card', {},
    el('h2.card-title', {}, '从表格导入数据'),
    el('p.card-sub', {},
      '支持从其他开票工具、Excel 工作簿或 CSV 文件迁移数据。您可以先导入客户名单，再将未结发票作为期初余额导入。在正式写入前可手动匹配字段并预览结果。'),
    // Both wizards end in a write, so offline they would walk the user
    // through three steps and a preview before refusing every row.
    el('div.side-actions', {},
      el('button.btn', {
        html: icon('clients', 15, 1.6),
        disabled: store.readOnly,
        title: store.readOnly ? '请重新连接网络后再导入数据' : null,
        onclick: () => openImportWizard('clients'),
      }, ' 导入客户'),
      el('button.btn', {
        html: icon('invoice', 15, 1.6),
        disabled: store.readOnly,
        title: store.readOnly ? '请重新连接网络后再导入数据' : null,
        onclick: () => openImportWizard('invoices'),
      }, ' 导入未结发票')));

  /* ----- Offline copy ----- */
  // Off by default and disclosed plainly: everything else in this app lives
  // in the user's own cloud, and this is the one setting that puts a copy of
  // their billing data on the device in front of them.
  const offlineNote = el('p.card-sub', { 'aria-live': 'polite' });
  const offlineBox = el('input', {
    type: 'checkbox', checked: offlineEnabled(),
    onchange: (e) => {
      const on = e.target.checked;
      if (!setOfflineEnabled(on)) {
        e.target.checked = false;
        toast('当前浏览器不允许在本设备存储离线数据', { icon: 'alert' });
        renderOfflineNote();
        return;
      }
      if (on) {
        const result = writeSnapshot(serializeSnapshot(store.exportAll(), {
          user: store.user?.username || '',
        }));
        toast(result.ok
          ? '已开启本设备离线副本'
          : result.error === 'too large'
            ? '您的账户数据已超出浏览器存储上限，无法保存离线副本'
            : '保存本设备离线副本失败', { icon: result.ok ? 'check' : 'alert' });
        // A copy that cannot be written is not a setting to leave on: the box
        // stayed ticked over a note promising the copy "as soon as anything
        // changes", while the background writer refused every time.
        if (!result.ok) {
          setOfflineEnabled(false);
          e.target.checked = false;
        }
      } else {
        toast('已清除本设备离线副本', { icon: 'trash' });
      }
      renderOfflineNote();
    },
  });
  function renderOfflineNote() {
    const snapshot = offlineEnabled() ? readSnapshot() : null;
    offlineNote.textContent = !offlineEnabled()
      ? '本设备当前未存储任何账户数据。'
      : snapshot
        ? `上次保存：${new Date(snapshot.savedAt).toLocaleString('zh-CN')} · 占用 ${fileSize(snapshot.bytes)}。`
        : '暂未保存；数据发生变动时将自动写入离线副本。';
  }
  renderOfflineNote();

  const offlineCard = el('section.card.settings-card', {},
    el('h2.card-title', {}, '离线访问'),
    el('p.card-sub', {},
      '开启后，即使处于断网状态也能只读打开最近一次加载的数据，支持查看、打印及下载 PDF（修改操作仍需联网）。'),
    el('div.field', {},
      el('label.check-row', {}, offlineBox,
        el('span', {}, '在本设备保留离线只读副本',
          el('span.field-hint', {}, '（关闭此选项或退出登录时将自动清除）')))),
    offlineNote);

  const dataCard = el('section.card.settings-card', {},
    el('h2.card-title', {}, '数据备份与账户'),
    el('p.card-sub', {}, '所有数据均安全保存在您的云端/本地存储中。您可以随时下载 JSON 备份，或从备份恢复。'),
    el('div.side-actions', {},
      el('button.btn', {
        html: icon('download', 15, 1.6),
        onclick: () => {
          download(`invoicing-backup-${todayISO()}.json`,
            JSON.stringify(store.exportAll(), null, 2), 'application/json');
          toast('已下载备份文件', { icon: 'download' });
        },
      }, ' 下载备份'),
      restoreBtn,
      restoreFile,
      !isPuterApp && el('button.btn.btn-danger', {
        html: icon('logout', 15, 1.6),
        onclick: confirmSignOut,
      }, ' 退出登录')));

  root.append(
    el('div.page-head', {}, el('div', {},
      el('h1.page-title', {}, '设置'),
      el('p.page-sub', {}, store.user?.username ? `当前登录：${store.user.username}` : '工作区设置'))),
    el('div.settings-grid', {},
      businessCard, defaultsCard, savedItemsCard, numberingCard, paylinkCard, payInstructionsCard,
      lateFeeCard, templatesCard, appearanceCard, acctCard, importCard, offlineCard, dataCard)
  );

  // Both of these name the account's currency, which the card above them can
  // change without this page ever being rebuilt. Repaint them whenever the
  // settings move so the whole page agrees with what was just saved.
  const onSettingsChange = () => {
    syncLateFee();
    updatePreview();
    refreshCounters();
    renderItemsCount();
    renderTheme();
  };
  store.addEventListener('change', onSettingsChange);
  // The sidebar's toggle stamps the theme before it saves — and offline it
  // never saves, so no store event follows the press.
  document.addEventListener('themechange', renderTheme);
  // The copy is written a moment after the store's event, so the note
  // repaints on the write itself (main.js says when) — on the store event it
  // read the previous copy's time and size, and re-parsed the whole copy
  // for every change on the page.
  document.addEventListener('snapshotchange', renderOfflineNote);
  root.destroy = () => {
    store.removeEventListener('change', onSettingsChange);
    document.removeEventListener('themechange', renderTheme);
    document.removeEventListener('snapshotchange', renderOfflineNote);
  };
  return root;
}
