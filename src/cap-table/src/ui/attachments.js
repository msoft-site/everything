/**
 * Document attachments: the paper behind the records. A signed SPA behind a
 * certificate, the option agreement behind a grant, the 409A report behind a
 * valuation - stored as files in the user's own local storage via puter.fs,
 * with the record keeping only the path and a display name.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { isRefusal } from '../lib/store.js';

const ACCEPT = '.pdf,application/pdf,image/*';

/* The paper behind a record is a signed PDF or a scan, tens of pages at the
   outside. Nothing checked the size, so a mis-picked file of any size went
   straight to the upload: the button read "Attaching…" with no way to stop it
   while a multi-gigabyte video crawled into the user's cloud. */
const MAX_BYTES = 25 * 1024 * 1024;

/**
 * Types safe to render in a tab, by file extension. A blob: URL inherits the
 * origin of the page that made it, so a viewed attachment is a document on
 * CapTable's own origin - and an SVG (which the picker's `image/*` accepts,
 * and which any file can be renamed into) carries script. Nothing outside
 * this table is ever handed to the renderer: PDFs go to the browser's viewer
 * and raster images decode as pixels, neither of which can run script.
 */
const INLINE_TYPES = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

/** The vetted type for a stored file, from its name - never the stored blob's
 *  own type, which is whatever the uploader claimed it was. */
function inlineType(name) {
  const ext = /\.([a-z0-9]+)$/i.exec(String(name || ''))?.[1]?.toLowerCase();
  return (ext && Object.hasOwn(INLINE_TYPES, ext)) ? INLINE_TYPES[ext] : null;
}

/**
 * Open an attachment: PDFs and raster images view in a tab, anything else
 * downloads under its own name rather than rendering in this origin.
 */
