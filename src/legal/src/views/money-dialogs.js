/**
 * Money movements: payments on bills, trust deposits and withdrawals, and
 * bank accounts. Every movement writes transactions so account balances and
 * the trust ledger are always derived from the same records.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, meId } from '../app.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { field, textInput, textarea, select, moneyInput, checkbox, segmented } from '../ui/components.js';
import { matterPicker, contactPicker } from './common.js';
import { billBalance, billTotals, checkTrustWithdrawal, matterAccountBalance } from '../core/finance.js';
import { formatMoney } from '../core/money.js';
import { today } from '../core/dates.js';
import { PAYMENT_METHODS } from '../core/settings.js';
import { contactName } from '../core/format.js';
import { where } from '../core/derive.js';

const store = () => app.store;

function accountOptions(type) {
  return app.store
    .all('accounts')
    .filter((a) => a.type === type)
    .map((a) => ({ value: a.id, label: a.name }));
}

function needAccount(type) {
  if (lookup.defaultAccount(type)) return true;
  toast(`请先添加${type === 'trust' ? '托管' : '运营'}账户（前往“账户”→“新建账户”）。`, { type: 'error', duration: 7000 });
  return false;
}

/**
 * Undo for deleted transactions. Putting back a trust withdrawal must not
 * overdraw the matter if its funds were used in the meantime.
 */
function restoreTransactions(txs, restoreFirst = () => {}) {
  const trustIds = new Set(accountOptions('trust').map((o) => o.value));
  const all = store().all('transactions');
  for (const t of txs) {
    if (t.type !== 'withdrawal' || !trustIds.has(t.accountId) || !t.matterId) continue;
    const check = checkTrustWithdrawal({ matterId: t.matterId, accountId: t.accountId, amountCents: t.amountCents, transactions: all, date: t.date });
    if (!check.ok) {
      toast(`无法撤销：该案件当前托管余额仅为 ${formatMoney(check.available)}。`, { type: 'error', duration: 7000 });
      return;
    }
  }
  restoreFirst();
  for (const t of txs) store().restore('transactions', t);
}

// ---- Payments ----------------------------------------------------------------------

/**
 * Record a payment on a bill. Paying from trust moves the money out of the
 * matter's trust funds (checked against the available balance) and into the
 * operating account.
 */
