import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList } from '../ui/grid.js';
import { app, canEdit } from '../app.js';
import { telHref } from '../core/format.js';
import { VENDOR_KINDS } from '../core/status.js';
import { docTotals } from '../core/totals.js';
import { dash, money, archiveBulk } from './common.js';

export function render(ctx) {
  const store = app.store;
  const editable = canEdit('vendors');
  const kinds = (v) => (v.kinds || []).map((k) => VENDOR_KINDS.find((x) => x.id === k)?.label).filter(Boolean);
  const spendMap = () => {
    const m = new Map();
    const add = (id, c) => id && m.set(id, (m.get(id) || 0) + c);
    for (const f of store.all('fuel')) add(f.vendorId, Number(f.total) || 0);
    for (const e of store.all('serviceEntries')) add(e.vendorId, docTotals(e).total);
    for (const e of store.all('expenses')) add(e.vendorId, Number(e.amount) || 0);
    return m;
  };
  let spend = spendMap();
  ctx.onDispose(store.subscribe((c) => (c.has('fuel') || c.has('serviceEntries') || c.has('expenses')) && (spend = spendMap())));
  return renderList(ctx, {
    key: 'vendors',
    title: '供应商',
    intro: '加油站、维修厂、配件供应商及其他合作商户。',
    coll: 'vendors',
    csvName: 'vendors',
    actions: editable ? [h('a.btn.primary', { href: '#/vendors/new' }, icon('plus', 16), '添加供应商')] : [],
    tabs: [
      { id: 'active', label: '合作中', filter: (v) => !v.archived },
      { id: 'archived', label: '已归档', filter: (v) => v.archived },
    ],
    filters: [{ id: 'kind', label: '类别', options: () => VENDOR_KINDS.map((k) => ({ value: k.id, label: k.label })), match: (v, vals) => (v.kinds || []).some((k) => vals.has(k)) }],
    defaultSort: { id: 'name', dir: 'asc' },
    search: (v) => [v.name, v.contactName, v.email, v.phone, v.address, ...kinds(v)].join(' '),
    rowHref: (v) => `#/vendors/${v.id}`,
    columns: [
      { id: 'name', label: '名称', fixed: true, render: (v) => h('span.cell-text', h('span.cell-title', v.name), v.address ? h('span.cell-sub', v.address) : null), sort: (v) => v.name },
      { id: 'kinds', label: '类别', render: (v) => h('span.cell-labels', kinds(v).map((k) => h('span.mini-tag', k))), sort: (v) => kinds(v).join(','), csv: (v) => kinds(v).join('; ') },
      { id: 'contact', label: '联系人', render: (v) => v.contactName || dash(), sort: (v) => v.contactName || '' },
      { id: 'phone', label: '电话', render: (v) => (v.phone ? h('a', { href: telHref(v.phone) }, v.phone) : dash()), sort: (v) => v.phone || '' },
      { id: 'email', label: '邮箱', render: (v) => (v.email ? h('a', { href: `mailto:${v.email}` }, v.email) : dash()), sort: (v) => v.email || '' },
      { id: 'spend', label: '累计支出', align: 'r', render: (v) => h('span.money', money(spend.get(v.id) || 0)), sort: (v) => spend.get(v.id) || 0, csv: (v) => ((spend.get(v.id) || 0) / 100).toFixed(2) },
    ],
    mobile: (v) => h('div.grow', h('strong', v.name), h('div.subtle.truncate', [kinds(v).join('、'), v.phone].filter(Boolean).join(' · '))),
    bulk: editable ? [archiveBulk('vendors', '供应商')] : null,
    empty: { icon: 'store', title: '暂无供应商', text: '添加您购买燃油、配件和维保服务的商户，以便按供应商统计支出。', action: editable ? () => h('a.btn.primary', { href: '#/vendors/new' }, icon('plus', 16), '添加供应商') : null },
  });
}
