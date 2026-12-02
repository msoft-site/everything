/**
 * Playbooks in the UI: the editor Settings uses, the "Apply playbook…"
 * flow on a lead or deal, and the offer a stage arrival makes.
 *
 * Applying always shows the dates it is about to create before it commits,
 * and always lands as one Undo - five follow-ups appearing out of one
 * click is only comfortable if one click takes them back.
 */

import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { wireForm } from './forms.js';
import { requiredMark } from './bits.js';
import { formatDate, todayISO } from '../lib/util.js';
import {
  MAX_PLAYBOOKS, MAX_PLAYBOOK_STEPS, MAX_STEP_OFFSET, MAX_PLAYBOOK_NAME, MAX_STEP_TITLE,
  blankPlaybook, playbookSummary, playbookTasks, playbookForStage,
} from '../lib/playbooks.js';
import { openStages } from '../lib/forecast.js';

/* ---------- editor (Settings) ---------- */

const templateOptions = () => [
  { value: '', label: '不关联邮件' },
  ...[...store.templates].sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({ value: t.id, label: t.name })),
];

function select(options, value, props = {}) {
  const node = el('select.select', props,
    options.map((o) => el('option', { value: o.value, selected: o.value === value }, o.label)));
  return { wrap: el('div.select-wrap', {}, node), node };
}

