/**
 * One client's page: how you stand with them, everything you have ever sent
 * them, and the statement of account they will eventually ask for.
 *
 * The clients grid is a set of doorways; this is the room. Editing, deleting,
 * and starting new documents live here rather than on the card.
 */

import { el, clear, append } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { docRow, emptyState, moneyLines, copyText, debounceInput, keepFocus } from '../ui/bits.js';
import { statementHTML } from '../ui/paper.js';
import { store, TRASH_DAYS } from '../lib/store.js';
import { isOpenInvoice, clientTotals, matchesClientFilter, dueDateFor } from '../lib/doc.js';
import { overdueAmount } from '../lib/aging.js';
import { docTotals, fmtMoney } from '../lib/money.js';
import { todayISO, fmtDate } from '../lib/dates.js';
import { mailtoUrl } from '../lib/message.js';
import { savePdf } from '../ui/pdf-action.js';
import { openClientForm } from './clients.js';

const FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'open', label: '待收款' },
  { value: 'paid', label: '已结清' },
  { value: 'draft', label: '草稿' },
  { value: 'quote', label: '报价单' },
];

export function clientView({ navigate, params, replaceParams = () => {} }) {
  const root = el('div.view');
  let filter = FILTERS.some((f) => f.value === params.f) ? params.f : 'all';
  let query = '';
  // Each render builds a fresh list painter; the search box outlives them, so
  // it calls whichever one is current.
  let renderList = () => {};
  const search = debounceInput((value) => { query = value; renderList(); });

  // The search box outlives every render (documents.js keeps its search the
  // same way): rebuilding it inside render() meant any store change landing
  // mid-typing — a recurring draft after boot, a slow save settling —
  // replaced the input, discarding focus and the text as typed in favor of
  // the trimmed, lowercased query.
  const searchInput = el('input.input.search-input', {
    type: 'search',
    placeholder: '搜索该客户的单据…',
    'aria-label': '搜索该客户的单据',
    oninput: (e) => search(e.target.value.trim().toLowerCase()),
  });
  const chipRow = el('div.chip-row', { role: 'group', 'aria-label': '筛选单据' });

  function renderChips() {
    clear(chipRow);
    for (const f of FILTERS) {
      chipRow.append(el('button.chip', {
        type: 'button',
        className: `chip${filter === f.value ? ' active' : ''}`,
        'aria-pressed': filter === f.value ? 'true' : 'false',
        onclick: () => {
          filter = f.value;
          // In the address, so Back from a document lands on this slice.
          replaceParams({ f: filter === 'all' ? undefined : filter });
          renderChips();
          renderList();
          // The rebuild destroyed the pressed chip; keep focus on its twin.
          chipRow.querySelector('.chip.active')?.focus();
        },
      }, f.label));
    }
  }

  function render() {
    const had = document.activeElement;
    // The two controls below outlive the rebuild and are matched by identity;
    // everything else here — the action row, the document rows — is built
    // fresh each time, so it needs its replacement found the way every other
    // list finds one.
    const restoreFocus = keepFocus(root);
    clear(root);
    const client = store.client(params.id);
    if (!client) {
      append(root, [
        el('div.page-head', {}, el('div', {},
          el('div.back-row', {},
            el('a.back-link', { href: '#/clients', html: icon('back', 16, 1.8) }, ' 客户列表')),
          el('h1.page-title', {}, '未找到该客户'))),
        emptyState('clients', '该客户已不存在',
          '该客户可能已被删除，但其关联的历史单据仍保留在您的记录中。'),
      ]);
      // Deleting a client repaints this page into the stub above before the
      // navigation lands, and the row of actions that held focus went with
      // it: hand focus on rather than leaving a keyboard user on <body>.
      restoreFocus();
      return;
    }

    const today = todayISO();
    const docs = store.docsForClient(client.id);
    const totals = clientTotals(docs, today);
    const openInvoices = docs.filter((d) => isOpenInvoice(d, today));
    // The count under "Billed" counts the invoices whose money is in the
    // number above it: like clientTotals, drafts (nothing sent yet) and
    // void invoices (count for nothing) stay out.
    const invoiceCount = docs.filter((d) =>
      d.kind === 'invoice' && d.status !== 'draft' && d.status !== 'void').length;
    const zero = { zero: fmtMoney(0, store.settings.currency) };
    // Same fallback the paper uses: a restored client may have no name.
    const title = client.company || client.name || '未命名客户';

    /* ----- Header ----- */
    // Statement, print, and PDF all work from the copy saved on this device;
    // creating, editing, and deleting need the cloud, so offline they are
    // left out rather than offered and then refused — the same allowlist the
    // document page keeps.
    const actions = store.readOnly ? [
      el('button.btn', {
        html: icon('receipt', 15, 1.6),
        onclick: () => openStatement(client, openInvoices, today),
      }, ' 对账单'),
    ] : [
      el('button.btn.btn-primary', {
        html: icon('plus', 16, 1.8),
        onclick: () => navigate(`#/new/invoice?client=${client.id}`),
      }, ' 新建发票'),
      el('button.btn', {
        html: icon('quote', 15, 1.6),
        onclick: () => navigate(`#/new/quote?client=${client.id}`),
      }, ' 新建报价单'),
      el('button.btn', {
        html: icon('receipt', 15, 1.6),
        onclick: () => openStatement(client, openInvoices, today),
      }, ' 对账单'),
      el('button.btn', {
        html: icon('pencil', 15, 1.6),
        onclick: () => openClientForm(client),
      }, ' 编辑'),
      el('button.btn.btn-danger', {
        html: icon('trash', 15, 1.6),
        onclick: async () => {
          const ok = await confirmDialog({
            title: `删除 ${title}？`,
            message: (docs.length
              ? `该客户名下的 ${docs.length} 份单据将继续保留（变为未关联客户）。`
              : '')
              + `客户将被移入回收站，可在 ${TRASH_DAYS} 天内恢复；恢复后将自动重新关联所有单据。`,
          });
          if (!ok) return;
          try {
            // deleteClient removes the client from memory and emits before
            // the write settles, re-rendering this view into its "client no
            // longer exists" stub — leave as soon as that state exists. A
            // failed write rolls the client back and the catch reports it.
            const done = store.deleteClient(client.id);
            if (root.isConnected) navigate('#/clients');
            await done;
            toast(`已将 ${title} 移入回收站`, {
              icon: 'trash',
              action: {
                label: '撤销',
                onClick: async () => {
                  try {
                    await store.restoreClient(client.id);
                    toast(`已恢复 ${title}`, { icon: 'undo' });
                  } catch (err) {
                    console.error(err);
                    toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
                  }
                },
              },
            });
          } catch (err) {
            console.error(err);
            toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
          }
        },
      }, ' 删除'),
    ];

    const contact = [
      // Each row's text sits in its own span: text-overflow only ever acts on
      // a box's own inline content, and the row is a flex container, so a long
      // address left as a bare text node was sliced off mid-word with no
      // ellipsis to say so.
      client.email && el('a.client-meta-row', { href: mailtoUrl({ to: client.email }), html: icon('mail', 14, 1.6) }, el('span', {}, client.email)),
      client.phone && el('a.client-meta-row', { href: `tel:${client.phone.replace(/[^\d+]/g, '')}`, html: icon('phone', 14, 1.6) }, el('span', {}, client.phone)),
      client.address && el('span.client-meta-row.multiline', { html: icon('building', 14, 1.6) }, el('span', {}, client.address)),
      client.taxId && el('span.client-meta-row', { html: icon('receipt', 14, 1.6) }, el('span', {}, `纳税人识别号：${client.taxId}`)),
    ].filter(Boolean);

    /* ----- Document list ----- */
    const listWrap = el('div');

    renderList = () => {
      clear(listWrap);
      const shown = docs.filter((d) => {
        if (!matchesClientFilter(d, filter, today)) return false;
        if (!query) return true;
        const hay = `${d.number} ${d.reference || ''} ${(d.items || []).map((i) => i.name).join(' ')} ${d.notes || ''}`.toLowerCase();
        return hay.includes(query);
      });
      if (!docs.length) {
        listWrap.append(emptyState('invoice', '暂无往来单据',
          `为 ${title} 创建的发票和报价单将显示在此处。`,
          store.readOnly ? null : el('div.empty-actions', {},
            el('button.btn.btn-primary', {
              onclick: () => navigate(`#/new/invoice?client=${client.id}`),
            }, '新建发票'),
            el('button.btn', {
              onclick: () => navigate(`#/new/quote?client=${client.id}`),
            }, '新建报价单'))));
        return;
      }
      if (!shown.length) {
        listWrap.append(emptyState('search', '未找到匹配单据', '请尝试更换搜索关键词或筛选条件。'));
        return;
      }
      listWrap.append(el('div.doc-list.card-list', {},
        shown.map((d) => docRow(d, { showClient: false }))));
    };

    renderChips();
    renderList();

    append(root, [
      el('div.page-head', {},
        el('div', {},
          el('div.back-row', {},
            el('a.back-link', { href: '#/clients', html: icon('back', 16, 1.8) }, ' 客户列表')),
          el('div.client-head', {},
            el('span.user-avatar.big', { 'aria-hidden': 'true' }, title.charAt(0).toUpperCase()),
            el('div', {},
              el('h1.page-title', {}, title),
              // The contact person, when the company holds the heading. A
              // client billed under their own name has no second line to
              // give: the grid card already leaves it out, and the word
              // "Client" under "Tom Aldana" told nobody anything.
              client.company && client.name
                ? el('p.page-sub', {}, client.name)
                : null))),
      ),
      el('div.detail-actions', {}, actions),
      contact.length ? el('div.client-contact', {}, contact) : null,
      el('div.stat-grid.stat-grid-3', {},
        statTile('累计开票', moneyLines(totals.billed, zero),
          `共 ${invoiceCount} 张发票`),
        statTile('累计实收', moneyLines(totals.collected, zero), '已收到付款'),
        statTile('待收余额', moneyLines(totals.open, zero),
          openInvoices.length ? `${openInvoices.length} 张发票待付款` : '暂无待收款项')),
      el('div.toolbar', {}, el('div.search-wrap', { html: icon('search', 17, 1.6) }, searchInput)),
      chipRow,
      listWrap,
    ]);

    // clear(root) detached whatever held focus; hand it back. The search box
    // is the same node, so its text and state survive with it.
    if (had === searchInput) searchInput.focus();
    else if (had?.classList?.contains('chip')) {
      [...chipRow.querySelectorAll('.chip')]
        .find((c) => c.textContent === had.textContent)?.focus();
    } else {
      restoreFocus();
    }
  }

  function statTile(label, valueNode, sub) {
    return el('div.stat-tile.static', {},
      el('span.stat-label', {}, label),
      el('span.stat-value', {}, valueNode),
      el('span.stat-sub', {}, sub));
  }

  store.addEventListener('change', render);
  root.destroy = () => {
    search.cancel();
    store.removeEventListener('change', render);
  };
  render();
  return root;
}

