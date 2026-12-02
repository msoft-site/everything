import { el } from './dom.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';

export function openSupplierForm(supplier = null, { onSaved } = {}) {
  const isEdit = !!supplier;
  let fieldN = 0;

  const f = {
    name: el('input.input', { required: true, maxLength: 120, value: supplier?.name || '', placeholder: '例如：智联数码科技' }),
    contact: el('input.input', { maxLength: 120, value: supplier?.contact || '', placeholder: '联系人姓名' }),
    email: el('input.input', { type: 'email', maxLength: 120, value: supplier?.email || '', placeholder: 'orders@example.com' }),
    phone: el('input.input', { type: 'tel', maxLength: 40, value: supplier?.phone || '', placeholder: '021-5550-0100' }),
    website: el('input.input', { maxLength: 160, value: supplier?.website || '', placeholder: 'example.com' }),
    leadTimeDays: el('input.input', {
      type: 'number', min: 0, step: 1, inputmode: 'numeric',
      value: supplier?.leadTimeDays ?? '', placeholder: '例如：5',
    }),
    minOrder: el('input.input', {
      type: 'number', min: 0, step: '0.01', inputmode: 'decimal',
      value: supplier?.minOrder ?? '', placeholder: '选填',
    }),
    notes: el('textarea.textarea', { maxLength: 500, value: supplier?.notes || '', placeholder: '账期条款、配送日、对接说明等' }),
  };

  /** A positive whole number of days / amount of money, or null. */
  const posIntOrNull = (v) => (Number.isFinite(v) && Math.round(v) > 0 ? Math.round(v) : null);
  const posMoneyOrNull = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null);

  const nameErr = el('p.field-error', { id: 'sup-name-error', hidden: true }, '请输入供应商名称。');
  const submit = el('button.btn.btn-primary.btn-block', { type: 'submit' }, isEdit ? '保存修改' : '添加供应商');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const name = f.name.value.trim();
      nameErr.hidden = !!name;
      f.name.setAttribute('aria-invalid', String(!name));
      if (!name) { f.name.focus(); return; }
      const data = {
        name,
        contact: f.contact.value.trim(),
        email: f.email.value.trim(),
        phone: f.phone.value.trim(),
        website: f.website.value.trim(),
        leadTimeDays: posIntOrNull(f.leadTimeDays.valueAsNumber),
        minOrder: posMoneyOrNull(f.minOrder.valueAsNumber),
        notes: f.notes.value.trim(),
      };
      submit.disabled = true;
      try {
        if (isEdit) await store.updateSupplier(supplier.id, data);
        else await store.addSupplier(data);
        toast(isEdit ? '供应商已保存' : '供应商已添加');
        modal.close();
        onSaved?.();
      } catch (err) {
        console.error(err);
        submit.disabled = false;
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    field('供应商名称', f.name, { error: nameErr, required: true }),
    el('div.field-grid', {},
      field('联系人', f.contact),
      field('联系电话', f.phone),
      field('电子邮箱', f.email),
      field('网址', f.website)
    ),
    el('div.field-grid', {},
      field('交货周期（天）', f.leadTimeDays, { hint: '下单后通常需要几天到货' }),
      field('最低起订额', f.minOrder, { hint: `币种为 ${store.settings.currency}，低于此金额的采购单会提醒` })
    ),
    field('备注', f.notes),
    submit,
    isEdit && el('button.btn.btn-ghost.btn-block', {
      type: 'button',
      style: { color: 'var(--danger)', marginTop: '8px' },
      onclick: async () => {
        const count = store.products.filter((p) => p.supplierId === supplier.id).length;
        const ok = await confirmDialog({
          title: '删除该供应商？',
          message: count
            ? `将删除供应商“${supplier.name}”。其关联的 ${count} 件商品将被保留，仅取消供应商关联。`
            : `将删除供应商“${supplier.name}”。此操作无法撤销。`,
        });
        if (!ok) return;
        try {
          await store.deleteSupplier(supplier.id);
          toast('供应商已删除', { icon: 'trash' });
          modal.close();
          onSaved?.();
        } catch (err) {
          console.error(err);
          toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
        }
      },
    }, '删除供应商')
  );

  /* Unsaved typing must survive a mistap on the scrim. */
  const state = () => JSON.stringify(Object.values(f).map((n) => n.value));
  const opened = state();

  const modal = openModal({
    title: isEdit ? '编辑供应商' : '新建供应商',
    content: form,
    unsaved: () => state() !== opened,
  });

  function field(label, control, { error = null, hint = null, required = false } = {}) {
    const id = `sf-${++fieldN}`;
    control.id = id;
    // The hint is what the field means — "In USD; orders below it get
    // flagged" is the only statement of the currency, and of what the
    // number does. Next to the field it reached nobody who can't see it.
    const hintNode = hint ? el('p.hint', { id: `${id}-hint` }, hint) : null;
    const describedBy = [hintNode?.id, error?.id].filter(Boolean).join(' ');
    if (describedBy) control.setAttribute('aria-describedby', describedBy);
    if (required) control.setAttribute('aria-required', 'true');
    return el('div.field', {},
      el('label', { htmlFor: id }, label, required ? el('span', { 'aria-hidden': 'true' }, ' *') : null),
      control, hintNode, error);
  }
}
