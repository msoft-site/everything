import { el, clear } from '../lib/dom.js';
import { icon } from './icons.js';
import { store, PRIORITIES } from '../lib/store.js';
import { columnTasks } from '../lib/board.js';
import { debounce, relativeTime, formatBytes, fieldId } from '../lib/util.js';
import { fmtShort } from '../lib/dates.js';
import { openModal, confirmDialog } from './modal.js';
import { openMenu } from './menu.js';
import { toast } from './toast.js';
import { avatar, accentAvatar } from './bits.js';
import { checklistSection } from './checklist.js';
import { markdownFragment, markdownView } from './markdown.js';
import { safeHref } from '../lib/markdown.js';
import { RECURRENCE_FREQS, normalizeRecurrence, describeRecurrence } from '../lib/recurrence.js';
import { REMINDER_OFFSETS, hasReminder, reminderDate } from '../lib/reminders.js';
import { parseRoute, taskHash } from '../lib/routes.js';
import { canPickFiles, pickFiles } from '../lib/puterui.js';

/**
 * Open a task by navigating: the sheet lives in the route (see routes.js),
 * so a task is linkable, survives a reload, and Back dismisses it. The
 * shell watches the route and mounts the sheet below.
 */
export function openTaskSheet(projectId, taskId) {
  const route = parseRoute(location.hash);
  const tab = route.name === 'project' && route.id === projectId ? route.tab : 'board';
  location.hash = taskHash(projectId, taskId, tab);
  // Mark the entry that assignment pushed: closing the sheet pops it, while
  // a sheet restored from a cold deep link has nothing to pop.
  try { history.replaceState({ ...history.state, pmSheet: true }, ''); } catch { /* non-blocking */ }
}

/**
 * Task detail sheet. Every field auto-saves; the sheet keeps its own DOM
 * up to date instead of re-rendering on store events, so typing never
 * loses focus.
 */
