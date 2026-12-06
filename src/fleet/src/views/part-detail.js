import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { openFormDialog } from '../ui/form.js';
import { vehicleName, formatDecimal } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { stockOnHand, lowStock, adjustStock } from '../core/actions.js';
import { pill, statusPill } from '../ui/components.js';
import { detailHeader, kvList, sectionCard, vehicleCell, attachmentsPanel, emptyPage, moreMenuButton, simpleTable, deleteWithUndo, money } from './common.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('parts', id)) return emptyPage('未找到配件', '该配件可能已被删除。');
  const get = () => store.get('parts', id);
  const editable = canEdit('parts');
  const body = ctx.live(() => {
    const p = get();
    if (!p) return null;
    const usage = [];
    for (const coll of ['serviceEntries', 'workOrders']) {
      for (const d of store.all(coll)) {
        if (coll === 'workOrders' && d.status === 'completed') continue;
        for (const li of d.lineItems || []) for (const x of li.parts || []) if (x.partId === id) usage.push({ id: `${d.id}:${x.id}`, coll, doc: d, qty: x.qty, cost: x.unitCost, date: coll === 'serviceEntries' ? d.date : d.issueDate });
      }
    }
    const pos = store.all('purchaseOrders').filter((po) => (po.items || []).some((it) => it.partId === id));
    return h(
      'div',
      detailHeader({
        back: { label: '配件库存', href: '#/parts' },
        thumb: h('span.thumb.lg', icon('package', 32)),
        title: p.description || p.number,
        sub: [p.number, p.manufacturer, p.mpn].filter(Boolean).join(' · '),
        meta: [h('span.strong', `库存 ${formatDecimal(stockOnHand(p), 2)} ${p.unit || ''}`), lowStock(p) ? pill('低库存', 'orange') : null, p.category ? h('span.mini-tag', p.category) : null, p.archived ? pill('已归档', 'gray') : null],
        actions: editable
          ? [
              h('button.btn', { type: 'button', onClick: () => adjust(p) }, icon('sliders', 15), '调整库存'),
              h('a.btn', { href: `#/parts/${id}/edit` }, icon('pencil', 15), '编辑'),
              moreMenuButton([
                canEdit('purchaseOrders') ? { label: '采购补货', icon: 'cart', run: () => navigate(`/purchase-orders/new?part=${id}`) } : null,
                { label: p.archived ? '恢复' : '归档', icon: p.archived ? 'unarchive' : 'archive', run: () => (store.patch('parts', id, { archived: !p.archived }), toast(p.archived ? '配件已恢复' : '配件已归档')) },
                { label: '删除配件', icon: 'trash', danger: true, run: () => deleteWithUndo('parts', p, { label: '配件', onDeleted: () => navigate('/parts') }) },
              ]),
            ]
          : [],
      }),
      h(
        'div.two-col',
        h(
          'div.col',
          sectionCard('详细信息', kvList([
            ['配件编号', p.number],
            ['描述', p.description],
            ['分类', p.category],
            ['制造商', p.manufacturer],
            ['制造商件号', p.mpn],
            ['条码 / UPC', p.upc],
            ['单位', p.unit],
            ['单价', money(p.unitCost || 0)],
            ['库存价值', money(Math.round(stockOnHand(p) * (Number(p.unitCost) || 0)))],
            ['备注', p.notes ? h('span.pre-wrap', p.notes) : null],
          ])),
          h('section.card.panel', h('div.card-head', h('h2.grow', '各位置库存')), h('div.card-body.flush', simpleTable({
            rows: (p.locations || []).map((l, i) => ({ ...l, id: String(i) })),
            caption: '各位置库存',
            empty: '暂无存放位置。',
            columns: [
              { id: 'loc', label: '存放位置', render: (l) => l.location },
              { id: 'aisle', label: '货位', render: (l) => l.aisle || '-' },
              { id: 'qty', label: '现有库存', align: 'r', render: (l) => h('span.num', formatDecimal(l.qty, 2)) },
              { id: 'reorder', label: '补货警戒线', align: 'r', render: (l) => (l.reorderPoint != null ? String(l.reorderPoint) : '-') },
              { id: 'status', label: '状态', render: (l) => (l.reorderPoint != null && (Number(l.qty) || 0) <= Number(l.reorderPoint) ? pill('低库存', 'orange') : '') },
            ],
          }))),
        ),
        h(
          'div.col',
          h('section.card.panel', h('div.card-head', h('h2.grow', '使用记录')), h('div.card-body.flush', simpleTable({
            rows: usage,
            caption: '配件使用记录',
            defaultSort: { id: 'date', dir: 'desc' },
            rowHref: (u) => `#/${u.coll === 'serviceEntries' ? 'service' : 'work-orders'}/${u.doc.id}`,
            empty: '尚未在任何维保或工单中使用。',
            columns: [
              { id: 'date', label: '日期', render: (u) => formatDate(u.date), sort: (u) => u.date },
              { id: 'what', label: '来源', render: (u) => (u.coll === 'serviceEntries' ? '维保记录' : `工单 #${u.doc.number}`) },
              { id: 'vehicle', label: '车辆', render: (u) => vehicleCell(u.doc.vehicleId, { sub: false, link: false }), sort: (u) => vehicleName(lookup.vehicle(u.doc.vehicleId)) },
              { id: 'qty', label: '数量', align: 'r', render: (u) => formatDecimal(u.qty, 2) },
            ],
          }))),
          pos.length ? sectionCard('采购单', h('ul.widget-list.no-top', pos.map((po) => h('li', h('a.widget-row', { href: `#/purchase-orders/${po.id}` }, statusPill('po', po.status), h('span.grow', `采购单 #${po.number}`), h('span.subtle', formatDate(po.date))))))) : null,
        ),
      ),
    );
  }, ['parts', 'serviceEntries', 'workOrders', 'purchaseOrders']);

  function adjust(p) {
    const loc = p.locations?.[0]?.location || app.settings().partLocations[0];
    openFormDialog({
      title: '调整库存',
      intro: '用于盘点、损耗或退货调整。工单和采购单会自动更新库存。',
      record: { location: loc, change: null },
      fields: [
        { id: 'location', label: '存放位置', type: 'select', required: true, options: () => [...new Set([...(p.locations || []).map((l) => l.location), ...app.settings().partLocations])] },
        {
          id: 'change',
          label: '变动数量',
          type: 'number',
          required: true,
          hint: '负数表示扣减库存，例如 -2。',
          validate: (n, all) => {
            if (!n) return '请输入非零的变动数量。';
            const at = Number(get()?.locations?.find((l) => l.location === all.location)?.qty) || 0;
            return n < 0 && at + n < 0 ? `${all.location} 当前仅有 ${formatDecimal(Math.max(0, at), 2)} 库存。` : null;
          },
        },
        { id: 'reason', label: '调整原因' },
      ],
      saveLabel: '确认调整',
      onSave: (v) => {
        adjustStock(store, p.id, v.location, Number(v.change));
        toast(`库存已调整 ${v.change > 0 ? '+' : ''}${v.change}`);
      },
    });
  }
  return { node: h('div.page.detail-page', body, h('div.two-col.top-gap', h('div.col', attachmentsPanel('parts', id, { title: '照片与文档' })), h('div.col'))), title: get().number };
}
