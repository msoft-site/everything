import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { emptyState, download, keepFocus } from '../ui/bits.js';
import { receiptHTML } from '../ui/paper.js';
import { store, TRASH_DAYS } from '../lib/store.js';
import { fmtMoney, isRefund } from '../lib/money.js';
import { fmtDate } from '../lib/dates.js';
import { paymentRows, paymentsCsv } from '../lib/acct-csv.js';
import { republishIfShared } from '../lib/share.js';
import { savePdf } from '../ui/pdf-action.js';

/**
 * The currency the accounting export converts into: the reporting currency
 * when the account names one, otherwise the currency it bills in. Read at
 * click time, never snapshotted — Settings can change it while a page is open.
 */
const acctBaseCurrency = () =>
  store.settings.baseCurrency || store.settings.currency || 'USD';

/** Receipt viewer: printable paper plus payment management. */
export function openReceiptModal(payment, doc) {
  const client = store.client(doc.clientId);
  const paper = el('div.paper.receipt-paper', {
    html: receiptHTML(payment, doc, client, store.settings),
  });

  const modal = openModal({
    title: `${isRefund(payment) ? '退款收据' : '收款收据'} ${payment.number}`,
    wide: true,
    content: el('div', {},
      paper,
      el('div.side-actions', { style: { marginTop: '14px' } },
        el('button.btn.btn-primary', {
          html: icon('printer', 15, 1.6),
          onclick: () => {
            // Print just the receipt, not the view behind the modal.
            document.body.classList.add('print-paper');
            const done = () => document.body.classList.remove('print-paper');
            window.addEventListener('afterprint', done, { once: true });
            window.print();
            setTimeout(done, 1000);
          },
        }, ' 打印'),
        el('button.btn', {
          html: icon('download', 15, 1.6),
          onclick: () => savePdf((mods) => mods.receiptSpec(payment, doc, client, store.settings)),
        }, ' 下载 PDF'),
        el('a.btn.btn-ghost', { href: `#/doc/${doc.id}`, onclick: () => modal.close() }, `查看 ${doc.number}`),
        // Printing and saving a receipt work offline; deleting the payment
        // behind it does not, so it is left out rather than refused.
        !store.readOnly && el('button.btn.btn-danger', {
          html: icon('trash', 15, 1.6),
          onclick: async () => {
            const back = isRefund(payment);
            const ok = await confirmDialog({
              title: back ? '删除这笔退款记录？' : '删除这笔收款记录？',
              message: `${fmtDate(payment.date)} ${back ? '退款' : '收款'} ${fmtMoney(Math.abs(payment.amount), doc.currency)} 将从 ${doc.number} 中移除，对应收据也将一并删除。可在回收站中保留 ${TRASH_DAYS} 天。`,
            });
            if (!ok) return;
            try {
              await store.deletePayment(doc.id, payment.id);
              modal.close();
              toast(isRefund(payment) ? '已将退款记录移入回收站' : '已将收款记录移入回收站', {
                icon: 'trash',
                action: {
                  label: '撤销',
                  onClick: async () => {
                    try {
                      await store.restorePayment(doc.id, payment.id);
                      toast(isRefund(payment) ? '已恢复退款记录' : '已恢复收款记录', { icon: 'undo' });
                      republishIfShared(store, doc.id)
                        .catch(() => toast('无法刷新在线分享页', { icon: 'wifiOff' }));
                    } catch (err) {
                      console.error(err);
                      toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
                    }
                  },
                },
              });
              // A shared page must reflect the restored balance.
              republishIfShared(store, doc.id)
                .catch(() => toast('无法刷新在线分享页', { icon: 'wifiOff' }));
            } catch (err) {
              console.error(err);
              toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        }, isRefund(payment) ? ' 删除退款' : ' 删除收款'))),
  });
}

export function receiptsView() {
  const root = el('div.view');

  function render() {
    const restoreFocus = keepFocus(root);
    clear(root);
    const receipts = store.receipts();
    // Refunds get a receipt of their own and are listed here too, so the
    // subtitle only claims payments when that is all there is.
    const anyRefunds = receipts.some(({ payment }) => isRefund(payment));

    root.append(el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '收款收据'),
        el('p.page-sub', {}, anyRefunds
          ? '所有已收款与已退款记录'
          : '所有已收款记录')),
      receipts.length ? el('div.page-actions', {},
        el('button.btn', {
          html: icon('download', 16, 1.6),
          title: '导出适用于个人财务应用的 CSV 文件',
          onclick: () => {
            // The export leaves out void invoices' payments, so a ledger
            // with rows in it can still produce an empty file; say so
            // rather than downloading a header on its own.
            // The account's own money, so a payment taken in another currency
            // carries what it was worth here; a single-currency ledger gets
            // the same six columns it always did.
            const opts = { baseCurrency: acctBaseCurrency() };
            const rows = paymentRows(store.docs(), store.clients, opts);
            if (!rows.length) {
              toast('暂无可导出记录：所有收款均属于已作废发票', { icon: 'alert' });
              return;
            }
            download('income-for-personal-finance.csv',
              paymentsCsv(store.docs(), store.clients, opts), 'text/csv');
            toast(`已导出 ${rows.length} 笔收款记录，可导入个人财务应用`, { icon: 'download' });
          },
        }, ' 导出财务 CSV')) : null));

    if (!receipts.length) {
      root.append(emptyState('receipt', '暂无收款收据',
        '在发票中记录收款后，对应的收据将自动生成并显示在此处。'));
      restoreFocus();
      return;
    }

    root.append(el('div.doc-list.card-list', {}, receipts.map(({ payment, doc }) => {
      const client = store.client(doc.clientId);
      const back = isRefund(payment);
      return el('button.doc-row', {
        type: 'button',
        onclick: () => openReceiptModal(payment, doc),
      },
        el(`span.doc-row-ic${back ? '.refund' : ''}`, { html: icon(back ? 'undo' : 'receipt', 17, 1.6) }),
        el('span.doc-row-main', {},
          el('span.doc-row-title', {},
            el('span.doc-row-number', {}, payment.number),
            ' ',
            // 'No client', as every other list says it: falling back to the
            // invoice number printed it twice, once here and again in the
            // line below, and still never said who the money came from.
            el('span.doc-row-client', {}, client ? (client.company || client.name || '客户') : '未关联客户')),
          el('span.doc-row-sub', {}, `${back ? '退款 · ' : ''}${fmtDate(payment.date)} · ${doc.number}${payment.method ? ` · ${payment.method}` : ''}`)),
        el('span.doc-row-end', {},
          el(`span.doc-row-amount${back ? '.refunded' : ''}`, {}, fmtMoney(payment.amount, doc.currency))));
    })));
    restoreFocus();
  }

  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  render();
  return root;
}
