/**
 * Add or edit one obligation. Shared by the contract detail page and the
 * global Obligations view, so a duty is created and corrected the same way
 * wherever it is found.
 */

import { el, clear } from './dom.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store, REPEAT_OPTIONS, repeatAnchor } from '../lib/store.js';
import { field, textInput, select, formSnapshot } from './bits.js';

const OWNERS = [
  { value: 'us', label: '我方' },
  { value: 'them', label: '对方' },
  { value: 'mutual', label: '双方' },
];

const ENDS = [
  { value: 'contract', label: '合同结束时' },
  { value: 'date', label: '指定截止日期' },
  { value: 'count', label: '履行指定次数后' },
];

/** openObligationForm({ contract, obligation?, onSaved? }) */
export function openObligationForm({ contract, obligation = null, onSaved = null }) {
  const isEdit = !!obligation;
  const text = textInput({
    value: obligation?.text || '', required: true, maxLength: 200,
    placeholder: '例如：收到发票后 30 日内付款',
  });
  const owner = select(OWNERS, obligation?.owner || 'us');
  const due = textInput({ type: 'date', value: obligation?.due || '' });

  /* Repeat: the most common obligation in a contract is a repeating one, and
     the alternative was twelve near-identical rows nobody would create. */
  const existing = obligation?.repeat || null;
  const repeat = select(REPEAT_OPTIONS, existing?.every || 'none');
  const endKind = select(ENDS,
    existing?.until ? 'date' : existing?.count ? 'count' : 'contract');
  const untilInput = textInput({ type: 'date', value: existing?.until || '' });
  const countInput = textInput({
    type: 'number', max: '240', inputmode: 'numeric',
    value: existing?.count ?? 12,
  });
  const repeatWrap = el('div');
  const doneCount = obligation?.history?.length || 0;
  /*
   * Which occurrence the date on screen is, the same way normalizeObligation
   * works it out: the one after the completed ones, except on a series that has
   * already finished, where it is the last one completed. Everything the form
   * derives — the anchor it saves, the smallest count that still contains it —
   * hangs off this, and getting it wrong by one leaves a series that repeats a
   * date it has already been through.
   */
  const liveIndex = obligation?.done && doneCount ? doneCount - 1 : doneCount;
  /*
   * A series that has run its course: the date on screen is the last one
   * completed, not a next one, and the form says so. Saving it with room to
   * run again — a bigger count, a later last date — brings the next
   * occurrence back (reopenedSeries, in the store).
   */
  const finished = !!obligation?.done && !!obligation?.repeat && doneCount > 0;
  const dueLabelText = () => (repeat.value === 'none' ? '截止日期（可选）'
    : finished ? '最后一次截止日期' : '下次截止日期');

  /*
   * The end condition is one of three, and only the chosen one is on screen —
   * so its bounds have to be applied as it appears. Left blank it used to save
   * as no end condition at all: "on a date" with no date, or "after a number
   * of times" with the number cleared, both became a series that never ends.
   * A last occurrence before the next one due, or a count already reached,
   * were accepted just as quietly and finished the series before it ran.
   */
  function syncRepeatBounds() {
    untilInput.required = repeat.value !== 'none' && endKind.value === 'date';
    countInput.required = repeat.value !== 'none' && endKind.value === 'count';
    untilInput.min = due.value || '';
    // The count has to still contain the occurrence on screen.
    countInput.min = String(liveIndex + 1);
  }

  function renderRepeat() {
    clear(repeatWrap);
    syncRepeatBounds();
    if (repeat.value === 'none') return;
    const completed = `已完成 ${doneCount} 次`;
    repeatWrap.append(field('重复截止条件', endKind, {
      hint: finished
        ? `${completed}，该周期序列已结束。如放宽上限，将自动安排下一次履约。`
        : doneCount
          ? `${completed}；上方日期为下一次到期日。`
          : '系统每次仅展示并追踪下一次待履约节点。',
    }));
    if (endKind.value === 'date') repeatWrap.append(field('最后一次不晚于', untilInput));
    if (endKind.value === 'count') {
      repeatWrap.append(field('总履行次数', countInput, {
        hint: finished
          ? `自首次起算，目前已完结 ${doneCount} 次；调大该数值即可继续安排下一次。`
          : doneCount
            ? `自首次起算，必须大于已完成的 ${doneCount} 次。`
            : null,
      }));
    }
  }
  repeat.addEventListener('change', renderRepeat);
  endKind.addEventListener('change', renderRepeat);
  renderRepeat();

  const save = el('button.btn.btn-primary.btn-block', { type: 'submit' },
    isEdit ? '保存修改' : '添加履约义务');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      // A repeat is a schedule, and a schedule needs a first date to count from.
      if (repeat.value !== 'none' && !due.value) {
        due.setCustomValidity('重复性履约义务必须设置首次截止日期');
        form.reportValidity();
        return;
      }
      save.disabled = true;
      const data = {
        text: text.value,
        owner: owner.value,
        due: due.value || null,
        repeat: repeat.value === 'none' ? null : {
          every: repeat.value,
          // Anchored so the completed occurrences still line up behind the
          // date shown, and future ones follow from the corrected date. The
          // existing anchor is kept while it still explains that date, so a
          // month-end schedule survives being saved from a February.
          anchor: repeatAnchor(due.value, repeat.value, liveIndex, existing),
          until: endKind.value === 'date' ? untilInput.value || null : null,
          count: endKind.value === 'count' ? Number(countInput.value) || null : null,
          contractEnd: endKind.value === 'contract',
        },
      };
      try {
        if (isEdit) {
          await store.setObligation(contract.id, obligation.id, data);
        } else {
          await store.addObligations(contract.id, [data]);
        }
        modal.close();
        toast(isEdit ? '履约义务已更新' : '履约义务已添加');
        onSaved?.();
      } catch (err) {
        console.error(err);
        save.disabled = false;
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    field('义务内容', text),
    el('div.field-row', {},
      field('责任方', owner, { grow: true }),
      field(dueLabelText(), due, { grow: true })
    ),
    field('重复频率', repeat),
    repeatWrap,
    save
  );

  // The due-date label depends on the cadence, and an "end before start"-style
  // validity message has to clear when either input changes.
  const dueLabel = form.querySelector(`label[for="${due.id}"]`);
  const syncDue = () => {
    due.setCustomValidity('');
    // The last occurrence is bounded by the next one due, which can be edited
    // after the repeat fields were drawn.
    syncRepeatBounds();
    if (dueLabel) dueLabel.textContent = dueLabelText();
  };
  repeat.addEventListener('change', syncDue);
  due.addEventListener('input', syncDue);

  const initial = formSnapshot(form);
  const modal = openModal({
    title: isEdit ? '编辑履约义务' : '添加履约义务',
    content: form,
    beforeClose: () => formSnapshot(form) === initial || confirmDialog({
      title: isEdit ? '放弃未保存的更改？' : '放弃添加此义务？',
      message: '您填写的内容尚未保存。',
      confirmLabel: '放弃',
    }),
  });
  return modal;
}
