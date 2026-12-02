/**
 * Add or edit a stakeholder. Lives in ui/ rather than beside the list view
 * so both the list and the per-holder detail can open it without the two
 * views importing each other.
 */

import { el } from './dom.js';
import { field, flagInvalid, holderNamed } from './bits.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { store, isRefusal } from '../lib/store.js';
import { STAKEHOLDER_KINDS, stakeholderKindInfo, EMAIL_MAX } from '../lib/captable.js';

export function openStakeholderForm(existing = null) {
  const nameInput = el('input.input', {
    type: 'text', value: existing?.name || '', placeholder: '个人姓名或机构名称',
    maxlength: 120, required: true, 'aria-label': '姓名/名称',
  });
  const emailInput = el('input.input', {
    type: 'email', value: existing?.email || '', placeholder: 'name@example.com',
    maxlength: EMAIL_MAX, 'aria-label': '电子邮箱',
  });
  const twinHint = el('p.field-hint.warn', { role: 'status', hidden: true });
  const syncTwin = () => {
    const twin = holderNamed(nameInput.value, store.stakeholders.filter((h) => h.id !== existing?.id));
    twinHint.hidden = !twin;
    twinHint.textContent = twin
      ? `${twin.name} 已存在于当前股权架构表中。系统在所有数据表中均会将同名股东区分存储，但活动动态记录仍按姓名匹配展示。`
      : '';
  };
  nameInput.addEventListener('input', syncTwin);
  syncTwin();
  const kindSelect = el('select.select', { 'aria-label': '股东类型' },
    STAKEHOLDER_KINDS.map((k) => el('option', {
      value: k.value, selected: k.value === (existing?.kind || 'employee'),
    }, k.label)));

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    existing ? '保存修改' : '添加股东');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) {
        flagInvalid(nameInput);
        nameInput.focus();
        toast('请输入股东姓名或名称', { icon: 'alert' });
        return;
      }
      saveBtn.disabled = true;
      const input = { name, email: emailInput.value.trim(), kind: kindSelect.value };
      try {
        if (existing) {
          await store.updateStakeholder(existing.id, input);
          toast('股东信息已更新');
        } else {
          await store.addStakeholder(input);
          store.logActivity(`已添加${stakeholderKindInfo(input.kind).label}：${name}`, 'users');
          toast('已添加股东');
        }
        modal.close();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    field('姓名/名称', nameInput, twinHint),
    el('div.form-grid', {},
      field('类型', el('div.select-wrap', {}, kindSelect)),
      field('电子邮箱', emailInput, '选填')),
    saveBtn
  );
  twinHint.id = `${nameInput.id}-hint`;
  nameInput.setAttribute('aria-describedby', twinHint.id);

  const modal = openModal({
    title: existing ? `编辑 ${existing.name}` : '添加股东',
    content: form,
  });
}
