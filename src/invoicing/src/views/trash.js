/**
 * The trash: what has been deleted, and the way back.
 *
 * This app is the record — there is no copy of it on a server of ours — so a
 * mis-tapped row on a phone must not be the end of an invoice, its payments,
 * and its receipt. Everything deleted waits here for thirty days, then goes
 * on its own at the next boot.
 */

import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/modal.js';
import { emptyState, keepFocus } from '../ui/bits.js';
import { store, TRASH_DAYS } from '../lib/store.js';
import { docTotals, fmtMoney, isRefund } from '../lib/money.js';
import { fmtDate } from '../lib/dates.js';
import { republishIfShared } from '../lib/share.js';

/**
 * "Deleted today · 30 days left" — the two things a trash row must say.
 * Counted from the stored timestamp, not from its date part: deletions are
 * stamped in UTC, and slicing the date out of one made a row deleted this
 * evening read as "31 days left" anywhere east of Greenwich.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
function deletedNote(deletedAt) {
  const at = Date.parse(deletedAt);
  const age = Number.isFinite(at) ? Math.max(0, Math.floor((Date.now() - at) / DAY_MS)) : 0;
  const left = Math.max(0, TRASH_DAYS - age);
  const ago = age === 0 ? '今天' : age === 1 ? '昨天' : `${age} 天前`;
  return `删除于${ago} · ${left === 0 ? '今日将自动清理' : `剩余 ${left} 天`}`;
}

export function trashView({ navigate }) {
  const root = el('div.view');

  function render() {
    const restoreFocus = keepFocus(root);
    clear(root);
    const trash = store.trash();
    const count = trash.docs.length + trash.payments.length
      + trash.clients.length + trash.recurring.length;

    root.append(el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '回收站'),
        el('p.page-sub', {}, `已删除的项目可在 ${TRASH_DAYS} 天内恢复`)),
      // Emptying the trash is a write: offline this page reads what is in
      // there and what is left of its thirty days, and nothing more.
      count && !store.readOnly ? el('div.page-actions', {},
        el('button.btn.btn-danger', {
          html: icon('trash', 15, 1.6),
          onclick: async () => {
            const ok = await confirmDialog({
              title: '清空回收站？',
              message: `回收站内的全部 ${count} 项内容将被永久删除，此操作无法撤销。`,
              confirmLabel: '全部永久删除',
            });
            if (!ok) return;
            try {
              await store.emptyTrash();
              toast('已清空回收站', { icon: 'trash' });
            } catch (err) {
              console.error(err);
              toast('清空失败，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        }, ' 清空回收站')) : null));

    if (!count) {
      root.append(emptyState('trash', '回收站为空',
        `您删除的所有单据、收款记录、客户与定期计划都会在此保留 ${TRASH_DAYS} 天，避免误删造成损失。`));
      restoreFocus();
      return;
    }

    /**
     * One row: what it was, when it went, and the two ways out of here.
     * `restore` and `purge` are async and both re-render this view.
     */
    const row = (ic, title, sub, deletedAt, { restore, purge, purgeMessage }) =>
      el('div.doc-row.rule-row', {},
        el('span.doc-row-ic', { html: icon(ic, 17, 1.5) }),
        el('span.doc-row-main', {},
          el('span.doc-row-title', {}, el('span.doc-row-number', {}, title)),
          el('span.doc-row-sub', {}, `${sub ? `${sub} · ` : ''}${deletedNote(deletedAt)}`)),
        el('span.doc-row-end.rule-end', {},
          !store.readOnly && el('span.rule-actions', {},
            el('button.icon-btn', {
              html: icon('undo', 16, 1.6), 'aria-label': `恢复 ${title}`, title: '恢复',
              onclick: async () => {
                try {
                  await restore();
                  toast(`已恢复 ${title}`, { icon: 'undo' });
                } catch (err) {
                  console.error(err);
                  toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
                }
              },
            }),
            el('button.icon-btn', {
              html: icon('trash', 16, 1.6), 'aria-label': `永久删除 ${title}`, title: '永久删除',
              onclick: async () => {
                const ok = await confirmDialog({
                  title: `永久删除 ${title}？`,
                  message: purgeMessage || '此操作无法撤销。',
                });
                if (!ok) return;
                try {
                  await purge();
                  toast(`已永久删除 ${title}`, { icon: 'trash' });
                } catch (err) {
                  console.error(err);
                  toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
                }
              },
            }))));

    const section = (title, rows) => (rows.length
      ? el('section.card.list-card', {},
        el('div.card-head', {}, el('h2.card-title', {}, title)),
        el('div.doc-list', {}, rows))
      : null);

    const sections = [
      section('单据', trash.docs.map((d) => {
        const client = store.clients.find((c) => c.id === d.clientId);
        const t = docTotals(d);
        return row(d.kind === 'quote' ? 'quote' : 'invoice', d.number,
          `${fmtMoney(t.total, d.currency)}${client ? ` · ${client.company || client.name || '客户'}` : ''}`
          + ` · ${fmtDate(d.issueDate)}`,
          d.deletedAt, {
            restore: () => store.restoreDoc(d.id),
            purge: () => store.purgeDoc(d.id),
            purgeMessage: (d.payments || []).length
              ? '该单据名下的收款记录与收据也将一并永久删除，此操作无法撤销。'
              : '此操作无法撤销。',
          });
      })),
      section('收款记录', trash.payments.map(({ doc, payment }) => row(
        isRefund(payment) ? 'undo' : 'receipt',
        payment.number || '收款记录',
        `${fmtDate(payment.date)} ${isRefund(payment) ? '退款' : '收款'} ${fmtMoney(Math.abs(payment.amount), doc.currency)}`
        + ` · ${doc.number}`,
        payment.deletedAt, {
          restore: async () => {
            await store.restorePayment(doc.id, payment.id);
            // A payment back on the invoice changes what its public page must
            // say — the balance, the Paid row, whether a pay link belongs
            // there — exactly as deleting it did from the receipt; the Undo
            // on that toast refreshes the page, and this way back has to too.
            republishIfShared(store, doc.id)
              .catch(() => toast('无法刷新在线分享页', { icon: 'wifiOff' }));
          },
          purge: () => store.purgePayment(doc.id, payment.id),
          purgeMessage: `该笔${isRefund(payment) ? '退款' : '收款'}的收据也将被永久删除。`,
        }))),
      section('客户', trash.clients.map((c) => {
        const name = c.company || c.name || '客户';
        const docs = store.docs().filter((d) => d.clientId === c.id).length;
        return row('clients', name,
          docs ? `${docs} 份关联单据等待恢复绑定` : '暂无关联单据',
          c.deletedAt, {
            restore: () => store.restoreClient(c.id),
            purge: () => store.purgeClient(c.id),
            purgeMessage: docs
              ? `该客户名下的 ${docs} 份单据将继续保留（永久保持未关联客户状态），此操作无法撤销。`
              : '此操作无法撤销。',
          });
      })),
      section('定期计划', trash.recurring.map((r) => row('repeat',
        r.name || '定期发票',
        '在回收站期间不会自动生成草稿',
        r.deletedAt, {
          restore: () => store.restoreRecurring(r.id),
          purge: () => store.purgeRecurring(r.id),
          purgeMessage: '已生成的发票将继续保留，此操作无法撤销。',
        }))),
    ].filter(Boolean);

    root.append(...sections);
    restoreFocus();
  }

  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  render();
  return root;
}
