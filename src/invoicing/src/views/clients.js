import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { openModal } from '../ui/modal.js';
import {
  field, selectWrap, emptyState, moneyLines, keepFocus, refocus, taxNoteControl,
} from '../ui/bits.js';
import { store } from '../lib/store.js';
import { clamp } from '../lib/util.js';
import { docTotals, CURRENCIES } from '../lib/money.js';
import { isOpenInvoice, MAX_TERM_DAYS } from '../lib/doc.js';
import { LANGS } from '../lib/i18n.js';
import { todayISO } from '../lib/dates.js';

/* Half-typed clients, kept across the navigation that swept their dialogs
   away: adding a client usually means going off to find the address or the
   tax ID to paste in, and coming back must not cost the fields already
   filled. One per target — '' for a new client, or the id of the one being
   edited — so a second sweep, on another client, never discards the first
   after promising to keep it. The next form opened for the same target
   starts from its draft; Save and a deliberate close — Escape, the scrim,
   the X, which are how "never mind" is said — both clear it. */
const sweptDrafts = new Map();   // forId -> form values

/** Add/edit client form in a modal. onSaved(client) fires after persisting. */
export function openClientForm(client = null, onSaved = null) {
  const forId = client?.id || '';
  const kept = sweptDrafts.get(forId) || null;
  // What the controls start from: the stored client with the swept edits
  // over it, or the swept draft alone for a new client.
  const seed = client ? (kept ? { ...client, ...kept } : client) : kept;
  const name = el('input.input', { value: seed?.name || '', autocomplete: 'name', required: true });
  const company = el('input.input', { value: seed?.company || '', autocomplete: 'organization' });
  const email = el('input.input', { type: 'email', value: seed?.email || '', autocomplete: 'email' });
  const phone = el('input.input', { type: 'tel', value: seed?.phone || '', autocomplete: 'tel' });
  const address = el('textarea.textarea', { rows: 2, value: seed?.address || '' });
  // Free text: tax ID formats differ per country, and the user knows their
  // client's number. Printed under the Bill-to block, like the business's own.
  const taxId = el('input.input', { value: seed?.taxId || '' });
  // The language their paperwork renders in: fixed labels and date format
  // only — everything typed on a document prints verbatim.
  const language = el('select.select', {},
    el('option', { value: '', selected: !seed?.language }, '简体中文（默认）'),
    LANGS.filter((l) => l.code !== 'zh').map((l) => el('option', {
      value: l.code, selected: seed?.language === l.code,
    }, l.label)));

  /* Billing overrides. Every one of these is optional: left empty, the
     client simply inherits Settings, which is how every existing client
     keeps behaving exactly as before. */
  const s = store.settings;
  const currency = el('select.select', {},
    el('option', { value: '' }, `使用默认币种 (${s.currency})`),
    CURRENCIES.map((c) => el('option', {
      value: c.code, selected: c.code === (seed?.currency || ''),
    }, `${c.code} · ${c.name}`)));
  // Overrides are normalized on save (clientBilling), so pin each field when
  // it is left: the form must show the value that will actually be stored.
  // An empty field stays empty — that is "inherit", never 0.
  const terms = el('input.input', {
    type: 'number', min: '0', max: String(MAX_TERM_DAYS), step: '1', inputmode: 'numeric',
    placeholder: String(s.paymentTermsDays ?? 14),
    value: seed?.paymentTermsDays ?? '',
    onchange: (e) => {
      if (e.target.value === '') return;
      e.target.value = clamp(Math.round(Number(e.target.value) || 0), 0, MAX_TERM_DAYS);
    },
  });
  const taxRate = el('input.input', {
    type: 'number', min: '0', max: '100', step: 'any', inputmode: 'decimal',
    placeholder: String(s.taxRate || 0),
    value: seed?.taxRate ?? '',
    onchange: (e) => {
      if (e.target.value === '') return;
      e.target.value = clamp(Number(e.target.value) || 0, 0, 100);
    },
  });
  const notes = el('textarea.textarea', {
    rows: 2,
    placeholder: s.defaultNotes ? s.defaultNotes : '使用默认备注',
    value: seed?.notes || '',
  });
  const payInstructions = el('textarea.textarea', {
    rows: 2,
    placeholder: s.paymentInstructions ? s.paymentInstructions : '使用默认收款说明',
    value: seed?.paymentInstructions || '',
  });

  /* Late-fee override: '' inherits the global policy; an explicit "no late
     fee" is a real answer (a client you would never charge) and must
     survive, exactly like a zero tax rate. */
  const clf = seed?.lateFee && seed.lateFee.type ? seed.lateFee : null;
  // Re-pinned when the policy switches too: a fixed 150 is out of range as
  // a percentage, and the stored override would be 100 while the field
  // kept showing 150.
  const pinLateFee = () => {
    if (lateFeeValue.value === '') return;
    const max = lateFeeKind.value === 'percent' ? 100 : Infinity;
    lateFeeValue.value = clamp(Number(lateFeeValue.value) || 0, 0, max);
  };
  // field() puts the label's `for` on the first control in the row, which is
  // the select; this box needs a name of its own (Settings' card has one).
  const lateFeeValue = el('input.input', {
    type: 'number', min: '0', step: 'any', inputmode: 'decimal',
    value: clf && clf.type !== 'none' ? clf.value : '', placeholder: '2',
    'aria-label': '滞纳金数值',
    onchange: pinLateFee,
  });
  const lateFeeKind = el('select.select', {
    onchange: () => { syncLateFee(); pinLateFee(); },
  },
    el('option', { value: '', selected: !clf }, '使用默认设置'),
    el('option', { value: 'none', selected: clf?.type === 'none' }, '不收取滞纳金'),
    el('option', { value: 'percent', selected: clf?.type === 'percent' }, '按未付余额百分比 / 每月'),
    el('option', { value: 'fixed', selected: clf?.type === 'fixed' }, '固定金额 / 每月'));
  const lateFeeRow = el('div.duo', {}, selectWrap(lateFeeKind), lateFeeValue);
  function syncLateFee() {
    lateFeeValue.hidden = lateFeeKind.value === '' || lateFeeKind.value === 'none';
  }
  syncLateFee();

  /* Why this client's invoices carry no tax, when they carry none: a client
     marked as an EU business gets the reverse-charge sentence on every
     invoice without a thought. '' inherits the global wording. */
  const taxNote = taxNoteControl(seed?.taxNote, {
    inheritLabel: `使用默认设置${s.taxNote ? '' : '（无）'}`,
  });

  const saveBtn = el('button.btn.btn-primary.btn-block', {
    onclick: async () => {
      if (!name.value.trim()) {
        toast('请填写客户姓名或联系人', { icon: 'alert' });
        name.focus();
        return;
      }
      // A chosen policy with no amount would normalize to "inherit" on
      // save — the form would claim an override that was never stored.
      if ((lateFeeKind.value === 'percent' || lateFeeKind.value === 'fixed')
        && !(Number(lateFeeValue.value) > 0)) {
        toast('请输入滞纳金数值，或选择“不收取滞纳金”', { icon: 'alert' });
        lateFeeValue.focus();
        return;
      }
      const note = taxNote.read();
      if (note.error) {
        toast(note.error, { icon: 'alert' });
        note.focus.focus();
        return;
      }
      saveBtn.disabled = true;
      saving = true;
      const data = {
        name: name.value.trim(),
        company: company.value.trim(),
        email: email.value.trim(),
        phone: phone.value.trim(),
        address: address.value.trim(),
        taxId: taxId.value.trim(),
        language: language.value,
        currency: currency.value,
        paymentTermsDays: terms.value,
        taxRate: taxRate.value,
        notes: notes.value,
        paymentInstructions: payInstructions.value,
        lateFee: lateFeeKind.value === '' ? ''
          : { type: lateFeeKind.value, value: Number(lateFeeValue.value) || 0 },
        taxNote: note.value,
      };
      try {
        let saved;
        if (client) {
          await store.updateClient(client.id, data);
          saved = store.client(client.id);
        } else {
          saved = await store.addClient(data);
        }
        wasSaved = true;
        // Cleared here, not by close(): a route change may have swept the
        // dialog while the write was in the air, and close() returns at once
        // for a dialog already closed — leaving a draft of a client that
        // now exists, to prefill the next form with it.
        sweptDrafts.delete(forId);
        modal.close();
        toast(client ? '客户信息已更新' : `已添加客户 ${saved.name}`);
        onSaved?.(saved);
      } catch (err) {
        console.error(err);
        // Swept mid-save, the draft was kept without a word (the write was
        // still going to decide); now that it has failed, say where it is.
        toast(swept
          ? `保存失败 — 重新点击${client ? '“编辑客户”' : '“新建客户”'}可恢复未保存的草稿`
          : '保存失败，请检查网络连接', { icon: 'wifiOff' });
        saveBtn.disabled = false;
        refocus(saveBtn);
      } finally {
        saving = false;
      }
    },
  }, client ? '保存修改' : '添加客户');

  /* What the form holds right now, shaped like the client it would save.
     Raw values, not trimmed: this is a draft, and the save path normalizes. */
  const snapshot = () => ({
    name: name.value,
    company: company.value,
    email: email.value,
    phone: phone.value,
    address: address.value,
    taxId: taxId.value,
    language: language.value,
    currency: currency.value,
    paymentTermsDays: terms.value,
    taxRate: taxRate.value,
    notes: notes.value,
    paymentInstructions: payInstructions.value,
    lateFee: lateFeeKind.value === '' ? ''
      : { type: lateFeeKind.value, value: lateFeeValue.value },
    // The control's own state, representable as what taxNoteControl accepts
    // back; an empty custom box falls back to inherit, which is the only
    // state it cannot round-trip.
    taxNote: taxNote.select.value === 'custom' ? taxNote.custom.value.trim() : taxNote.select.value,
  });
  const openedWith = JSON.stringify(snapshot());
  let wasSaved = false;
  let saving = false;   // a write is in the air
  let swept = false;    // navigation closed the dialog over the user's head

  const modal = openModal({
    title: client ? '编辑客户' : '新建客户',
    // Navigation sweeps every open dialog — and finding the details to paste
    // into this one is exactly why someone walks off mid-form. Keep what was
    // typed for the next opening, and say so; a deliberate close stays what
    // it always was, the way to throw the draft away.
    onClose: (reason) => {
      if (wasSaved || reason !== 'sweep') {
        // Only the stash this form owns: closing an Edit dialog must not
        // discard a half-typed *new* client waiting elsewhere.
        sweptDrafts.delete(forId);
        return;
      }
      const data = snapshot();
      if (!kept && JSON.stringify(data) === openedWith) return;
      sweptDrafts.set(forId, data);
      swept = true;
      // A save in flight decides what to say: success clears the draft and
      // announces the client, failure names the draft — "Not saved yet" a
      // moment before "Acme added" would be a contradiction.
      if (saving) return;
      toast(client
        ? '尚未保存 — 重新打开此客户的编辑弹窗可继续填写'
        : '尚未保存 — 重新点击“新建客户”可继续填写',
      { icon: 'clients' });
    },
    content: el('div', {},
      field('姓名 / 联系人', name),
      field('公司名称', company, { hint: '（选填）' }),
      el('div.field-grid', {},
        field('电子邮箱', email, { hint: '（选填）' }),
        field('联系电话', phone, { hint: '（选填）' })),
      field('地址', address, { hint: '（选填）' }),
      field('纳税人识别号', taxId, { hint: '（统一社会信用代码/税号，将显示在单据上）' }),
      field('单据语言', selectWrap(language), { hint: '（用于该客户的发票与报价单）' }),
      el('h3.form-section', {}, '开票默认设置'),
      el('p.card-sub', {}, '为该客户新建单据时的默认参数，留空则沿用全局默认设置。'),
      field('币种', selectWrap(currency)),
      el('div.field-grid', {},
        field('付款账期', terms, { hint: '天' }),
        field('税率', taxRate, { hint: '%' })),
      field('默认备注', notes, { hint: '（选填）' }),
      field('收款说明', payInstructions, { hint: '（有待付余额时显示在单据上）' }),
      field('逾期滞纳金', lateFeeRow, { hint: '（将公示在发票上）' }),
      field('税务声明', taxNote.node, {
        hint: '（当单据不计税时显示）', group: true,
      }),
      saveBtn),
  });
}

