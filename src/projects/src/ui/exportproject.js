import { el } from '../lib/dom.js';
import { fieldId, formatBytes } from '../lib/util.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { toast } from './toast.js';
import { openModal } from './modal.js';
import { radioGroupKeys } from './bits.js';
import { downloadBlob } from './backupactions.js';
import { canSaveFiles, saveToPuter } from '../lib/puterui.js';
import { projectMarkdown, projectCsv } from '../lib/exportdocs.js';
import { doneColumnIds } from '../lib/board.js';
import { matchesFilter, isFilterActive } from '../lib/filters.js';
import { filterFor } from './filterbar.js';
import { todayISO } from '../lib/dates.js';

/**
 * Export one project in a shape something other than this app can read.
 *
 * The backup zip is still the restorable thing, and it is offered here beside
 * the two readable ones so there is a single answer to "get this out". The
 * dialog is also where the filter is faced honestly: exporting from a filtered
 * board silently sending 42 of 118 tasks would be a mistake nobody notices
 * until the email is sent.
 */

/* The day the file was made, in the user's own timezone: toISOString() is UTC,
   which names a backup taken on Friday evening in the Americas after Saturday.
   Every other date in the app is local (see lib/dates.js). */
const stamp = () => todayISO();

const safeSlug = (name) => String(name || 'project')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';

const FORMATS = [
  {
    value: 'md',
    label: 'Markdown 文档',
    sub: '易于阅读的文档格式：包含项目简介、里程碑及按分栏排列的任务',
    ext: 'md',
    type: 'text/markdown',
  },
  {
    value: 'csv',
    label: '电子表格 (CSV)',
    sub: '每行一条任务，包含适合表格软件处理的扁平字段',
    ext: 'csv',
    type: 'text/csv',
  },
  {
    value: 'zip',
    label: '完整备份 (.zip)',
    sub: '包含所有数据与附件，仅本应用可读取恢复',
    ext: 'zip',
    type: 'application/zip',
  },
];

export async function openExportProject(projectId) {
  const entry = store.projectEntry(projectId);
  let doc = store.getDoc(projectId);
  if (!doc) {
    try {
      doc = await store.loadProject(projectId);
    } catch (err) {
      console.error(err);
      toast('无法读取该项目，请检查网络连接', { icon: 'cloudOff' });
      return null;
    }
  }

  const filter = filterFor(projectId);
  const filtered = doc.tasks.filter((t) => matchesFilter(t, filter, {
    doneIds: doneColumnIds(doc), today: todayISO(),
  }));
  const hasFilter = isFilterActive(filter);

  let format = 'md';
  let onlyFiltered = hasFilter;

  const formatGroup = el('div.template-list', { role: 'radiogroup', 'aria-label': '导出格式' });
  function renderFormats() {
    formatGroup.replaceChildren(...FORMATS.map((f) => {
      const selected = f.value === format;
      return el('div.template-row', { className: `template-row${selected ? ' selected' : ''}` },
        el('button.template-pick', {
          type: 'button',
          role: 'radio',
          'aria-checked': selected ? 'true' : 'false',
          tabindex: selected ? 0 : -1,
          onclick: () => { format = f.value; renderFormats(); syncScope(); },
        },
          el('span.template-name', {}, f.label),
          el('span.template-sub', {}, f.sub)
        )
      );
    }));
  }
  renderFormats();
  radioGroupKeys(formatGroup, '.template-pick');

  const scopeId = fieldId('export-scope');
  const scopeBox = el('input', {
    id: scopeId,
    type: 'checkbox',
    checked: onlyFiltered,
    onchange: () => { onlyFiltered = scopeBox.checked; syncScope(); },
  });

  const scopeNote = el('p.form-hint');
  const scopeCheck = el('label.row.export-check', { htmlFor: scopeId }, scopeBox,
    el('span', {}, `仅导出当前筛选出的 ${filtered.length} 个任务`));
  const scopeField = el('div.field.export-scope', {}, scopeCheck, scopeNote);

  function tasksToExport() {
    return onlyFiltered ? filtered : doc.tasks;
  }

  function syncScope() {
    // The backup is the whole project by definition; a filtered restore point
    // would be a trap.
    const backup = format === 'zip';
    scopeBox.disabled = backup || !hasFilter;
    scopeField.hidden = backup;
    /* With nothing filtered on screen there is nothing to narrow to, and a
       disabled tickbox reading "only the 15 tasks the current filter shows"
       names a filter that is not there. The note below still says exactly
       what will go out. */
    scopeCheck.hidden = !hasFilter;
    const n = tasksToExport().length;
    const total = doc.tasks.length;
    scopeNote.textContent = !hasFilter
      ? `共 ${total} 个任务（整个项目）`
      : onlyFiltered
        ? `导出 ${n} / ${total} 个任务（已应用筛选）`
        : `导出全部 ${total} 个任务（忽略当前筛选）`;
  }
  if (!hasFilter) onlyFiltered = false;
  scopeBox.checked = onlyFiltered;
  syncScope();

  async function build() {
    const spec = FORMATS.find((f) => f.value === format);
    const base = `${safeSlug(entry?.name ?? doc.name)}-${stamp()}`;
    if (format === 'zip') {
      const bundle = await store.exportBundle([projectId]);
      return {
        blob: bundle.blob,
        filename: `${base}.zip`,
        note: bundle.missing
          ? `。另有 ${bundle.missing} 个附件无法读取`
          : '',
      };
    }
    const tasks = tasksToExport();
    const text = format === 'md'
      ? projectMarkdown(doc, { tasks, name: entry?.name ?? doc.name })
      : projectCsv(doc, { tasks, name: entry?.name ?? doc.name });
    return {
      blob: new Blob([text], { type: `${spec.type};charset=utf-8` }),
      filename: `${base}.${spec.ext}`,
      note: onlyFiltered && hasFilter ? `（${tasks.length}/${doc.tasks.length} 个任务）` : '',
    };
  }

  async function run(toPuter, button) {
    button.disabled = true;
    try {
      const { blob, filename, note } = await build();
      if (toPuter) {
        const saved = await saveToPuter(blob, filename);
        if (!saved) return; // the picker was dismissed; nothing to report
        toast(`已保存至 ${saved.path}${note}`, { icon: 'cloud' });
      } else {
        downloadBlob(blob, filename);
        toast(`已下载 ${filename}（${formatBytes(blob.size)}）${note}`, { icon: 'download' });
      }
      modal.close();
    } catch (err) {
      console.error(err);
      toast('导出失败，请检查网络连接', { icon: 'cloudOff' });
    } finally {
      button.disabled = false;
    }
  }

  const downloadBtn = el('button.btn.btn-primary', {
    type: 'button',
    html: icon('download', 15, 2),
    onclick: () => run(false, downloadBtn),
  }, ' 下载');

  const puterBtn = canSaveFiles() && el('button.btn.btn-ghost', {
    type: 'button',
    html: icon('cloud', 15, 2),
    onclick: () => run(true, puterBtn),
  }, ' 保存到本地空间…');

  const modal = openModal({
    title: `导出「${entry?.name ?? '项目'}」`,
    dismissOnBack: true,
    content: el('div', {},
      el('div.field', {}, el('span.label', {}, '导出格式'), formatGroup),
      scopeField,
      el('p.form-hint', {}, '如需打印看板、列表或时间线，请直接在对应视图中使用浏览器的打印功能。'),
      el('div.row.row-end', {},
        el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
        puterBtn || null,
        downloadBtn
      )
    ),
  });
  return modal;
}