export function openPaymentDialog({ billId = null, matterId = null, method: initialMethod = 'check' } = {}) {
  // Each bill's own payments, so listing open bills is not bills times payments.
  const balanceOf = (b) => billBalance(b, where(store(), 'payments', 'billId', b.id));
  const open = store()
    .all('bills')
    .filter((b) => (!matterId || b.matterId === matterId) && balanceOf(b) > 0);
  if (!open.length) {
    toast(matterId ? '该案件目前没有未结清账单。' : '目前没有未结清账单。', { type: 'info' });
    return Promise.resolve(null);
  }
  // Only bills with a balance are offered; a settled billId falls back to the first.
  let bill = open.find((b) => b.id === billId) || open[0];
  const billSel = select({
    name: 'billId',
    value: bill.id,
    options: open.map((b) => ({ value: b.id, label: `账单 #${b.number} · ${lookup.contactName(b.clientId)} · 待付 ${formatMoney(balanceOf(b))}` })),
  });
  const amount = moneyInput({ name: 'amount', cents: balanceOf(bill) });
  const method = select({ name: 'method', value: initialMethod, options: PAYMENT_METHODS.map((m) => ({ value: m.id, label: m.label })) });
  const trustAcct = select({ name: 'trustAccountId', value: lookup.defaultAccount('trust')?.id || '', options: accountOptions('trust') });
  const opAcct = select({ name: 'accountId', value: lookup.defaultAccount('operating')?.id || '', options: [{ value: '', label: '不计入账户流水' }, ...accountOptions('operating')] });
  const info = h('div.notice.info', { hidden: true });
  const trustField = field('扣款托管账户', trustAcct);
  const depositField = field('存入目标账户', opAcct);
  function sync() {
    bill = store().get('bills', billSel.value);
    const fromTrust = method.value === 'trust';
    trustField.hidden = !fromTrust;
    info.hidden = !fromTrust;
    if (fromTrust) {
      const avail = matterAccountBalance(bill.matterId, trustAcct.value, store().all('transactions'));
      info.replaceChildren(icon('vault', 16), h('span', '该案件可用托管资金：', h('strong', formatMoney(avail))));
    }
  }
  billSel.addEventListener('change', () => {
    sync();
    amount.cents = billBalance(bill, store().all('payments'));
  });
  method.addEventListener('change', sync);
  trustAcct.addEventListener('change', sync);
  sync();
  return formDialog({
    title: '登记收款',
    body: h(
      'div.stack',
      field('账单', billSel, { required: true }),
      h('div.grid-2', field('收款金额', amount, { required: true }), field('收款日期', textInput({ name: 'date', type: 'date', value: today() }), { required: true })),
      h('div.grid-2', field('收款方式', method), field('凭证号/流水号', textInput({ name: 'reference', placeholder: '支票号或转账回单号' }))),
      trustField,
      info,
      depositField,
      field('备注', textInput({ name: 'note' })),
    ),
    submitLabel: '确认登记',
    onSubmit: (fd) => {
      // The bill may have been paid, voided, or deleted since the dialog opened.
      bill = store().get('bills', billSel.value);
      if (!bill) {
        toast('该账单已被删除。', { type: 'error' });
        return false;
      }
      const cents = amount.cents;
      const balance = billBalance(bill, store().all('payments'));
      if (cents <= 0 || cents > balance) {
        amount.setAttribute('aria-invalid', 'true');
        toast(cents > balance ? `收款金额超过该账单待付余额（${formatMoney(balance)}）。` : '请输入大于零的金额。', { type: 'error' });
        return false;
      }
      const fromTrust = fd.get('method') === 'trust';
      if (fromTrust) {
        if (!needAccount('trust')) return false;
        const check = checkTrustWithdrawal({ matterId: bill.matterId, accountId: fd.get('trustAccountId'), amountCents: cents, transactions: store().all('transactions'), date: fd.get('date') });
        if (!check.ok) {
          toast(`${check.reason} 可用余额：${formatMoney(check.available)}。`, { type: 'error', duration: 7000 });
          return false;
        }
      }
      const date = fd.get('date');
      const pay = store().put('payments', {
        date,
        billId: bill.id,
        matterId: bill.matterId,
        contactId: bill.clientId,
        amountCents: cents,
        method: fd.get('method'),
        reference: String(fd.get('reference') || '').trim(),
        note: String(fd.get('note') || '').trim(),
        accountId: fromTrust ? fd.get('trustAccountId') : fd.get('accountId') || null,
        recordedBy: meId(),
      });
      const txs = [];
      const desc = `账单 #${bill.number} 收款`;
      if (fromTrust)
        txs.push({
          accountId: fd.get('trustAccountId'),
          type: 'withdrawal',
          date,
          amountCents: cents,
          matterId: bill.matterId,
          contactId: bill.clientId,
          description: desc,
          paymentId: pay.id,
          billId: bill.id,
          reference: pay.reference,
        });
      if (fd.get('accountId'))
        txs.push({
          accountId: fd.get('accountId'),
          type: 'deposit',
          date,
          amountCents: cents,
          matterId: bill.matterId,
          contactId: bill.clientId,
          description: desc,
          paymentId: pay.id,
          billId: bill.id,
          reference: pay.reference,
        });
      if (txs.length) store().bulkPut('transactions', txs);
      const left = balance - cents;
      toast(left > 0 ? `已登记收款，剩余待付 ${formatMoney(left)}。` : `账单 #${bill.number} 已全额结清。`);
      return pay;
    },
  });
}

/** Delete a payment and the account transactions it created. */
export async function deletePayment(pay) {
  const ok = await confirmDialog({
    title: '删除收款记录？',
    message: `将删除这笔 ${formatMoney(pay.amountCents)} 的收款记录及其关联账户流水，对应账单将恢复该金额的未付余额。`,
    confirmLabel: '删除收款',
    danger: true,
  });
  if (!ok) return false;
  const linked = store()
    .all('transactions')
    .filter((t) => t.paymentId === pay.id);
  store().remove('payments', pay.id);
  store().bulkRemove(
    'transactions',
    linked.map((t) => t.id),
  );
  toast('已删除收款记录', {
    action: {
      label: '撤销',
      run: () => {
        // Another payment (or a void) may have settled the bill meanwhile.
        const bill = pay.billId ? store().get('bills', pay.billId) : null;
        if (pay.billId && (!bill || billBalance(bill, store().all('payments')) < Number(pay.amountCents))) {
          toast('无法撤销：该账单的待付余额已不足此金额。', { type: 'error', duration: 7000 });
          return;
        }
        restoreTransactions(linked, () => store().restore('payments', pay));
      },
    },
  });
  return true;
}

// ---- Trust ------------------------------------------------------------------------------

/**
 * Trust money in and out. type: 'deposit' | 'withdrawal' | 'transfer'
 * (transfer moves earned funds from trust to the operating account).
 */
