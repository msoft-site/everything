import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/modal.js';
import { emptyState, keepFocus } from '../ui/bits.js';
import { store, TRASH_DAYS } from '../lib/store.js';
import { docTotals, fmtMoney } from '../lib/money.js';
import { fmtDate, freqLabel, ruleCompleted, remainingOccurrences } from '../lib/dates.js';

export function recurringView({ navigate }) {
  const root = el('div.view');

  /**
   * Pausing or resuming a schedule saves it, and the store change rebuilds
   * this whole list — destroying the pressed button and dropping keyboard
   * focus to <body>. Remember which row's control held it (by rule and
   * action, because Pause becomes Resume and the accessible name changes
   * with it) and hand focus to the rebuilt one.
   */
  let focusKey = null;
  // Everything else on the page — New schedule above the list, the empty
  // state's own button — is matched by name like every other list, and it
  // also catches the row buttons whose rule is simply gone.
  let restoreRest = () => {};
  const restoreFocus = () => {
    const buttons = [...root.querySelectorAll('.rule-actions .icon-btn')];
    const twin = focusKey && buttons.find((b) => `${b.dataset.rule}:${b.dataset.act}` === focusKey);
    focusKey = null;
    if (twin) {
      twin.focus();
      return;
    }
    restoreRest();
  };

  function render() {
    const had = document.activeElement;
    focusKey = root.contains(had) && had.dataset?.act
      ? `${had.dataset.rule}:${had.dataset.act}`
      : null;
    restoreRest = keepFocus(root);
    clear(root);
    const rules = [...store.recurring].sort((a, b) => (a.nextDue || '').localeCompare(b.nextDue || ''));
    // Counted in one pass: asking the store for every document once per rule
    // re-sorted the whole history for each row on the list.
    const generatedPerRule = new Map();
    for (const d of store.docs()) {
      if (!d.recurringId) continue;
      generatedPerRule.set(d.recurringId, (generatedPerRule.get(d.recurringId) || 0) + 1);
    }

    root.append(el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '定期发票'),
        el('p.page-sub', {}, '按计划周期自动生成发票草稿')),
      el('div.page-actions', {},
        el('button.btn.btn-primary', {
          html: icon('plus', 16, 1.8),
          disabled: store.readOnly,
          title: store.readOnly ? '请重新连接网络后再创建定期计划' : null,
          onclick: () => navigate('#/new/recurring'),
        }, ' 新建定期计划'))));

    if (!rules.length) {
      root.append(emptyState('repeat', '暂无定期发票计划',
        '适用于顾问年费、会员订阅、运维托管等周期性收费：设置一次后，系统将按期自动生成发票草稿供您审核发送。',
        store.readOnly ? null
          : el('button.btn.btn-primary', { onclick: () => navigate('#/new/recurring') }, '创建定期计划')));
      // Deleting the last schedule leaves this page; the button that did it
      // is gone, so focus goes to what stands here now.
      restoreFocus();
      return;
    }

    root.append(el('div.doc-list.card-list', {}, rules.map((r) => {
      const client = store.client(r.clientId);
      const total = docTotals(r).total;
      const generated = generatedPerRule.get(r.id) || 0;
      // Completed is derived from the end condition, so extending it in the
      // editor brings a wound-down schedule back to life.
      const done = ruleCompleted(r);
      const left = remainingOccurrences(r);
      const cap = Math.floor(Number(r.endCount) || 0);
      const state = done ? '已完成' : r.paused ? '已暂停' : '';
      const sub = [
        client ? client.company || client.name : '',
        freqLabel(r.freq),
        done
          ? (r.endMode === 'date' ? `已于 ${fmtDate(r.endDate)} 结束` : '已结束')
          : r.paused ? '' : `下次开票：${fmtDate(r.nextDue)}`,
        // "2 of 6 left" is what tells a retainer winding down from an open one.
        !done && left !== null
          ? (r.endMode === 'count' ? `剩余 ${left} / 共 ${cap} 期` : `剩余 ${left} 期`)
          : '',
        generated ? `已生成 ${generated} 张` : '',
      ].filter(Boolean).join(' · ');
      return el('div.doc-row.rule-row', {},
        el(`span.doc-row-ic${done ? '.rule-done' : ''}`, { html: icon(done ? 'circleCheck' : 'repeat', 17, 1.6) }),
        el('span.doc-row-main', {},
          el('span.doc-row-title', {},
            el('span.doc-row-number', {}, r.name || '定期发票'),
            state && el(`span.status-chip.small.tone-${done ? 'ok' : 'neutral'}`,
              { style: { marginInlineStart: '8px' } }, state)),
          el('span.doc-row-sub', {}, sub)),
        el('span.doc-row-end.rule-end', {},
          el('span.doc-row-amount', {}, fmtMoney(total, r.currency)),
          // Pausing, editing, and deleting a schedule are all writes: on a
          // device showing a saved copy the row says what the schedule does
          // and leaves it at that.
          !store.readOnly && el('span.rule-actions', {},
            // A completed schedule has nothing to pause; extending its end
            // condition in the editor is what restarts it.
            !done && el('button.icon-btn', {
              html: icon(r.paused ? 'play' : 'pause', 16, 1.6),
              'aria-label': r.paused ? `恢复 ${r.name || '定期计划'}` : `暂停 ${r.name || '定期计划'}`,
              title: r.paused ? '恢复' : '暂停',
              dataset: { rule: r.id, act: 'toggle' },
              onclick: async () => {
                try {
                  const resuming = r.paused;
                  await store.saveRecurring({ ...r, paused: !r.paused });
                  toast(resuming ? '已恢复定期计划' : '已暂停定期计划', { icon: resuming ? 'play' : 'pause' });
                  // A resumed schedule whose date already passed should
                  // catch up now rather than at the next reload.
                  if (resuming) {
                    const n = await store.processRecurringDue().catch(() => 0);
                    if (n) toast(`已按计划生成 ${n} 张发票草稿`, { icon: 'repeat' });
                  }
                } catch (err) {
                  console.error(err);
                  toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
                }
              },
            }),
            el('button.icon-btn', {
              html: icon('pencil', 16, 1.6), 'aria-label': `编辑 ${r.name || '定期计划'}`, title: '编辑',
              dataset: { rule: r.id, act: 'edit' },
              onclick: () => navigate(`#/edit-recurring/${r.id}`),
            }),
            el('button.icon-btn', {
              html: icon('trash', 16, 1.6), 'aria-label': `删除 ${r.name || '定期计划'}`, title: '删除',
              dataset: { rule: r.id, act: 'delete' },
              onclick: async () => {
                const ok = await confirmDialog({
                  title: '删除此定期计划？',
                  message: `已生成的发票将继续保留，但不再自动生成新草稿。该计划将移入回收站，可在 ${TRASH_DAYS} 天内恢复。`,
                });
                if (!ok) return;
                try {
                  await store.deleteRecurring(r.id);
                  toast('已将定期计划移入回收站', {
                    icon: 'trash',
                    action: {
                      label: '撤销',
                      onClick: async () => {
                        try {
                          await store.restoreRecurring(r.id);
                          toast('已恢复定期计划', { icon: 'undo' });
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
            }))));
    })));
    restoreFocus();
  }

  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  render();
  return root;
}
