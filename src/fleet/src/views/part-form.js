import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { formPage } from '../ui/form.js';
import { app } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { parseDecimal } from '../core/money.js';
import { emptyPage } from './common.js';

const UNITS = ['个', '夸脱', '加仑', '升', '对', '套', '箱', '支', '块', '桶', '只', '英尺', '米', '磅', '千克'];

export function render(ctx) {
  const store = app.store;
  const s = app.settings();
  const existing = ctx.params.id ? store.get('parts', ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage('未找到配件', '该配件可能已被删除。');
  let locs = structuredClone(existing?.locations?.length ? existing.locations : [{ location: s.partLocations[0] || '主维修车间', qty: 0, aisle: '', reorderPoint: null }]);
  const locList = h('div.loc-list');
  function draw() {
    locList.replaceChildren(
      ...locs.map((l, i) => {
        const where = h('select.select.sm', { 'aria-label': `存放位置 ${i + 1}` }, [...new Set([...s.partLocations, l.location].filter(Boolean))].map((x) => h('option', { value: x }, x)));
        where.value = l.location;
        const qty = h('input.input.sm.num', { type: 'text', inputmode: 'decimal', value: l.qty ?? 0, 'aria-label': `位置 ${i + 1} 库存数量` });
        const aisle = h('input.input.sm', { type: 'text', value: l.aisle || '', placeholder: '货道、货架、货位', 'aria-label': `位置 ${i + 1} 货位` });
        const reorder = h('input.input.sm.num', { type: 'text', inputmode: 'decimal', value: l.reorderPoint ?? '', placeholder: '无', 'aria-label': `位置 ${i + 1} 补货警戒线` });
        const num = (el) => {
          const n = parseDecimal(el.value);
          Number.isNaN(n) ? el.setAttribute('aria-invalid', 'true') : el.removeAttribute('aria-invalid');
          return n;
        };
        const upd = () => Object.assign(l, { location: where.value, qty: num(qty) ?? 0, aisle: aisle.value, reorderPoint: num(reorder) });
        for (const el of [where, qty, aisle, reorder]) el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', upd);
        return h('div.loc-row', h('label.li-mini', h('span', '存放位置'), where), h('label.li-mini', h('span', '现有库存'), qty), h('label.li-mini', h('span', '货位'), aisle), h('label.li-mini', h('span', '补货警戒线'), reorder), locs.length > 1 ? h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除位置 ${i + 1}`, onClick: () => removeLoc(i) }, icon('trash', 15)) : h('span'));
      }),
      ...(s.partLocations.length > locs.length ? [h('button.btn.sm', { type: 'button', onClick: addLoc }, icon('plus', 15), '添加位置')] : []),
    );
  }
  function addLoc() {
    locs.push({ location: s.partLocations.find((x) => !locs.some((l) => l.location === x)), qty: 0, aisle: '', reorderPoint: null });
    draw();
    locList.children[locs.length - 1]?.querySelector('select')?.focus();
  }
  // Keep keyboard focus in the list: on the remove button of the row that
  // took this one's place, or on the location of the row that is left.
  function removeLoc(i) {
    locs.splice(i, 1);
    draw();
    const row = locList.children[Math.min(i, locs.length - 1)];
    (row?.querySelector('button.icon-btn') || row?.querySelector('select'))?.focus();
  }
  draw();
  Object.defineProperty(locList, 'value', { get: () => JSON.stringify(locs) });
  const page = formPage({
    title: existing ? `编辑配件 ${existing.number}` : '新建配件',
    crumbs: [{ label: '配件库存', href: '#/parts' }, { label: existing ? existing.number : '新建' }],
    record: existing || { unit: '个', category: s.partCategories[0] },
    saveLabel: existing ? '保存配件' : '添加配件',
    sections: [
      {
        id: 'details',
        title: '详细信息',
        fields: [
          { id: 'number', label: '配件编号', required: true, validate: (v) => (store.all('parts').some((p) => p.number?.toLowerCase() === v.toLowerCase() && p.id !== existing?.id) ? '已有其他配件使用该编号。' : null) },
          { id: 'description', label: '配件名称/描述', required: true },
          { id: 'category', label: '分类', type: 'select', options: () => s.partCategories },
          { id: 'unit', label: '计量单位', type: 'select', required: true, options: () => [...new Set([...UNITS, existing?.unit].filter(Boolean))] },
          { id: 'manufacturer', label: '制造商' },
          { id: 'mpn', label: '制造商件号' },
          { id: 'upc', label: '条码 / UPC' },
          { id: 'unitCost', label: '单价', type: 'money' },
          { id: 'notes', label: '备注', type: 'textarea', rows: 2, span: 2 },
        ],
      },
      { id: 'stock', title: '库存分布', intro: existing ? '在此修改数量将记录为库存调整。通常库存会通过工单和采购单自动变动。' : '各存放位置的初始库存数量。', fields: [{ id: 'locs', label: '存放位置', type: 'custom', noLabel: true, span: 2, render: () => locList }] },
    ],
    onCancel: () => back(existing ? `/parts/${existing.id}` : '/parts'),
    onSave: (v) => {
      // Build on the stored part, not the one the form opened with: work
      // orders, purchase orders, and other devices may have moved its stock,
      // cost, or files meanwhile.
      const cur = existing && store.get('parts', existing.id);
      if (existing && !cur) {
        toast('该配件已被删除，更改未保存。', { type: 'error' });
        return false;
      }
      if (locs.some((l) => Number.isNaN(l.qty) || Number.isNaN(l.reorderPoint))) {
        toast('请以数字格式输入库存数量和补货警戒线。', { type: 'error' });
        return false;
      }
      if (new Set(locs.map((l) => l.location)).size < locs.length) {
        toast('每个存放位置只能列出一次。', { type: 'error' });
        return false;
      }
      const { locs: _, ...rest } = v;
      const saved = store.put('parts', { ...(cur || { archived: false, attachments: [] }), ...rest, unitCost: cur && (v.unitCost || 0) === (existing.unitCost || 0) ? cur.unitCost || 0 : v.unitCost || 0, locations: cur ? mergeStock(existing.locations || [], locs, cur.locations || []) : locs });
      page.form.markClean();
      toast(existing ? '配件已保存' : '配件已添加');
      navigate(`/parts/${saved.id}`, { replace: !existing });
    },
  });
  return { node: page.node, title: existing ? '编辑配件' : '新建配件', dirty: () => page.form.dirty() };
}

/**
 * The locations to save for an edited part: the quantity typed at each
 * location counts as a change from what the form opened with, applied to
 * the stock there now. Locations added elsewhere meanwhile are kept.
 */
function mergeStock(opened, edited, stored) {
  const was = new Map(opened.map((l) => [l.location, Number(l.qty) || 0]));
  const now = new Map(stored.map((l) => [l.location, Number(l.qty) || 0]));
  const out = edited.map((l) => (was.has(l.location) && now.has(l.location) ? { ...l, qty: Math.round((now.get(l.location) + l.qty - was.get(l.location)) * 1000) / 1000 } : l));
  for (const l of stored) if (!was.has(l.location) && !edited.some((x) => x.location === l.location)) out.push(l);
  return out;
}
