/**
 * Recording what you decided about a renewal.
 *
 * The app was good at saying a decision was due and had no way to hear the
 * answer, so the same red row came back every day until the term rolled over
 * — which teaches people to ignore red rows. These are the four real answers,
 * and each one is dated and kept.
 */

import { el, clear, append } from './dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { formatDate, relativeDays, todayISO, addDays, isValidISO, DECISION_LABELS } from '../lib/dates.js';
import { textInput, field } from './bits.js';
import { DOT } from '../lib/util.js';

const OPTIONS = [
  {
    kind: 'notice-given',
    icon: 'mail',
    title: '已发出通知',
    sub: '已告知对方终止或重新商议。当前周期结束后将不再自动顺延。',
  },
  {
    kind: 'renewing',
    icon: 'renew',
    title: '确认续约',
    sub: '明确同意按原条款自动顺延进入下一周期。',
  },
  {
    kind: 'not-renewing',
    icon: 'calendar',
    title: '到期不续',
    sub: '合同在本周期结束后自然终止，无需另行发送通知或签署文件。',
  },
  {
    kind: 'snoozed',
    icon: 'clock',
    title: '暂未决定',
    sub: '设定一个再次提醒的日期，在此之前暂不打扰，到期时将自动重新提醒。',
  },
];

/** openDecisionSheet(contract, info) — info is the contract's renewalInfo. */
export function openDecisionSheet(contract, info) {
  const body = el('div');
  let kind = info.decision?.kind || null;

  const noteInput = textInput({
    value: info.decision?.note || '',
    placeholder: '例如：已邮件通知林知远，对方已确认不再续约',
    maxLength: 500,
  });
  const snoozeUntilLimit = snoozeLimit(info);
  const untilInput = textInput({
    type: 'date',
    value: info.decision?.until || defaultSnooze(info),
    min: addDays(todayISO(), 1),
    max: snoozeUntilLimit,
  });
  const extras = el('div');
  const save = el('button.btn.btn-primary.btn-block');

  function renderExtras() {
    clear(extras);
    if (!kind) return;
    if (kind === 'snoozed') {
      extras.append(field('再次提醒日期', untilInput, {
        hint: !info.date ? null
          : snoozeUntilLimit
            ? `本周期将于 ${formatDate(info.date)} 结束，最晚只能推迟至该日。`
            : `本周期结束日为 ${formatDate(info.date)}。`,
      }));
    }
    extras.append(field('备注（可选）', noteInput, {
      hint: '将随历史周期一同归档，方便日后查阅当时的决策背景。',
    }));
  }

  function renderOptions() {
    clear(list);
    for (const option of OPTIONS) {
      const active = kind === option.kind;
      list.append(el('button.choice', {
        type: 'button',
        className: `choice${active ? ' active' : ''}`,
        'aria-pressed': String(active),
        onclick: () => {
          kind = option.kind;
          renderOptions();
          renderExtras();
          updateSave();
        },
      },
        el('span.choice-ic', { html: icon(option.icon, 17, 2) }),
        el('div.grow.min0', {},
          el('div.choice-title', {}, option.title),
          el('div.choice-sub', {}, option.sub)
        ),
        el('span.choice-mark', { html: active ? icon('done', 18, 2.2) : '' })
      ));
    }
  }

  const list = el('div.choice-list', { role: 'group', 'aria-label': '续约决策' });

  function updateSave() {
    save.textContent = kind ? `记录为“${DECISION_LABELS[kind]}”` : '请选择处理方式';
    save.disabled = !kind;
  }

  save.addEventListener('click', async () => {
    if (!kind) return;
    if (kind === 'snoozed') {
      if (!isValidISO(untilInput.value)) {
        toast('请选择再次提醒的日期', { icon: 'info' });
        untilInput.focus();
        return;
      }
      // The sheet has no form around it, so the range has to be asked for.
      if (!untilInput.reportValidity()) {
        untilInput.focus();
        return;
      }
    }
    save.disabled = true;
    try {
      await store.recordDecision(contract.id, {
        kind,
        note: noteInput.value,
        until: kind === 'snoozed' ? untilInput.value : null,
      });
      modal.close();
      toast(kind === 'snoozed'
        ? `将于 ${formatDate(untilInput.value)} 再次提醒`
        : `已记录：${DECISION_LABELS[kind]}`, { icon: 'check' });
    } catch (err) {
      console.error(err);
      save.disabled = false;
      toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
    }
  });

  renderOptions();
  renderExtras();
  updateSave();

  // The dom helper, not node.append: a null child must vanish, not print.
  append(body, [
    el('p.modal-note', {}, deadlineSentence(contract, info)),
    list,
    extras,
    save,
    info.decision && el('button.btn.btn-ghost.btn-block.btn-danger-ghost', {
      style: { marginTop: '8px' },
      onclick: async () => {
        const ok = await confirmDialog({
          title: '清除此续约决策？',
          message: '该合同将恢复为待处理状态，并重新出现在需要关注的续约列表中。',
          confirmLabel: '清除',
        });
        if (!ok) return;
        try {
          await store.clearDecision(contract.id);
          modal.close();
          toast('已清除续约决策', { icon: 'undo' });
        } catch {
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        }
      },
    }, '清除已记录的决策'),
  ]);

  const modal = openModal({ title: '续约决策', content: body });
  return modal;
}

