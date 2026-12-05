/** Deposit, transfer, credit card payment, and journal entry. */
import { el, clear } from '../ui/dom.js';
import { field, textInput, textArea, selectInput, moneyInput, dateInput } from '../ui/fields.js';
import { toast } from '../ui/toast.js';
import { openFrame } from './frame.js';
import { contactPicker, accountPicker, lineGrid, filledLines, attachmentsBlock, headline, recentMenu } from './common.js';
import { store } from '../lib/store.js';
import { newId } from '../lib/ids.js';
import { TXN_TYPES, PAYMENT_METHODS } from '../lib/txn.js';
import { formatMoney } from '../lib/money.js';
import { today, formatDate } from '../lib/dates.js';
import { txnMoreActions } from './actions.js';
import { openRecurringFromTxn } from './recurring.js';

const ANY_ACCOUNT = null;

// ---------------------------------------------------------------- deposit

export function openDepositForm({ id = null, draft = null, onSaved = null } = {}) {
  const existing = id ? store.txn(id) : null;
  const doc = existing ? structuredClone(existing) : {
    id: newId(), type: 'deposit', date: today(), accountId: store.accountsOfType('bank')[0]?.id || null, lines: [], memo: '', attachments: [], ...(draft || {}),
  };
  if (!doc.id) doc.id = newId();
  const paymentLines = (doc.lines || []).filter((l) => l.paymentId);
  const otherLines = (doc.lines || []).filter((l) => !l.paymentId).map((l) => ({ ...l }));
  // Only payments still waiting for this deposit can be in it, at what they
  // are now: a duplicated deposit must not deposit its payments again, and a
  // payment voided or changed since is dropped or updated.
  const waiting = new Map(store.undepositedItems(existing?.id).map((t) => [t.id, t]));
  const selected = new Map();
  let stale = false;
  for (const l of paymentLines) {
    const t = waiting.get(l.paymentId);
    if (!t) { stale = true; continue; }
    const amount = store.total(t);
    if (amount !== l.amount) stale = true;
    selected.set(l.paymentId, { ...l, amount });
  }
  let dirty = !!draft || stale;
  const touch = () => { dirty = true; };
  const head = headline('存入总额');

  const acct = accountPicker({ value: doc.accountId, types: ['bank', 'otherCurrentAsset'], ariaLabel: '存入账户', onChange: (v) => { doc.accountId = v; touch(); } });
  const date = dateInput({ value: doc.date, ariaLabel: '日期', required: true, onChange: (v) => { doc.date = v; touch(); } });

  // Undeposited payments
  const pendingBox = el('div');
  function paintPending() {
    clear(pendingBox);
    const items = store.undepositedItems(existing?.id);
    if (!items.length) {
      pendingBox.append(el('p.field-hint', {}, '“未存入款项”科目中暂无待存入的收款记录。'));
      return;
    }
    const table = el('table.grid.apply-table', { 'aria-label': '待存入的收款记录' });
    table.append(el('thead', {}, el('tr', {},
      el('th.check-cell', { scope: 'col' }, el('span.sr-only', {}, '包含')),
      el('th', { scope: 'col' }, '付款方'), el('th', { scope: 'col' }, '日期'), el('th', { scope: 'col' }, '类型'), el('th', { scope: 'col' }, '收款方式'), el('th.num', { scope: 'col' }, '金额'))));
    const tb = el('tbody');
    for (const t of items) {
      const amt = store.total(t);
      const cb = el('input', { type: 'checkbox', checked: selected.has(t.id), 'aria-label': `包含来自 ${store.contactName(t.contactId)} 于 ${formatDate(t.date)} 的收款` });
      cb.addEventListener('change', () => {
        if (cb.checked) selected.set(t.id, { paymentId: t.id, contactId: t.contactId, amount: amt, desc: `${TXN_TYPES[t.type].label}${t.ref ? ` ${t.ref}` : ''}` });
        else selected.delete(t.id);
        touch();
        refresh();
      });
      tb.append(el('tr', {}, el('td.check-cell', {}, cb), el('td', {}, store.contactName(t.contactId)), el('td', {}, formatDate(t.date)), el('td', {}, TXN_TYPES[t.type].label), el('td', {}, t.paymentMethod || ''), el('td.num', {}, formatMoney(amt))));
    }
    table.append(tb);
    pendingBox.append(el('div.table-wrap', {}, el('div.table-scroll', {}, table)));
  }
  paintPending();

  const makeLine = () => ({ contactId: null, accountId: null, desc: '', method: '', ref: '', amount: 0 });
  const grid = lineGrid({
    ariaLabel: '添加其他存入资金',
    lines: otherLines,
    makeLine,
    onChange: () => { touch(); refresh(); },
    columns: [
      { key: 'from', label: '付款方', width: '20%', cell: (line, row) => contactPicker({ kind: 'any', value: line.contactId, ariaLabel: `第 ${row.index + 1} 行付款方`, onChange: (v) => { line.contactId = v; row.changed(); } }).root },
      { key: 'acct', label: '科目', width: '24%', cell: (line, row) => accountPicker({ value: line.accountId, types: ANY_ACCOUNT, ariaLabel: `第 ${row.index + 1} 行科目`, onChange: (v) => { line.accountId = v; row.changed(); } }).root },
      { key: 'desc', label: '摘要说明', cell: (line, row) => { const i = textInput({ value: line.desc || '', ariaLabel: `第 ${row.index + 1} 行摘要说明` }); i.addEventListener('input', () => { line.desc = i.value; row.changed(); }); return i; } },
      { key: 'method', label: '收款方式', width: '14%', cell: (line, row) => selectInput({ options: [['', ''], ...PAYMENT_METHODS.map((m) => [m, m])], value: line.method || '', ariaLabel: `第 ${row.index + 1} 行收款方式`, onChange: (v) => { line.method = v; row.changed(); } }) },
      { key: 'amount', label: '金额', width: '130px', align: 'right', cell: (line, row) => moneyInput({ value: line.amount || null, allowNegative: true, ariaLabel: `第 ${row.index + 1} 行金额`, onChange: (v) => { line.amount = v || 0; row.changed(); } }).root },
    ],
  });

  const cashBackAcct = accountPicker({ value: doc.cashBackAccountId || null, types: ['bank', 'otherCurrentAsset', 'expense', 'equity'], ariaLabel: '现金返还转入科目', onChange: (v) => { doc.cashBackAccountId = v; touch(); } });
  const cashBack = moneyInput({ value: doc.cashBack || null, ariaLabel: '现金返还金额', onChange: (v) => { doc.cashBack = v || 0; touch(); refresh(); } });
  const totals = el('dl.doc-totals');
  function refresh() {
    const sumSel = [...selected.values()].reduce((a, l) => a + l.amount, 0);
    const sumOther = otherLines.reduce((a, l) => a + (l.amount || 0), 0);
    const total = sumSel + sumOther - (doc.cashBack || 0);
    clear(totals);
    totals.append(el('div.tot-row', {}, el('dt', {}, '其他资金小计'), el('dd.money', {}, formatMoney(sumOther))));
    totals.append(el('div.tot-row', {}, el('dt', {}, '已选收款小计'), el('dd.money', {}, formatMoney(sumSel))));
    if (doc.cashBack) totals.append(el('div.tot-row', {}, el('dt', {}, '现金返还/扣减'), el('dd.money', {}, `-${formatMoney(doc.cashBack)}`)));
    totals.append(el('div.tot-row.tot-total', {}, el('dt', {}, '存入合计'), el('dd.money', {}, formatMoney(total))));
    head.set(total);
  }
  refresh();
  const memo = textArea({ value: doc.memo || '', rows: 2, ariaLabel: '备注' });
  memo.addEventListener('input', () => { doc.memo = memo.value; touch(); });
  const depositFiles = attachmentsBlock(doc, touch);

  const body = el('div.doc-sheet', {},
    el('div.doc-band', {},
      el('div.doc-party', {}, field('存入账户', acct, { required: true })),
      el('div.doc-side', {}, head.node, el('div.doc-meta', {}, field('日期', date, { required: true })))),
    doc.voided ? el('div.banner.banner-info', {}, el('strong', {}, '此存款单已作废。')) : null,
    el('section.doc-lines', { 'aria-label': '待存入的收款' }, el('h2.doc-section-title', {}, '待存入的收款记录'), pendingBox),
    el('section.doc-lines', { 'aria-label': '其他存入资金' }, el('h2.doc-section-title', {}, '其他存入资金明细'), grid.root),
    el('div.doc-bottom', {},
      el('div.doc-notes', {}, field('备注', memo), el('div.form-grid', {}, field('现金返还转入科目', cashBackAcct), field('现金返还金额', cashBack)), depositFiles),
      totals));

  const frame = openFrame({
    title: '存入款项',
    body,
    // A void transaction is kept for the record; it cannot be edited.
    readOnly: !!existing?.voided,
    isDirty: () => dirty,
    onAddLine: () => grid.addLine(),
    history: recentMenu('deposit', async (tid) => { if (await frame.requestClose()) openDepositForm({ id: tid }); }),
    onRecurring: () => openRecurringFromTxn({ ...doc, lines: filledLines(otherLines) }),
    more: txnMoreActions(existing, { reopen: (t) => openDepositForm({ id: t.id }), close: () => frame.requestClose() }),
    onSave: (mode) => {
      const record = { ...doc, lines: [...selected.values(), ...filledLines(otherLines)] };
      const saved = store.saveTxn(record);
      dirty = false;
      depositFiles.commit();
      toast('存入款项已保存');
      onSaved?.(saved);
      if (mode === 'new') { frame.close(); openDepositForm(); }
      else if (mode === 'stay') { frame.close(); openDepositForm({ id: saved.id }); }
      return true;
    },
  });
  return frame;
}