export function openTrustDialog({ type = 'deposit', matterId = '', accountId = '' } = {}) {
  if (!needAccount('trust')) return Promise.resolve(null);
  let kind = type;
  const acct = select({ name: 'accountId', value: accountId || lookup.defaultAccount('trust')?.id, options: accountOptions('trust') });
  const opAcct = select({ name: 'opAccountId', value: lookup.defaultAccount('operating')?.id || '', options: [{ value: '', label: '不计入运营账户' }, ...accountOptions('operating')] });
  const matter = matterPicker({ value: matterId, required: true, onChange: () => syncAvail() });
  const avail = h('div.notice.info');
  const amount = moneyInput({ name: 'amount' });
  const payee = textInput({ name: 'payee', placeholder: '收款人或单位名称' });
  const contact = contactPicker({ name: 'contactId', value: lookup.matter(matterId)?.clientId || '', label: '付款方' });
  const method = select({ name: 'method', value: 'bank', options: PAYMENT_METHODS.filter((m) => m.id !== 'trust').map((m) => ({ value: m.id, label: m.label })) });
  const contactField = field('付款方', contact);
  const methodField = field('收款方式', method);
  const payeeField = field('收款方', payee);
  const opField = field('转入运营账户', opAcct);
  function syncAvail() {
    const m = lookup.matter(matter.value);
    if (m && !contact.value && m.clientId) contact.value = m.clientId;
    const bal = m ? matterAccountBalance(m.id, acct.value, store().all('transactions')) : 0;
    avail.replaceChildren(icon('vault', 16), h('span', m ? ['该案件当前托管资金余额：', h('strong', formatMoney(bal))] : '请选择案件以查看其托管余额。'));
  }
  function sync() {
    contactField.hidden = kind !== 'deposit';
    methodField.hidden = kind !== 'deposit';
    payeeField.hidden = kind !== 'withdrawal';
    opField.hidden = kind !== 'transfer';
    syncAvail();
  }
  acct.addEventListener('change', syncAvail);
  sync();
  const titles = { deposit: '托管存入', withdrawal: '托管提取', transfer: '托管转运营' };
  return formDialog({
    title: '托管资金交易',
    body: h(
      'div.stack',
      segmented({
        label: '交易类型',
        value: kind,
        items: [
          { value: 'deposit', label: '存入' },
          { value: 'withdrawal', label: '提取' },
          { value: 'transfer', label: '转运营' },
        ],
        onChange: (v) => {
          kind = v;
          sync();
        },
      }),
      h('div.grid-2', field('托管账户', acct, { required: true }), field('日期', textInput({ name: 'date', type: 'date', value: today() }), { required: true })),
      field('案件', matter, { required: true }),
      avail,
      h('div.grid-2', field('金额', amount, { required: true }), field('凭证号/流水号', textInput({ name: 'reference', placeholder: '支票号或电汇单号' }))),
      contactField,
      methodField,
      payeeField,
      opField,
      field('摘要说明', textarea({ name: 'description', rows: 2 })),
    ),
    submitLabel: '登记交易',
    onSubmit: (fd) => {
      const m = lookup.matter(matter.value);
      if (!m) {
        matter.input.setAttribute('aria-invalid', 'true');
        matter.input.focus();
        return false;
      }
      const cents = amount.cents;
      if (cents <= 0) {
        amount.setAttribute('aria-invalid', 'true');
        amount.focus();
        return false;
      }
      const accountId = fd.get('accountId');
      if (kind !== 'deposit') {
        const check = checkTrustWithdrawal({ matterId: m.id, accountId, amountCents: cents, transactions: store().all('transactions'), date: fd.get('date') });
        if (!check.ok) {
          toast(`${check.reason} 可用余额：${formatMoney(check.available)}。`, { type: 'error', duration: 7000 });
          return false;
        }
      }
      const date = fd.get('date');
      const reference = String(fd.get('reference') || '').trim();
      const base = { date, matterId: m.id, reference, recordedBy: meId() };
      const description = String(fd.get('description') || '').trim();
      if (kind === 'deposit') {
        store().put('transactions', {
          ...base,
          accountId,
          type: 'deposit',
          amountCents: cents,
          contactId: contact.value || m.clientId || null,
          method: fd.get('method'),
          description: description || '托管资金存入',
        });
      } else if (kind === 'withdrawal') {
        store().put('transactions', {
          ...base,
          accountId,
          type: 'withdrawal',
          amountCents: cents,
          contactId: m.clientId || null,
          payee: String(fd.get('payee') || '').trim(),
          description: description || '托管资金提取',
        });
      } else {
        const link = `tr-${Date.now().toString(36)}`;
        const txs = [{ ...base, accountId, type: 'withdrawal', amountCents: cents, contactId: m.clientId || null, description: description || '转至运营账户', transferId: link }];
        if (fd.get('opAccountId'))
          txs.push({
            ...base,
            accountId: fd.get('opAccountId'),
            type: 'deposit',
            amountCents: cents,
            contactId: m.clientId || null,
            description: description || '由托管账户转入',
            transferId: link,
          });
        store().bulkPut('transactions', txs);
      }
      toast(`已为 ${m.displayNumber || '该案件'} 登记${titles[kind]} ${formatMoney(cents)}`);
      return true;
    },
  });
}

