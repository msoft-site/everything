import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { openFormDialog } from '../ui/form.js';
import { formatDecimal } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { poTotals } from '../core/totals.js';
import { receivePurchaseOrder } from '../core/actions.js';
import { statusPill } from '../ui/components.js';
import { detailHeader, kvList, sectionCard, vendorCell, attachmentsPanel, commentsPanel, emptyPage, moreMenuButton, deleteWithUndo, money } from './common.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('purchaseOrders', id)) return emptyPage('未找到采购单', '该采购单可能已被删除。');
  const get = () => store.get('purchaseOrders', id);
  const editable = canEdit('purchaseOrders');
  const body = ctx.live(() => {
    const po = get();
    if (!po) return null;
    const t = poTotals(po);
    const open = ['ordered', 'partial'].includes(po.status);
    return h(
      'div',
      detailHeader({
        back: { label: '采购单', href: '#/purchase-orders' },
        title: `采购单 #${po.number}`,
        meta: [statusPill('po', po.status), po.vendorId ? vendorCell(po.vendorId) : null, h('span.money.strong', money(t.total))],
        actions: editable
          ? [
              po.status === 'draft' ? h('button.btn.primary', { type: 'button', onClick: () => (store.patch('purchaseOrders', id, { status: 'ordered' }), toast('已标记为已下单')) }, icon('send', 15), '标记为已下单') : null,
              open ? h('button.btn.primary', { type: 'button', onClick: () => receive(po) }, icon('package-check', 16), '收货入库') : null,
              h('button.btn', { type: 'button', onClick: () => print() }, icon('printer', 15), '打印'),
              po.status !== 'received' ? h('a.btn', { href: `#/purchase-orders/${id}/edit` }, icon('pencil', 15), '编辑') : null,
              moreMenuButton([
                po.status !== 'received' && po.status !== 'cancelled' ? { label: '取消订单', icon: 'ban', run: () => (store.patch('purchaseOrders', id, { status: 'cancelled' }), toast('采购单已取消')) } : null,
                { label: '删除', icon: 'trash', danger: true, run: () => deleteWithUndo('purchaseOrders', po, { label: '采购单', message: po.status === 'received' || po.status === 'partial' ? '已入库的配件库存将保留。' : null, onDeleted: () => navigate('/purchase-orders') }) },
              ]),
            ]
          : [],
      }),
      h(
        'div.two-col',
        h(
          'div.col',
          h(
            'section.card.panel',
            h('div.card-head', h('h2.grow', '配件明细')),
            h(
              'div.table-wrap',
              h(
                'table.table.compact',
                h('thead', h('tr', h('th', { scope: 'col' }, '配件'), h('th.r', { scope: 'col' }, '订购数'), h('th.r', { scope: 'col' }, '已收货'), h('th.r', { scope: 'col' }, '单价'), h('th.r', { scope: 'col' }, '小计'))),
                h(
                  'tbody',
                  (po.items || []).map((it) => {
                    const p = lookup.part(it.partId);
                    return h('tr', h('td', p ? h('a', { href: `#/parts/${p.id}` }, p.description || p.number) : '已删除配件', h('div.cell-sub', p?.number || '')), h('td.r.num', formatDecimal(it.qty, 2)), h('td.r.num', formatDecimal(it.received || 0, 2)), h('td.r.money', money(it.unitCost)), h('td.r.money', money(Math.round((Number(it.qty) || 0) * (Number(it.unitCost) || 0)))));
                  }),
                ),
              ),
            ),
            h('dl.totals.readonly', h('div', h('dt', '小计'), h('dd.money', money(t.subtotal))), h('div', h('dt', `税费 (${po.taxPercent || 0}%)`), h('dd.money', money(t.tax))), h('div', h('dt', '运费'), h('dd.money', money(t.shipping))), h('div.grand', h('dt', '总计'), h('dd.money', money(t.total)))),
          ),
        ),
        h(
          'div.col',
          sectionCard('详细信息', kvList([
            ['供应商', po.vendorId ? vendorCell(po.vendorId) : null],
            ['下单日期', formatDate(po.date)],
            ['预计到货', po.expectedDate ? formatDate(po.expectedDate) : null],
            ['收货日期', po.receivedDate ? formatDate(po.receivedDate) : null],
            ['入库位置', po.location],
            ['备注', po.notes ? h('span.pre-wrap', po.notes) : null],
          ])),
        ),
      ),
    );
  }, ['purchaseOrders', 'parts', 'vendors']);

  function receive(po) {
    const fields = (po.items || [])
      .filter((it) => (Number(it.received) || 0) < (Number(it.qty) || 0))
      .map((it) => ({ id: `r_${it.id}`, label: `${lookup.part(it.partId)?.description || '配件'}（待收 ${formatDecimal((Number(it.qty) || 0) - (Number(it.received) || 0), 2)}）`, type: 'number', min: 0, step: '0.01', span: 2 }));
    const rec = Object.fromEntries((po.items || []).map((it) => [`r_${it.id}`, Math.max(0, (Number(it.qty) || 0) - (Number(it.received) || 0))]));
    openFormDialog({
      title: `采购单 #${po.number} 收货入库`,
      intro: `收货配件将自动入库至 ${po.location || '默认仓库'}。`,
      record: { ...rec, date: app.today() },
      fields: [{ id: 'date', label: '收货日期', type: 'date', required: true, span: 2 }, ...fields],
      saveLabel: '确认收货',
      onSave: (v) => {
        const received = Object.fromEntries((po.items || []).map((it) => [it.id, Number(v[`r_${it.id}`]) || 0]));
        if (!Object.values(received).some((q) => q > 0)) {
          toast('请至少为一项配件输入收货数量。', { type: 'error' });
          return false;
        }
        // Add to what is received now, which may have changed on another device.
        const out = receivePurchaseOrder(store, get() || po, received, v.date);
        toast(out.status === 'received' ? '全部配件已收货入库' : '已收货入库，仍有部分配件待到货。');
      },
    });
  }
  return { node: h('div.page.detail-page', body, h('div.two-col.top-gap', h('div.col', attachmentsPanel('purchaseOrders', id, { title: '发票与文档' })), h('div.col', commentsPanel('purchaseOrders', id)))), title: `采购单 #${get().number}` };
}
