import { el } from '../lib/dom.js';
import { fieldId } from '../lib/util.js';
import { store, normalizeWipLimit, normalizeArchiveDays } from '../lib/store.js';
import { doneColumnIds, columnTasks } from '../lib/board.js';
import { AUTO_ARCHIVE_CHOICES } from '../lib/columns.js';
import { openModal } from './modal.js';

/**
 * What a column holds about itself: a WIP limit, and — on a done column — an
 * age at which finished work archives itself.
 *
 * Both are optional and both are honest about what they do: the limit is
 * shown, never enforced, and the archive rule says when it runs and that
 * nothing is deleted.
 */
export function openColumnSettings(projectId, columnId) {
  const doc = store.getDoc(projectId);
  const column = doc?.columns.find((c) => c.id === columnId);
  if (!column) return null;

  const isDone = doneColumnIds(doc).has(column.id);
  const count = columnTasks(doc.tasks, column.id).length;

  const wipId = fieldId('col-wip');
  const wipInput = el('input.input', {
    id: wipId,
    type: 'number',
    min: 1,
    max: 999,
    step: 1,
    inputmode: 'numeric',
    placeholder: '不限',
    value: normalizeWipLimit(column.wipLimit) ?? '',
  });

  const wipHint = el('p.form-hint');
  function syncWipHint() {
    const limit = normalizeWipLimit(wipInput.value);
    wipHint.textContent = limit === null
      ? '分栏标题仅显示普通计数；留空表示不设上限。'
      : count > limit
        ? `分栏标题将显示 ${count} / ${limit} 并以警示色提醒，但不会阻止拖入新任务。`
        : `分栏标题将显示 ${count} / ${limit}，超出时显示警示提醒，但不会阻止拖入新任务。`;
  }
  wipInput.addEventListener('input', syncWipHint);
  syncWipHint();

  const archiveId = fieldId('col-archive');
  const archiveSelect = el('select.input', {
    id: archiveId,
    disabled: !isDone,
    // A control that cannot be used says why, as the disabled filter facets do.
    title: isDone ? null : '仅已完成分栏支持自动归档任务',
  }, AUTO_ARCHIVE_CHOICES.map((choice) => el('option', {
    value: choice.value === null ? '' : String(choice.value),
    selected: (normalizeArchiveDays(column.autoArchiveDays) ?? null) === choice.value,
  }, choice.label)));

  const archiveHint = el('p.form-hint');
  function syncArchiveHint() {
    if (!isDone) {
      archiveHint.textContent = '仅已完成分栏可自动归档任务，请先将该分栏设为「已完成分栏」。';
      return;
    }
    const days = normalizeArchiveDays(archiveSelect.value);
    archiveHint.textContent = days === null
      ? '已完成的任务将保留在此分栏中，直到你手动归档。'
      : `在此分栏停留满 ${days} 天的任务会在打开项目时自动归档。归档任务不会被删除，且系统会提示已归档内容。`;
  }
  archiveSelect.addEventListener('change', syncArchiveHint);
  syncArchiveHint();

  const form = el('form', {
    onsubmit: (e) => {
      e.preventDefault();
      store.updateColumn(projectId, column.id, {
        wipLimit: normalizeWipLimit(wipInput.value),
        autoArchiveDays: isDone ? normalizeArchiveDays(archiveSelect.value) : null,
      });
      modal.close();
    },
  },
    el('div.field', {},
      el('label.label', { htmlFor: wipId }, '在制品数量上限 (WIP)'),
      wipInput,
      wipHint
    ),
    el('div.field', {},
      el('label.label', { htmlFor: archiveId }, '自动归档已完成任务'),
      archiveSelect,
      archiveHint
    ),
    el('div.row.row-end', {},
      el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
      el('button.btn.btn-primary', { type: 'submit' }, '保存')
    )
  );

  const modal = openModal({
    title: `「${column.name}」分栏设置`,
    content: form,
    dismissOnBack: true,
  });
  return modal;
}
