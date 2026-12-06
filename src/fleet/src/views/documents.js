/**
 * Every photo and document attached anywhere in the fleet, in one list.
 * Files live in the app's Puter folder; records hold small references.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { app, lookup } from '../app.js';
import { vehicleName, contactName, formatBytes } from '../core/format.js';
import { formatDate, toISODate } from '../core/dates.js';
import { isImage } from '../files.js';
import { recordFiles } from '../files.js';
import { openFile, loadImage, dash } from './common.js';

const SOURCES = {
  vehicles: { label: '车辆', name: (r) => vehicleName(r), href: (r) => `#/vehicles/${r.id}?tab=files` },
  issues: { label: '故障问题', name: (r) => `#${r.number} ${r.summary}`, href: (r) => `#/issues/${r.id}` },
  serviceEntries: { label: '维保记录', name: (r) => `${formatDate(r.date)} 维保`, href: (r) => `#/service/${r.id}` },
  workOrders: { label: '维修工单', name: (r) => `工单 #${r.number}`, href: (r) => `#/work-orders/${r.id}` },
  inspections: { label: '巡检记录', name: (r) => `${r.formName}（${formatDate(r.date)}）`, href: (r) => `#/inspections/${r.id}` },
  fuel: { label: '油耗记录', name: (r) => `${formatDate(r.date)} 加油/充电`, href: (r) => `#/fuel/${r.id}` },
  expenses: { label: '费用记录', name: (r) => `${r.type}（${formatDate(r.date)}）`, href: () => '#/expenses' },
  contacts: { label: '联系人', name: (r) => contactName(r), href: (r) => `#/contacts/${r.id}` },
  vendors: { label: '供应商', name: (r) => r.name, href: (r) => `#/vendors/${r.id}` },
  parts: { label: '配件', name: (r) => r.description || r.number, href: (r) => `#/parts/${r.id}` },
  purchaseOrders: { label: '采购订单', name: (r) => `采购单 #${r.number}`, href: (r) => `#/purchase-orders/${r.id}` },
};

export function render(ctx) {
  const store = app.store;
  let key = null;
  let cache = [];
  const rows = () => {
    const lists = Object.keys(SOURCES).map((c) => store.all(c));
    if (key && key.every((l, i) => l === lists[i])) return cache;
    const out = [];
    const seen = new Set();
    for (const coll of Object.keys(SOURCES)) {
      for (const r of store.all(coll)) {
        for (const f of recordFiles(r)) {
          if (seen.has(f.path)) continue;
          seen.add(f.path);
          out.push({ id: f.path, file: f, coll, rec: r, vehicleId: r.vehicleId || (coll === 'vehicles' ? r.id : null), kind: isImage(f.type) ? 'image' : f.type === 'application/pdf' ? 'pdf' : 'other' });
        }
      }
    }
    key = lists;
    cache = out;
    return out;
  };
  return renderList(ctx, {
    key: 'documents',
    title: '文档中心',
    intro: '集中管理车队中所有照片、票据和文档。您可在车辆、故障、工单等记录中上传附件。',
    rows,
    watch: Object.keys(SOURCES),
    tabs: [
      { id: 'all', label: '全部' },
      { id: 'images', label: '照片', filter: (x) => x.kind === 'image' },
      { id: 'docs', label: '文档', filter: (x) => x.kind !== 'image' },
    ],
    filters: [fieldFilter('source', '关联记录', 'coll', () => Object.entries(SOURCES).map(([k, v]) => ({ value: k, label: v.label }))), fieldFilter('vehicle', '车辆', (x) => x.vehicleId || '', () => store.all('vehicles').map((v) => ({ value: v.id, label: vehicleName(v) })))],
    defaultSort: { id: 'date', dir: 'desc' },
    search: (x) => [x.file.name, SOURCES[x.coll].name(x.rec), x.vehicleId ? vehicleName(lookup.vehicle(x.vehicleId)) : ''].join(' '),
    columns: [
      {
        id: 'name',
        label: '名称',
        fixed: true,
        render: (x) => {
          const t = h('span.thumb.sm', icon(x.kind === 'image' ? 'image' : 'file', 15));
          if (x.kind === 'image') loadImage(t, x.file);
          return h('button.cell-vehicle.link-btn', { type: 'button', onClick: () => openFile(x.file) }, t, h('span.cell-title', x.file.name));
        },
        sort: (x) => x.file.name,
      },
      { id: 'source', label: '关联记录', render: (x) => h('span.cell-text', h('a', { href: SOURCES[x.coll].href(x.rec) }, SOURCES[x.coll].name(x.rec)), h('span.cell-sub', SOURCES[x.coll].label)), sort: (x) => SOURCES[x.coll].label },
      { id: 'vehicle', label: '车辆', render: (x) => (x.vehicleId ? vehicleName(lookup.vehicle(x.vehicleId)) : dash()), sort: (x) => (x.vehicleId ? vehicleName(lookup.vehicle(x.vehicleId)) : '') },
      { id: 'size', label: '大小', align: 'r', render: (x) => formatBytes(x.file.size), sort: (x) => x.file.size || 0 },
      // createdAt is UTC; show the day it was where the viewer is.
      { id: 'date', label: '添加日期', render: (x) => (x.file.createdAt ? formatDate(toISODate(new Date(x.file.createdAt))) : dash()), sort: (x) => x.file.createdAt || '' },
    ],
    mobile: (x) => h('div.grow', h('strong.truncate', x.file.name), h('div.subtle.truncate', `${SOURCES[x.coll].label}：${SOURCES[x.coll].name(x.rec)}`)),
    empty: { icon: 'folder', title: '暂无文档', text: '在任意车辆或业务记录中上传行驶证、保单、发票和照片，所有文件都会汇总显示在这里。' },
  });
}
