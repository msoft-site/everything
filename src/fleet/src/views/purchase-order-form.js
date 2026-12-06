import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { formPage, picker } from '../ui/form.js';
import { app, lookup } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { newId } from '../core/ids.js';
import { centsToInput, parseMoney, parseDecimal } from '../core/money.js';
import { poTotals } from '../core/totals.js';
import { stockOnHand } from '../core/actions.js';
import { statusMeta } from '../core/status.js';
import { options, emptyPage, money } from './common.js';

export function render(ctx) {
  const store = app.store;
  const s = app.settings();
  const existing = ctx.params.id ? store.get('purchaseOrders', ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage('未找到采购单', '该采购单可能已被删除。');
  const first = ctx.query.part ? lookup.part(ctx.query.part) : null;
  let items = structuredClone(existing?.items || (first ? [{ id: newId(), partId: first.id, qty: 1, unitCost: first.unitCost || 0, received: 0 }] : []));
  const totalsNode = h('dl.totals.readonly');
  const list = h('div.po-items');
  let shipping = existing?.shipping || 0;
  let tax = existing?.taxPercent || 0;
  const drawTotals = () => {
    const t = poTotals({ items, shipping, taxPercent: tax });
    totalsNode.replaceChildren(h('div', h('dt', '小计'), h('dd.money', money(t.subtotal))), h('div', h('dt', '税费'), h('dd.money', money(t.tax))), h('div', h('dt', '运费'), h('dd.money', money(t.shipping))), h('div.grand', h('dt', '总计'), h('dd.money', money(t.total))));
  };
  function draw() {
    list.replaceChildren(
      ...items.map((it, i) => {
        const part = lookup.part(it.partId);
        const qty = h('input.input.sm.num', { type: 'text', inputmode: 'decimal', value: it.qty ?? '', 'aria-label': `${part?.description || '配件'} 数量` });
        const cost = h('input.input.sm.num', { type: 'text', inputmode: 'decimal', value: it.unitCost ? centsToInput(it.unitCost) : '', 'aria-label': `${part?.description || '配件'} 单价` });
        const line = h('span.money.li-amount', money(Math.round((Number(it.qty) || 0) * (Number(it.unitCost) || 0))));
        const upd = () => {
          it.qty = parseDecimal(qty.value) || 0;
          it.unitCost = parseMoney(cost.value) || 0;
          for (const [el, bad] of [[qty, !(it.qty > 0)], [cost, it.unitCost < 0]]) bad ? el.setAttribute('aria-invalid', 'true') : el.removeAttribute('aria-invalid');
          line.textContent = money(Math.round(it.qty * it.unitCost));
          drawTotals();
        };
        qty.addEventListener('input', upd);
        cost.addEventListener('input', upd);
        return h('div.li-part', icon('package', 15), h('span.grow.truncate', part?.description || '配件', h('span.cell-sub', `${part?.number || ''}${part ? ` · 库存 ${stockOnHand(part)}` : ''}`)), h('label.li-mini', h('span', '数量'), qty), h('label.li-mini', h('span', '单价'), cost), line, h('button.icon-btn.sm', { type: 'button', 'aria-label': '移除明细', onClick: () => (items.splice(i, 1), draw()) }, icon('x', 15)));
      }),
    );
    if (!items.length) list.append(h('p.mini-empty', '此采购单尚未添加配件。'));
    drawTotals();
  }
  const add = picker({
    label: '添加配件',
    placeholder: '添加配件',
    items: options.parts(),
    allowClear: false,
    onChange: (pid) => {
      if (!pid) return;
      const part = lookup.part(pid);
      items.push({ id: newId(), partId: pid, qty: 1, unitCost: part?.unitCost || 0, received: 0 });
      add.value = null;
      draw();
    },
  });
  draw();
  const editor = h('div', list, h('div.li-part-add', add), totalsNode);
  Object.defineProperty(editor, 'value', { get: () => JSON.stringify(items) });

  const page = formPage({
    title: existing ? `编辑采购单 #${existing.number}` : '新建采购单',
    crumbs: [{ label: '采购单', href: '#/purchase-orders' }, { label: existing ? `#${existing.number}` : '新建' }],
    record: existing || { status: 'draft', date: app.today(), location: s.partLocations[0], vendorId: null },
    saveLabel: existing ? '保存采购单' : '创建采购单',
    sections: [
      {
        id: 'details',
        title: '详细信息',
        fields: [
          { id: 'vendorId', label: '供应商', type: 'picker', required: true, options: options.vendors('parts', existing?.vendorId), span: 2 },
          { id: 'status', label: '状态', type: 'select', required: true, options: () => [{ value: 'draft', label: '草稿' }, { value: 'ordered', label: '已下单' }, ...(existing && ['partial', 'received', 'cancelled'].includes(existing.status) ? [{ value: existing.status, label: statusMeta('po', existing.status).label }] : []), { value: 'cancelled', label: '已取消' }].filter((x, i, a) => a.findIndex((y) => y.value === x.value) === i) },
          { id: 'location', label: '入库位置', type: 'select', required: true, options: () => s.partLocations },
          { id: 'date', label: '下单日期', type: 'date', required: true },
          { id: 'expectedDate', label: '预计到货日期', type: 'date' },
          { id: 'notes', label: '备注', type: 'textarea', rows: 2, span: 2 },
        ],
      },
      {
        id: 'items',
        title: '采购配件',
        fields: [
          { id: 'items', label: '配件', type: 'custom', noLabel: true, span: 2, render: () => editor },
          { id: 'taxPercent', label: '税率', type: 'number', min: 0, step: '0.01', unit: '%' },
          { id: 'shipping', label: '运费', type: 'money' },
        ],
      },
    ],
    onChange: (v, fid) => {
      if (fid === 'taxPercent' || fid === 'shipping') {
        tax = Number(v.taxPercent) || 0;
        shipping = Number(v.shipping) || 0;
        drawTotals();
      }
    },
    onCancel: () => back(existing ? `/purchase-orders/${existing.id}` : '/purchase-orders'),
    onSave: async (v) => {
      // Build on the stored record, not the one the form opened with: files
      // and other changes may have arrived meanwhile.
      const cur = existing && store.get('purchaseOrders', existing.id);
      if (existing && !cur) {
        toast('该采购单已被删除，更改未保存。', { type: 'error' });
        return false;
      }
      if (!items.length) {
        toast('请至少添加一项配件。', { type: 'error' });
        return false;
      }
      if (items.some((it) => !(Number(it.qty) > 0) || Number(it.unitCost) < 0)) {
        toast('每项配件的数量需大于 0，单价不能为负数。', { type: 'error' });
        return false;
      }
      const short = items.find((it) => Number(it.qty) < (Number(it.received) || 0));
      if (short) {
        toast(`${lookup.part(short.partId)?.description || '某配件'} 已收货 ${short.received}，订购数量不能少于已收数量。`, { type: 'error' });
        return false;
      }
      const data = { ...(cur || {}), ...v, items, taxPercent: Number(v.taxPercent) || 0, shipping: v.shipping || 0 };
      // A partly received order with nothing left to receive is complete.
      if (data.status === 'partial' && items.every((it) => (Number(it.received) || 0) >= Number(it.qty))) Object.assign(data, { status: 'received', receivedDate: data.receivedDate || app.today() });
      delete data.items_;
      const saved = existing ? store.put('purchaseOrders', data) : store.put('purchaseOrders', { ...data, number: await store.nextNumber('purchaseOrders') });
      page.form.markClean();
      toast(existing ? '采购单已保存' : `采购单 #${saved.number} 已创建`);
      navigate(`/purchase-orders/${saved.id}`, { replace: !existing });
    },
  });
  return { node: page.node, title: '采购单', dirty: () => page.form.dirty() };
}
