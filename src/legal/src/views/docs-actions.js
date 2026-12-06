/**
 * Actions on one document: preview, download, rename, move to another
 * matter or category, and delete. Shared by the Documents page and the
 * matter's Documents tab.
 */
import '../styles/docs.css';
import { h, downloadBlob } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { openDialog, formDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { field, textInput, textarea, select, spinner, emptyState } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { matterPicker } from './common.js';
import { readFile, fileUrl, deleteFile, fileIcon } from '../files.js';
import { formatBytes, matterLabel } from '../core/format.js';
import { formatDate, today as dayOf } from '../core/dates.js';

const TEXT_LIMIT = 2 * 1024 * 1024;

export function categoryOptions(current = '') {
  const list = [...(app.settings().documentCategories || [])];
  if (current && !list.includes(current)) list.push(current);
  return [{ value: '', label: '无分类' }, ...list.map((c) => ({ value: c, label: c }))];
}

/** What kind of inline preview a file supports. */
export function previewKind(ref) {
  const t = String(ref?.type || '').toLowerCase();
  const name = String(ref?.name || '').toLowerCase();
  if (/^image\/(png|jpe?g|gif|webp|svg\+xml|avif)$/.test(t)) return 'image';
  if (t === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (t === 'text/html' || /\.html?$/.test(name)) return 'html';
  if (/^text\//.test(t) || /\.(txt|md|csv|log)$/.test(name)) return 'text';
  return 'none';
}

export async function downloadDocument(doc) {
  try {
    const blob = await readFile(doc.file);
    downloadBlob(blob, doc.name || doc.file.name || 'document');
  } catch (err) {
    toast(err?.message || '无法下载该文件。', { type: 'error' });
  }
}

/** Open the document in a large preview dialog with its actions. */
export function openDocumentPreview(doc) {
  const body = h('div.doc-preview', { 'aria-busy': 'true' }, h('div.doc-preview-loading', spinner(22), h('span', '正在加载预览')));
  const kind = previewKind(doc.file);
  const meta = [
    lookup.matter(doc.matterId) ? matterLabel(lookup.matter(doc.matterId)) : '律所文档',
    doc.category,
    formatBytes(doc.file?.size),
    doc.createdAt ? formatDate(dayOf(new Date(doc.createdAt))) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  let pdfUrl = null;
  const api = openDialog({
    title: doc.name,
    subtitle: meta,
    size: 'full',
    cls: 'doc-dialog',
    body,
    onClose: () => pdfUrl && URL.revokeObjectURL(pdfUrl),
    footer: ({ close }) => [
      h(
        'button.btn.ghost.danger-text',
        {
          type: 'button',
          onClick: async () => {
            if (await deleteDocument(doc)) close();
          },
        },
        icon('trash', 16),
        '删除',
      ),
      h('div.spacer'),
      h('button.btn', { type: 'button', onClick: () => (close(), editDocumentDialog(doc)) }, icon('pencil', 16), '编辑详情'),
      h('button.btn.primary', { type: 'button', onClick: () => downloadDocument(doc) }, icon('download', 16), '下载'),
    ],
  });
  (async () => {
    try {
      let node;
      // Object URLs share the app's origin, so PDFs are always typed as PDF
      // whatever type the record claims (fileUrl already serves SVG as a data URL).
      if (kind === 'image') {
        node = h('img.doc-img', { src: await fileUrl(doc.file), alt: doc.name });
      } else if (kind === 'pdf') {
        const pdf = new Blob([await readFile(doc.file)], { type: 'application/pdf' });
        if (!body.isConnected) return; // closed while loading
        pdfUrl = URL.createObjectURL(pdf);
        node = h('iframe.doc-frame', { src: pdfUrl, title: `${doc.name} 预览` });
      } else if (kind === 'html') {
        const blob = await readFile(doc.file);
        // Generated documents are shown in a fully sandboxed frame: no scripts, no same-origin access.
        node = h('iframe.doc-frame.paper', { sandbox: '', srcdoc: blob.size > TEXT_LIMIT ? '' : await blob.text(), title: `${doc.name} 预览` });
      } else if (kind === 'text') {
        const blob = await readFile(doc.file);
        node = h('pre.doc-text', blob.size > TEXT_LIMIT ? `${await blob.slice(0, TEXT_LIMIT).text()}\n\n[预览已截断，请下载文件查看完整内容。]` : await blob.text());
      } else {
        node = emptyState({
          icon: fileIcon(doc.file?.type, doc.name),
          title: '此文件类型暂不支持在线预览',
          text: `${doc.name}（${formatBytes(doc.file?.size)}）可在下载后打开查看。`,
          actions: [h('button.btn.primary', { type: 'button', onClick: () => downloadDocument(doc) }, icon('download', 16), '下载')],
          headingLevel: 3,
        });
      }
      body.replaceChildren(node);
    } catch (err) {
      body.replaceChildren(emptyState({ icon: 'alert', title: '预览加载失败', text: err?.message || '请尝试下载该文件查看。', headingLevel: 3 }));
    } finally {
      body.removeAttribute('aria-busy');
    }
  })();
  return api;
}

/** Rename, recategorize, move to another matter, or describe a document. */
export function editDocumentDialog(doc) {
  const matter = matterPicker({ value: doc.matterId || '', label: '案件' });
  return formDialog({
    title: '文档详情',
    body: h(
      'div.stack',
      field('名称', textInput({ name: 'name', value: doc.name, autofocus: true }), { required: true }),
      field('关联案件', matter, { hint: '若为不关联具体案件的律所文档，请留空。' }),
      field('分类', select({ name: 'category', value: doc.category || '', options: categoryOptions(doc.category) })),
      field('描述', textarea({ name: 'description', value: doc.description || '', rows: 3 })),
    ),
    submitLabel: '保存更改',
    onSubmit: (fd) => {
      const name = String(fd.get('name') || '').trim();
      if (!name) return false;
      app.store.patch('documents', doc.id, { name, matterId: matter.value || null, category: fd.get('category') || '', description: String(fd.get('description') || '').trim() });
      toast('文档已更新');
      return true;
    },
  });
}

/**
 * Delete a document. The file itself is removed permanently, so this asks
 * first and only deletes the file once the record is gone.
 */
export async function deleteDocument(doc) {
  const ok = await confirmDialog({
    title: '删除文档？',
    message: `${doc.name} 将被永久删除，此操作无法撤销。`,
    confirmLabel: '删除文档',
    danger: true,
  });
  if (!ok) return false;
  const rec = app.store.get('documents', doc.id) || doc;
  app.store.remove('documents', doc.id);
  try {
    if (rec.file) await deleteFile(rec.file);
    toast('文档已删除');
    return true;
  } catch (err) {
    app.store.restore('documents', rec);
    toast(`无法删除文件：${err?.message || '未知错误'}`, { type: 'error' });
    return false;
  }
}

/** Row action menu for a document. */
export function documentMenu(anchor, doc) {
  openMenu(anchor, [
    { label: '预览', icon: 'eye', run: () => openDocumentPreview(doc) },
    { label: '下载', icon: 'download', run: () => downloadDocument(doc) },
    { label: '编辑详情', icon: 'pencil', run: () => editDocumentDialog(doc) },
    { separator: true },
    { label: '删除', icon: 'trash', danger: true, run: () => deleteDocument(doc) },
  ]);
}
