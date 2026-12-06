/** Settings: custom fields for matters and contacts. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { card, field, textInput, select, textarea, emptyState, pill } from '../ui/components.js';
import { FIELD_TYPES } from './custom-fields.js';
import { newId } from '../core/ids.js';

const ENTITIES = [
  { id: 'matter', label: '案件' },
  { id: 'contact', label: '联系人' },
];

export function customFieldsSection(ctx) {
  const wrap = ctx.live(() => draw(), ['settings']);
  return wrap;
}

// After a reorder the list is redrawn; this puts focus back on the moved field.
let refocus = null; // { id, dir }

function draw() {
  const fields = app.settings().customFields || [];
  if (refocus) {
    const { id, dir } = refocus;
    refocus = null;
    // Runs once the redrawn list is in the page.
    queueMicrotask(() => {
      const up = document.querySelector(`[data-move="${id}:-1"]`);
      const down = document.querySelector(`[data-move="${id}:1"]`);
      const want = dir < 0 ? up : down;
      (want && !want.disabled ? want : dir < 0 ? down : up)?.focus();
    });
  }
  return h(
    'div.stack',
    h('p.subtle', '为案件和联系人添加自定义字段，例如法院案号、推荐来源或受伤日期。它们将显示在表单与详情页中。'),
    ...ENTITIES.map((ent) => {
      const list = fields.filter((f) => f.entity === ent.id);
      return card({
        title: ent.label,
        count: list.length,
        actions: h('button.btn.sm', { type: 'button', onClick: () => editField({ entity: ent.id }) }, icon('plus', 15), '添加字段'),
        flush: true,
        body: list.length
          ? h(
              'ul.list.compact-list',
              list.map((f, i) =>
                h(
                  'li',
                  h(
                    'div.list-item',
                    h(
                      'span.grow',
                      h('span.title', f.label),
                      h('span.sub', [FIELD_TYPES.find((t) => t.id === f.type)?.label, f.type === 'select' ? (f.options || []).join('、') : ''].filter(Boolean).join(' · ')),
                    ),
                    pill(FIELD_TYPES.find((t) => t.id === f.type)?.label || f.type, 'neutral'),
                    h('button.icon-btn.sm', { type: 'button', 'aria-label': `上移 ${f.label}`, dataset: { move: `${f.id}:-1` }, disabled: i === 0 || null, onClick: () => move(f, -1) }, icon('arrow-up', 15)),
                    h('button.icon-btn.sm', { type: 'button', 'aria-label': `下移 ${f.label}`, dataset: { move: `${f.id}:1` }, disabled: i === list.length - 1 || null, onClick: () => move(f, 1) }, icon('arrow-down', 15)),
                    h('button.icon-btn.sm', { type: 'button', 'aria-label': `编辑 ${f.label}`, onClick: () => editField(f) }, icon('pencil', 15)),
                    h('button.icon-btn.sm', { type: 'button', 'aria-label': `删除 ${f.label}`, onClick: () => removeField(f) }, icon('trash', 15)),
                  ),
                ),
              ),
            )
          : emptyState({ compact: true, icon: 'sliders', title: `暂无${ent.label}自定义字段`, headingLevel: 3 }),
      });
    }),
  );
}

function save(list) {
  app.store.saveSettings({ customFields: list });
}

function move(f, dir) {
  const all = [...(app.settings().customFields || [])];
  const same = all.filter((x) => x.entity === f.entity);
  const i = same.indexOf(same.find((x) => x.id === f.id));
  const j = i + dir;
  if (j < 0 || j >= same.length) return;
  [same[i], same[j]] = [same[j], same[i]];
  refocus = { id: f.id, dir };
  save([...all.filter((x) => x.entity !== f.entity), ...same]);
}

async function removeField(f) {
  const ok = await confirmDialog({
    title: `删除“${f.label}”？`,
    message: '该字段将从表单和页面中移除。记录中已填写的值仍会保留，如果您日后添加同定义字段，这些值会重新显示。',
    confirmLabel: '删除字段',
    danger: true,
  });
  if (!ok) return;
  save((app.settings().customFields || []).filter((x) => x.id !== f.id));
  toast('字段已删除');
}

function editField(f) {
  const existing = f.id ? f : null;
  const type = select({ name: 'type', value: f.type || 'text', options: FIELD_TYPES.map((t) => ({ value: t.id, label: t.label })) });
  const options = textarea({ name: 'options', value: (f.options || []).join('\n'), rows: 4, placeholder: '每行一个选项' });
  const optField = field('选项列表', options, { hint: '每行输入一个选项。' });
  const sync = () => (optField.hidden = type.value !== 'select');
  type.addEventListener('change', sync);
  sync();
  return formDialog({
    title: existing ? '编辑自定义字段' : '新建自定义字段',
    size: 'narrow',
    body: h('div.stack', field('字段名称', textInput({ name: 'label', value: f.label || '', autofocus: true }), { required: true }), field('字段类型', type), optField),
    submitLabel: existing ? '保存字段' : '添加字段',
    onSubmit: (fd) => {
      const opts = String(fd.get('options') || '')
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);
      if (fd.get('type') === 'select' && !opts.length) {
        options.setAttribute('aria-invalid', 'true');
        options.focus();
        return false;
      }
      const rec = { id: existing?.id || newId(), entity: f.entity, label: String(fd.get('label')).trim(), type: fd.get('type'), options: fd.get('type') === 'select' ? opts : [] };
      const all = app.settings().customFields || [];
      save(existing ? all.map((x) => (x.id === rec.id ? rec : x)) : [...all, rec]);
      toast(existing ? '字段已保存' : '字段已添加');
      return rec;
    },
  });
}
