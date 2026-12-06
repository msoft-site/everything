import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { vehicleName, telHref, mapsUrl } from '../core/format.js';
import { formatDate, addDays } from '../core/dates.js';
import { VENDOR_KINDS } from '../core/status.js';
import { docTotals } from '../core/totals.js';
import { pill } from '../ui/components.js';
import { detailHeader, kvList, sectionCard, vehicleCell, attachmentsPanel, commentsPanel, emptyPage, moreMenuButton, simpleTable, deleteWithUndo, money, deletedNotice } from './common.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('vendors', id)) return emptyPage('未找到供应商', '该供应商可能已被删除。');
  const get = () => store.get('vendors', id);
  const files = h('div.two-col.top-gap', h('div.col', attachmentsPanel('vendors', id, { title: '文档' })), h('div.col', commentsPanel('vendors', id)));
  const body = ctx.live(() => {
    const v = get();
    files.hidden = !v;
    if (!v) return deletedNotice('供应商', { href: '#/vendors', label: '返回供应商列表' });
    const today = app.today();
    const lines = [
      ...store.all('fuel').filter((f) => f.vendorId === id).map((f) => ({ id: f.id, date: f.date, vehicleId: f.vehicleId, type: f.kind === 'charge' ? '充电' : '加油', amount: Number(f.total) || 0, href: `#/fuel/${f.id}` })),
      ...store.all('serviceEntries').filter((e) => e.vendorId === id).map((e) => ({ id: e.id, date: e.date, vehicleId: e.vehicleId, type: '维保', amount: docTotals(e).total, href: `#/service/${e.id}` })),
      ...store.all('expenses').filter((e) => e.vendorId === id).map((e) => ({ id: e.id, date: e.date, vehicleId: e.vehicleId, type: e.type, amount: Number(e.amount) || 0, href: null })),
    ];
    const total = lines.reduce((a, l) => a + l.amount, 0);
    const last90 = lines.filter((l) => l.date >= addDays(today, -89)).reduce((a, l) => a + l.amount, 0);
    const kinds = (v.kinds || []).map((k) => VENDOR_KINDS.find((x) => x.id === k)?.label).filter(Boolean);
    return h(
      'div',
      detailHeader({
        back: { label: '供应商', href: '#/vendors' },
        title: v.name,
        sub: v.address || '',
        meta: [...kinds.map((k) => h('span.mini-tag', k)), v.phone ? h('a.row.gap-4', { href: telHref(v.phone) }, icon('phone', 14), v.phone) : null, v.email ? h('a.row.gap-4', { href: `mailto:${v.email}` }, icon('mail', 14), v.email) : null, v.archived ? pill('已归档', 'gray') : null],
        actions: canEdit('vendors')
          ? [
              h('a.btn', { href: `#/vendors/${id}/edit` }, icon('pencil', 15), '编辑'),
              moreMenuButton([
                { label: v.archived ? '恢复' : '归档', icon: v.archived ? 'unarchive' : 'archive', run: () => (store.patch('vendors', id, { archived: !v.archived }), toast(v.archived ? '供应商已恢复' : '供应商已归档')) },
                { label: '删除供应商', icon: 'trash', danger: true, run: () => deleteWithUndo('vendors', v, { label: '供应商', message: deleteMessage(v), onDeleted: () => navigate('/vendors') }) },
              ]),
            ]
          : [],
      }),
      h(
        'div.two-col',
        h(
          'div.col',
          h('div.metric-row.card', metric('累计支出', money(total)), metric('近 90 天', money(last90)), metric('交易笔数', lines.length)),
          sectionCard('详细信息', kvList([
            ['联系人', v.contactName],
            ['电话', v.phone ? h('a', { href: telHref(v.phone) }, v.phone) : null],
            ['邮箱', v.email ? h('a', { href: `mailto:${v.email}` }, v.email) : null],
            ['网站', v.website ? h('a', { href: /^https?:\/\//.test(v.website) ? v.website : `https://${v.website}`, target: '_blank', rel: 'noopener noreferrer' }, v.website) : null],
            ['地址', v.address ? h('a', { href: mapsUrl(v.address), target: '_blank', rel: 'noopener noreferrer' }, v.address) : null],
            ['客户账号', v.accountNumber],
            ['备注', v.notes ? h('span.pre-wrap', v.notes) : null],
          ])),
        ),
        h(
          'div.col',
          h('section.card.panel', h('div.card-head', h('h2.grow', '交易记录')), h('div.card-body.flush', simpleTable({
            rows: lines,
            caption: '交易记录',
            defaultSort: { id: 'date', dir: 'desc' },
            rowHref: (l) => l.href,
            empty: '暂无与该供应商相关的加油、维保或费用记录。',
            columns: [
              { id: 'date', label: '日期', render: (l) => formatDate(l.date), sort: (l) => l.date },
              { id: 'type', label: '类型', render: (l) => l.type, sort: (l) => l.type },
              { id: 'vehicle', label: '车辆', render: (l) => vehicleCell(l.vehicleId, { sub: false, link: false }), sort: (l) => vehicleName(lookup.vehicle(l.vehicleId)) },
              { id: 'amount', label: '金额', align: 'r', render: (l) => h('span.money', money(l.amount)), sort: (l) => l.amount },
            ],
          }))),
        ),
      ),
    );
  }, ['vendors', 'fuel', 'serviceEntries', 'expenses']);
  return { node: h('div.page.detail-page', body, files), title: get().name };
}

/** Warn when records still name the vendor: they would show no vendor once it is gone. */
function deleteMessage(v) {
  const n = ['fuel', 'serviceEntries', 'expenses', 'workOrders', 'purchaseOrders'].reduce((sum, c) => sum + app.store.all(c).filter((r) => r.vendorId === v.id).length, 0);
  if (!n) return undefined;
  return `有 ${n} 条加油、维保、费用、工单或采购单记录关联了 ${v.name}。删除后这些记录将保留金额，但不再显示供应商。如需保留关联名称，请改用归档。`;
}

function metric(label, value) {
  return h('div.metric', h('span.metric-label', label), h('span.metric-value', String(value)));
}