export function openPlaybookForm(playbook = null, { onSaved = null } = {}) {
  const source = playbook || blankPlaybook();
  const name = el('input.input', {
    type: 'text', value: source.name, required: true, maxlength: MAX_PLAYBOOK_NAME,
    id: 'pb-name', autocomplete: 'off', placeholder: '例如：报价跟进节奏',
  });

  const stages = openStages(store.stages());
  const trigger = select([
    { value: '', label: '仅手动应用' },
    ...stages.map((s) => ({ value: s.id, label: `当商机进入「${s.label}」时` })),
  ], source.trigger, { id: 'pb-trigger' });

  const stepsWrap = el('div.playbook-steps');
  const rows = [];
  const addBtn = el('button.btn.btn-ghost.btn-sm.btn-dashed', {
    type: 'button',
    html: icon('plus', 14, 2.2),
    onclick: () => addRow({}, { focus: true }),
  }, ' 添加步骤');

  function syncRows() {
    addBtn.disabled = rows.length >= MAX_PLAYBOOK_STEPS;
    addBtn.title = addBtn.disabled ? `每个标准流程最多包含 ${MAX_PLAYBOOK_STEPS} 个步骤` : null;
    for (const row of rows) row.remove.disabled = rows.length <= 1;
    renderPreview();
  }

  function addRow(step = {}, { focus = false } = {}) {
    const title = el('input.input.playbook-title', {
      type: 'text', value: step.title || '', maxlength: MAX_STEP_TITLE,
      autocomplete: 'off', placeholder: '例如：发送会议纪要邮件',
      'aria-label': '步骤内容',
    });
    const offset = el('input.input.prob-input.playbook-offset', {
      type: 'number', min: '0', max: String(MAX_STEP_OFFSET), step: '1', inputmode: 'numeric',
      value: String(step.offset ?? 0),
      'aria-label': '应用后的延迟天数',
    });
    const template = select(templateOptions(), step.templateId || '',
      { 'aria-label': '此步骤关联的邮件模板' });
    const remove = el('button.icon-btn', {
      type: 'button',
      html: icon('x', 16, 2.2),
      'aria-label': '移除此步骤',
      onclick: () => {
        rows.splice(rows.indexOf(row), 1);
        node.remove();
        syncRows();
      },
    });
    const row = { title, offset, template, remove };
    const node = el('div.playbook-step', {},
      title,
      el('div.playbook-step-meta', {},
        el('span.stage-prob-field', {}, offset, el('span.prob-unit', { 'aria-hidden': 'true' }, '天')),
        template.wrap,
        remove
      )
    );
    for (const input of [title, offset]) input.addEventListener('input', renderPreview);
    rows.push(row);
    stepsWrap.append(node);
    syncRows();
    if (focus) title.focus();
  }

  const preview = el('div.playbook-preview');
  const read = () => ({
    id: source.id,
    name: name.value.trim(),
    trigger: trigger.node.value,
    steps: rows.map((r) => ({
      title: r.title.value.trim(),
      offset: Number(r.offset.value) || 0,
      templateId: r.template.node.value,
    })),
  });

  function renderPreview() {
    clear(preview);
    const tasks = playbookTasks(read());
    if (!tasks.length) {
      preview.append(el('p.field-hint', {}, '填写各步骤名称后，可在此预览生成的跟进日期。'));
      return;
    }
    preview.append(
      el('p.field-hint', {}, '若今天应用此流程，将创建以下跟进任务：'),
      el('ul.playbook-dates', {}, tasks.map((t) =>
        el('li', {}, el('span.grow.min0', {}, t.title), el('span.playbook-date', {}, formatDate(t.due)))))
    );
  }

  for (const step of source.steps.length ? source.steps : [{ title: '', offset: 0 }]) addRow(step);

  const form = el('form.form', {},
    el('div.field', {},
      el('label.field-label', { for: 'pb-name' }, '流程名称', requiredMark()), name),
    el('div.field', {},
      el('label.field-label', {}, '跟进步骤'),
      stepsWrap,
      addBtn,
      el('p.field-hint', {}, '天数从应用流程当天起算，0 表示当天执行。')
    ),
    el('div.field', {},
      el('label.field-label', { for: 'pb-trigger' }, '自动触发提示'),
      trigger.wrap,
      el('p.field-hint', {}, '当商机进入该阶段且暂无待办任务时，系统会询问您是否应用此流程。')
    ),
    preview,
    el('div.form-actions', {},
      playbook && el('button.btn.btn-ghost.btn-danger-ghost', {
        type: 'button',
        onclick: async () => {
          const ok = await confirmDialog({
            title: `删除“${playbook.name}”？`,
            message: '已创建的跟进任务将不受影响，继续保留。',
          });
          if (!ok) return;
          try {
            await store.setPlaybooks(store.playbooks().filter((p) => p.id !== playbook.id));
          } catch {
            toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
            return;
          }
          modal.close();
          toast('流程已删除', { icon: 'trash' });
          onSaved?.(null);
        },
      }, '删除'),
      el('div.grow'),
      el('button.btn.btn-primary', { type: 'submit' }, playbook ? '保存修改' : '添加流程')
    )
  );

  const modal = openModal({
    title: playbook ? '编辑跟进流程' : '新建跟进流程',
    content: form,
    guardUnsaved: true,
  });

  wireForm(form, async () => {
    const next = read();
    const list = store.playbooks();
    const at = list.findIndex((p) => p.id === next.id);
    if (at >= 0) list[at] = next;
    else list.push(next);
    const saved = await store.setPlaybooks(list.slice(0, MAX_PLAYBOOKS));
    modal.close();
    toast(playbook ? '流程已更新' : '流程已添加');
    onSaved?.(saved.find((p) => p.id === next.id) || null);
  });
  return modal;
}

/* ---------- applying ---------- */

/** Who the follow-ups will hang off, in words. */
function targetName({ contactId, dealId }) {
  return store.dealById(dealId)?.name || store.contactById(contactId)?.name || '';
}

/**
 * The preview, and the commit. Shows every follow-up it would create with
 * its date, so nothing appears that wasn't agreed to first.
 */
