/**
 * Bulk archive dialog and the stepped rejection-email queue. mailto:
 * cannot batch, so after a bulk reject an optional queue walks through
 * prefilled drafts one keypress at a time.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { avatar, field, tagChip, tagInput } from './components.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { composeEmail } from './email.js';
import { plural } from '../lib/format.js';
import { optionSelect } from './editors/form.js';
import { MAX_TAGS, parseTags, tagCounts, tagKey } from '../core/tags.js';

/**
 * Archive `ids` with one shared reason. Offers the rejection-email queue
 * when any of them have an email address.
 */
export function openBulkArchive(ctx, ids, { reason = '', onDone } = {}) {
  const { store } = ctx;
  const candidates = ids
    .map((id) => store.state.candidates.find((c) => c.id === id))
    .filter((c) => c && c.status === 'active');
  if (candidates.length === 0) {
    toast('未选择在招候选人。', 'error');
    return;
  }
  const emailable = candidates.filter((c) => c.email);

  const kind = optionSelect(
    [
      { value: 'rejected', label: '已拒绝（未通过）' },
      { value: 'withdrawn', label: '已撤回（候选人主动放弃）' },
    ],
    'rejected'
  );
  const reasonInput = el('input', { class: 'input', type: 'text', value: reason, placeholder: '选填，将记录在每位候选人的时间线上' });
  const emailCheck = el('input', { type: 'checkbox', class: 'task-check', id: 'bulk-email' });
  const emailRow =
    emailable.length > 0
      ? el(
          'label',
          { class: 'task-label', for: 'bulk-email' },
          emailCheck,
          el('span', {}, `归档后逐一打开婉拒信草稿（${emailable.length} 位候选人有邮箱）`)
        )
      : null;
  // Rejection drafts only make sense when the company is doing the rejecting.
  kind.addEventListener('change', () => {
    if (emailRow) emailRow.style.display = kind.value === 'rejected' ? '' : 'none';
  });

  const archive = el('button', { class: 'btn btn-danger' }, icon('ban', 15), `归档 ${candidates.length} 位候选人`);
  archive.addEventListener('click', async () => {
    archive.disabled = true;
    try {
      const affected = await store.rejectCandidates(
        candidates.map((c) => c.id),
        { reason: reasonInput.value, withdrawn: kind.value === 'withdrawn' }
      );
      modal.close();
      toast(`已归档 ${affected.length} 位候选人`);
      onDone?.(affected);
      if (kind.value === 'rejected' && emailCheck.checked) {
        startRejectQueue(ctx, affected.filter((c) => c.email));
      }
    } catch (err) {
      archive.disabled = false;
      toast(err.message, 'error');
    }
  });

  const modal = openModal({
    title: `归档 ${candidates.length} 位候选人？`,
    content: [
      el('p', { class: 'confirm-message' }, '候选人将一并移至归档列表，不会删除任何数据，日后可随时恢复。'),
      field('归档类型', kind, 'bulk-kind'),
      field('原因', reasonInput, 'bulk-reason'),
      emailRow,
    ],
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), archive],
  });
}

/**
 * Stepped queue of rejection drafts: each step opens one prefilled
 * mailto draft, so the whole batch is a run of Enter presses.
 */
export function startRejectQueue(ctx, candidates) {
  const { store } = ctx;
  const queue = candidates.filter((c) => c.email);
  if (queue.length === 0) return;
  let index = 0;
  // Every draft this queue opens is logged on its candidate's timeline as
  // "draft opened". Collect them so the last step can promote the whole
  // batch to "sent" in one click, instead of leaving dozens of drafts on
  // record that nobody can tell apart from unsent ones.
  const opened = [];

  const body = el('div', { style: { display: 'contents' } });
  const modal = openModal({ title: '批量发送婉拒信', content: body });

  function renderDone() {
    const markAll = el('button', { class: 'btn btn-primary' }, icon('check', 15), `将 ${opened.length} 封邮件标记为已发送`);
    markAll.addEventListener('click', async () => {
      markAll.disabled = true;
      try {
        const marked = await store.markEmailsSent(opened);
        modal.close();
        toast(`已将 ${marked} 封邮件标记为已发送`);
      } catch (err) {
        markAll.disabled = false;
        toast(err.message, 'error');
      }
    });
    body.replaceChildren(
      el(
        'p',
        { class: 'confirm-message' },
        `已打开 ${opened.length} 封邮件草稿。每封邮件均已记录在候选人时间线中——如已发送，请在此一键确认；也可保留为草稿。`
      ),
      el(
        'div',
        { class: 'modal-footer no-pad' },
        el('button', { class: 'btn', onClick: () => modal.close() }, '保留为草稿'),
        el('span', { class: 'grow' }),
        markAll
      )
    );
    markAll.focus();
  }

  function renderStep() {
    if (index >= queue.length) {
      if (opened.length === 0) {
        modal.close();
        toast('未打开任何邮件草稿');
        return;
      }
      renderDone();
      return;
    }
    const candidate = queue[index];
    const job = store.state.jobs.find((j) => j.id === candidate.jobId);
    const open = el('button', { class: 'btn btn-primary' }, icon('mail', 15), '打开邮件草稿');
    open.addEventListener('click', async () => {
      // Disabled across the await (the clipboard fallback takes a moment):
      // a double-click would draft this candidate twice and advance the
      // queue by two, silently skipping the next person.
      open.disabled = true;
      const logged = await composeEmail(ctx, 'reject', candidate, { job: job?.title ?? '该职位' });
      if (logged) opened.push(logged);
      index += 1;
      renderStep();
    });
    const skip = el(
      'button',
      {
        class: 'btn',
        onClick: () => {
          index += 1;
          renderStep();
        },
      },
      '跳过'
    );
    body.replaceChildren(
      el('p', { class: 'confirm-message' }, `第 ${index + 1} / ${queue.length} 封草稿。每封将在您的本地邮箱客户端中打开，发送后返回此处继续下一位。`),
      el(
        'div',
        { class: 'item-row' },
        avatar(candidate.name),
        el(
          'div',
          { class: 'item-main' },
          el('div', { class: 'item-title' }, candidate.name),
          el('div', { class: 'item-sub' }, candidate.email)
        )
      ),
      el('div', { class: 'modal-footer no-pad' }, el('button', { class: 'btn', onClick: () => modal.close() }, '停止'), el('span', { class: 'grow' }), skip, open)
    );
    open.focus();
  }

  renderStep();
}

