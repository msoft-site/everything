/**
 * Attach a customer at checkout: search-or-create in one box, never blocking
 * the fast path. Typing filters the directory by name, phone, or email; when
 * nothing matches exactly, the same text is one tap from becoming a new
 * customer - the cashier never leaves the sheet.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { formatMoney } from '../lib/money.js';
import { matches, initialOf, plural } from '../lib/util.js';

const MAX_ROWS = 8;

export function openCustomerPicker({ onPick }) {
  let query = '';
  let creating = false;

  const searchInput = el('input.input.search-input', {
    type: 'search', placeholder: '姓名、手机号或邮箱',
    'aria-label': '搜索或新增客户',
    oninput: () => { query = searchInput.value; render(); },
  });
  const results = el('div.card-list', { style: { marginTop: '12px' } });
  /** Outside the list, so the rows keep their own hairlines between them. */
  const foot = el('p.small.muted', { style: { margin: '0 4px' } });

  const pick = (customer) => {
    onPick(customer);
    modal.close();
  };

  async function createFromQuery() {
    if (creating) return;
    creating = true;
    let customer;
    try {
      customer = await store.addCustomer({ name: query });
    } catch (err) {
      console.error(err);
      creating = false;
      toast(err.message === '请填写客户姓名。' ? err.message
        : '无法添加客户，请检查网络连接', { icon: 'wifiOff' });
      return;
    }
    creating = false;
    toast(`已添加客户「${customer.name}」`, { icon: 'circleCheck' });
    pick(customer);
  }

  function render() {
    clear(results);
    clear(foot);
    const q = query.trim();
    const all = store.customers
      .filter((c) => matches(c.name, q) || matches(c.phone, q) || matches(c.email, q))
      .sort((a, b) => a.name.localeCompare(b.name));
    const isExact = (c) => c.name.toLowerCase() === q.toLowerCase();
    // The row the cashier typed in full cannot be the one the page cap cuts.
    // Sorted by name, a directory holding "Maria Sanchez" alongside eight
    // "<first name> Maria Sanchez" pushed the exact match off the end of the
    // list - and the create row below, which only ever looked at the rows
    // that fit, then offered to make a second Maria Sanchez. Attaching that
    // one splits her history across two records, quietly.
    const exact = q ? all.findIndex(isExact) : -1;
    if (exact > 0) all.unshift(...all.splice(exact, 1));
    const found = all.slice(0, MAX_ROWS);

    for (const c of found) {
      // The balance is half the reason to attach somebody at the till, so the
      // row says it rather than making the cashier attach and then find out.
      const balance = store.creditBalance(c.id);
      results.append(el('button.card-row', {
        type: 'button', onclick: () => pick(c),
        'aria-label': [`关联客户 ${c.name}`, balance ? `门店储值 ${formatMoney(balance, store.settings.currency)}` : null]
          .filter(Boolean).join('，'),
      },
        el('span.user-avatar.customer-avatar', {}, initialOf(c.name)),
        el('span.card-main', {},
          el('span.card-title', {}, c.name),
          el('span.card-sub', {}, [c.phone, c.email].filter(Boolean).join(' · ') || c.note || '')
        ),
        balance ? el('span.badge.badge-credit', {
          html: icon('ticket', 12, 2.2),
        }, ` ${formatMoney(balance, store.settings.currency)}`) : null
      ));
    }

    if (!found.length && !q) {
      results.append(el('p.small.muted', { style: { padding: '10px 4px' } },
        store.customers.length
          ? '输入关键词搜索客户。'
          : '暂无客户。输入姓名即可添加第一位客户。'));
    }

    // The create action rides under the results whenever there's a name
    // typed that isn't already an exact match - anywhere in the directory,
    // not merely among the rows on screen.
    if (q && !all.some(isExact)) {
      results.append(el('button.card-row', {
        type: 'button', onclick: createFromQuery,
      },
        el('span.pay-ic', { html: icon('plus', 18, 2) }),
        el('span.card-main', {},
          el('span.card-title', {}, `添加「${q}」为新客户`),
          el('span.card-sub', {}, '手机号和邮箱可稍后补充'))
      ));
    }

    // A cut list says so. Silently showing eight of eleven reads as "she
    // isn't in here", which is the one thing it doesn't mean. With nothing
    // typed the eight are a starting page of the directory, not matches.
    if (all.length > found.length) {
      foot.append(el('span', {}, q
        ? `显示前 ${found.length} 条（共 ${all.length} 条匹配），继续输入以缩小范围。`
        : `显示前 ${found.length} 位（共 ${all.length} 位客户），输入关键词查找。`));
    }
  }

  const modal = openModal({
    title: '关联客户',
    content: el('div', {},
      el('div.search-wrap', { html: icon('search', 17, 2) }, searchInput),
      results,
      foot
    ),
  });
  render();
  searchInput.focus();
  return modal;
}