// --------------------------------------------------------------- transfer

export function openTransferForm({ type = 'transfer', id = null, draft = null, onSaved = null } = {}) {
  const cc = type === 'ccPayment';
  const existing = id ? store.txn(id) : null;
  const doc = existing ? structuredClone(existing) : cc
    ? { id: newId(), type, date: today(), ccAccountId: store.accountsOfType('creditCard')[0]?.id || null, bankAccountId: store.accountsOfType('bank')[0]?.id || null, amount: 0, memo: '', ...(draft || {}) }
    : { id: newId(), type, date: today(), fromId: store.accountsOfType('bank')[0]?.id || null, toId: store.accountsOfType('bank')[1]?.id || null, amount: 0, memo: '', ...(draft || {}) };
  if (!doc.id) doc.id = newId();
  let dirty = !!draft;
  const touch = () => { dirty = true; };
  const head = headline(cc ? '还款金额' : '转账金额');
  head.set(doc.amount || 0);
  const balHint = (getId) => {
    const h = el('div.field-hint');
    const paint = () => { const v = getId(); h.textContent = v ? `账户余额 ${formatMoney(store.accountBalance(v))}` : ''; };
    paint();
    return { h, paint };
  };
  const fromBal = balHint(() => (cc ? doc.bankAccountId : doc.fromId));
  const toBal = balHint(() => (cc ? doc.ccAccountId : doc.toId));
  const from = accountPicker({ value: cc ? doc.bankAccountId : doc.fromId, types: cc ? ['bank'] : ['bank', 'creditCard', 'otherCurrentAsset', 'otherCurrentLiability', 'longTermLiability', 'equity', 'fixedAsset', 'otherAsset'], ariaLabel: cc ? '银行账户' : '转出账户', onChange: (v) => { if (cc) doc.bankAccountId = v; else doc.fromId = v; fromBal.paint(); touch(); } });
  const to = accountPicker({ value: cc ? doc.ccAccountId : doc.toId, types: cc ? ['creditCard'] : ['bank', 'creditCard', 'otherCurrentAsset', 'otherCurrentLiability', 'longTermLiability', 'equity', 'fixedAsset', 'otherAsset'], ariaLabel: cc ? '信用卡' : '转入账户', onChange: (v) => { if (cc) doc.ccAccountId = v; else doc.toId = v; toBal.paint(); touch(); } });
  const payee = cc ? contactPicker({ kind: 'vendor', value: doc.contactId, ariaLabel: '收款方', placeholder: '发卡行或收款方（可选）', onChange: (v) => { doc.contactId = v; touch(); } }) : null;
  const amount = moneyInput({ value: doc.amount || null, ariaLabel: cc ? '还款金额' : '转账金额', onChange: (v) => { doc.amount = v || 0; head.set(doc.amount); touch(); } });
  const date = dateInput({ value: doc.date, ariaLabel: '日期', required: true, onChange: (v) => { doc.date = v; touch(); } });
  const memo = textArea({ value: doc.memo || '', rows: 2, ariaLabel: '备注' });
  memo.addEventListener('input', () => { doc.memo = memo.value; touch(); });

  const body = el('div.doc-sheet.doc-narrow', {},
    el('div.doc-band', {},
      el('div.doc-party', {},
        cc ? field('还款信用卡', to, { required: true }) : el('div', {}, field('转出账户', from, { required: true }), fromBal.h),
        cc ? toBal.h : null,
        cc ? field('收款方', payee) : el('div', {}, field('转入账户', to, { required: true }), toBal.h),
        cc ? el('div', {}, field('付款银行账户', from, { required: true }), fromBal.h) : null),
      el('div.doc-side', {}, head.node, el('div.doc-meta', {}, field('金额', amount, { required: true }), field('日期', date, { required: true })))),
    doc.voided ? el('div.banner.banner-info', {}, el('strong', {}, `此${TXN_TYPES[type].label}已作废。`)) : null,
    el('div.doc-bottom', {}, el('div.doc-notes', {}, field('备注', memo)), el('div')));

  const meta = TXN_TYPES[type];
  const frame = openFrame({
    title: meta.label,
    body,
    // A void transaction is kept for the record; it cannot be edited.
    readOnly: !!existing?.voided,
    isDirty: () => dirty,
    history: recentMenu(type, async (tid) => { if (await frame.requestClose()) openTransferForm({ type, id: tid }); }),
    onRecurring: () => openRecurringFromTxn({ ...doc }),
    more: txnMoreActions(existing, { reopen: (t) => openTransferForm({ type: t.type, id: t.id }), close: () => frame.requestClose() }),
    onSave: (mode) => {
      const saved = store.saveTxn({ ...doc });
      dirty = false;
      toast(`${meta.label}已保存`);
      onSaved?.(saved);
      if (mode === 'new') { frame.close(); openTransferForm({ type }); }
      else if (mode === 'stay') { frame.close(); openTransferForm({ type, id: saved.id }); }
      return true;
    },
  });
  return frame;
}

