import { el } from './dom.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { stockAt } from '../lib/stock.js';
import { formatQtyIn, unitLabel } from '../lib/units.js';

export function openLocationForm(location = null, { onSaved } = {}) {
  const isEdit = !!location;

  const nameInput = el('input.input', { id: 'loc-name', required: true, maxLength: 120, value: location?.name || '', placeholder: '例如：中心主仓库' });
  const noteInput = el('input.input', { id: 'loc-note', maxLength: 200, value: location?.note || '', placeholder: '例如：巷道货位编码 A3-12' });
  const nameErr = el('p.field-error', { id: 'loc-name-error', hidden: true }, '请输入库位名称。');
  nameInput.setAttribute('aria-describedby', nameErr.id);
  const submit = el('button.btn.btn-primary.btn-block', { type: 'submit' }, isEdit ? '保存修改' : '添加库位');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      nameErr.hidden = !!name;
      nameInput.setAttribute('aria-invalid', String(!name));
      if (!name) { nameInput.focus(); return; }
      submit.disabled = true;
      try {
        if (isEdit) await store.updateLocation(location.id, { name, note: noteInput.value.trim() });
        else await store.addLocation({ name, note: noteInput.value.trim() });
        toast(isEdit ? '库位已保存' : '库位已添加');
        modal.close();
        onSaved?.();
      } catch (err) {
        console.error(err);
        submit.disabled = false;
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
      }
    },
  },
    el('div.field', {},
      el('label', { htmlFor: 'loc-name' }, '库位名称', el('span', { 'aria-hidden': 'true' }, ' *')),
      nameInput, nameErr),
    el('div.field', {},
      el('label', { htmlFor: 'loc-note' }, '备注'),
      noteInput),
    submit,
    isEdit && el('button.btn.btn-ghost.btn-block', {
      type: 'button',
      style: { color: 'var(--danger)', marginTop: '8px' },
      onclick: async () => {
        // A count in progress froze its rows against a bucket; deleting
        // a location out from under it corrupts the apply. Asked in the
        // store's own words, rather than letting the refusal arrive as
        // a failed write reported as a connection problem.
        const blocked = store.locationDeleteBlocker(location.id);
        if (blocked) {
          toast(blocked, { icon: 'clipboard' });
          return;
        }
        const homed = store.products.filter((p) => p.locationId === location.id).length;
        /* Stock sitting here doesn't vanish, it moves to "No location" —
           a reassignment worth stating before it happens rather than
           discovering in the history afterwards. */
        const holding = store.products.filter((p) => stockAt(p, location.id) > 0);
        const units = holding.length === 1
          ? `“${holding[0].name}”的 ${formatQtyIn(stockAt(holding[0], location.id), holding[0].unit)} ${unitLabel(holding[0].unit, stockAt(holding[0], location.id))}`
          : `${holding.length} 种商品的现有库存`;
        const sentences = [`将删除库位“${location.name}”。`];
        if (homed) {
          sentences.push(`原默认归属该库位的 ${homed} 种商品将保留，仅清除默认库位设置。`);
        }
        if (holding.length) {
          sentences.push(`当前存放在此处的库存（${units}）将自动转入“未分配库位”，并写入历史记录。`);
        }
        if (sentences.length === 1) sentences.push('此操作无法撤销。');
        const ok = await confirmDialog({
          title: '删除该库位？',
          message: sentences.join(''),
        });
        if (!ok) return;
        try {
          await store.deleteLocation(location.id);
          toast('库位已删除', { icon: 'trash' });
          modal.close();
          onSaved?.();
        } catch (err) {
          console.error(err);
          toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
        }
      },
    }, '删除库位')
  );

  /* Unsaved typing must survive a mistap on the scrim. */
  const opened = `${nameInput.value}\0${noteInput.value}`;

  const modal = openModal({
    title: isEdit ? '编辑库位' : '新建库位',
    content: form,
    unsaved: () => `${nameInput.value}\0${noteInput.value}` !== opened,
  });
}
