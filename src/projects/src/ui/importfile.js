import { el } from '../lib/dom.js';
import { fieldId } from '../lib/util.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { toast } from './toast.js';
import { openModal } from './modal.js';
import { importBackup } from './backupactions.js';
import { BACKUP_APP, BACKUP_VERSION } from '../lib/backup.js';
import { looksLikeTrello, trelloToProject } from '../lib/trello.js';
import {
  parseCsv, detectColumns, csvToProject, CSV_FIELDS,
} from '../lib/csvimport.js';

/**
 * Import: our own backup, a Trello board's JSON, or a CSV (Asana's export, or
 * any spreadsheet with a header row).
 *
 * Whatever the format, the document goes through the store's own
 * `prepareImportedProject` — fresh ids for everything, and the path-traversal
 * guard on attachment names — so an importer can never write a shape the rest
 * of the app has not seen. And as with backups: **import always creates a new
 * project**. Nothing existing is touched, ever.
 *
 * Every format shows what it found before writing anything, and the same
 * account of it afterwards. Silently dropping a field is worse than refusing
 * the file.
 */

const isJson = (name) => /\.json$/i.test(name);
const isCsv = (name) => /\.(csv|tsv|txt)$/i.test(name);

/** Route a picked file to the importer that understands it. */
export async function importAnyFile(file, btn) {
  const name = String(file?.name ?? '');

  if (/\.zip$/i.test(name)) return importBackup(file, btn);

  if (isCsv(name)) return openCsvImport(file, btn);

  if (isJson(name)) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (err) {
      console.error(err);
      toast('该文件不是有效的 JSON 格式', { icon: 'cloudOff' });
      return null;
    }
    if (data?.app === BACKUP_APP) return importBackup(file, btn);
    if (looksLikeTrello(data)) return openTrelloImport(data, name, btn);
    toast('该 JSON 文件既不是本应用的备份，也不是 Trello 看板数据', { icon: 'cloudOff' });
    return null;
  }

  // No extension to go on: try the content, since a Trello export is often
  // saved without one.
  try {
    const data = JSON.parse(await file.text());
    if (data?.app === BACKUP_APP) return importBackup(file, btn);
    if (looksLikeTrello(data)) return openTrelloImport(data, name, btn);
  } catch { /* not JSON: fall through to the message below */ }

  toast('请选择 .zip / .json 备份文件、Trello 看板 JSON 或 .csv 文件', { icon: 'cloudOff' });
  return null;
}

/**
 * Hand a prepared document to the store by wrapping it in the backup envelope
 * it already knows how to read. One code path in, one set of guarantees.
 */
async function createFromDoc(doc, { archived = false } = {}) {
  return store.importBackup({
    data: {
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt: Date.now(),
      projects: [doc],
      index: [{ name: doc.name, color: doc.color, archived }],
    },
    files: new Map(),
  });
}

/** The lines a preview and a result share. */
function reportLines(report) {
  return [
    `${report.tasks} 个任务`,
    `${report.columns} 个分栏`,
    report.labels ? `${report.labels} 个标签` : null,
    report.members ? `${report.members} 位成员` : null,
    report.milestones ? `${report.milestones} 个里程碑` : null,
    report.checklistItems ? `${report.checklistItems} 项检查清单` : null,
    report.comments ? `${report.comments} 条评论` : null,
    report.archived ? `${report.archived} 个已归档` : null,
    report.skippedRows ? `跳过 ${report.skippedRows} 行（无标题）` : null,
  ].filter(Boolean).join(' · ');
}

function previewDialog({ title, name, report, onConfirm }) {
  const nameId = fieldId('import-name');
  const nameInput = el('input.input', {
    id: nameId, type: 'text', value: name, maxLength: 60,
  });

  const importBtn = el('button.btn.btn-primary', { type: 'button' }, '导入');

  const modal = openModal({
    title,
    dismissOnBack: true,
    content: el('div', {},
      el('div.field', {},
        el('label.label', { htmlFor: nameId }, '新项目名称'),
        nameInput
      ),
      el('div.field', {},
        el('span.label', {}, '导入内容预览'),
        el('p.confirm-message', {}, reportLines(report)),
        report.notes?.length
          ? el('ul.import-notes', {}, report.notes.map((note) => el('li', {}, note)))
          : null
      ),
      el('p.form-hint', {}, '导入将创建一个全新项目，不会修改你现有的任何数据。'),
      el('div.row.row-end', {},
        el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
        importBtn
      )
    ),
  });

  importBtn.addEventListener('click', async () => {
    importBtn.disabled = true;
    const finalName = nameInput.value.trim() || name;
    const pending = toast('正在导入…', { icon: 'upload', duration: 60000 });
    try {
      const summary = await onConfirm(finalName);
      pending.dismiss();
      modal.close();
      showResult(summary, report);
    } catch (err) {
      console.error(err);
      pending.dismiss();
      importBtn.disabled = false;
      toast(err?.message || '无法导入该文件', { icon: 'cloudOff' });
    }
  });

  return modal;
}

