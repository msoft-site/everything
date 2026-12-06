/**
 * Retention review: archived candidates past the configured window,
 * each with a one-click export and an individually confirmed purge.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { avatar, downloadFile } from './components.js';
import { confirmDialog, openModal } from './modal.js';
import { toast } from './toast.js';
import { retentionDue } from '../core/retention.js';
import { candidateExport } from '../core/transfer.js';
import { relativeDays, todayISO } from '../lib/dates.js';
import { fileSlug, plural } from '../lib/format.js';

function exportCandidate(ctx, candidate) {
  const payload = candidateExport(ctx.store.state, candidate.id);
  downloadFile(`candidate-${fileSlug(candidate.name)}-${todayISO()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  toast(`已导出 ${candidate.name} 的数据`);
}

/** Profile-level export button handler, shared with the review list. */
export { exportCandidate };

export function openRetentionReview(ctx) {
  const { store } = ctx;
  const body = el('div', { style: { display: 'contents' } });

  function render() {
    const due = retentionDue(store.state);
    if (due.length === 0) {
      body.replaceChildren(
        el('p', { class: 'confirm-message' }, '一切正常，暂无超过保留期限的归档候选人。'),
        el('div', { class: 'modal-footer no-pad' }, el('span', { class: 'grow' }), el('button', { class: 'btn btn-primary', onClick: () => modal.close() }, '完成'))
      );
      return;
    }
    body.replaceChildren(
      el(
        'p',
        { class: 'confirm-message' },
        `有 ${due.length} 位已归档候选人已超过 ${store.state.settings.retentionMonths} 个月的数据保留期限。请先导出需要留存的记录，再执行删除。每次删除均需确认，且会同步移除其面试、评分卡、Offer 与附件。`
      ),
      el(
        'div',
        { class: 'row-list retention-list' },
        due.map(({ candidate, archivedAt }) => {
          const job = store.state.jobs.find((j) => j.id === candidate.jobId);
          return el(
            'div',
            { class: 'item-row' },
            avatar(candidate.name),
            el(
              'div',
              { class: 'item-main' },
              el('div', { class: 'item-title' }, candidate.name),
              el('div', { class: 'item-sub' }, `${job?.title ?? '未知职位'} · 归档于 ${relativeDays(archivedAt)}`)
            ),
            el(
              'button',
              { class: 'btn btn-sm', onClick: () => exportCandidate(ctx, candidate) },
              icon('download', 14),
              '导出'
            ),
            el(
              'button',
              {
                class: 'btn btn-sm btn-danger',
                // Disabled across the confirm: the list underneath stays
                // clickable, and a double-click on these small buttons
                // stacked two dialogs for the same person — confirming
                // one left the other asking to delete a deleted record.
                onClick: async (e) => {
                  const button = e.currentTarget;
                  button.disabled = true;
                  const ok = await confirmDialog({
                    title: `删除 ${candidate.name}？`,
                    message: '其个人档案、历史记录、面试、评分卡、Offer 与附件将被永久移除，此操作无法撤销。',
                    confirmLabel: '永久删除',
                    danger: true,
                  });
                  if (!ok) {
                    button.disabled = false;
                    return;
                  }
                  try {
                    await store.deleteCandidate(candidate.id);
                    toast(`已删除 ${candidate.name}`);
                    render();
                  } catch (err) {
                    button.disabled = false;
                    toast(err.message, 'error');
                  }
                },
              },
              icon('trash', 14),
              '删除'
            )
          );
        })
      ),
      el('div', { class: 'modal-footer no-pad' }, el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '关闭'))
    );
  }

  const modal = openModal({ title: '数据保留期清理审核', wide: true, content: body });
  render();
}
