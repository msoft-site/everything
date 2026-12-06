/** Helpers shared by the accounting screens. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { field, textInput, textarea, select, emptyState } from '../../ui/components.js';
import { formDialog } from '../../ui/dialog.js';
import { toast } from '../../ui/toast.js';
import { addMonths, startOfMonth, endOfMonth } from '../../core/dates.js';
import { ACCOUNT_TYPES, ACC } from '../../core/accounts.js';
import { kindLabel, txTotal } from '../../core/ledger.js';
import { displayName } from '../../core/format.js';
import { money } from '../common.js';

/** Transaction dialogs live in another module; load them on demand. */
export const txDialogs = () => import('../transactions/dialogs.js');

export async function runTx(name, args) {
  try {
    const m = await txDialogs();
    if (typeof m[name] !== 'function') {
      toast('此操作暂不可用。', { type: 'error' });
      return null;
    }
    return await m[name](args);
  } catch (err) {
    console.error(err);
    toast(err?.message || '操作失败，请稍后重试。', { type: 'error' });
    return null;
  }
}

// ---- Periods ------------------------------------------------------------------------

export const PERIODS = [
  { id: 'month', label: '本月' },
  { id: 'last-month', label: '上月' },
  { id: 'quarter', label: '本季度' },
  { id: 'ytd', label: '本年至今' },
  { id: 'last-year', label: '去年' },
  { id: 'custom', label: '自定义' },
];

/** [from, to] for a period id relative to today. */
export function periodRange(id, today, custom = {}) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  switch (id) {
    case 'month':
      return [startOfMonth(today), endOfMonth(today)];
    case 'last-month': {
      const s = startOfMonth(addMonths(startOfMonth(today), -1));
      return [s, endOfMonth(s)];
    }
    case 'quarter': {
      const qm = Math.floor((m - 1) / 3) * 3 + 1;
      const s = `${y}-${String(qm).padStart(2, '0')}-01`;
      return [s, endOfMonth(addMonths(s, 2))];
    }
    case 'last-year':
      return [`${y - 1}-01-01`, `${y - 1}-12-31`];
    case 'custom':
      return [custom.from || `${y}-01-01`, custom.to || today];
    default:
      return [`${y}-01-01`, today];
  }
}

/**
 * Period select plus custom date inputs. onChange({ period, from, to }).
 * Returns a node with a .state getter.
 */
export function periodPicker({ period = 'ytd', from = '', to = '', onChange, label = '统计周期' }) {
  const today = app.today();
  const sel = select({ value: period, options: PERIODS.map((p) => ({ value: p.id, label: p.label })), 'aria-label': label });
  const [df, dt] = periodRange(period, today, { from, to });
  const fromIn = h('input.input', { type: 'date', value: df, 'aria-label': '开始日期' });
  const toIn = h('input.input', { type: 'date', value: dt, 'aria-label': '结束日期' });
  const dates = h('div.acct-dates', fromIn, h('span.subtle', { 'aria-hidden': 'true' }, '至'), toIn);
  const state = () => ({ period: sel.value, from: fromIn.value, to: toIn.value });
  const sync = () => {
    if (sel.value !== 'custom') {
      const [f, t] = periodRange(sel.value, today);
      fromIn.value = f;
      toIn.value = t;
    }
    dates.hidden = sel.value !== 'custom';
  };
  sync();
  sel.addEventListener('change', () => {
    sync();
    onChange?.(state());
  });
  for (const i of [fromIn, toIn])
    i.addEventListener('change', () => {
      if (fromIn.value && toIn.value && fromIn.value > toIn.value) [fromIn.value, toIn.value] = [toIn.value, fromIn.value];
      onChange?.(state());
    });
  const node = h('div.acct-period', sel, dates);
  Object.defineProperty(node, 'state', { get: state });
  return node;
}

