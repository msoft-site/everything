import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { app, canEdit } from '../app.js';
import { formatDecimal } from '../core/format.js';
import { stockOnHand, lowStock } from '../core/actions.js';
import { pill } from '../ui/components.js';
import { dash, money, loadImage, archiveBulk } from './common.js';
import { importParts } from './importers.js';
import { stat } from './service.js';

export function render(ctx) {
  const store = app.store;
  const editable = canEdit('parts');
  return renderList(ctx, {
    key: 'parts',
    title: '配件库存',
    intro: '用于维修工单和维保记录的配件库存。工单完工时自动扣减库存，采购单收货时自动增加库存。',
    coll: 'parts',
    watch: ['purchaseOrders'],
    csvName: 'parts',
    actions: editable ? [h('a.btn', { href: '#/purchase-orders' }, icon('cart', 15), '采购单'), h('a.btn.primary', { href: '#/parts/new' }, icon('plus', 16), '添加配件')] : [],
    more: editable ? [{ label: '从 CSV 导入', icon: 'upload', run: importParts }] : [],
    tabs: [
      { id: 'active', label: '在用', filter: (p) => !p.archived },
      { id: 'low', label: '低库存', dot: 'orange', filter: (p) => !p.archived && lowStock(p) },
      { id: 'archived', label: '已归档', filter: (p) => p.archived },
    ],
    filters: [
      fieldFilter('category', '分类', 'category', () => app.settings().partCategories.map((c) => ({ value: c, label: c }))),
      fieldFilter('manufacturer', '制造商', (p) => p.manufacturer || '', () => [...new Set(store.all('parts').map((p) => p.manufacturer).filter(Boolean))].sort().map((m) => ({ value: m, label: m }))),
      { id: 'location', label: '存放位置', options: () => app.settings().partLocations.map((l) => ({ value: l, label: l })), match: (p, vals) => (p.locations || []).some((l) => vals.has(l.location)) },
    ],
    defaultSort: { id: 'number', dir: 'asc' },
    search: (p) => [p.number, p.description, p.manufacturer, p.mpn, p.category, p.upc].join(' '),
    rowHref: (p) => `#/parts/${p.id}`,
    summary: (rows) => h('div.summary-stats', stat('配件种类', rows.length), stat('库存总量', formatDecimal(rows.reduce((a, p) => a + stockOnHand(p), 0), 1)), stat('库存总值', money(rows.reduce((a, p) => a + Math.round(stockOnHand(p) * (Number(p.unitCost) || 0)), 0))), stat('低库存', rows.filter(lowStock).length)),
    columns: [
      { id: 'number', label: '配件', fixed: true, render: (p) => { const t = h('span.thumb.sm', icon('package', 15)); if (p.photo) loadImage(t, p.photo); return h('span.cell-vehicle', t, h('span.cell-text', h('span.cell-title', p.number), h('span.cell-sub', p.description || ''))); }, sort: (p) => p.number, csv: (p) => p.number },
      { id: 'description', label: '描述', hidden: true, render: (p) => p.description || dash(), sort: (p) => p.description || '' },
      { id: 'category', label: '分类', render: (p) => p.category || dash(), sort: (p) => p.category || '' },
      { id: 'manufacturer', label: '制造商', render: (p) => p.manufacturer || dash(), sort: (p) => p.manufacturer || '' },
      { id: 'mpn', label: '制造商件号', hidden: true, render: (p) => p.mpn || dash(), sort: (p) => p.mpn || '' },
      { id: 'location', label: '存放位置', render: (p) => h('span.truncate', (p.locations || []).map((l) => `${l.location}${l.aisle ? `（${l.aisle}）` : ''}`).join('、') || '-'), csv: (p) => (p.locations || []).map((l) => `${l.location}${l.aisle ? ` (${l.aisle})` : ''}`).join('; ') },
      { id: 'onhand', label: '现有库存', align: 'r', render: (p) => h('span.row.gap-4.end', lowStock(p) ? pill('低库存', 'orange') : null, h('span.num', `${formatDecimal(stockOnHand(p), 2)} ${p.unit || ''}`)), sort: stockOnHand, csv: (p) => Math.round(stockOnHand(p) * 1000) / 1000 },
      { id: 'cost', label: '单价', align: 'r', render: (p) => h('span.money', money(p.unitCost || 0)), sort: (p) => Number(p.unitCost) || 0, csv: (p) => ((Number(p.unitCost) || 0) / 100).toFixed(2) },
      { id: 'value', label: '库存价值', align: 'r', render: (p) => h('span.money', money(Math.round(stockOnHand(p) * (Number(p.unitCost) || 0)))), sort: (p) => stockOnHand(p) * (Number(p.unitCost) || 0), csv: (p) => (Math.round(stockOnHand(p) * (Number(p.unitCost) || 0)) / 100).toFixed(2) },
    ],
    mobile: (p) => h('div.grow', h('div.row', h('strong.grow.truncate', `${p.number} ${p.description || ''}`), lowStock(p) ? pill('低库存', 'orange') : null), h('div.subtle', `库存 ${formatDecimal(stockOnHand(p), 2)} · ${money(p.unitCost || 0)}`)),
    bulk: editable ? [archiveBulk('parts', '配件')] : null,
    empty: { icon: 'package', title: '暂无配件', text: '管理滤清器、油液等常备配件的库存与成本。', action: () => h('a.btn.primary', { href: '#/parts/new' }, icon('plus', 16), '添加配件') },
  });
}
