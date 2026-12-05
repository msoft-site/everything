/**
 * The cash drawer sheet: start the day with a float, record cash in and out,
 * and close the day against a physical count.
 *
 * Nothing here gates selling. A day that never gets opened simply has no
 * record, and a day that never gets closed can still be closed the next
 * morning - the flow is offered, not enforced.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { formatMoney, parseAmount } from '../lib/money.js';
import { formatDay, formatTime, todayISO, monthKeyOf, monthKeysInRange } from '../lib/dates.js';
import { overShortLabel } from '../lib/drawer.js';
import { zReportNode, printZReport } from './zreport.js';
import { requirePin } from './pin-gate.js';
import { hasPrinter, kickDrawer, printerSaid } from '../lib/printer.js';
import { plural } from '../lib/util.js';

/** How far back to look for a day left open. */
const OPEN_DAY_LOOKBACK = 14;

/** Days that were started but never closed, oldest first, excluding `date`. */
export async function unclosedDaysBefore(date) {
  const from = new Date(`${date}T12:00`);
  from.setDate(from.getDate() - OPEN_DAY_LOOKBACK);
  const days = await store.drawerDaysInRange(todayISO(from), date).catch(() => []);
  return days.filter((d) => d.date < date && !d.close).reverse();
}

export function openDrawerSheet({ date = todayISO() } = {}) {
  const money = (n) => formatMoney(n, store.settings.currency);
  const body = el('div');
  const modal = openModal({ title: '钱箱管理', content: body });

  async function render() {
    clear(body);
    body.append(el('div.loading', {}, '加载中…'));

    let summary;
    let stale = [];
    try {
      [summary, stale] = await Promise.all([
        store.drawerSummary(date),
        unclosedDaysBefore(date),
      ]);
    } catch (err) {
      console.error(err);
      clear(body);
      body.append(el('div.empty', {}, el('p', {}, '无法读取钱箱状态，请检查网络连接。')));
      return;
    }

    clear(body);
    const isToday = date === todayISO();
    const heading = isToday ? '今日' : formatDay(date);

    /* ---- A day left open earlier: offer to close it from here ---- */
    const staleRows = stale.map((day) => el('button.callout.callout-warn.callout-btn', {
      type: 'button',
      onclick: () => { modal.close(); openDrawerSheet({ date: day.date }); },
    },
      el('span.callout-ic', { html: icon('alert', 16, 2) }),
      el('span', {},
        el('strong', {}, `${formatDay(day.date)} 尚未日结关账`),
        '，请先清点并关账以核对营收。')
    ));

    /* ---- Not started ---- */
    if (!summary.opened) {
      const floatInput = el('input.input.pay-tender', {
        type: 'text', inputmode: 'decimal', placeholder: money(0),
        'aria-label': '开班备用金',
      });
      append(body, [
        ...staleRows,
        el('p.small.muted', { style: { margin: '4px 0 14px' } },
          `${heading}尚未开班启用钱箱。输入放入钱箱的备用金后，系统将据此自动追踪当日应有现金。`),
        el('form', {
          onsubmit: async (e) => {
            e.preventDefault();
            // An empty field is a real answer - plenty of days start with an
            // empty till. A figure that can't be read is not: booking it as
            // zero left the drawer expecting the whole float less than it
            // held, so the night's count came out over by exactly the money
            // that was put in, with nothing on screen saying why.
            const typed = floatInput.value.trim();
            const float = typed ? parseAmount(typed) : 0;
            if (float === null) {
              floatInput.focus();
              toast('请以纯数字输入备用金金额，或留空表示零元', { icon: 'alert' });
              return;
            }
            const btn = e.target.querySelector('button[type=submit]');
            btn.disabled = true;
            try {
              await store.openDrawer({ date, float });
            } catch (err) {
              console.error(err);
              btn.disabled = false;
              toast(err.message === '今日钱箱已开班。' ? err.message
                : '开班失败，请检查网络连接', { icon: 'wifiOff' });
              return;
            }
            toast('今日钱箱已开班', { icon: 'coins' });
            render();
          },
        },
          el('div.field', {}, el('label.label', {}, '开班备用金'), floatInput),
          el('button.btn.btn-primary.btn-block', { type: 'submit' }, '确认开班')
        ),
      ]);
      floatInput.focus();
      return;
    }

    /* ---- Closed: show the Z-report ---- */
    if (summary.closed) {
      const day = { date, openedAt: summary.openedAt, movements: summary.movements, close: summary.close };
      append(body, [
        el('div.callout.callout-accent', {},
          el('span.callout-ic', { html: icon('circleCheck', 16, 2) }),
          el('span', {},
            el('strong', {}, `${heading}已日结关账`), '：',
            `应有 ${money(summary.close.expected)}，${overShortLabel(summary.close.diff, money)}。`)),
        el('div.zreport-wrap', {}, zReportNode(day, store)),
        el('button.btn.btn-ghost.btn-block', {
          type: 'button', html: icon('printer', 16, 2), style: { marginTop: '14px' },
          onclick: () => printZReport(day, store),
        }, ' 打印日结报表'),
      ]);
      return;
    }

    /* ---- Open: the running drawer ---- */
    const line = (label, value, strong = false) => el(`div.trow${strong ? '.trow-total' : ''}`, {},
      el('dt', {}, label), el('dd', {}, value));

    const movements = summary.movements.length
      ? el('div.movement-list', {}, summary.movements.map((m) => el('div.movement-row', {},
        el('span.movement-time', {}, formatTime(m.at)),
        el('span.grow', {}, m.reason || (m.amount > 0 ? '现金存入' : '现金支出')),
        el('span.movement-amount', {
          className: `movement-amount${m.amount < 0 ? ' out' : ''}`,
          // A drawer opened for no sale moved no money: a signed zero would
          // read as though it had.
        }, m.amount === 0 ? '—' : `${m.amount > 0 ? '+' : '−'}${money(Math.abs(m.amount))}`)
      )))
      : null;

    append(body, [
      ...staleRows,
      el('dl.totals.drawer-totals', {},
        line('开班备用金', money(summary.float)),
        line('现金销售', money(summary.cashSales)),
        summary.cashTips > 0 && line('现金小费', money(summary.cashTips)),
        summary.cashRefunds > 0 && line('现金退款', `−${money(summary.cashRefunds)}`),
        summary.paidIn > 0 && line('现金存入', money(summary.paidIn)),
        summary.paidOut > 0 && line('现金支出', `−${money(summary.paidOut)}`),
        line('钱箱应有现金', money(summary.expected), true)
      ),
      movements,
      el('div.row.wrap', { style: { marginBottom: '14px' } },
        el('button.btn.btn-ghost.grow', {
          type: 'button', html: icon('plus', 15, 2.2),
          onclick: async () => { if (await requirePin('记录现金存入')) openMovement(+1); },
        }, ' 现金存入'),
        el('button.btn.btn-ghost.grow', {
          type: 'button', html: icon('minus', 15, 2.2),
          onclick: async () => { if (await requirePin('记录现金支出')) openMovement(-1); },
        }, ' 现金支出'),
        // Only where the drawer can actually be opened from here. Without a
        // printer wired to it there is nothing to pulse, and a button that
        // did nothing would be worse than none.
        hasPrinter() && el('button.btn.btn-ghost.grow', {
          type: 'button', html: icon('coins', 15, 2.2),
          title: '无销售直接打开钱箱',
          onclick: async () => { if (await requirePin('打开钱箱')) openNoSale(); },
        }, ' 开钱箱')
      ),
      el('p.small.muted', { style: { marginBottom: '10px' } },
        `今日 ${summary.salesCount} 笔销售${summary.refundCount ? ` · ${summary.refundCount} 笔退款` : ''}。`),
      el('button.btn.btn-primary.btn-block.charge-btn', {
        type: 'button',
        onclick: async () => { if (await requirePin('日结关账')) openClose(); },
      }, '日结关账'),
    ]);
  }

  /**
   * "No sale": open the drawer to make change, and say so in the history.
   * The record is written first - if the pulse fails the shopkeeper knows why
   * nothing happened, and if the record fails the drawer stays shut rather
   * than opening unaccounted for.
   */
  function openNoSale() {
    const reasonInput = el('input.input', {
      type: 'text', maxLength: 60, placeholder: '例如：换零钱',
      'aria-label': '开箱原因',
    });
    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          await store.recordNoSale({ date, reason: reasonInput.value });
        } catch (err) {
          console.error(err);
          btn.disabled = false;
          toast(/已日结关账|请先开班/.test(err.message || '')
            ? err.message
            : '无法记录操作，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        try {
          await kickDrawer();
        } catch (err) {
          console.error(err);
          // Recorded either way: the note explains an opening that may have
          // been done by hand, which is better than no note at all.
          sub.close();
          toast(`${printerSaid(err)} — 开箱操作已记录`,
            { icon: 'alert', duration: 6000 });
          render();
          return;
        }
        sub.close();
        toast('钱箱已打开 · 已记录为无销售开箱', { icon: 'coins' });
        render();
      },
    },
      el('p.small.muted', { style: { marginBottom: '14px' } },
        '通过小票打印机触发打开钱箱，不产生销售订单。'
        + '本次开箱将记入当日钱箱流水，便于日结核对。'),
      el('div.field', {}, el('label.label', {}, '原因'), reasonInput),
      el('button.btn.btn-primary.btn-block', { type: 'submit' }, '打开钱箱')
    );
    const sub = openModal({ title: '无销售开箱', content: form });
    reasonInput.focus();
  }

  /** Paid in (dir +1) or paid out (dir −1). */
  function openMovement(dir) {
    const amountInput = el('input.input.pay-tender', {
      type: 'text', inputmode: 'decimal', placeholder: money(0),
      'aria-label': dir > 0 ? '存入金额' : '支出金额',
    });
    const reasonInput = el('input.input', {
      type: 'text', maxLength: 60,
      placeholder: dir > 0 ? '例如：补充备用金' : '例如：支付同城快递费',
      'aria-label': '原因',
    });
    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const amount = parseAmount(amountInput.value);
        if (!amount) { amountInput.focus(); toast('请输入金额', { icon: 'alert' }); return; }
        const btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          await store.addCashMovement({ date, amount: dir * amount, reason: reasonInput.value });
        } catch (err) {
          console.error(err);
          btn.disabled = false;
          toast(/已日结关账|请先开班|请输入金额/.test(err.message || '')
            ? err.message
            : '无法记录操作，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        sub.close();
        toast(dir > 0 ? '现金存入已记录' : '现金支出已记录', { icon: 'coins' });
        render();
      },
    },
      el('p.small.muted', { style: { marginBottom: '14px' } },
        dir > 0
          ? '非销售原因放入钱箱的现金。'
          : '非退款原因从钱箱支出的现金。若录入有误，请添加一笔反向记录进行冲销。'),
      el('div.field', {}, el('label.label', {}, '金额'), amountInput),
      el('div.field', {}, el('label.label', {}, '原因'), reasonInput),
      el('button.btn.btn-primary.btn-block', { type: 'submit' }, dir > 0 ? '记录现金存入' : '记录现金支出')
    );
    const sub = openModal({ title: dir > 0 ? '现金存入' : '现金支出', content: form });
    amountInput.focus();
  }

  /** The count. Expected is recomputed by the store when it records the close. */
  async function openClose() {
    let summary;
    try {
      summary = await store.drawerSummary(date);
    } catch (err) {
      console.error(err);
      toast('无法读取钱箱状态，请检查网络连接', { icon: 'wifiOff' });
      return;
    }

    const countedInput = el('input.input.pay-tender', {
      type: 'text', inputmode: 'decimal', placeholder: money(summary.expected),
      'aria-label': '实盘现金',
    });
    const diffRow = el('div.pay-change', { 'aria-live': 'polite' });
    const renderDiff = () => {
      clear(diffRow);
      const counted = parseAmount(countedInput.value);
      if (counted === null) return;
      const diff = Math.round((counted - summary.expected) * 100) / 100;
      diffRow.append(el('span', {
        className: `drawer-diff${diff === 0 ? ' ok' : diff > 0 ? ' over' : ' short'}`,
      }, diff === 0 ? '账实相符' : `${overShortLabel(diff, money)}`));
    };
    countedInput.addEventListener('input', renderDiff);

    const form = el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const counted = parseAmount(countedInput.value);
        if (counted === null) { countedInput.focus(); toast('请输入实盘现金额', { icon: 'alert' }); return; }
        const btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        let day;
        try {
          day = await store.closeDrawer({ date, counted });
        } catch (err) {
          console.error(err);
          btn.disabled = false;
          toast(/已日结关账|尚未开班/.test(err.message || '')
            ? err.message
            : '日结关账失败，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        sub.close();
        toast(`已日结关账 · ${overShortLabel(day.close.diff, money)}`, {
          icon: 'coins', duration: 5000,
        });
        render();
      },
    },
      el('dl.totals.drawer-totals', {},
        el('div.trow', {}, el('dt', {}, '开班备用金'), el('dd', {}, money(summary.float))),
        el('div.trow', {}, el('dt', {}, '现金销售'), el('dd', {}, money(summary.cashSales))),
        summary.cashTips > 0 && el('div.trow', {}, el('dt', {}, '现金小费'), el('dd', {}, money(summary.cashTips))),
        summary.cashRefunds > 0 && el('div.trow', {}, el('dt', {}, '现金退款'), el('dd', {}, `−${money(summary.cashRefunds)}`)),
        summary.paidIn > 0 && el('div.trow', {}, el('dt', {}, '现金存入'), el('dd', {}, money(summary.paidIn))),
        summary.paidOut > 0 && el('div.trow', {}, el('dt', {}, '现金支出'), el('dd', {}, `−${money(summary.paidOut)}`)),
        el('div.trow.trow-total', {}, el('dt', {}, '钱箱应有现金'), el('dd', {}, money(summary.expected)))
      ),
      el('div.field', {}, el('label.label', {}, '钱箱实盘现金'), countedInput),
      diffRow,
      el('button.btn.btn-primary.btn-block.charge-btn', { type: 'submit' }, '确认日结关账')
    );
    const sub = openModal({ title: `${date === todayISO() ? '今日' : formatDay(date)}日结关账`, content: form });
    countedInput.focus();
  }

  render();
  return modal;
}

/** Past closes for a range, newest first - the Reports view browses these. */
export async function closedDaysInRange(fromISO, toISO) {
  const keys = monthKeysInRange(fromISO, toISO);
  if (!keys.some((k) => store.drawerMonths.includes(k))) return [];
  const days = await store.drawerDaysInRange(fromISO, toISO);
  return days.filter((d) => d.close);
}

/** A read-only Z-report dialog, for a day picked out of Reports. */
export function openZReport(day) {
  const body = el('div', {},
    el('div.zreport-wrap', {}, zReportNode(day, store)),
    el('button.btn.btn-ghost.btn-block', {
      type: 'button', html: icon('printer', 16, 2), style: { marginTop: '14px' },
      onclick: () => printZReport(day, store),
    }, ' 打印日结报表')
  );
  return openModal({ title: `日结报表 · ${formatDay(day.date)}`, content: body, wide: true });
}

/** Whether a date's drawer has been started (for the register's badge). */
export async function drawerStartedOn(date = todayISO()) {
  if (!store.drawerMonths.includes(monthKeyOf(date))) return false;
  return !!(await store.drawerDay(date).catch(() => null));
}