export function mountTaskSheet(projectId, taskId, { onClose } = {}) {
  const doc = store.getDoc(projectId);
  const task = doc?.tasks.find((t) => t.id === taskId);
  if (!task) return null;

  const patch = (p) => store.updateTask(projectId, taskId, p);

  // ---- title & description ---------------------------------------------

  const titleInput = el('input.sheet-title', {
    value: task.title,
    'aria-label': '任务标题',
    maxLength: 200,
    oninput: debounce(() => {
      const v = titleInput.value.trim();
      if (v) patch({ title: v });
    }, 400),
    // An emptied field is a mistake, not a request for a nameless task — so
    // the title is kept. Put it back in the box too, or the sheet sits there
    // claiming a title the task does not have (the checklist does the same).
    onblur: () => { if (!titleInput.value.trim()) titleInput.value = task.title; },
  });

  /* Description: rendered Markdown that swaps to the textarea on click or
     via the Edit button. Storage stays plain Markdown, and the existing
     debounced autosave is unchanged. */
  const descInput = el('textarea.input.sheet-desc', {
    rows: 6,
    placeholder: '添加任务描述… 支持 Markdown 语法',
    'aria-label': '任务描述',
    value: task.description || '',
    oninput: debounce(() => patch({ description: descInput.value.trim() }), 500),
    onkeydown: (e) => {
      if (e.isComposing) return;
      // Escape and Cmd/Ctrl+Enter both mean "done editing" (the comment box
      // already trains the second one).
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        e.stopPropagation();
        setDescEditing(false);
      }
    },
    onblur: () => setDescEditing(false),
  });

  const descView = el('div.md.desc-view', {
    role: 'button',
    tabindex: 0,
    'aria-label': '任务描述，点击编辑',
    onclick: (e) => {
      // Following a link inside the description must not open the editor.
      if (e.target.closest('a')) return;
      setDescEditing(true);
    },
    onkeydown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDescEditing(true); }
    },
  });

  const descEditBtn = el('button.btn.btn-ghost.btn-sm', {
    type: 'button',
    // Pressing the button while editing must not move focus out of the
    // textarea first: its blur handler would close the editor, and the click
    // below would then read "not editing" and open it straight back up — so
    // "Done" would look like it did nothing at all.
    onmousedown: (e) => { if (descEditing) e.preventDefault(); },
    onclick: () => {
      const wasEditing = descEditing;
      setDescEditing(!wasEditing);
      // Hiding the textarea drops focus on the floor; keep it on the toggle.
      if (wasEditing) descEditBtn.focus();
    },
  });

  const descHint = el('p.form-hint.desc-hint', {},
    '**粗体**、*斜体*、`代码`、# 标题、> 引用、- 列表、[链接](https://…)');

  let descEditing = false;

  function renderDescView() {
    descView.replaceChildren();
    const text = task.description?.trim();
    if (text) descView.append(markdownFragment(text));
    else descView.append(el('p.md-p.desc-empty', {}, '添加任务描述…'));
  }

  function setDescEditing(on) {
    if (on === descEditing) return;
    descEditing = on;
    if (!on) {
      // Leaving the editor flushes the pending debounce so the view below
      // never shows stale text.
      const value = descInput.value.trim();
      if (value !== (task.description || '')) patch({ description: value });
      renderDescView();
    }
    descInput.hidden = !on;
    descHint.hidden = !on;
    descView.hidden = on;
    descEditBtn.textContent = on ? '完成' : '编辑';
    if (on) {
      descInput.focus();
      descInput.setSelectionRange(descInput.value.length, descInput.value.length);
    }
  }

  // ---- meta selects ------------------------------------------------------

  function select({ label, value, options, onchange }) {
    const id = fieldId('task');
    const sel = el('select.input', { id, onchange: () => onchange(sel.value) },
      options.map((o) => el('option', { value: o.value, selected: o.value === (value ?? '') }, o.label)));
    return el('div.field', {}, el('label.label', { htmlFor: id }, label), sel);
  }

  const columnField = select({
    label: '分栏',
    value: task.columnId,
    options: doc.columns.map((c) => ({ value: c.id, label: c.name })),
    onchange: (v) => {
      if (v !== task.columnId) {
        store.moveTask(projectId, taskId, v, columnTasks(doc.tasks, v).length);
      }
    },
  });

  const priorityField = select({
    label: '优先级',
    value: task.priority ?? '',
    options: [{ value: '', label: '无' }, ...PRIORITIES],
    onchange: (v) => patch({ priority: v || null }),
  });

  const milestoneField = select({
    label: '里程碑',
    value: task.milestoneId ?? '',
    options: [
      { value: '', label: '无' },
      ...[...doc.milestones]
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        .map((m) => ({ value: m.id, label: `${m.name}（${fmtShort(m.date)}）` })),
    ],
    onchange: (v) => patch({ milestoneId: v || null }),
  });

  /* Repeat: a frequency plus an interval, next to the dates it shifts. */
  const repeatRule = () => normalizeRecurrence(task.recurrence);

  const repeatSelect = el('select.input', {
    'aria-label': '重复周期',
    onchange: () => {
      const freq = repeatSelect.value;
      store.setRecurrence(projectId, taskId, freq
        ? { freq, interval: Number(repeatInterval.value) || 1 }
        : null);
      syncRepeat();
    },
  },
    el('option', { value: '', selected: !repeatRule() }, '不重复'),
    RECURRENCE_FREQS.map((f) => el('option', {
      value: f.value,
      selected: repeatRule()?.freq === f.value,
    }, `每${f.label}`))
  );

  const repeatInterval = el('input.input.repeat-interval', {
    type: 'number',
    min: 1,
    max: 30,
    step: 1,
    value: String(repeatRule()?.interval ?? 1),
    'aria-label': '重复间隔数量',
    onchange: () => {
      if (!repeatSelect.value) return;
      store.setRecurrence(projectId, taskId, {
        freq: repeatSelect.value,
        interval: Number(repeatInterval.value) || 1,
      });
      syncRepeat();
    },
  });

  const repeatNote = el('p.form-hint.repeat-note');

  function syncRepeat() {
    const rule = repeatRule();
    repeatInterval.hidden = !rule;
    repeatNote.textContent = rule
      ? `${describeRecurrence(rule)}。将此任务移至已完成分栏时会自动生成下一次任务。`
      : '';
  }

  const repeatField = el('div.field.repeat-field', {},
    el('span.label', {}, '重复'),
    el('div.row.repeat-row', {}, repeatSelect, repeatInterval),
    repeatNote
  );

  function dateField(label, key) {
    const id = fieldId('task-date');
    const input = el('input.input', {
      id,
      type: 'date',
      value: task[key] || '',
      onchange: () => {
        patch({ [key]: input.value || null });
        if (key === 'dueDate') syncRemind();
      },
    });
    return el('div.field', {}, el('label.label', { htmlFor: id }, label), input);
  }

  /* Remind me: an offset from the due date, because a date-only app has no
     time of day to fire at. It lives next to the date it depends on. */
  const remindId = fieldId('task-remind');
  const remindSelect = el('select.input', {
    id: remindId,
    onchange: () => {
      patch({
        remindOffset: remindSelect.value === '' ? null : Number(remindSelect.value),
        // Changing the reminder reopens it, even if today's already fired.
        remindedOn: null,
      });
      syncRemind();
    },
  },
    el('option', { value: '', selected: !hasReminder(task) }, '不提醒'),
    REMINDER_OFFSETS.map((o) => el('option', {
      value: String(o.value),
      selected: hasReminder(task) && task.remindOffset === o.value,
    }, o.label))
  );

  const remindNote = el('p.form-hint.remind-note');

  function syncRemind() {
    remindSelect.disabled = !task.dueDate;
    const at = reminderDate(task);
    remindNote.textContent = !task.dueDate
      ? '设置截止日期后可开启到期提醒。'
      : at
        ? `将在 ${fmtShort(at)}（应用打开时）提醒你。`
        : '';
  }

  const remindField = el('div.field', {},
    el('label.label', { htmlFor: remindId }, '提醒'),
    remindSelect,
    remindNote
  );

  // ---- assignees & labels (toggle chips) ---------------------------------

  function toggleChips({ label, items, selected, render, ontoggle, emptyHint }) {
    const wrap = el('div.chip-row', { role: 'group', 'aria-label': label });
    if (!items.length) wrap.append(el('span.form-hint', {}, emptyHint));
    for (const item of items) {
      const isOn = () => selected().includes(item.id);
      const btn = el('button.chip-toggle', {
        type: 'button',
        'aria-pressed': isOn() ? 'true' : 'false',
        onclick: () => {
          ontoggle(item.id, !isOn());
          btn.setAttribute('aria-pressed', isOn() ? 'true' : 'false');
          btn.classList.toggle('on', isOn());
        },
        className: `chip-toggle${isOn() ? ' on' : ''}`,
      }, render(item));
      wrap.append(btn);
    }
    return el('div.field', {}, el('span.label', {}, label), wrap);
  }

  const assigneeField = toggleChips({
    label: '负责人',
    items: doc.members,
    selected: () => task.assigneeIds,
    emptyHint: '请在项目菜单的「成员与标签」中添加成员。',
    render: (m) => [avatar(m, 20), el('span', {}, m.name)],
    ontoggle: (id, on) => patch({
      assigneeIds: on ? [...task.assigneeIds, id] : task.assigneeIds.filter((x) => x !== id),
    }),
  });

  const labelField = toggleChips({
    label: '标签',
    items: doc.labels,
    selected: () => task.labelIds,
    emptyHint: '请在项目菜单的「成员与标签」中创建标签。',
    render: (l) => [el('span.dot', { style: { background: l.color }, 'aria-hidden': 'true' }), el('span', {}, l.name)],
    ontoggle: (id, on) => patch({
      labelIds: on ? [...task.labelIds, id] : task.labelIds.filter((x) => x !== id),
    }),
  });

  // ---- checklist ---------------------------------------------------------

  const checklist = checklistSection({ projectId, task });

  // ---- attachments -------------------------------------------------------

  const attachList = el('div.attach-list');
  const attachLabel = el('span.label', {}, '附件');

  function attachIconName(att) {
    if ((att.type || '').startsWith('image/')) return 'image';
    if (/pdf|text|json|csv|markdown/.test(att.type || '')) return 'fileText';
    return 'file';
  }

  /**
   * Only render-safe types open in a tab. Blob URLs run with this app's
   * origin, so anything the browser executes when opened inline — an HTML
   * file, or an SVG carrying an inline <script> — would run against the
   * user's local session. Preview a strict allowlist of inert types
   * (raster images, PDF, plain text); everything else is downloaded.
   */
  function canPreview(att) {
    return /^(image\/(png|jpe?g|gif|webp|avif|bmp|x-icon)|application\/pdf|text\/plain)$/.test(att.type || '');
  }

  /* Links are checked once per render, and only links: a row that points at
     a file which has moved must say so rather than fail when clicked. */
  const broken = new Set();

  function checkLinks() {
    const links = task.attachments.filter((a) => a.kind === 'link');
    if (!links.length) return;
    Promise.all(links.map(async (att) => {
      const ok = await store.attachmentExists(projectId, taskId, att);
      if (ok) broken.delete(att.id);
      else broken.add(att.id);
    })).then(() => { if (attachList.isConnected) renderAttachments({ recheck: false }); });
  }

  function renderAttachments({ recheck = true } = {}) {
    attachLabel.textContent =
      `附件${task.attachments.length ? `（${task.attachments.length}）` : ''}`;
    clear(attachList);
    for (const att of task.attachments) {
      const linked = att.kind === 'link';
      // A web address, from an imported Trello card: it opens in a tab, and
      // there are no bytes here to preview or download.
      const web = att.kind === 'url' && safeHref(att.url);
      const isBroken = linked && broken.has(att.id);
      attachList.append(el('div.attach-row', {
        className: `attach-row${isBroken ? ' broken' : ''}`,
      },
        el('span.attach-ic', {
          html: icon(isBroken ? 'cloudOff' : (linked || web) ? 'link' : attachIconName(att), 17, 1.8),
        }),
        web
          ? el('a.attach-name', {
            href: web,
            target: '_blank',
            rel: 'noopener noreferrer nofollow ugc',
            title: web,
          }, att.name)
          : el('button.attach-name', {
            type: 'button',
            disabled: isBroken,
            title: isBroken
              ? `${att.path} 已不存在`
              : linked
                ? `${att.path}（位于本地存储）`
                : canPreview(att) ? `打开 ${att.name}` : `下载 ${att.name}`,
            onclick: () => (canPreview(att) ? openAttachment(att) : downloadAttachment(att)),
          }, att.name),
        linked && el('span.attach-tag', {
          title: '链接自本地存储，未复制到项目中',
        }, isBroken ? '已丢失' : '已链接'),
        web && el('span.attach-tag', {
          title: '外部网页链接，非本地保存的文件',
        }, '网页'),
        el('span.attach-size', {}, isBroken || web ? '' : formatBytes(att.size)),
        !web && el('button.icon-btn.small', {
          html: icon('download', 15, 2),
          disabled: isBroken,
          'aria-label': `下载 ${att.name}`,
          onclick: () => downloadAttachment(att),
        }),
        el('button.icon-btn.small', {
          html: icon('trash', 15, 2),
          'aria-label': linked || web ? `移除对 ${att.name} 的链接` : `删除 ${att.name}`,
          onclick: async () => {
            const ok = await confirmDialog({
              title: linked || web ? '移除此链接？' : '删除附件？',
              message: linked
                ? `将从本任务移除对“${att.name}”的链接，本地存储中的原文件会完整保留。`
                : web
                  ? `将从本任务移除对“${att.name}”的链接，不会影响原网页内容。`
                  : `“${att.name}”将从本任务中永久移除。`,
              confirmLabel: linked || web ? '移除链接' : '删除',
            });
            if (!ok) return;
            store.deleteAttachment(projectId, taskId, att);
            broken.delete(att.id);
            renderAttachments();
          },
        })
      ));
    }
    if (recheck) checkLinks();
  }

  async function attachmentBlob(att) {
    const blob = await store.readAttachment(projectId, taskId, att);
    return att.type ? new Blob([blob], { type: att.type }) : blob;
  }

  async function openAttachment(att) {
    try {
      const url = URL.createObjectURL(await attachmentBlob(att));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      console.error(err);
      toast('无法打开该文件，请检查网络连接', { icon: 'cloudOff' });
    }
  }

  async function downloadAttachment(att) {
    try {
      const url = URL.createObjectURL(await attachmentBlob(att));
      const a = el('a', { href: url, download: att.name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      console.error(err);
      toast('无法下载该文件，请检查网络连接', { icon: 'cloudOff' });
    }
  }

  const fileInput = el('input', {
    type: 'file', multiple: true, style: { display: 'none' },
    onchange: async () => {
      for (const file of fileInput.files) {
        if (file.size > 20 * 1024 * 1024) {
          toast(`“${file.name}” 超过了 20 MB 大小限制`, { icon: 'cloudOff' });
          continue;
        }
        uploadBtn.disabled = true;
        uploadBtn.lastChild.textContent = ` 正在上传 ${file.name}…`;
        try {
          await store.addAttachment(projectId, taskId, file);
          renderAttachments();
        } catch (err) {
          console.error(err);
          toast(`无法上传“${file.name}”`, { icon: 'cloudOff' });
        }
      }
      uploadBtn.disabled = false;
      uploadBtn.lastChild.textContent = ' 添加文件';
      fileInput.value = '';
    },
  });

  const uploadBtn = el('button.btn.btn-ghost.btn-sm', {
    type: 'button',
    html: icon('paperclip', 14, 2),
    onclick: () => fileInput.click(),
  }, ' 添加文件');

  /* Linking beats copying on a platform where the file is already in the
     user's cloud: one copy of the truth, and no second one to go stale. */
  const linkBtn = canPickFiles() && el('button.btn.btn-ghost.btn-sm', {
    type: 'button',
    html: icon('link', 14, 2),
    onclick: async () => {
      linkBtn.disabled = true;
      try {
        const items = await pickFiles({ multiple: true });
        for (const item of items) store.addLinkedAttachment(projectId, taskId, item);
        if (items.length) {
          renderAttachments();
          toast(items.length === 1
            ? '已从本地存储链接文件'
            : `已从本地存储链接 ${items.length} 个文件`, { icon: 'link' });
        }
      } catch (err) {
        console.error(err);
        toast('无法链接该文件', { icon: 'cloudOff' });
      } finally {
        linkBtn.disabled = false;
      }
    },
  }, ' 从本地添加');

  // ---- comments ----------------------------------------------------------

  const commentList = el('div.comment-list');

  function renderComments() {
    clear(commentList);
    if (!task.comments.length) {
      commentList.append(el('p.form-hint', {}, '暂无评论。'));
      return;
    }
    for (const c of task.comments) {
      commentList.append(el('div.comment', {},
        accentAvatar(c.author, 28),
        el('div.comment-body', {},
          el('div.comment-head', {},
            el('span.comment-author', {}, c.author),
            el('span.comment-time', {}, relativeTime(c.createdAt)),
            el('button.icon-btn.small.comment-del', {
              html: icon('trash', 13, 2),
              'aria-label': '删除评论',
              onclick: () => {
                const removed = store.deleteComment(projectId, taskId, c.id);
                renderComments();
                if (!removed) return;
                toast('已删除评论', {
                  icon: 'trash',
                  duration: 7000,
                  action: {
                    label: '撤销',
                    onClick: () => {
                      store.restoreComment(projectId, taskId, removed);
                      renderComments();
                    },
                  },
                });
              },
            })
          ),
          markdownView(c.text, 'comment-text')
        )
      ));
    }
  }

  const commentInput = el('textarea.input', {
    rows: 2,
    placeholder: '写一条评论…',
    'aria-label': '新增评论',
    onkeydown: (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submitComment(); }
    },
  });

  function submitComment() {
    const text = commentInput.value.trim();
    if (!text) return;
    store.addComment(projectId, taskId, text);
    commentInput.value = '';
    renderComments();
    commentList.lastElementChild?.scrollIntoView({ block: 'nearest' });
  }

  // ---- task actions ------------------------------------------------------

  /* One overflow menu keeps the footer to "more" plus the destructive
     action, instead of a row of four buttons that wraps on a phone. */
  async function copyLink() {
    const { origin, pathname, search } = location;
    const url = `${origin}${pathname}${search}${taskHash(projectId, taskId)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('已复制任务链接', { icon: 'link' });
    } catch {
      // Clipboard access can be denied (permissions, insecure origin).
      toast('无法复制链接', { icon: 'cloudOff' });
    }
  }

  function duplicate() {
    const copy = store.duplicateTask(projectId, taskId);
    if (!copy) return;
    // Route straight to the copy — renaming it is almost always the next
    // step. The shell swaps the sheet; calling close() first would queue a
    // history pop that lands back on the board.
    openTaskSheet(projectId, copy.id);
    toast('已复制任务', { icon: 'copy' });
  }

  function archive() {
    modal.close();
    store.archiveTask(projectId, taskId);
    toast('已归档任务', {
      icon: 'archive',
      duration: 7000,
      action: {
        label: '撤销',
        onClick: () => {
          store.unarchiveTask(projectId, taskId);
          openTaskSheet(projectId, taskId);
        },
      },
    });
  }

  const moreBtn = el('button.btn.btn-ghost.btn-sm', {
    type: 'button',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    onclick: () => openMenu(moreBtn, [
      { label: '复制链接', icon: 'link', onClick: copyLink },
      { label: '复制任务', icon: 'copy', onClick: duplicate },
      {
        label: '归档任务',
        icon: 'archive',
        onClick: archive,
      },
    ]),
  }, '更多', el('span.sheet-more-caret', { html: icon('chevDown', 14, 2.4), 'aria-hidden': 'true' }));

  // ---- assemble ----------------------------------------------------------

  const content = el('div.sheet', {},
    titleInput,
    el('div.sheet-grid', {},
      columnField, priorityField,
      dateField('开始日期', 'startDate'), dateField('截止日期', 'dueDate'),
      remindField, milestoneField,
      repeatField
    ),
    assigneeField,
    labelField,
    el('div.field', {},
      el('div.row.row-between.desc-head', {},
        el('span.label', {}, '描述'),
        descEditBtn
      ),
      descView, descInput, descHint
    ),
    checklist,
    el('div.field', {},
      el('div.row.row-between', {},
        attachLabel,
        el('span.row', {}, linkBtn || null, uploadBtn, fileInput)
      ),
      attachList
    ),
    el('div.field', {},
      el('span.label', {}, '评论'),
      commentList,
      el('div.comment-compose', {},
        commentInput,
        el('button.btn.btn-primary.btn-sm', { type: 'button', onclick: submitComment }, '发表评论')
      )
    ),
    el('div.sheet-foot', {},
      el('span.form-hint', {}, `创建于 ${new Date(task.createdAt).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', year: 'numeric' })}`),
      moreBtn,
      el('button.btn.btn-danger-ghost.btn-sm', {
        html: icon('trash', 14, 2),
        // No confirm: the delete goes to the project trash and the toast
        // offers an immediate undo.
        onclick: () => {
          modal.close();
          store.deleteTask(projectId, taskId);
          toast('任务已移至回收站', {
            icon: 'trash',
            duration: 7000,
            action: {
              label: '撤销',
              onClick: () => {
                store.restoreTask(projectId, taskId);
                openTaskSheet(projectId, taskId);
              },
            },
          });
        },
      }, ' 删除任务')
    )
  );

  renderAttachments();
  renderComments();
  renderDescView();
  syncRepeat();
  syncRemind();
  descInput.hidden = true;
  descHint.hidden = true;
  descEditBtn.textContent = '编辑';

  const modal = openModal({
    title: '任务详情',
    content,
    wide: true,
    // The checklist holds window-level pointer listeners for reordering.
    onClose: () => { checklist.destroy?.(); onClose?.(); },
  });
  return modal;
}