/** The same account afterwards, plus anything that failed on the way in. */
function showResult(summary, report) {
  if (!summary?.projects) {
    toast(summary?.failed?.[0]?.error || '未导入任何内容', { icon: 'cloudOff' });
    return;
  }
  const notes = [
    ...(report.notes ?? []),
    summary.missingAttachments
      ? `${summary.missingAttachments} 个附件无法导入`
      : null,
  ].filter(Boolean);

  if (!notes.length) {
    toast(`已导入 ${summary.tasks} 个任务`, { icon: 'check' });
    return;
  }

  const doneBtn = el('button.btn.btn-primary', {}, '完成');
  const modal = openModal({
    title: '导入完成',
    dismissOnBack: true,
    content: el('div', {},
      el('p.confirm-message', {},
        `已成功将 ${summary.tasks} 个任务导入到 ${summary.projects} 个新项目中。`),
      el('span.label', {}, '注意事项'),
      el('ul.import-notes', {}, notes.map((note) => el('li', {}, note))),
      el('div.row.row-end', {}, doneBtn)
    ),
  });
  doneBtn.addEventListener('click', () => modal.close());
}

// ---- Trello ---------------------------------------------------------------

function openTrelloImport(data, filename, btn) {
  const { doc, report } = trelloToProject(data);
  if (!report.tasks && !report.archived) {
    toast('该 Trello 看板中没有卡片', { icon: 'cloudOff' });
    return null;
  }
  if (btn) btn.disabled = false;
  return previewDialog({
    title: '导入 Trello 看板',
    name: doc.name || filename.replace(/\.json$/i, ''),
    report,
    onConfirm: (name) => createFromDoc({ ...doc, name }),
  });
}

// ---- CSV ------------------------------------------------------------------

async function openCsvImport(file, btn) {
  let rows;
  try {
    rows = parseCsv(await file.text());
  } catch (err) {
    console.error(err);
    toast('无法读取该 CSV 文件', { icon: 'cloudOff' });
    return null;
  }
  if (rows.length < 2) {
    toast('CSV 文件至少需要包含表头行和一行任务数据', { icon: 'cloudOff' });
    return null;
  }
  if (btn) btn.disabled = false;

  const headers = rows[0].map((h) => String(h ?? '').trim());
  let mapping = detectColumns(headers);

  const suggestedName = file.name.replace(/\.(csv|tsv|txt)$/i, '').slice(0, 60) || '导入的项目';

  const nameId = fieldId('csv-name');
  const nameInput = el('input.input', {
    id: nameId, type: 'text', value: suggestedName, maxLength: 60,
  });

  const summaryLine = el('p.confirm-message', { role: 'status', 'aria-live': 'polite' });
  const notes = el('ul.import-notes');
  const importBtn = el('button.btn.btn-primary', { type: 'button' }, '导入');

  /* One row per column in the file: what it is called, a sample value so the
     guess can be checked at a glance, and what it becomes. */
  const table = el('div.csv-map');
  headers.forEach((header, index) => {
    const sample = rows.slice(1, 4).map((r) => String(r[index] ?? '').trim()).find(Boolean) ?? '';
    const selectId = fieldId('csv-col');
    const select = el('select.input', {
      id: selectId,
      onchange: () => {
        const value = select.value || null;
        // One field per column: taking a field frees whoever had it.
        if (value) mapping = mapping.map((m) => (m === value ? null : m));
        mapping[index] = value;
        renderMap();
        syncPreview();
      },
    },
      el('option', { value: '', selected: !mapping[index] }, '跳过此列'),
      CSV_FIELDS.map((f) => el('option', {
        value: f.key, selected: mapping[index] === f.key,
      }, f.label))
    );
    table.append(el('div.csv-map-row', {},
      el('div.csv-map-head', {},
        el('label.csv-map-name', { htmlFor: selectId }, header || `第 ${index + 1} 列`),
        sample && el('span.csv-map-sample', { title: sample }, sample)
      ),
      select
    ));
  });

  function renderMap() {
    [...table.querySelectorAll('select')].forEach((select, index) => {
      select.value = mapping[index] ?? '';
    });
  }

  function syncPreview() {
    if (!mapping.includes('title')) {
      summaryLine.textContent = '请选择哪一列作为任务标题，否则无法导入其他内容。';
      notes.replaceChildren();
      importBtn.disabled = true;
      return;
    }
    const { report } = csvToProject(rows, mapping, { name: nameInput.value.trim() || suggestedName });
    importBtn.disabled = report.tasks === 0;
    summaryLine.textContent = report.tasks
      ? reportLines(report)
      : '没有包含标题的数据行，暂无可导入内容。';
    notes.replaceChildren(...(report.notes ?? []).map((note) => el('li', {}, note)));
  }

  const modal = openModal({
    title: '导入 CSV 文件',
    dismissOnBack: true,
    content: el('div.csv-import', {},
      el('div.field', {},
        el('label.label', { htmlFor: nameId }, '新项目名称'),
        nameInput
      ),
      el('div.field', {},
        el('span.label', {}, `${file.name} 中的列映射`),
        table
      ),
      el('div.field', {},
        el('span.label', {}, '导入内容预览'),
        summaryLine,
        notes
      ),
      el('p.form-hint', {}, '导入将创建一个全新项目，不会修改你现有的任何数据。'),
      el('div.row.row-end', {},
        el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
        importBtn
      )
    ),
  });

  nameInput.addEventListener('input', () => syncPreview());
  syncPreview();

  importBtn.addEventListener('click', async () => {
    importBtn.disabled = true;
    const name = nameInput.value.trim() || suggestedName;
    const { doc, report } = csvToProject(rows, mapping, { name });
    const pending = toast('正在导入…', { icon: 'upload', duration: 60000 });
    try {
      const summary = await createFromDoc(doc);
      pending.dismiss();
      modal.close();
      showResult(summary, report);
    } catch (err) {
      console.error(err);
      pending.dismiss();
      importBtn.disabled = false;
      toast(err?.message || '无法导入该文件', { icon: 'cloudOff' });
    }
  });

  return modal;
}