/**
 * Tag a whole selection at once — the same selection that already moves
 * and archives. Adding and removing in one pass, because "everyone I just
 * screened is +screened, -to-screen" is the actual shape of the job.
 */
export function openBulkTag(ctx, ids) {
  const { store } = ctx;
  const candidates = ids.map((id) => store.state.candidates.find((c) => c.id === id)).filter(Boolean);
  if (candidates.length === 0) {
    toast('未选择任何候选人。', 'error');
    return;
  }

  const draft = [];
  // No aria-label: the field carries a visible "Add these tags" label
  // below, and an aria-label would override it — the screen said one
  // thing and a screen reader said another.
  const { input, datalist } = tagInput(store.state.candidates, { label: null, placeholder: '输入标签…' });
  const chips = el('div', { class: 'tag-row' });
  const renderChips = () => {
    chips.replaceChildren(
      ...(draft.length === 0
        ? [el('span', { class: 'muted small' }, '暂未添加标签。')]
        : draft.map((tag) =>
            tagChip(tag, () => {
              draft.splice(draft.indexOf(tag), 1);
              renderChips();
            })
          ))
    );
  };
  renderChips();
  const addTyped = () => {
    for (const tag of parseTags(input.value)) {
      if (!draft.some((t) => tagKey(t) === tagKey(tag))) draft.push(tag);
    }
    input.value = '';
    renderChips();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    addTyped();
  });

  /* Removal is offered as a list of what the selection actually carries —
     typing a tag to remove is guesswork, and picking from the truth is
     both faster and honest about what will change. */
  const present = tagCounts(candidates);
  const removeChecks = present.map(({ tag, count }) => {
    const box = el('input', { type: 'checkbox', class: 'task-check', id: `untag-${tagKey(tag)}` });
    return {
      tag,
      box,
      node: el('label', { class: 'task-label day-check', for: `untag-${tagKey(tag)}` }, box, el('span', {}, `${tag} · ${count}`)),
    };
  });

  const apply = el('button', { class: 'btn btn-primary' }, icon('tag', 15), '应用标签');
  apply.addEventListener('click', async () => {
    addTyped();
    const remove = removeChecks.filter((r) => r.box.checked).map((r) => r.tag);
    if (draft.length === 0 && remove.length === 0) {
      toast('请添加新标签，或选择要移除的标签。', 'error');
      return;
    }
    apply.disabled = true;
    try {
      const { changed, atCapacity } = await store.tagCandidates(
        candidates.map((c) => c.id),
        { add: draft, remove }
      );
      modal.close();
      // A candidate already carrying the maximum silently kept their old
      // list; say so rather than counting them among the retagged.
      const full = atCapacity > 0 ? `${atCapacity} 位候选人已达 ${MAX_TAGS} 个标签上限` : '';
      if (changed === 0) {
        toast(full ? `未做更改 — ${full}。` : '未做更改 — 候选人已拥有这些标签', full ? 'error' : 'success');
      } else {
        toast(`已更新 ${changed} 位候选人的标签${full ? `（${full}）` : ''}`);
      }
    } catch (err) {
      apply.disabled = false;
      toast(err.message, 'error');
    }
  });

  const modal = openModal({
    title: `为 ${candidates.length} 位候选人设置标签`,
    content: [
      el('div', { class: 'field' }, el('label', { for: 'bulk-tag-add' }, '添加以下标签'), el('div', { class: 'input-row' }, input, datalist, el('button', { class: 'btn', onClick: addTyped }, '添加')), chips),
      removeChecks.length > 0
        ? el(
            'div',
            { class: 'field' },
            el('label', {}, '移除已有标签'),
            el('div', { class: 'day-checks' }, removeChecks.map((r) => r.node))
          )
        : null,
    ],
    footer: [el('span', { class: 'grow' }), el('button', { class: 'btn', onClick: () => modal.close() }, '取消'), apply],
  });
  input.id = 'bulk-tag-add';
}