export async function openAttachmentFile(att) {
  const type = inlineType(att.name);
  /* The tab is opened inside the click, before anything is awaited: a
     window.open after the file has been read is no longer part of the
     user's gesture, and Safari blocks it every time while Chrome does once
     the read runs long. It shows the file once that arrives. */
  let win = null;
  if (type) {
    win = window.open('', '_blank');
    if (win) win.opener = null;
    else toast('请允许浏览器弹出窗口以查看附件', { icon: 'alert' });
  }
  try {
    const stored = await puter.fs.read(att.path);
    // Re-wrapped rather than passed through, so the type the browser sees is
    // the one vetted above and not the one the file carried in with.
    const blob = new Blob([await stored.arrayBuffer()],
      { type: type || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    if (type) {
      if (win) win.location = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = att.name || 'attachment';
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    console.error(err);
    win?.close();
    toast('无法打开该文件，可能已被移除', { icon: 'alert' });
  }
}

/** The added date in the user's own time - going through toISOString would
 *  date an evening upload tomorrow for anyone west of UTC. */
function addedOn(ts) {
  return ts > 0
    ? new Date(ts).toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })
    : '';
}

function prettySize(bytes) {
  if (!(bytes > 0)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1).replace(/\.0$/, '')} GB`;
}

/**
 * The management block: list, open, remove, upload. `getAttachments` reads
 * fresh state on every render so the block stays true after each change;
 * `upload(file)` and `remove(attachment)` do the store work.
 */
export function attachmentsSection({ getAttachments, upload, remove }) {
  const wrap = el('div', { style: { marginTop: '4px' } });
  // A large file can take a while, and an upload that looks like nothing is
  // happening invites a second click on top of the first.
  let uploading = false;

  const fileInput = el('input', {
    type: 'file', accept: ACCEPT, 'aria-label': '上传附件',
    style: { display: 'none' },
    onchange: async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > MAX_BYTES) {
        toast(`该文件大小为 ${prettySize(file.size)}，单个附件上限为 ${prettySize(MAX_BYTES)}`,
          { icon: 'alert' });
        return;
      }
      uploading = true;
      render();
      try {
        await upload(file);
        toast('已添加附件');
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '上传失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
      }
      uploading = false;
      render();
      attachBtn?.focus();
    },
  });

  let attachBtn = null;

  function render() {
    const attachments = getAttachments();
    wrap.replaceChildren(
      el('h3.card-title', { style: { margin: '10px 0 6px', fontSize: '13.5px' } },
        '相关附件'),
      attachments.length
        ? el('div', {}, attachments.map((a, i) => el('div', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 0' },
        },
          el('span', { html: icon('paperclip', 14, 2), style: { display: 'inline-flex', color: 'var(--ink-3)', flexShrink: '0' } }),
          el('button.btn-link', {
            type: 'button',
            style: { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            title: `打开 ${a.name}`,
            onclick: () => openAttachmentFile(a),
          }, a.name),
          el('span.small.muted', { style: { flexShrink: '0' } },
            [prettySize(a.size), addedOn(a.addedAt)].filter(Boolean).join(' · ')),
          el('button.icon-btn', {
            html: icon('x', 14, 2), 'aria-label': `移除 ${a.name}`,
            onclick: async () => {
              const ok = await confirmDialog({
                title: `移除 ${a.name}？`,
                message: '除非其他公司或恢复点仍在引用，否则该文件将连同引用一起从本地存储中删除。',
                confirmLabel: '移除',
              });
              if (!ok) return;
              try {
                await remove(a);
                toast('已移除附件', { icon: 'trash' });
              } catch (err) {
                console.error(err);
                toast('移除失败，请检查网络连接', { icon: 'wifiOff' });
              }
              render();
              const left = [...wrap.querySelectorAll('.icon-btn')];
              (left[Math.min(i, left.length - 1)] || attachBtn)?.focus();
            },
          }))))
        : el('p.field-hint', { style: { margin: '0 0 6px' } },
          '可上传本条记录的凭证文件，如已签署的协议、权益证明或估值报告（支持 PDF 与图片）。'),
      fileInput,
      attachBtn = el('button.btn.btn-ghost', {
        type: 'button', html: icon('paperclip', 14, 2),
        disabled: uploading,
        onclick: () => fileInput.click(),
      }, uploading ? ' 正在上传…' : ' 添加附件'));
  }
  render();
  return wrap;
}

/** Standalone manager in a modal (valuation rows in Settings use this). */
export function openAttachmentsModal({ title, getAttachments, upload, remove }) {
  openModal({
    title,
    content: el('div', {}, attachmentsSection({ getAttachments, upload, remove })),
  });
}

/**
 * "Delete the record - and its attachments?" A record with paper behind it
 * never deletes silently; the caller gets 'keep' | 'delete' | null.
 *
 * `message` overrides the line above the buttons, for a delete that takes
 * more with it than the one record - a stakeholder and every security they
 * hold - where what else is going has to be said first.
 *
 * Cancel leads, exactly as it does on every other confirmation in the app.
 * It is the escape route, and it is also what the dialog opens focused on -
 * openModal hands focus to the first control it finds, and with two delete
 * buttons and nothing else that was a destructive action one Return away,
 * on the one sheet in the app that had no visible way to back out at all.
 */
export function attachmentChoiceDialog({ title, count, message = null }) {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (v) => { if (!settled) { settled = true; resolve(v); } };
    const modal = openModal({
      title,
      onClose: () => settle(null),
      content: el('div', {},
        el('p.confirm-message', {}, message
          || `该记录在本地存储中关联了 ${count} 个附件。撤销操作可恢复记录本身，但无法恢复已删除的文件。`),
        el('div.row.row-end', { style: { marginTop: '6px', flexWrap: 'wrap' } },
          el('button.btn.btn-ghost', {
            onclick: () => modal.close(),
          }, '取消'),
          el('button.btn.btn-ghost', {
            onclick: () => { settle('keep'); modal.close(); },
          }, '仅删记录，保留文件'),
          el('button.btn.btn-danger', {
            onclick: () => { settle('delete'); modal.close(); },
          }, '连同文件一起删除'))),
    });
  });
}
