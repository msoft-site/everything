/**
 * Marking a holder as departed.
 *
 * When someone leaves, three things happen to the cap table at once: vesting
 * stops, unvested options go back to the pool, and a post-termination
 * exercise clock starts on the vested remainder. Doing that one grant at a
 * time loses the whole picture, so this is a two-step wizard in the
 * closeround mold: step one collects the termination date and the per-grant
 * exercise deadlines (contracts vary), step two shows every record about to
 * change, and only then does anything commit - atomically.
 */

import { el, clear, append } from './dom.js';
import { field, flagInvalid } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { forfeitureDestination } from './planform.js';
import { store, isRefusal } from '../lib/store.js';
import {
  grantOutstanding, grantExercised, vestedQuantity, hasVesting, isClosed,
  rsuOutstanding, rsuVested, rsuSettled, exerciseCutoff,
} from '../lib/captable.js';
import { shares as fmtShares, dateLong, countLabel } from '../lib/format.js';
import { todayISO, addDaysISO } from '../lib/util.js';

/** The standard post-termination exercise window. */
const PTE_DAYS = 90;

export function openDepartureFlow(holder, { onDone = null } = {}) {
  const today = todayISO();

  const state = {
    step: 'setup',
    date: today,
    /* grantId -> { exerciseBy, edited }. Deadlines follow the termination
       date until someone types their own - contracts vary per grant. */
    deadlines: new Map(),
  };

  const body = el('div');
  const modal = openModal({ title: `标记 ${holder.name} 离职`, content: body, wide: true });

  const grants = () => store.securities
    .filter((s) => s.kind === 'option' && s.stakeholderId === holder.id && grantOutstanding(s) > grantExercised(s));
  /* Live certificates only. A certificate a transfer or a repurchase has
     closed keeps its schedule for history, and its successors carry whatever
     survived - so counting it here offered the company a buyback of shares
     the holder no longer has, beside a second row for the very same shares
     under the successor's label. */
  const restrictedCerts = () => store.securities
    .filter((s) => s.kind === 'shares' && s.stakeholderId === holder.id
      && hasVesting(s) && !isClosed(s));
  const awards = () => store.securities
    .filter((s) => s.kind === 'rsu' && s.stakeholderId === holder.id && rsuOutstanding(s) > 0);

  /** What the departure does to each grant, on the chosen date. */
  const plan = () => grants().map((grant) => {
    const outstanding = grantOutstanding(grant);
    const exercised = grantExercised(grant);
    // Vesting measured on the termination date against the original
    // schedule, never proposing to cancel options already bought.
    const vested = Math.min(outstanding, vestedQuantity({ ...grant, cancelledDate: '', vestingStoppedAt: '' }, state.date));
    /* A grant whose exercise window had already closed by the termination
       date. Everything unexercised lapsed on that day, vested or not, so
       there is no deadline for this departure to set and nothing for it to
       forfeit on a day the right to exercise was already gone. Proposed
       anyway, the row filled the deadline in with the old expiry - a date
       before the termination - and the Review button then refused the very
       value the sheet had chosen. The expired-grant item on the
       needs-attention list is what clears the lapsed options, dated the day
       the window closed. */
    const cutoff = exerciseCutoff(grant);
    const lapsed = !!cutoff && cutoff < state.date;
    const cancelQty = lapsed ? 0 : Math.max(0, outstanding - Math.max(vested, exercised));
    const vestedLeft = outstanding - cancelQty - exercised;
    /* A recorded deadline is taken as given, empty included: clearing the
       field means this plan gives the holder the grant's full remaining term,
       which is an increasingly common answer. Falling back to the standard
       window whenever the value was falsy quietly re-imposed 90 days on a
       field the user had deliberately emptied - the review step and the
       record that committed both disagreed with what was on screen. */
    const entry = state.deadlines.get(grant.id);
    /* The standard window, unless the grant's own term ends first: the right
       to exercise closes at whichever comes first, so a deadline past the
       expiration never binds. Proposed anyway, the review named a window
       closing weeks after the grant had expired, and the record carried a
       deadline the window note then ignored in favour of the term. */
    const standard = addDaysISO(state.date, PTE_DAYS);
    const deadline = lapsed ? '' : entry
      ? entry.exerciseBy
      : (grant.expires && grant.expires < standard ? grant.expires : standard);
    // A typed deadline the expiration overtakes: still saved, but said.
    const expiresFirst = !!deadline && !!grant.expires && grant.expires < deadline;
    /* A grant dated after the termination cannot be affected by it - there
       was nothing to forfeit on a day the option did not exist. Measured
       anyway, the whole grant read as unvested and the review offered to
       cancel all of it under a forfeiture dated before the grant. The store
       refuses the same; this names the grant before the review does. */
    const granted = grant.grantDate || grant.date || '';
    /* An exercise certificate dated after the proposed deadline: a departure
       recorded after the fact cannot close the window on an exercise that
       already happened inside it. The store refuses the same. */
    const late = deadline && vestedLeft > 0
      ? store.securities
        .filter((c) => c.kind === 'shares' && !c.fromTransferId && c.fromOptionId === grant.id
          && c.date && c.date > deadline)
        .reduce((a, c) => (a && a.date <= c.date ? a : c), null)
      : null;
    /* A departure that cancels anything freezes vesting on its date, and a
       grant without early exercise cannot have exercised more than had
       vested by then. The store refuses the same; this names the grant
       before the review does. */
    const overClaimed = !grant.earlyExercise && cancelQty > 0 && exercised > vested;
    /* Which of the plan's rules the forfeiture is read through. A cancellation
       dated the day the window closes is an expiration to the plan's ledger
       (see forfeitureEvent in lib/captable.js), and a termination dated on
       the grant's last day is exactly that - so the sheet names the rule the
       shares will actually follow, as the cancel sheet does. */
    const event = cutoff && state.date === cutoff ? 'expiration' : 'cancellation';
    return {
      grant, cancelQty, vestedLeft, deadline, granted, late, exercised, vested, overClaimed, expiresFirst,
      lapsed, cutoff, event,
      premature: !!granted && granted > state.date,
    };
  });

  /* RSU awards and reverse-vesting stock, on the same terms: what happens
     to them is real but it is a separate write, so the sheet says what is
     left rather than committing it silently - on the setup step and again
     on the review, which otherwise mentioned neither. */
  function forfeitureNotes() {
    const rsuAwards = awards();
    const certs = restrictedCerts();
    return [
      rsuAwards.length ? el('div', { style: { marginBottom: '12px' } },
        el('h3.card-title', { style: { marginBottom: '4px' } }, 'RSU 授予'),
        rsuAwards.map((a) => {
          const unvested = Math.max(0, rsuOutstanding(a) - Math.max(rsuVested(a, state.date), rsuSettled(a)));
          return el('p.small.muted', { style: { margin: '2px 0' } },
            unvested > 0
              ? `${a.label}：离职时有 ${fmtShares(unvested)} 份未归属单位失效，请单独从该笔授予中注销（注销后${forfeitureDestination(a).they}）。`
              : `${a.label}：截至 ${dateLong(state.date)} 已全部归属，无失效份额。`);
        })) : null,
      certs.length ? el('div', { style: { marginBottom: '12px' } },
        el('h3.card-title', { style: { marginBottom: '4px' } }, '附带反向归属条款的股份'),
        certs.map((c) => {
          const unvested = Math.max(0, c.quantity - vestedQuantity(c, state.date));
          return el('p.small.muted', { style: { margin: '2px 0' } },
            unvested > 0
              ? `${c.label}：有 ${fmtShares(unvested)} 股未归属股份可供公司回购。如需记录回购，请通过股份转让流程单独办理。`
              : `${c.label}：截至 ${dateLong(state.date)} 已全部归属，无需回购。`);
        })) : null,
    ];
  }

  function renderSetup() {
    const rows = plan();

    const dateInput = el('input.input', {
      type: 'date', value: state.date, 'aria-label': '离职日期',
      dataset: { focusKey: 'termination-date' },
      onchange: (e) => {
        state.date = e.target.value || today;
        for (const [id, d] of state.deadlines) if (!d.edited) state.deadlines.delete(id);
        renderSetup();
        body.querySelector('[data-focus-key="termination-date"]')?.focus();
      },
    });

    const grantRows = rows.map((r) => {
      const expiresLine = r.grant.expires ? el('p.small.warn', {
        role: 'status', style: { margin: '-6px 0 4px' }, hidden: !r.expiresFirst,
      }, `${r.grant.label} 将于 ${dateLong(r.grant.expires)} 到期（早于此截止日期），行权窗口届时将随之关闭。`) : null;
      const deadlineInput = el('input.input', {
        type: 'date', value: r.deadline, 'aria-label': `${r.grant.label} 行权截止日期`,
        min: state.date,
        dataset: { focusKey: `deadline:${r.grant.id}` },
        onchange: (e) => {
          state.deadlines.set(r.grant.id, { exerciseBy: e.target.value, edited: true });
          if (expiresLine) expiresLine.hidden = !(e.target.value && r.grant.expires < e.target.value);
        },
      });
      return el('div', { style: { padding: '10px 0', borderTop: '1px solid var(--hairline)' } },
        el('div', { style: { fontWeight: '570', marginBottom: '4px' } },
          `${r.grant.label} · 尚余 ${fmtShares(grantOutstanding(r.grant))} 份有效`),
        r.premature
          ? el('p.small.warn', { style: { margin: '2px 0' } },
            `授予日期为 ${dateLong(r.granted)}，晚于本次离职日期。请调整离职日期或先更正授予记录。`)
          : r.lapsed
            ? el('p.small.warn', { style: { margin: '2px 0' } }, r.cutoff > todayISO()
              ? `${r.grant.label} 的行权窗口将于 ${dateLong(r.cutoff)} 关闭（早于该离职日期），其剩余的 `
                + `${countLabel(r.vestedLeft, '份未行权期权')}届时将自动失效。本次操作不修改该笔期权，窗口关闭后可在“待办事项”中注销（注销后${forfeitureDestination(r.grant, 'expiration').they}）。`
              : `${r.grant.label} 的行权窗口已于 ${dateLong(r.cutoff)} 关闭（早于该离职日期），其剩余的 `
                + `${countLabel(r.vestedLeft, '份未行权期权')}已失效。本次操作不修改该笔期权，请在“待办事项”中办理注销（注销后${forfeitureDestination(r.grant, 'expiration').they}）。`)
            : r.cancelQty > 0
              ? el('p.small.muted', { style: { margin: '2px 0' } },
                `截至 ${dateLong(state.date)} 的 ${countLabel(r.cancelQty, '份未归属期权')}将被注销，并${forfeitureDestination(r.grant, r.event).they}。`)
              : el('p.small.muted', { style: { margin: '2px 0' } }, '所有有效份额均已全部归属。'),
        r.vestedLeft > 0 && !r.premature && !r.lapsed
          ? field(`${r.grant.label} 行权截止日期`, deadlineInput,
            `已归属的 ${countLabel(r.vestedLeft, '份期权')}可在此日期前继续行权。常见期限为离职后 90 天；留空则沿用原期权完整有效期。`)
          : null,
        r.vestedLeft > 0 && !r.premature && !r.lapsed ? expiresLine : null,
        r.late && !r.premature
          ? el('p.small.warn', { style: { margin: '-6px 0 4px' } },
            `${r.late.label} 已于 ${dateLong(r.late.date)} 从该笔期权行权（晚于此截止日期），请将截止日期延后至该日或之后，或留空。`)
          : null,
        r.overClaimed && !r.premature
          ? el('p.small.warn', { style: { margin: '2px 0' } },
            `该笔期权已行权 ${countLabel(r.exercised, '份')}，但截至 ${dateLong(state.date)} 仅归属 ${fmtShares(r.vested)} 份。请调后离职日期或先核对行权记录。`)
          : null);
    });

    append(clear(body), [
      el('p.confirm-message', {},
        '离职当日将停止归属，未归属期权将按所属计划规则注销处理，已归属未行权部分将设定离职后行权截止日期。'),
      field('离职日期', dateInput),
      rows.length
        ? el('div', { style: { marginBottom: '10px' } }, grantRows)
        : el('p.field-hint', { style: { marginBottom: '12px' } },
          '该持股人名下无受影响的期权授予，本操作仅在其档案中记录离职日期。'),
      ...forfeitureNotes(),
      el('button.btn.btn-primary.btn-block', {
        type: 'button', style: { padding: '12px' },
        onclick: () => {
          const refuse = (focusKey, message) => {
            const control = body.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`);
            flagInvalid(control, message);
            control?.focus();
            toast(message, { icon: 'alert' });
          };
          const early = plan().find((r) => r.premature);
          if (early) {
            return refuse('termination-date',
              `${early.grant.label} 授予于 ${dateLong(early.granted)}，晚于本次离职日期`);
          }
          const bad = plan().find((r) => r.vestedLeft > 0 && r.deadline && r.deadline < state.date);
          if (bad) {
            return refuse(`deadline:${bad.grant.id}`,
              `${bad.grant.label}：行权截止日期不能早于离职日期`);
          }
          const late = plan().find((r) => r.late && !r.premature);
          if (late) {
            return refuse(`deadline:${late.grant.id}`,
              `${late.late.label} 已于 ${dateLong(late.late.date)} 从 ${late.grant.label} 行权，晚于当前截止日期`);
          }
          const over = plan().find((r) => r.overClaimed && !r.premature);
          if (over) {
            return refuse('termination-date', `${over.grant.label}：已行权 ${countLabel(over.exercised, '份')}，但截至 ${dateLong(state.date)} 仅归属 ${fmtShares(over.vested)} 份`);
          }
          for (const r of plan()) {
            if (!state.deadlines.has(r.grant.id)) {
              state.deadlines.set(r.grant.id, { exerciseBy: r.deadline, edited: false });
            }
          }
          state.step = 'review';
          render();
        },
      }, '核对离职影响'),
    ]);
  }

  function renderReview() {
    const rows = plan();
    const totalCancelled = rows.reduce((a, r) => a + r.cancelQty, 0);

    const confirmBtn = el('button.btn.btn-danger.btn-block', { style: { padding: '12px' } },
      '确认标记离职');
    const backBtn = el('button.btn.btn-ghost', {
      type: 'button', style: { flex: '1', padding: '12px' },
      onclick: () => { state.step = 'setup'; render(); },
    }, '上一步');
    const shape = (list) => JSON.stringify(list.map((r) => [r.grant.id, r.cancelQty, r.deadline, r.lapsed, r.vestedLeft]));
    confirmBtn.addEventListener('click', async () => {
      if (shape(plan()) !== shape(rows)) {
        toast('核对期间股权架构表已变更，请重新检查确认', { icon: 'alert' });
        render();
        return;
      }
      confirmBtn.disabled = true;
      backBtn.disabled = true;
      state.busy = true;
      try {
        await store.markDeparted(holder.id, {
          date: state.date,
          grants: rows.filter((r) => !r.lapsed).map((r) => ({
            id: r.grant.id,
            cancelQty: r.cancelQty,
            exerciseBy: r.vestedLeft > 0 ? r.deadline : '',
          })),
        });
        const parts = [`已将 ${holder.name} 标记为 ${dateLong(state.date)} 离职`];
        if (totalCancelled > 0) parts.push(`注销 ${countLabel(totalCancelled, '份期权')}`);
        store.logActivity(parts.join('，'), 'logout');
        toast('离职记录已保存');
        modal.close();
        onDone?.();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        state.busy = false;
        confirmBtn.disabled = false;
        backBtn.disabled = false;
      }
    });

    append(clear(body), [
      el('p.confirm-message', {},
        `以 ${dateLong(state.date)} 为离职日将对股权架构表写入以下变更，请在确认前仔细核对。`),
      rows.length ? el('div.table-wrap', {
        tabindex: 0, role: 'region', 'aria-label': '受离职影响的期权列表', style: { margin: '8px 0 16px' },
      },
        el('table.data', { style: { minWidth: '420px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '授予编号'),
            el('th.num', { scope: 'col' }, '注销数量'),
            el('th.num', { scope: 'col' }, '可继续行权'),
            el('th', { scope: 'col' }, '行权截止日'))),
          el('tbody', {}, rows.map((r) => el('tr', {},
            el('td', {}, r.grant.label),
            el('td.num', {}, r.cancelQty > 0
              ? el('div', {},
                el('div', {}, fmtShares(r.cancelQty)),
                el('div.small.muted', { style: { whiteSpace: 'nowrap' } }, forfeitureDestination(r.grant, r.event).they))
              : '-'),
            el('td.num', {}, r.vestedLeft > 0 && !r.lapsed ? fmtShares(r.vestedLeft) : '-'),
            el('td', {}, r.lapsed
              ? el('span.small.muted', {}, `${dateLong(r.cutoff)} ${r.cutoff > todayISO() ? '失效' : '已失效'}`)
              : r.vestedLeft > 0
              ? (r.deadline
                ? el('div', {},
                  el('div', {}, dateLong(r.deadline)),
                  r.expiresFirst
                    ? el('div.small.muted', {}, `${dateLong(r.grant.expires)} 到期（更早）`)
                    : null)
                : '无限制 · 沿用原有效期')
              : '-'))))))
        : el('p.field-hint', {}, '无期权授予受影响，仅在持股人档案中登记离职日期。'),
      ...forfeitureNotes(),
      el('p.field-hint.warn', { style: { margin: '0 0 14px' } },
        rows.some((r) => !r.lapsed && r.vestedLeft > 0)
          ? '确认后将写入正式记录。已归属期权如超过行权截止日仍未行权，将视为已过期。'
          : '确认后将写入正式记录。'),
      el('div.row', {},
        backBtn,
        el('div', { style: { flex: '2' } }, confirmBtn)),
    ]);
  }

  function render() {
    if (state.busy) return;
    if (state.step === 'setup') renderSetup();
    else renderReview();
    modal.panel.scrollTop = 0;
    /* A step swap replaces everything in the panel, the control that asked for
       it included - so keyboard focus lands on the document body, and a screen
       reader is left with nothing to read on the step it just moved to. The
       dialog itself is where to put it back: the next step's own first control
       is "Back", which is not where anyone means to be after pressing forward.
       Harmless on the first render, which openModal's own focus follows. */
    modal.panel.focus({ preventScroll: true });
  }

  render();
}