// ---------------------------------------------------------------- journal

export function openJournalForm({ id = null, draft = null, onSaved = null } = {}) {
  const existing = id ? store.txn(id) : null;
  const doc = existing ? structuredClone(existing) : { id: newId(), type: 'journal', date: today(), num: store.nextNumber('journal'), lines: [], memo: '', attachments: [], ...(draft || {}) };
  if (!doc.id) doc.id = newId();
  const lines = (doc.lines || []).map((l) => ({ ...l }));
  let dirty = !!draft;
  const touch = () => { dirty = true; };
  const date = dateInput({ value: doc.date, ariaLabel: '凭证日期', required: true, onChange: (v) => { doc.date = v; touch(); } });
  const num = textInput({ value: doc.num || '', ariaLabel: '凭证号' });
  num.addEventListener('input', () => { doc.num = num.value.trim(); touch(); });
  const totals = el('dl.doc-totals');

  const amountCell = (key) => (line, row) => {
    const m = moneyInput({ value: line[key] || null, ariaLabel: `第 ${row.index + 1} 行${key === 'debit' ? '借方' : '贷方'}`, onChange: (v) => {
      line[key] = v || 0;
      // A line is a debit or a credit, not both.
      if (v) {
        const other = key === 'debit' ? 'credit' : 'debit';
        if (line[other]) {
          line[other] = 0;
          m.root.closest('tr')?.querySelector(`[data-k="${other}"]`)?.dispatchEvent(new CustomEvent('external', { detail: null }));
        }
      }
      row.changed();
    } });
    m.input.dataset.k = key;
    m.input.addEventListener('external', (e) => { m.value = e.detail; });
    return m.root;
  };

  const grid = lineGrid({
    ariaLabel: '记账凭证分录',
    lines,
    makeLine: () => ({ accountId: null, debit: 0, credit: 0, desc: '', contactId: null }),
    isBlank: (l) => !l.accountId && !l.debit && !l.credit && !l.desc && !l.contactId,
    onChange: () => { touch(); refresh(); },
    columns: [
      { key: 'acct', label: '会计科目', width: '28%', cell: (line, row) => { const picker = accountPicker({ value: line.accountId, ariaLabel: `第 ${row.index + 1} 行会计科目`, onChange: (v) => {
        line.accountId = v;
        // Picking an account on an empty line fills the amount that balances
        // the entry, as accountants expect.
        const others = lines.filter((l) => l !== line);
        const gap = others.reduce((a, l) => a + (l.debit || 0) - (l.credit || 0), 0);
        if (v && !line.debit && !line.credit && gap) {
          if (gap > 0) line.credit = gap; else line.debit = -gap;
          const tr = picker.root.closest('tr');
          tr?.querySelector('[data-k="debit"]')?.dispatchEvent(new CustomEvent('external', { detail: line.debit || null }));
          tr?.querySelector('[data-k="credit"]')?.dispatchEvent(new CustomEvent('external', { detail: line.credit || null }));
        }
        row.changed();
      } }); return picker.root; } },
      { key: 'debit', label: '借方', width: '130px', align: 'right', cell: amountCell('debit') },
      { key: 'credit', label: '贷方', width: '130px', align: 'right', cell: amountCell('credit') },
      { key: 'desc', label: '摘要说明', cell: (line, row) => { const i = textInput({ value: line.desc || '', ariaLabel: `第 ${row.index + 1} 行摘要说明` }); i.addEventListener('input', () => { line.desc = i.value; row.changed(); }); return i; } },
      { key: 'name', label: '往来单位', width: '20%', cell: (line, row) => contactPicker({ kind: 'any', value: line.contactId, ariaLabel: `第 ${row.index + 1} 行往来单位`, onChange: (v) => { line.contactId = v; row.changed(); } }).root },
    ],
  });

  function refresh() {
    const d = lines.reduce((a, l) => a + (l.debit || 0), 0);
    const c = lines.reduce((a, l) => a + (l.credit || 0), 0);
    clear(totals);
    totals.append(el('div.tot-row', {}, el('dt', {}, '借方合计'), el('dd.money', {}, formatMoney(d))));
    totals.append(el('div.tot-row', {}, el('dt', {}, '贷方合计'), el('dd.money', {}, formatMoney(c))));
    if (d !== c) totals.append(el('div.tot-row.tot-warn', { role: 'status' }, el('dt', {}, '借贷差额（未平）'), el('dd.money', {}, formatMoney(Math.abs(d - c)))));
  }
  refresh();
  const memo = textArea({ value: doc.memo || '', rows: 2, ariaLabel: '备注' });
  memo.addEventListener('input', () => { doc.memo = memo.value; touch(); });

  const journalFiles = attachmentsBlock(doc, touch);
  const body = el('div.doc-sheet', {},
    el('div.doc-band.doc-band-plain', {}, el('div.doc-meta.doc-meta-inline', {}, field('凭证日期', date, { required: true }), field('凭证号', num))),
    doc.voided ? el('div.banner.banner-info', {}, el('strong', {}, '此记账凭证已作废。')) : null,
    el('section.doc-lines', { 'aria-label': '记账凭证分录' }, grid.root),
    el('div.doc-bottom', {}, el('div.doc-notes', {}, field('备注', memo), journalFiles), totals));

  const frame = openFrame({
    title: existing ? `记账凭证 #${doc.num || ''}` : '记账凭证',
    body,
    // A void transaction is kept for the record; it cannot be edited.
    readOnly: !!existing?.voided,
    isDirty: () => dirty,
    onAddLine: () => grid.addLine(),
    history: recentMenu('journal', async (tid) => { if (await frame.requestClose()) openJournalForm({ id: tid }); }),
    onRecurring: () => openRecurringFromTxn({ ...doc, lines: filledLines(lines).map(stripSuggest) }),
    more: txnMoreActions(existing, { reopen: (t) => openJournalForm({ id: t.id }), close: () => frame.requestClose() }),
    onSave: (mode) => {
      const record = { ...doc, lines: filledLines(lines, (l) => !l.accountId && !l.debit && !l.credit).map(stripSuggest) };
      const saved = store.saveTxn(record);
      dirty = false;
      journalFiles.commit();
      toast('记账凭证已保存');
      onSaved?.(saved);
      if (mode === 'new') { frame.close(); openJournalForm(); }
      else if (mode === 'stay') { frame.close(); openJournalForm({ id: saved.id }); }
      return true;
    },
  });
  return frame;
}

function stripSuggest(l) {
  const c = { ...l };
  delete c._suggest;
  return c;
}
