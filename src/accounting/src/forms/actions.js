/**
 * The "More" menu on a saved transaction: duplicate, void, delete, journal,
 * and follow-ups. `close()` closes the form, asking first about unsaved
 * changes, and resolves false when the user stays.
 */
import { el } from '../ui/dom.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast, toastError } from '../ui/toast.js';
import { store } from '../lib/store.js';
import { TXN_TYPES } from '../lib/txn.js';
import { formatMoney } from '../lib/money.js';

async function forms() {
  return import('./index.js');
}

export function txnMoreActions(existing, { reopen, close } = {}) {
  if (!existing) return [];
  const t = existing;
  const meta = TXN_TYPES[t.type];
  const items = [];
  const leave = async () => (close ? (await close()) !== false : true);
  if (t.type === 'estimate') {
    items.push({ label: '转为销售发票', icon: 'invoice', onClick: async () => { if (!(await leave())) return; (await import('./sales.js')).convertEstimate(store.txn(t.id)); } });
  }
  if (t.type === 'invoice' && store.openBalance(t.id) > 0) {
    items.push({ label: '登记收款', icon: 'handCoins', onClick: async () => { if (!(await leave())) return; (await forms()).openTxnForm({ type: 'payment', draft: { contactId: t.contactId, preselect: t.id } }); } });
  }
  if (t.type === 'bill' && store.openBalance(t.id) > 0) {
    items.push({ label: '支付此账单', icon: 'wallet', onClick: async () => { if (!(await leave())) return; (await forms()).openTxnForm({ type: 'billPayment', draft: { contactId: t.contactId, preselect: t.id } }); } });
  }
  if (t.type === 'purchaseOrder') {
    items.push({ label: '复制到应付账单', icon: 'receipt', onClick: async () => { if (!(await leave())) return; (await forms()).openTxnForm({ type: 'bill', draft: { contactId: t.contactId, lines: structuredClone(t.lines || []), poId: t.id, memo: `来自采购订单 #${t.num || ''}` } }); } });
  }
  items.push({ label: '复制单据', icon: 'copy', onClick: async () => {
    if (!(await leave())) return;
    const copy = store.duplicateTxn(t.id);
    (await forms()).openTxnForm({ type: t.type, draft: copy });
  } });
  if (!meta.nonPosting) items.push({ label: '查看会计分录', icon: 'journal', onClick: () => showJournal(store.txn(t.id)) });
  items.push('sep');
  if (!meta.nonPosting && !t.voided) {
    items.push({ label: '作废', icon: 'ban', onClick: async () => {
      const ok = await confirmDialog({ title: `确定要作废此${meta.label}吗？`, message: '作废后金额将清零，但单据编号和记录仍会保留。已关联的核销款项将自动解除。', confirmLabel: '确定作废', danger: true });
      if (!ok) return null;
      try {
        store.voidTxn(t.id);
        toast(`${meta.label}已作废`);
        return 'close';
      } catch (err) { toastError(err); return null; }
    } });
  }
  items.push({ label: '删除', icon: 'trash', danger: true, onClick: async () => {
    const ok = await confirmDialog({ title: `确定要删除此${meta.label}吗？`, message: '删除后将从账簿中移除，关联的付款或存款单记录也将同步调整。', confirmLabel: '确定删除', danger: true });
    if (!ok) return null;
    try {
      const before = store.deleteTxn(t.id);
      toast(`${meta.label}已删除`, { action: { label: '撤销', onClick: () => { store.restore(before); reopen?.(before.txns[0]); } } });
      return 'close';
    } catch (err) { toastError(err); return null; }
  } });
  return items;
}

export function showJournal(t) {
  if (!t) return;
  const ps = store.ledgerPostingsOf(t);
  let d = 0; let c = 0;
  const rows = ps.map((p) => {
    if (p.amount > 0) d += p.amount; else c -= p.amount;
    return el('tr', {},
      el('td', {}, store.accountName(p.accountId)),
      el('td', {}, store.contactName(p.contactId) || ''),
      el('td', {}, p.memo || ''),
      el('td.num', {}, p.amount > 0 ? formatMoney(p.amount) : ''),
      el('td.num', {}, p.amount < 0 ? formatMoney(-p.amount) : ''));
  });
  openDialog({
    title: '交易会计分录',
    wide: true,
    body: el('div.table-wrap', {}, el('table.grid', {},
      el('caption.sr-only', {}, '此交易的借贷分录明细'),
      el('thead', {}, el('tr', {}, ['会计科目', '往来单位', '摘要'].map((h) => el('th', { scope: 'col' }, h)), el('th.num', { scope: 'col' }, '借方'), el('th.num', { scope: 'col' }, '贷方'))),
      el('tbody', {}, rows),
      el('tfoot', {}, el('tr', {}, el('td', { colSpan: 3 }, '合计'), el('td.num', {}, formatMoney(d)), el('td.num', {}, formatMoney(c)))))),
  });
}