/**
 * Delete a transaction. Trust deposits that later withdrawals depend on
 * cannot be removed if that would overdraw the matter.
 */
export async function deleteTransaction(tx) {
  if (tx.paymentId) {
    toast('该流水关联账单收款记录，请前往对应账单删除该笔收款。', { type: 'info', duration: 6000 });
    return false;
  }
  const account = store().get('accounts', tx.accountId);
  const group = tx.transferId
    ? store()
        .all('transactions')
        .filter((t) => t.transferId === tx.transferId)
    : [tx];
  const overdraws = () => {
    if (account?.type !== 'trust' || tx.type !== 'deposit' || !tx.matterId) return false;
    // Without this deposit, the matter's ledger must stay at or above zero from its date on.
    const { available: remaining } = checkTrustWithdrawal({ matterId: tx.matterId, accountId: tx.accountId, amountCents: 1, transactions: store().all('transactions'), ignoreTxIds: [tx.id], date: tx.date });
    if (remaining < 0) toast('删除此笔存入将导致该案件托管余额为负，操作已阻止。', { type: 'error', duration: 7000 });
    return remaining < 0;
  };
  if (overdraws()) return false;
  const ok = await confirmDialog({
    title: '删除交易流水？',
    message: `将从明细账中移除这笔 ${formatMoney(tx.amountCents)} 的${tx.type === 'deposit' ? '存入' : '支出'}记录${group.length > 1 ? '及其关联转账记录' : ''}。`,
    confirmLabel: '删除',
    danger: true,
  });
  // A withdrawal may have been recorded while the question was open.
  if (!ok || overdraws()) return false;
  store().bulkRemove(
    'transactions',
    group.map((t) => t.id),
  );
  toast('已删除交易流水', { action: { label: '撤销', run: () => restoreTransactions(group) } });
  return true;
}

// ---- Accounts ---------------------------------------------------------------------------

export function openAccountDialog({ account = null, type = 'trust' } = {}) {
  const a = account;
  const opening = moneyInput({ name: 'opening', cents: a?.openingBalanceCents || 0 });
  return formDialog({
    title: a ? '编辑账户' : '新建银行账户',
    body: h(
      'div.stack',
      field('账户名称', textInput({ name: 'name', value: a?.name || (type === 'trust' ? '客户资金托管账户' : '律所运营账户'), autofocus: true }), { required: true }),
      h(
        'div.grid-2',
        field(
          '账户类型',
          select({
            name: 'type',
            value: a?.type || type,
            disabled: !!a,
            options: [
              { value: 'trust', label: '托管账户（客户资金）' },
              { value: 'operating', label: '运营账户' },
            ],
          }),
        ),
        field('开户银行', textInput({ name: 'institution', value: a?.institution || '' })),
        field('账号后 4 位', textInput({ name: 'last4', value: a?.last4 || '', maxlength: '4', inputmode: 'numeric', pattern: '[0-9]{0,4}' })),
        field('期初余额', opening, {
          hint: a?.type === 'trust' || (!a && type === 'trust') ? '建议将已有客户托管资金按案件分别录入为托管存入。' : null,
        }),
      ),
      checkbox({ name: 'isDefault', label: '设为该类型默认账户', checked: a ? !!a.isDefault : !lookup.defaultAccount(type) }),
    ),
    submitLabel: a ? '保存更改' : '创建账户',
    onSubmit: (fd) => {
      const t = a?.type || fd.get('type');
      const rec = store().put('accounts', {
        ...(a || {}),
        name: String(fd.get('name')).trim(),
        type: t,
        institution: String(fd.get('institution') || '').trim(),
        last4: String(fd.get('last4') || '')
          .replace(/\D/g, '')
          .slice(0, 4),
        openingBalanceCents: opening.cents,
        isDefault: !!fd.get('isDefault'),
      });
      if (rec.isDefault) for (const o of store().all('accounts')) if (o.id !== rec.id && o.type === t && o.isDefault) store().patch('accounts', o.id, { isDefault: false });
      toast(a ? '账户已更新' : '账户已创建');
      return rec;
    },
  });
}

/** Short summary of a bill for headers and selects. */
export function billSummary(bill) {
  const t = billTotals(bill);
  return `账单 #${bill.number} · ${contactName(lookup.contact(bill.clientId))} · ${formatMoney(t.total)}`;
}
