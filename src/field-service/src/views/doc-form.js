/**
 * Shared editor for quotes and invoices: client, title, details, line items,
 * totals, client-facing message, and internal notes.
 *
 * config: {
 *   coll: 'quotes' | 'invoices',
 *   noun: 'quote' | 'invoice',
 *   blank(query) -> draft,
 *   detailsFields(draft, markDirty) -> node[],
 *   titleKey: 'title' | 'subject',
 *   showDeposit, allowOptional,
 *   create(store, draft) -> Promise<record>,
 * }
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, field, textInput, textarea, emptyState } from '../ui/components.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { clientPicker, propertySelect, lineItemsEditor, totalsBlock } from './common.js';
import { applyEdits } from '../core/workflow.js';

const DOC_LABELS = { quotes: '报价单', invoices: '发票' };

export function renderDocForm(ctx, config) {
  const store = app.store;
  const { coll } = config;
  const Noun = DOC_LABELS[coll] || config.noun;
  const existing = ctx.params.id ? store.get(coll, ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h('div.page', emptyState({ icon: 'file', title: `未找到该${Noun}`, headingLevel: 1, actions: [h('a.btn.primary', { href: `#/${coll}` }, `返回${Noun}列表`)] }));
  }
  const draft = existing ? structuredClone(existing) : config.blank(ctx.query);
  draft.items ??= [];
  let saved = false;
  const titleKey = config.titleKey || 'title';

  // ---- Client -------------------------------------------------------------
  const propWrap = h('div');
  const drawProperty = () => {
    const client = lookup.client(draft.clientId);
    const sel = propertySelect(client, draft.propertyId, (v) => (draft.propertyId = v));
    propWrap.replaceChildren(...(sel ? [field('服务地点', sel)] : []));
  };
  const clientError = h('span.error-text', { role: 'alert', hidden: true }, `请选择此${Noun}对应的客户。`);
  const picker = clientPicker({
    value: draft.clientId,
    autofocus: !existing && !draft.clientId,
    onChange: (c) => {
      draft.clientId = c?.id || null;
      draft.propertyId = c?.properties?.[0]?.id || null;
      clientError.hidden = true;
      drawProperty();
    },
  });
  drawProperty();

  const titleInput = textInput({ value: draft[titleKey] || '', placeholder: config.titlePlaceholder || '例如：春季大扫除', autofocus: (existing || draft.clientId) ? true : null });
  titleInput.addEventListener('input', () => (draft[titleKey] = titleInput.value));

  const clientCard = h(
    'section.card',
    h('div.card-head', h('h2.grow', '客户')),
    h('div.card-body.stack', h('div.field', h('span.field-label#client-label', '客户'), picker, clientError), propWrap, field(config.titleLabel || '标题', titleInput)),
  );

  const detailsCard = h('section.card', h('div.card-head', h('h2.grow', `${Noun}详情`)), h('div.card-body.stack', config.detailsFields(draft)));

  // ---- Items and totals ---------------------------------------------------
  const totals = totalsBlock(draft, { editable: true, showDeposit: !!config.showDeposit, onChange: () => {} });
  const items = lineItemsEditor(draft, {
    allowOptional: !!config.allowOptional,
    onChange: () => totals.refresh(),
  });
  const itemsCard = h('section.card', h('div.card-head', h('h2.grow', '产品与服务')), h('div.card-body.flush', items, h('hr.divider'), totals));

  // ---- Messages -------------------------------------------------------------
  const msg = textarea({ value: draft.message || '', rows: 3, placeholder: `显示在${Noun}上的简短附言` });
  msg.addEventListener('input', () => (draft.message = msg.value));
  const disc = textarea({ value: draft.disclaimer || '', rows: 3, placeholder: '服务条款、保修说明或其他补充细则' });
  disc.addEventListener('input', () => (draft.disclaimer = disc.value));
  const notes = textarea({ value: draft.notes || '', rows: 3, placeholder: '仅团队内部可见' });
  notes.addEventListener('input', () => (draft.notes = notes.value));

  const messagesCard = h(
    'section.card',
    h('div.card-head', h('h2.grow', '附言与条款')),
    h('div.card-body.form-grid', field('给客户的附言', msg), field(config.disclaimerLabel || '合同或免责条款', disc)),
  );
  const notesCard = h('section.card', h('div.card-head', h('h2.grow', '内部备注')), h('div.card-body', field('备注', notes, { hint: '不会展示给客户' })));

  // ---- Save -----------------------------------------------------------------
  const saveBtn = h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : `保存${Noun}`);
  const form = h(
    'form.doc-form',
    { novalidate: true },
    h('div.doc-top', clientCard, detailsCard),
    itemsCard,
    messagesCard,
    notesCard,
    h(
      'div.form-actions',
      h('div.spacer'),
      h('a.btn', { href: existing ? `#/${coll}/${existing.id}` : `#/${coll}` }, '取消'),
      saveBtn,
    ),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!draft.clientId) {
      clientError.hidden = false;
      picker.querySelector('input')?.focus();
      return;
    }
    const problem = config.validate?.(draft);
    if (problem) {
      toast(problem, { type: 'error' });
      return;
    }
    draft.items = draft.items.filter((it) => it.name?.trim() || it.unitPrice || it.description?.trim());
    saveBtn.disabled = true;
    try {
      let rec;
      if (existing) {
        rec = store.put(coll, applyEdits(store.get(coll, existing.id) || existing, JSON.parse(initial), draft));
        toast(`${Noun}已更新`);
      } else {
        rec = await config.create(store, draft);
        toast(`已创建${Noun} #${rec.number}`);
      }
      saved = true;
      navigate(`/${coll}/${rec.id}`);
    } finally {
      saveBtn.disabled = false;
    }
  });

  const header = pageHeader({
    title: existing ? `编辑${Noun} #${existing.number}` : `新建${Noun}`,
    crumbs: [{ label: Noun, href: `#/${coll}` }, ...(existing ? [{ label: `#${existing.number}`, href: `#/${coll}/${existing.id}` }] : [])],
  });

  // Snapshot after the form is built: building it may normalize the draft.
  const initial = JSON.stringify(draft);
  return {
    node: h('div.page', header, form),
    title: existing ? `编辑${Noun} #${existing.number}` : `新建${Noun}`,
    dirty: () => !saved && JSON.stringify(draft) !== initial,
  };
}