export const periodLabel = (from, to) => {
  const f = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${f(from)} 至 ${f(to)}`;
};

// ---- Formatting ---------------------------------------------------------------------

/** Statement figure: negatives in parentheses. */
export function stmt(cents) {
  if (cents < 0) return `(${money(-cents)})`;
  return money(cents);
}

export function stmtCell(cents, { strong = false } = {}) {
  return h(`span.num${cents < 0 ? '.neg' : ''}${strong ? '.strong' : ''}`, stmt(cents));
}

/** Who a transaction is with, in plain words. */
export function txParty(tx) {
  if (tx.leaseId) {
    const lease = lookup.lease(tx.leaseId);
    if (lease) {
      const names = lookup.tenantNames(lease);
      return names ? `${names} · ${lookup.leaseLabel(lease)}` : lookup.leaseLabel(lease);
    }
  }
  if (tx.vendorId) return displayName(lookup.vendor(tx.vendorId)) || '供应商';
  if (tx.ownerId) return displayName(lookup.owner(tx.ownerId)) || '业主';
  if (tx.payee) return tx.payee;
  if (tx.kind === 'transfer') {
    const to = tx.lines.find((l) => l.amount > 0);
    const from = tx.lines.find((l) => l.amount < 0);
    return `${lookup.account(from?.accountId)?.name || '账户'} 转至 ${lookup.account(to?.accountId)?.name || '账户'}`;
  }
  return '';
}

export function txTitle(tx) {
  return txParty(tx) || tx.memo || kindLabel(tx.kind);
}

/** Property shown for a transaction: its own, or the only one its lines use. */
export function txPropertyId(tx) {
  if (tx.propertyId) return tx.propertyId;
  const ids = [...new Set(tx.lines.map((l) => l.propertyId).filter(Boolean))];
  return ids.length === 1 ? ids[0] : ids.length ? 'multiple' : null;
}

export function txPropertyName(tx) {
  const id = txPropertyId(tx);
  if (id === 'multiple') return '多处房产';
  return id ? lookup.property(id)?.name || '' : '';
}

export { txTotal, kindLabel };

export function voidPill() {
  return h('span.pill', { title: '已作废交易不影响任何余额' }, '已作废');
}

export function notFound(what, back) {
  return h(
    'div.page',
    emptyState({
      icon: 'search',
      title: `未找到该${what}`,
      text: '该记录可能已被删除，或访问链接有误。',
      headingLevel: 1,
      actions: [h('a.btn.primary', { href: back.href }, back.label)],
    }),
  );
}

// ---- Account dialog --------------------------------------------------------------------

export function accountInUse(id) {
  if (Object.values(ACC).includes(id)) return true;
  for (const t of app.store.all('transactions')) for (const l of t.lines) if (l.accountId === id || l.forAccountId === id) return true;
  for (const l of app.store.all('leases')) if ((l.recurring || []).some((r) => r.accountId === id)) return true;
  // Accounts other records point at: a property's bank, the default banks,
  // a vendor's default expense account, budget lines.
  const acc = app.settings().accounting || {};
  if (acc.defaultBankId === id || acc.depositBankId === id) return true;
  if (app.store.all('properties').some((p) => p.bankAccountId === id)) return true;
  if (app.store.all('vendors').some((v) => v.accountId === id)) return true;
  if (app.store.all('budgets').some((b) => (b.lines || []).some((l) => l.accountId === id))) return true;
  return false;
}

/**
 * Add or edit an account. preset: { type, bank } for new accounts.
 * Resolves with the saved account or null.
 */
export async function accountDialog(account = null, preset = {}) {
  const store = app.store;
  const isNew = !account;
  const a = account || { type: preset.type || 'asset', bank: !!preset.bank, active: true };
  const number = textInput({ name: 'number', value: a.number || '', inputmode: 'numeric', placeholder: '例如：1020' });
  const name = textInput({ name: 'name', value: a.name || '', placeholder: preset.bank ? '例如：备用金储蓄账户' : '例如：除雪维护费' });
  const type = select({ name: 'type', value: a.type, options: ACCOUNT_TYPES.map((t) => ({ value: t.id, label: t.label })), disabled: a.system || null });
  const description = textarea({ name: 'description', value: a.description || '', rows: 2 });
  const bank = h('input', { type: 'checkbox', name: 'bank', checked: !!a.bank, disabled: a.role === 'bank' || null });
  const last4 = textInput({ name: 'last4', value: a.last4 || '', inputmode: 'numeric', maxlength: 4, placeholder: '1234' });
  const active = h('input', { type: 'checkbox', name: 'active', checked: a.active !== false, disabled: a.system || null });
  const bankRow = h('div.stack.sm', h('label.check', bank, h('span', '这是一个银行账户')), field('账号后 4 位', last4, { hint: '仅用于账簿和支票展示，切勿输入完整账号。' }));
  const syncBank = () => {
    bankRow.hidden = type.value !== 'asset';
    last4.closest('.field').hidden = !bank.checked;
  };
  type.addEventListener('change', syncBank);
  bank.addEventListener('change', syncBank);
  const result = await formDialog({
    title: isNew ? (preset.bank ? '添加银行账户' : '添加科目') : '编辑科目',
    submitLabel: isNew ? '添加科目' : '保存',
    body: () => {
      const node = h(
        'div.stack',
        h('div.form-grid', field('科目名称', name, { required: true, span2: true }), field('科目编号', number, { hint: '选填，用于科目表排序。' }), field('类别', type, { hint: a.system ? '系统内置过账科目，类别不可更改。' : null })),
        field('说明', description),
        bankRow,
        a.system ? null : h('label.check', active, h('span', '启用（在下拉选择器中显示）')),
      );
      queueMicrotask(syncBank);
      return node;
    },
    onSubmit: () => {
      const n = number.value.trim();
      if (n && store.all('accounts').some((x) => x.id !== a.id && String(x.number) === n)) {
        toast(`科目编号 ${n} 已被占用。`, { type: 'error' });
        number.focus();
        return false;
      }
      const digits = last4.value.replace(/\D/g, '').slice(-4);
      const isBank = type.value === 'asset' && bank.checked;
      const rec = {
        ...a,
        number: n,
        name: name.value.trim(),
        type: a.system ? a.type : type.value,
        description: description.value.trim(),
        bank: isBank,
        last4: isBank ? digits : '',
        active: a.system ? true : active.checked,
      };
      if (!rec.bank) delete rec.last4;
      return store.put('accounts', rec);
    },
  });
  if (result && result !== true) toast(isNew ? `已添加科目 ${result.name}` : '科目已保存');
  return result && result !== true ? result : null;
}

/** Small icon + text inline status for registers. */
export function clearedMark(cleared) {
  return cleared ? h('span.acct-cleared', { title: '已对账' }, icon('circle-check', 15), h('span.sr-only', '已对账')) : h('span.sr-only', '未对账');
}

