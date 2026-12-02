/**
 * Creating a company slot: a serial founder's next venture, a holding
 * company, a spun-out subsidiary. One name field; everything else is the
 * normal setup flow inside the new, empty cap table.
 */

import { el } from './dom.js';
import { field, flagInvalid } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';

export function openNewCompanyForm({ onCreated = null } = {}) {
  const nameInput = el('input.input', {
    type: 'text', placeholder: '星河智造科技有限公司', maxlength: 120, 'aria-label': '公司名称',
  });
  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    '创建公司');
  /* The slot is created and activated on the first attempt; if naming it
     fails, a retry must finish the naming, not mint another company. */
  let created = false;
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) {
        flagInvalid(nameInput, '请输入公司名称');
        nameInput.focus();
        toast('请输入公司名称', { icon: 'alert' });
        return;
      }
      saveBtn.disabled = true;
      try {
        if (!created) {
          await store.createCompany(name);
          created = true;
        }
        if (name) {
          await store.updateCompany({ name });
        }
        toast('公司已创建');
        modal.close();
        onCreated?.();
      } catch (err) {
        console.error(err);
        toast(created
          ? '公司已创建但命名未保存，请重试以完成命名'
          : '创建失败，请检查网络连接', { icon: 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      '将在当前账户下创建一份全新的空白股权架构表。各公司数据完全独立隔离，互不影响。'),
    field('公司名称', nameInput),
    saveBtn);
  const modal = openModal({ title: '新建公司', content: form });
}