/**
 * The statement, as paper. Printing hides the app around the modal, the same
 * way a receipt prints, so what comes out of the printer is the page the
 * client asked for.
 */
export function openStatement(client, openInvoices, today) {
  const paper = el('div.paper.statement-paper', {
    html: statementHTML(client, openInvoices, store.settings, { today }),
  });
  const summary = openInvoices.length
    ? `${openInvoices.length} 张未结发票`
    : '无待结款项';

  const modal = openModal({
    title: `对账单 · ${client.company || client.name || '客户'}`,
    wide: true,
    content: el('div', {},
      paper,
      el('div.side-actions', { style: { marginTop: '14px' } },
        el('button.btn.btn-primary', {
          html: icon('printer', 15, 1.6),
          onclick: () => {
            document.body.classList.add('print-paper');
            const done = () => document.body.classList.remove('print-paper');
            window.addEventListener('afterprint', done, { once: true });
            window.print();
            setTimeout(done, 1000);
          },
        }, ' 打印'),
        el('button.btn', {
          html: icon('download', 15, 1.6),
          onclick: () => savePdf((mods) => mods.statementSpec(client, openInvoices, store.settings, { today })),
        }, ' 下载 PDF'),
        client.email ? el('a.btn', {
          href: mailtoUrl({ to: client.email, subject: `客户对账单 · ${summary}` }),
          target: '_blank', rel: 'noopener',
          html: icon('mail', 15, 1.6),
        }, ' 发送邮件') : null,
        el('button.btn.btn-ghost', {
          html: icon('copy', 15, 1.6),
          onclick: () => copyText(statementText(client, openInvoices, today), '已复制对账单文本'),
        }, ' 复制文本'))),
  });
  return modal;
}