/**
 * The last day a snooze can still be about this term: once it is over the
 * answer is no longer the user's to give, and "comes back on its own" would be
 * a promise to ask after the renewal already happened. Null when that day has
 * gone, where being asked again is only a reminder to record what happened.
 */
function snoozeLimit(info, today = todayISO()) {
  const earliest = addDays(today, 1);
  return isValidISO(info.date) && info.date >= earliest ? info.date : null;
}

/** Snoozing defaults to just after the notice deadline, or a week out. */
function defaultSnooze(info) {
  const today = todayISO();
  const limit = snoozeLimit(info, today);
  const wanted = isValidISO(info.noticeDate) && info.noticeDaysLeft > 1
    ? addDays(info.noticeDate, -1)
    : addDays(today, 7);
  // A week out is meaningless on something that renews in three days.
  return limit && wanted > limit ? limit : wanted;
}

function deadlineSentence(contract, info) {
  if (!info.date) return '本合同未设定结束日期。';
  const term = `当前周期${info.daysLeft < 0 ? '已于 ' : '将于 '}${formatDate(info.date)}${info.daysLeft < 0 ? ' 结束' : contract.autoRenew ? ' 自动续约' : ' 到期'}`;
  if (!info.noticeDate) return `${term}（${relativeDays(info.daysLeft)}）。`;
  return info.noticeDaysLeft >= 0
    ? `${term}（${relativeDays(info.daysLeft)}）。提前通知截止日为 ${formatDate(info.noticeDate)}。`
    : `${term}（${relativeDays(info.daysLeft)}）。通知截止日（${formatDate(info.noticeDate)}）已过。`;
}

/** "已发出通知 2026年3月4日 · 本周期于 2026年4月12日 结束" for the callout and list rows. */
export function decisionSummary(info) {
  const d = info.decision;
  if (!d) return null;
  // A decision can be recorded against a term that has already run out, so the
  // tense follows the date rather than assuming it is still ahead.
  const past = info.daysLeft !== null && info.daysLeft < 0;
  const termLine = info.date ? `周期${past ? '已于' : '将于'} ${formatDate(info.date)} 结束` : '';
  if (d.kind === 'snoozed') {
    return `已推迟至 ${formatDate(d.until)}${termLine ? `${DOT}${termLine}` : ''}`;
  }
  const label = DECISION_LABELS[d.kind];
  const when = isValidISO(d.date) ? `（${formatDate(d.date)}）` : '';
  if (!info.date) return `${label}${when}`;
  const tail = d.kind === 'renewing' && !past
    ? `将于 ${formatDate(info.date)} 续约`
    : termLine;
  return `${label}${when}${DOT}${tail}`;
}
