/**
 * The customer directory: put a name on a sale, and answer "what did they
 * buy in March?" without paging months by eye. Lightweight on purpose -
 * name and how to reach them - and stored only in the shopkeeper's own
 * account.
 */

import { el, clear, append, keepFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openModal, confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { store, paymentMethodInfo, paymentKindOf } from '../lib/store.js';
import { formatMoney, parseAmount } from '../lib/money.js';
import { formatDay, formatTime, todayISO } from '../lib/dates.js';
import { requirePin } from '../ui/pin-gate.js';
import { matches, plural, initialOf } from '../lib/util.js';
import { isRefund } from '../lib/refunds.js';
import { loyaltyScheme, loyaltyProgress, progressText } from '../lib/loyalty.js';
import { receiptNode, printReceipt } from '../ui/receipt.js';
import { shareActionLabel } from '../ui/receipt-image.js';
import { handOverReceipt } from '../ui/hand-over.js';

export function customersView() {
  let search = '';
  // Receipts keep the currency they were rung up in; rows about a receipt
  // format with the receipt's own, or history relabels €10 as $10.
  const money = (n, currency = store.settings.currency) => formatMoney(n, currency);
  const receiptMoney = (s, n) => money(n, s.currency || store.settings.currency);

  const searchInput = el('input.input.search-input', {
    type: 'search', placeholder: '搜索姓名、手机号或邮箱', 'aria-label': '搜索客户',
    oninput: () => { search = searchInput.value; renderList(); },
  });
  const list = el('div.card-list');

  function renderList() {
    clear(list);
    const items = store.customers
      .filter((c) => matches(c.name, search) || matches(c.phone, search) || matches(c.email, search))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (!store.customers.length) {
      list.append(el('div.empty', {},
        el('div.empty-icon', { html: icon('users', 28) }),
        el('h3', {}, '暂无客户'),
        el('p', {}, '可在结账时关联客户，或在此添加您的常客信息。所有数据均保存在本地存储中。'),
        el('button.btn.btn-primary', { onclick: () => openCustomerForm() }, '添加客户')
      ));
      return;
    }
    if (!items.length) {
      list.append(el('div.empty', {}, el('p', {}, '没有匹配搜索条件的客户。')));
      return;
    }

    for (const c of items) {
      // A balance is money the shop owes: it belongs on the row, not two taps
      // in - the cashier has to be able to see who is owed at a glance.
      const balance = store.creditBalance(c.id);
      list.append(el('button.card-row', {
        type: 'button', onclick: () => openDetail(c.id),
        'aria-label': [`打开 ${c.name}`, balance ? `门店储值 ${money(balance)}` : null]
          .filter(Boolean).join('，'),
      },
        el('span.user-avatar.customer-avatar', {}, initialOf(c.name)),
        el('span.card-main', {},
          el('span.card-title', {}, c.name),
          el('span.card-sub', {}, [c.phone, c.email].filter(Boolean).join(' · ') || c.note || '暂无联系方式')
        ),
        balance ? el('span.badge.badge-credit', { html: icon('ticket', 12, 2.2) }, ` ${money(balance)}`) : null
      ));
    }
  }

  /** Add or edit the directory entry itself. */
  function openCustomerForm(existing = null, onSaved = null) {
    // The visible .label is a sibling, not a wrapper, so it names nothing for
    // a screen reader: without these, Phone and Email both announced as
    // "Optional" and the Name field as nothing at all.
    const nameInput = el('input.input', { type: 'text', value: existing?.name || '', maxLength: 60, required: true, 'aria-label': '姓名' });
    const phoneInput = el('input.input', { type: 'tel', value: existing?.phone || '', maxLength: 30, placeholder: '选填', 'aria-label': '手机号' });
    const emailInput = el('input.input', { type: 'email', value: existing?.email || '', maxLength: 80, placeholder: '选填', 'aria-label': '邮箱' });
    const noteInput = el('input.input', { type: 'text', value: existing?.note || '', maxLength: 120, placeholder: '例如：燕麦澳白，加烫', 'aria-label': '备注' });

    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        // Spaces pass the browser's `required` check; say what's missing
        // rather than hand the field back in silence.
        if (!nameInput.value.trim()) {
          nameInput.focus();
          toast('请填写客户姓名', { icon: 'alert' });
          return;
        }
        const btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        const input = {
          name: nameInput.value, phone: phoneInput.value,
          email: emailInput.value, note: noteInput.value,
        };
        let saved;
        try {
          saved = existing
            ? await store.updateCustomer(existing.id, input)
            : await store.addCustomer(input);
        } catch (err) {
          console.error(err);
          btn.disabled = false;
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        modal.close();
        toast(existing ? '客户信息已更新' : '客户已添加');
        onSaved?.(saved);
      },
    },
      el('div.field', {}, el('label.label', {}, '姓名'), nameInput),
      el('div.form-grid', {},
        el('div.field', {}, el('label.label', {}, '手机号'), phoneInput),
        el('div.field', {}, el('label.label', {}, '邮箱'), emailInput)
      ),
      el('div.field', {}, el('label.label', {}, '备注'), noteInput),
      el('div.row.form-actions', {},
        existing && el('button.btn.btn-ghost.btn-danger-ghost', {
          type: 'button',
          onclick: async () => {
            // Store credit is money the shop owes and only this customer can
            // spend it, so it can't be deleted out from under itself. Said
            // before the destructive dialog, with the figure, and pointing at
            // the one control that settles it - the Adjust button on the page
            // this form sits over.
            const held = store.creditByCurrency(existing.id);
            if (held.length) {
              const balance = held.map((b) => money(b.amount, b.currency)).join(' + ');
              const ok = await confirmDialog({
                title: '请先结清储值余额',
                message: `「${existing.name}」仍有 ${balance} 门店储值余额。请先在「门店储值 → 调整」中扣除余额（核销记录会保留在账本中），然后再删除客户。`,
                confirmLabel: '查看余额',
                danger: false,
              });
              if (ok) modal.close();
              return;
            }
            const ok = await confirmDialog({
              title: '删除客户？',
              message: `「${existing.name}」将从客户列表中移除，历史小票上的姓名记录不受影响。`,
            });
            if (!ok) return;
            try {
              await store.deleteCustomer(existing.id);
            } catch (err) {
              console.error(err);
              toast(/门店储值/.test(err.message || '')
                ? err.message
                : '删除失败，请检查网络连接', { icon: 'wifiOff' });
              return;
            }
            modal.close();
            toast('客户已删除', { icon: 'trash' });
            onSaved?.(null);
          },
        }, '删除'),
        el('button.btn.btn-primary.grow', { type: 'submit' }, existing ? '保存修改' : '添加客户')
      )
    );
    const modal = openModal({ title: existing ? '编辑客户' : '新增客户', content: form });
    nameInput.focus();
  }

  /** The customer page: details plus purchase history from the month files. */
  function openDetail(customerId) {
    const body = el('div');
    const modal = openModal({ title: store.customer(customerId)?.name || '客户详情', content: body });
    let history = [];
    let nextMonth = 0;
    let exhausted = false;
    let loading = false;

    const historyWrap = el('div');
    /** Its own node, so more months landing repaints it without rebuilding
        the sheet - and without dropping focus from the button just pressed. */
    const loyaltyWrap = el('div');

    function renderHead() {
      const customer = store.customer(customerId);
      if (!customer) { modal.close(); return; }
      // The sheet's title was set once at open; a rename rebuilds the body
      // but left the header (and the dialog's accessible name) on the old one.
      const title = modal.panel.querySelector('.modal-title');
      if (title) title.textContent = customer.name;
      modal.panel.setAttribute('aria-label', customer.name);
      clear(body);
      append(body, [
        el('div.row', { style: { marginBottom: '14px' } },
          el('div.grow', {},
            el('p.small.muted', {},
              [customer.phone, customer.email].filter(Boolean).join(' · ') || '暂无联系方式'),
            customer.note && el('p.small.muted', {}, customer.note)),
          el('button.btn.btn-ghost.btn-sm', {
            type: 'button', html: icon('pencil', 14, 2),
            onclick: () => openCustomerForm(customer, (saved) => {
              if (!saved) { modal.close(); return; }
              renderHead();
            }),
          }, ' 编辑')
        ),
        creditCard(customer),
        loyaltyWrap,
        el('h3.pay-section', {}, '消费记录'),
        historyWrap,
      ]);
    }

    /**
     * The card, worked out from the purchases loaded below - which is why it
     * says how far back it has looked. Nothing here is stored: the receipts
     * are the record, so this and the chip at checkout can't disagree.
     */
    function renderLoyalty() {
      clear(loyaltyWrap);
      const scheme = loyaltyScheme(store.settings, store);
      if (!scheme) return;
      const progress = loyaltyProgress(history, scheme, store);
      if (!progress) return;
      loyaltyWrap.style.marginBottom = '16px';
      append(loyaltyWrap, [
        el('h3.pay-section', { style: { marginTop: 0 } }, '会员集点卡'),
        el('p.credit-balance', {}, progressText(progress, (n) => money(n))),
        el('p.small.muted', {}, [
          progress.redeemed
            ? `已兑换 ${progress.redeemed} 次 · ${money(progress.redeemedValue)}`
            : '尚未兑换过奖励',
          exhausted ? '统计自全部历史记录' : '统计自目前已查询的月份',
        ].join(' · ')),
      ]);
    }

    /**
     * The balance, and the entries behind it. Never a lone number: the rows
     * are what the figure is, so "why do they have $12?" is one look away.
     */
    function creditCard(customer) {
      const balances = store.creditByCurrency(customer.id);
      const entries = store.creditEntries(customer.id);
      const label = { issued: '发放', spent: '消费抵扣', adjusted: '手动调整' };
      const wrap = el('div', { style: { marginBottom: '16px' } },
        el('div.row', {},
          el('div.grow', {},
            el('h3.pay-section', { style: { marginTop: 0 } }, '门店储值'),
            el('p.credit-balance', {}, balances.length
              ? balances.map((b) => money(b.amount, b.currency)).join(' + ')
              : money(0)),
            el('p.small.muted', {}, entries.length
              ? '结账时关联该客户即可直接抵扣消费。'
              : '退款至门店储值或客情补偿后，余额将显示在此处。')),
          el('button.btn.btn-ghost.btn-sm', {
            type: 'button',
            html: icon('ticket', 14, 2),
            onclick: async () => {
              // Money the shop owes, moved by hand: the same gate as a refund.
              if (await requirePin('调整门店储值')) openCreditForm(customer);
            },
          }, ' 调整'))
      );
      if (entries.length) {
        const rows = el('div.movement-list', { style: { marginTop: '10px' } });
        for (const e of entries.slice(0, 6)) {
          rows.append(el('div.movement-row', {},
            // todayISO, not toISOString: a movement recorded at 11pm local
            // would otherwise be dated tomorrow, in UTC.
            el('span.movement-time', {}, formatDay(todayISO(new Date(e.at)))),
            el('span.grow', {}, [
              label[e.type] || '手动调整',
              // Truthy, not non-null: receipt numbers start at 1001, so a 0
              // is a movement with no receipt behind it, however it got there.
              e.receiptNumber ? `#${e.receiptNumber}` : null,
              e.note || null,
            ].filter(Boolean).join(' · ')),
            el('span.movement-amount', {
              className: `movement-amount${e.amount < 0 ? ' out' : ''}`,
            }, `${e.amount > 0 ? '+' : '−'}${money(Math.abs(e.amount), e.currency || store.settings.currency)}`)
          ));
        }
        wrap.append(rows);
        if (entries.length > 6) {
          wrap.append(el('p.small.muted', { style: { marginTop: '8px' } },
            `仅显示最近 6 条（共 ${entries.length} 条记录）。`));
        }
      }
      return wrap;
    }

    /** Issue or take back credit by hand, with a reason the ledger keeps. */
    function openCreditForm(customer) {
      let dir = 1;
      const amountInput = el('input.input.pay-tender', {
        type: 'text', inputmode: 'decimal', placeholder: money(0),
        'aria-label': '金额',
      });
      const noteInput = el('input.input', {
        type: 'text', maxLength: 80, placeholder: '例如：客情补偿',
        'aria-label': '原因',
      });
      const seg = el('div.seg.seg-block', { role: 'group', 'aria-label': '调整方向' });
      const preview = el('div.pay-change', { 'aria-live': 'polite' });
      const renderPreview = () => {
        clear(preview);
        const amount = parseAmount(amountInput.value);
        const balance = store.creditBalance(customer.id);
        if (amount === null) {
          if (amountInput.value.trim()) {
            preview.append(el('span.pay-short', {}, '请以纯数字输入金额'));
          }
          return;
        }
        const next = Math.round((balance + dir * amount) * 100) / 100;
        if (next < 0) {
          preview.append(el('span.pay-short', {},
            `超出了当前可用余额 ${money(balance)}`));
          return;
        }
        preview.append(el('span', {}, '调整后余额为 '), el('strong', {}, money(next)));
      };
      const renderSeg = () => keepFocus(seg, () => {
        clear(seg);
        for (const [value, text] of [[1, '增加储值'], [-1, '扣减储值']]) {
          seg.append(el('button.seg-btn', {
            type: 'button',
            className: `seg-btn${dir === value ? ' active' : ''}`,
            'aria-pressed': dir === value ? 'true' : 'false',
            onclick: () => { dir = value; renderSeg(); renderPreview(); },
          }, text));
        }
      });
      renderSeg();
      amountInput.addEventListener('input', renderPreview);

      const form = el('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          const amount = parseAmount(amountInput.value);
          if (!amount) {
            amountInput.focus();
            toast('请输入大于 0 的金额', { icon: 'alert' });
            return;
          }
          const btn = e.target.querySelector('button[type=submit]');
          btn.disabled = true;
          try {
            await store.adjustCredit({ customerId: customer.id, amount: dir * amount, note: noteInput.value });
          } catch (err) {
            console.error(err);
            btn.disabled = false;
            toast(/金额|余额|已不存在/.test(err.message || '')
              ? err.message
              : '保存失败，请检查网络连接', { icon: 'wifiOff' });
            return;
          }
          sub.close();
          renderHead();
          toast(dir > 0 ? `已增加门店储值 ${money(amount)}` : `已扣减门店储值 ${money(amount)}`,
            { icon: 'ticket' });
        },
      },
        el('p.small.muted', { style: { marginBottom: '14px' } },
          `${customer.name} 当前门店储值余额为 ${money(store.creditBalance(customer.id))}。`
          + '本次变动将记入账本，历史记录不会被覆盖。'),
        el('div.field', {}, el('label.label', {}, '调整类型'), seg),
        el('div.field', {}, el('label.label', {}, '金额'), amountInput),
        preview,
        el('div.field', {}, el('label.label', {}, '原因'), noteInput),
        el('button.btn.btn-primary.btn-block', { type: 'submit' }, '确认记录')
      );
      const sub = openModal({ title: '调整门店储值', content: form });
      amountInput.focus();
    }

    // "Look further back" rebuilds the list it sits under, twice per tap
    // (once to say Searching…, once with what came back).
    function renderHistory() {
      keepFocus(historyWrap, paintHistory);
    }

    function paintHistory() {
      clear(historyWrap);
      if (!history.length) {
        historyWrap.append(el('p.small.muted', {},
          exhausted ? '暂无消费记录。' : '已查询的月份内暂无消费记录。'));
      } else {
        const rows = el('div.card-list');
        for (const s of history) {
          const refund = isRefund(s);
          const pay = refund ? { icon: 'refund', label: '退款' } : paymentMethodInfo(paymentKindOf(s));
          rows.append(el('button.card-row', {
            type: 'button',
            className: `card-row${s.voidedAt ? ' voided' : ''}`,
            onclick: () => openReceipt(s),
            // The Void badge lives inside the row, which this label replaces.
            'aria-label': [
              `${refund ? '退款单' : '小票'} ${s.number}`,
              receiptMoney(s, s.total),
              s.voidedAt ? '已作废' : null,
            ].filter(Boolean).join('，'),
          },
            el('span.pay-ic', { html: icon(pay.icon, 18, 1.8), title: pay.label }),
            el('span.card-main', {},
              el('span.card-title', {}, `#${s.number}`,
                s.voidedAt && el('span.badge.badge-danger', { style: { marginLeft: '8px' } }, '已作废'),
                refund && el('span.badge.badge-danger', { style: { marginLeft: '8px' } }, '退款')),
              el('span.card-sub', {}, `${formatDay(s.date)} · ${formatTime(s.at)}`)
            ),
            el('span.card-amount', {}, receiptMoney(s, s.total))
          ));
        }
        historyWrap.append(rows);
        // Netted per currency: a history straddling a currency switch must
        // not add euros to dollars under one symbol.
        const nets = new Map();
        for (const s of history.filter((x) => !x.voidedAt)) {
          const cur = s.currency || store.settings.currency;
          nets.set(cur, (nets.get(cur) || 0) + s.total);
        }
        const net = [...nets].map(([cur, total]) => money(total, cur)).join(' + ') || money(0);
        historyWrap.append(el('p.small.muted', { style: { marginTop: '10px' } },
          `已查询月份共 ${history.filter((s) => !isRefund(s)).length} 笔消费 · 净额 ${net}`));
      }
      if (!exhausted) {
        // aria-disabled, not disabled: the press rebuilds this row, and a
        // disabled replacement can't take back the focus the press held.
        historyWrap.append(el('button.btn.btn-ghost.btn-block', {
          type: 'button', style: { marginTop: '10px' },
          'aria-disabled': loading ? 'true' : 'false',
          onclick: () => { if (!loading) loadMore(); },
        }, loading ? '查询中…' : '查看更多历史'));
      }
    }

    async function loadMore() {
      loading = true;
      renderHistory();
      let batch;
      try {
        batch = await store.salesForCustomer(customerId, { fromMonth: nextMonth });
      } catch (err) {
        console.error(err);
        loading = false;
        renderHistory();
        toast('无法读取更早月份的数据，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      history = [...history, ...batch.sales];
      nextMonth = batch.nextMonth;
      exhausted = batch.exhausted;
      loading = false;
      // The card is derived from `history`, so it is repainted when more
      // months land - in place, so the button just pressed keeps its focus.
      renderLoyalty();
      renderHistory();
      // Once there is nothing older to look for, the button that was
      // pressed is gone; keep focus in the sheet rather than on <body>.
      if (!document.activeElement || document.activeElement === document.body) {
        modal.panel.focus({ preventScroll: true });
      }
    }

    function openReceipt(sale) {
      openModal({
        title: `${isRefund(sale) ? '退款单' : '小票'} #${sale.number}`,
        content: el('div', {},
          receiptNode(sale, store),
          el('div.row', { style: { marginTop: '16px' } },
            el('button.btn.btn-ghost.grow', {
              html: icon('printer', 16, 2),
              onclick: () => printReceipt(sale, store),
            }, ' 打印'),
            el('button.btn.btn-ghost.grow', {
              html: icon('share', 16, 2),
              onclick: (e) => handOverReceipt(sale, e.currentTarget),
            }, ` ${shareActionLabel()}`)
          )
        ),
      });
    }

    renderHead();
    renderLoyalty();
    loadMore();
  }

  const node = el('div.view', {},
    el('header.view-head', {},
      el('div', {},
        el('h1.view-title', {}, '客户'),
        el('p.view-sub', {}, '订单关联客户 · 仅保存在您的账户中')
      ),
      el('button.btn.btn-primary', {
        html: icon('plus', 16, 2.2),
        onclick: () => openCustomerForm(),
      }, ' 新增客户')
    ),
    el('div.reg-toolbar', {}, el('div.search-wrap', { html: icon('search', 17, 2) }, searchInput)),
    list
  );

  const onChange = () => renderList();
  store.addEventListener('change', onChange);
  renderList();

  return { node, destroy: () => store.removeEventListener('change', onChange) };
}