/** The same statement as plain text, for pasting into a message. */
export function statementText(client, openInvoices, today) {
  const lines = [`对账单 · ${client.company || client.name || '客户'}`, `截至 ${fmtDate(today)}`, ''];
  const due = {};
  const overdue = {};
  const add = (map, currency, amount) => {
    map[currency] = Math.round(((map[currency] || 0) + amount) * 100) / 100;
  };
  // The same rows in the same order as the printed statement, oldest first.
  const rows = [...openInvoices]
    .sort((a, b) => (a.issueDate < b.issueDate ? -1 : a.issueDate > b.issueDate ? 1 : 0));
  for (const doc of rows) {
    const t = docTotals(doc);
    // The date the printed statement and the PDF quote: on an invoice split
    // into installments that is the earliest one still open, not the final
    // date months away. Pasting this into a message used to tell a client an
    // invoice the paper flags as overdue was not due until December.
    const on = dueDateFor(doc);
    add(due, doc.currency, t.balance);
    // Flagged and totalled exactly as the paper does it: the row that is
    // late says so, and the late part — on a payment plan the installment
    // whose date has passed, not the whole balance — is added up below.
    const late = overdueAmount(doc, today);
    if (late > 0.005) add(overdue, doc.currency, late);
    lines.push(`${doc.number} · 开票 ${fmtDate(doc.issueDate)} · 到期 ${on ? fmtDate(on) : '见票即付'}`
      + `${on && on < today ? ' · 已逾期' : ''} · 待付 ${fmtMoney(t.balance, doc.currency)}`);
  }
  if (!openInvoices.length) lines.push('无待结款项，所有发票均已结清。');
  lines.push('');
  for (const [currency, amount] of Object.entries(due)) {
    lines.push(`总应付金额：${fmtMoney(amount, currency)}`);
  }
  for (const [currency, amount] of Object.entries(overdue)) {
    lines.push(`其中已逾期：${fmtMoney(amount, currency)}`);
  }
  return lines.join('\n');
}
