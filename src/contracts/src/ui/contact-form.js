import { el } from './dom.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { field, textInput, formSnapshot } from './bits.js';

/**
 * Create/edit a contact in a sheet. openContactForm({ contact?, onSaved? })
 * Resolves through onSaved(contact) so callers (e.g. the contract form's
 * inline "New contact") can pick up the result.
 */
export function openContactForm({ contact = null, onSaved = null } = {}) {
  const isEdit = !!contact;

  const name = textInput({ value: contact?.name || '', required: true, autocomplete: 'off', maxLength: 80 });
  const company = textInput({ value: contact?.company || '', autocomplete: 'organization', maxLength: 80 });
  const role = textInput({ value: contact?.role || '', maxLength: 80 });
  const email = textInput({ value: contact?.email || '', type: 'email', autocomplete: 'off', inputmode: 'email' });
  const phone = textInput({ value: contact?.phone || '', type: 'tel', autocomplete: 'off', inputmode: 'tel' });
  const notes = el('textarea.input', { rows: 3, maxLength: 2000 }, contact?.notes || '');

  const save = el('button.btn.btn-primary.btn-block', { type: 'submit' },
    isEdit ? '保存修改' : '添加联系人');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      save.disabled = true;
      const data = {
        name: name.value, company: company.value, role: role.value,
        email: email.value, phone: phone.value, notes: notes.value,
      };
      try {
        const saved = isEdit
          ? await store.updateContact(contact.id, data)
          : await store.addContact(data);
        modal.close();
        toast(isEdit ? '联系人已更新' : '联系人已添加');
        onSaved?.(saved);
      } catch (err) {
        console.error(err);
        save.disabled = false;
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    field('姓名', name),
    el('div.field-row', {},
      field('公司', company, { grow: true }),
      field('职位', role, { grow: true })
    ),
    el('div.field-row', {},
      field('邮箱', email, { grow: true }),
      field('电话', phone, { grow: true })
    ),
    field('备注', notes),
    save
  );

  const initial = formSnapshot(form);
  const modal = openModal({
    title: isEdit ? '编辑联系人' : '新建联系人',
    content: form,
    beforeClose: () => formSnapshot(form) === initial || confirmDialog({
      title: '放弃未保存的更改？',
      message: isEdit
        ? '您对此联系人的未保存修改将会丢失。'
        : '此联系人尚未保存。',
      confirmLabel: '放弃',
    }),
  });
  return modal;
}
