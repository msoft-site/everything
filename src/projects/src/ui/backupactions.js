import { el } from '../lib/dom.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { toast } from './toast.js';
import { openModal, confirmDialog } from './modal.js';
import { parseBackupFile, describeBackup, validateBackup } from '../lib/backup.js';
import { formatBytes } from '../lib/util.js';
import { todayISO } from '../lib/dates.js';
import { canSaveFiles, saveToPuter } from '../lib/puterui.js';

/** Hand a blob to the browser as a download. */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  // Long enough for the download to start on any browser.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* The day the file was made, in the user's own timezone: toISOString() is UTC,
   which names a backup taken on Friday evening in the Americas after Saturday.
   Every other date in the app is local (see lib/dates.js). */
const stamp = () => todayISO();

const safeSlug = (name) => String(name || 'project')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';

/**
 * Export everything (or one project), with or without attachment blobs.
 * The zip is the restorable shape; the plain JSON is the readable one, and
 * the UI says which is which rather than quietly dropping files.
 */
export async function exportBackup(btn, {
  ids = null, withAttachments = true, name = null, toPuter = false,
} = {}) {
  if (btn) btn.disabled = true;
  try {
    const base = name ? `${safeSlug(name)}-backup-${stamp()}` : `projects-backup-${stamp()}`;
    let blob;
    let filename;
    let note = '';
    if (withAttachments) {
      const bundle = await store.exportBundle(ids);
      blob = bundle.blob;
      filename = `${base}.zip`;
      if (bundle.missing) {
        note = `。另有 ${bundle.missing} 个附件无法读取`;
      }
    } else {
      const data = await store.exportAll(ids);
      blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      filename = `${base}.json`;
      note = '（不含附件）';
    }

    // A backup that lands in your own Drive is more useful than one in
    // ~/Downloads, on a platform where the Drive is the point.
    if (toPuter) {
      const saved = await saveToPuter(blob, filename);
      if (!saved) return;   // the picker was dismissed; nothing to report
      toast(`已保存至 ${saved.path}${note}`, { icon: 'cloud' });
      return;
    }
    downloadBlob(blob, filename);
    toast(`已下载备份（${formatBytes(blob.size)}）${note}`, { icon: 'download' });
  } catch (err) {
    console.error(err);
    toast('导出失败，请检查网络连接', { icon: 'cloudOff' });
  } finally {
    if (btn) btn.disabled = false;
  }
}

/**
 * Read a picked backup, confirm what it holds, then import it as new
 * projects. Nothing existing is touched, which the dialog states plainly.
 */
export async function importBackup(file, btn) {
  let parsed;
  try {
    parsed = await parseBackupFile(file);
    validateBackup(parsed.data);
  } catch (err) {
    console.error(err);
    toast(err?.message || '无法读取该文件', { icon: 'cloudOff' });
    return null;
  }

  const info = describeBackup(parsed.data);
  if (!info.projects) {
    toast('该备份文件中不包含任何项目', { icon: 'cloudOff' });
    return null;
  }
  const withBlobs = parsed.files.size > 0;
  const ok = await confirmDialog({
    title: '导入此备份？',
    message: [
      `${info.projects} 个项目`,
      `${info.tasks} 个任务`,
      info.attachments
        ? `${info.attachments} 个附件${withBlobs ? '' : '（此文件未包含附件本体）'}`
        : null,
      info.exportedAt ? `导出于 ${new Date(info.exportedAt).toLocaleDateString('zh-CN')}` : null,
    ].filter(Boolean).join(' · ') + '。导入的项目将作为新项目添加，不会影响现有数据。',
    confirmLabel: '导入',
    danger: false,
  });
  if (!ok) return null;

  if (btn) btn.disabled = true;
  const pending = toast('正在导入…', { icon: 'upload', duration: 60000 });
  let summary;
  try {
    summary = await store.importBackup(parsed);
  } catch (err) {
    console.error(err);
    pending.dismiss();
    toast(err?.message || '无法导入该备份', { icon: 'cloudOff' });
    return null;
  } finally {
    if (btn) btn.disabled = false;
  }
  pending.dismiss();
  showImportResult(summary);
  return summary;
}

function showImportResult(summary) {
  const lines = [
    `${summary.projects} 个项目`,
    `${summary.tasks} 个任务`,
    summary.attachments ? `${summary.attachments} 个附件` : null,
  ].filter(Boolean).join('，');

  // A clean import is a toast; anything partial deserves the detail.
  if (!summary.failed.length && !summary.missingAttachments) {
    toast(`已导入 ${lines}`, { icon: 'check' });
    return;
  }

  const done = el('button.btn.btn-primary', {});
  const modal = openModal({
    title: '导入完成',
    dismissOnBack: true,
    content: el('div', {},
      el('p.confirm-message', {}, `已导入 ${lines}。`),
      summary.missingAttachments > 0 && el('p.form-hint', {},
        `有 ${summary.missingAttachments} 个附件未能恢复：备份文件未包含这些附件实体。`),
      summary.failed.length > 0 && el('div.field', {},
        el('span.label', {}, `已跳过 ${summary.failed.length} 个项目`),
        el('div.recover-list', {}, summary.failed.map((f) => el('div.recover-row', {},
          el('span.recover-main', {},
            el('div.recover-title', {}, f.name),
            el('div.recover-sub', {}, f.error)
          )
        )))
      ),
      el('div.row.row-end', {}, done)
    ),
  });
  done.textContent = '完成';
  done.addEventListener('click', () => modal.close());
}
