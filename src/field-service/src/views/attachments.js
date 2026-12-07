/** "Files and photos" card for jobs, clients, quotes, requests and expenses. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { saveFile, fileUrl, deleteFile, isImage, formatBytes, filesInUse } from '../files.js';

const io = typeof IntersectionObserver === 'function'
  ? new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        e.target.dispatchEvent(new Event('visible'));
      }
    }, { rootMargin: '200px' })
  : null;

// Files still uploading per record. The card is redrawn whenever the page
// is (a sync, any edit), and the new card must still say so.
const uploading = new Map();
const uploadingText = (key) => (uploading.get(key) ? `正在上传 ${uploading.get(key)} 个文件...` : '');
function showUploading(key) {
  for (const el of document.querySelectorAll('.att-status')) if (el.dataset.key === key) el.textContent = uploadingText(key);
}

export function attachmentsCard(coll, record, { title = '文件与照片', folder } = {}) {
  const store = app.store;
  const list = record.attachments || [];
  const key = `${coll}:${record.id}`;
  const input = h('input', { type: 'file', multiple: true, accept: 'image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt', hidden: true });
  const status = h('span.subtle.att-status', { 'aria-live': 'polite', 'data-key': key, style: { fontSize: '12px' } }, uploadingText(key));

  async function upload(files) {
    if (!files?.length) return;
    const added = [];
    uploading.set(key, (uploading.get(key) || 0) + files.length);
    showUploading(key);
    for (const f of files) {
      try {
        added.push(await saveFile(f, folder || `files/${coll}`));
      } catch (err) {
        toast(err?.message || `无法上传 ${f.name}`, { type: 'error' });
      }
    }
    uploading.set(key, uploading.get(key) - files.length);
    if (!uploading.get(key)) uploading.delete(key);
    showUploading(key);
    if (!added.length) return;
    store.patch(coll, record.id, (r) => ((r.attachments = [...(r.attachments || []), ...added]), r));
    toast(`已添加 ${added.length} 个文件`);
  }

  input.addEventListener('change', () => {
    upload([...input.files]);
    input.value = '';
  });

  const grid = h(
    'div.att-grid',
    list.map((att) => tile(att)),
    h(
      'button.att-add',
      { type: 'button', onClick: () => input.click() },
      icon('upload', 20),
      h('span', '添加文件'),
      h('span.subtle', { style: { fontSize: '11px' } }, '或拖拽至此处'),
    ),
  );

  function tile(att) {
    const thumb = h('span.att-thumb', isImage(att.type) ? icon('image', 22) : icon('file', 22));
    if (isImage(att.type)) {
      const load = async () => {
        try {
          const url = await fileUrl(att);
          thumb.replaceChildren(h('img', { src: url, alt: '', loading: 'lazy', decoding: 'async' }));
        } catch {}
      };
      if (io) {
        thumb.addEventListener('visible', load, { once: true });
        requestAnimationFrame(() => io.observe(thumb));
      } else load();
    }
    return h(
      'div.att-tile',
      h('button.att-open', { type: 'button', 'aria-label': `打开 ${att.name}`, onClick: () => preview(att) }, thumb, h('span.att-name.truncate', att.name), h('span.att-size', formatBytes(att.size))),
      h(
        'button.icon-btn.sm.att-del',
        {
          type: 'button',
          'aria-label': `移除 ${att.name}`,
          title: '移除',
          onClick: async () => {
            if (!(await confirmDialog({ title: `移除 ${att.name}？`, message: '该文件将从您的存储空间中删除。', confirmLabel: '移除', danger: true }))) return;
            store.patch(coll, record.id, (r) => ((r.attachments = (r.attachments || []).filter((a) => a.id !== att.id)), r));
            // A copy made by an older version may share this file.
            if (!filesInUse().has(att.path)) deleteFile(att).catch(() => toast('文件引用已移除，但从存储空间删除时失败。', { type: 'error' }));
          },
        },
        icon('x', 14),
      ),
    );
  }

  const card = h(
    'section.card.att-card',
    h('div.card-head', h('h2.grow', title, list.length ? h('span.count', ` ${list.length}`) : null), status, h('button.btn.sm', { type: 'button', onClick: () => input.click() }, icon('paperclip', 14), '添加附件')),
    h('div.card-body', grid, input),
  );
  card.addEventListener('dragover', (e) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    card.classList.add('drop-target');
  });
  card.addEventListener('dragleave', (e) => !card.contains(e.relatedTarget) && card.classList.remove('drop-target'));
  card.addEventListener('drop', (e) => {
    if (!e.dataTransfer.files?.length) return;
    e.preventDefault();
    card.classList.remove('drop-target');
    upload([...e.dataTransfer.files]);
  });
  return card;
}

export async function preview(att) {
  let url;
  try {
    url = await fileUrl(att);
  } catch {
    toast('无法打开该文件。', { type: 'error' });
    return;
  }
  if (!isImage(att.type)) {
    const a = h('a', { href: url, download: att.name, target: '_blank', rel: 'noopener' });
    document.body.append(a);
    a.click();
    a.remove();
    return;
  }
  openDialog({
    title: att.name,
    size: 'wide',
    body: h('div.att-preview', h('img', { src: url, alt: att.name })),
    footer: ({ close }) => [h('a.btn', { href: url, download: att.name }, icon('download', 16), '下载'), h('div.spacer'), h('button.btn.primary', { type: 'button', onClick: () => close() }, '完成')],
  });
}