export function openPlaybookPreview(playbook, { contactId = null, dealId = null, title = null } = {}) {
  const tasks = playbookTasks(playbook, todayISO());
  const who = targetName({ contactId, dealId });

  const apply = async () => {
    modal.close();
    let created;
    try {
      created = await store.applyPlaybook(playbook, { contactId, dealId });
    } catch {
      toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
      return;
    }
    const n = created.length;
    toast(`已添加 ${n} 项跟进任务`, {
      icon: 'followups',
      action: {
        label: '撤销',
        onClick: () => store.undoAddedTasks(created.map((t) => t.id))
          .catch(() => toast('撤销失败，请检查网络连接', { icon: 'wifiOff' })),
      },
    });
  };

  const modal = openModal({
    title: title || `应用“${playbook.name}”`,
    content: el('div', {},
      el('p.settings-note.sheet-note', {}, tasks.length
        ? `将${who ? `为 ${who} ` : ''}创建以下 ${tasks.length} 项跟进任务（从今天起算）：`
        : '此流程暂无步骤，请先在“系统设置”中添加步骤。'),
      tasks.length > 0 && el('div.settings-body', {},
        el('ul.playbook-dates', {}, tasks.map((t) => el('li', {},
          el('span.grow.min0', {}, t.title),
          el('span.playbook-date', {}, formatDate(t.due))
        )))
      ),
      el('div.form-actions', {},
        el('div.grow'),
        el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '暂不应用'),
        tasks.length > 0 && el('button.btn.btn-primary', { type: 'button', onclick: apply },
          `添加 ${tasks.length} 项跟进`)
      )
    ),
  });
  return modal;
}

/** Pick a playbook to apply to this record, then preview it. */
export function openPlaybookPicker({ contactId = null, dealId = null } = {}) {
  const books = store.playbooks();
  const who = targetName({ contactId, dealId });

  const modal = openModal({
    title: '应用跟进流程',
    content: el('div', {},
      books.length
        ? el('div', {},
            el('p.settings-note.sheet-note', {},
              who ? `将按照以下预设节奏为 ${who} 创建跟进任务：` : '将从今天起按照以下预设节奏创建跟进任务：'),
            el('div.settings-list', {}, books.map((book) => el('button.settings-row', {
              type: 'button',
              onclick: () => {
                modal.close();
                setTimeout(() => openPlaybookPreview(book, { contactId, dealId }), 120);
              },
            },
              el('span.row-ic', { html: icon('listChecks', 20, 1.8) }),
              el('div.grow.min0', {},
                el('div.title', {}, book.name),
                el('div.sub', {}, playbookSummary(book))
              ),
              el('span.row-chev', { html: icon('chevR', 18) })
            )))
          )
        : el('p.settings-note.sheet-note', {},
            '暂无跟进流程。在“系统设置”中保存常用的跟进节奏后，即可在此快速应用。')
    ),
  });
  return modal;
}

/**
 * A deal has arrived in a stage. If a playbook is waiting on that stage,
 * offer it - always asking, never applying on its own, and only when the
 * deal has nothing else booked, so working a deal back and forth doesn't
 * turn into a queue of dialogs. Returns whether anything was offered, so
 * the caller can skip its own next-step nudge.
 */
export function maybeOfferPlaybook(deal, stage) {
  if (!deal) return false;
  const book = playbookForStage(store.settings, stage);
  if (!book || !book.steps.length) return false;
  if (store.hasOpenTask(deal.id)) return false;
  openPlaybookPreview(book, {
    dealId: deal.id,
    contactId: deal.contactId,
    title: `是否应用“${book.name}”？`,
  });
  return true;
}

/** The button a lead or deal page shows when there is a playbook to apply. */
export function playbookButton({ contactId = null, dealId = null } = {}) {
  if (!store.playbooks().length) return null;
  return el('button.btn.btn-ghost.btn-sm', {
    type: 'button',
    html: icon('listChecks', 14, 2),
    'aria-haspopup': 'dialog',
    onclick: () => openPlaybookPicker({ contactId, dealId }),
  }, ' 跟进流程');
}

export { MAX_PLAYBOOKS };