export function clientsView() {
  const root = el('div.view');

  function render() {
    const restoreFocus = keepFocus(root);
    clear(root);
    // A client from a restored backup may carry no name at all; the sort
    // (and the card below) must not be the one place that assumes one.
    const clients = [...store.clients].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    const today = todayISO();

    // What each card shows, gathered in one pass over the documents: matching
    // every client against every document turns a few years of history into a
    // visibly slow grid, and a card only needs a count and its open balances.
    const summaries = new Map();
    for (const d of store.docs()) {
      let row = summaries.get(d.clientId);
      if (!row) summaries.set(d.clientId, row = { count: 0, open: {} });
      row.count++;
      if (!isOpenInvoice(d, today)) continue;
      const balance = docTotals(d).balance;
      row.open[d.currency] = Math.round(((row.open[d.currency] || 0) + balance) * 100) / 100;
    }

    root.append(el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '客户管理'),
        el('p.page-sub', {}, '管理您的往来客户与开票偏好')),
      el('div.page-actions', {},
        el('button.btn.btn-primary', {
          html: icon('plus', 16, 1.8),
          disabled: store.readOnly,
          title: store.readOnly ? '请重新连接网络后再添加客户' : null,
          onclick: () => openClientForm(),
        }, ' 新建客户'))));

    if (!clients.length) {
      root.append(emptyState('clients', '暂无客户',
        '添加客户后，即可在创建发票和报价单时快速选用。',
        // Same rule as the New client button above: nothing to add from a
        // device showing a saved copy.
        store.readOnly ? null
          : el('button.btn.btn-primary', { onclick: () => openClientForm() }, '添加第一位客户')));
      restoreFocus();
      return;
    }

    // Each card is one link to the client's page, where editing, deleting,
    // and starting a document now live: a card full of competing buttons
    // makes the grid harder to scan than the thing it is a doorway to.
    root.append(el('div.client-grid', {}, clients.map((c) => {
      const { count, open } = summaries.get(c.id) || { count: 0, open: {} };
      const hasOpen = Object.keys(open).length > 0;
      return el('a.card.client-card', { href: `#/client/${c.id}` },
        el('div.client-card-head', {},
          el('span.user-avatar', { 'aria-hidden': 'true' }, String(c.company || c.name || '客').charAt(0).toUpperCase()),
          el('div.grow', {},
            el('h2.client-name', {}, c.company || c.name || '未命名客户'),
            // The contact person, when the company holds the heading. A
            // client without a company needs no subtitle: their email and
            // phone already print in the meta rows below, and repeating the
            // email here showed it twice on the same card.
            c.company ? el('p.client-sub', {}, c.name) : null),
          el('span.client-chev', { html: icon('chevR', 17, 1.6) })),
        el('div.client-meta', {},
          // The text goes in a span of its own so it can be given an ellipsis;
          // see .client-meta-row in views.css.
          c.email && el('span.client-meta-row', { html: icon('mail', 14, 1.6) }, el('span', {}, c.email)),
          c.phone && el('span.client-meta-row', { html: icon('phone', 14, 1.6) }, el('span', {}, c.phone))),
        el('div.client-stats', {},
          el('span.client-stat', {},
            `${count} 份单据`),
          hasOpen && el('span.client-stat.owed', {}, moneyLines(open), ' 待收')));
    })));
    restoreFocus();
  }

  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  render();
  return root;
}
