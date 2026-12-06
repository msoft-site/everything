import { h } from '../ui/dom.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { app, lookup } from '../app.js';
import { vehicleName } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { statusPill, pill } from '../ui/components.js';
import { vehicleCell, options, dash } from './common.js';

export function render(ctx) {
  const store = app.store;
  let cacheKey = null;
  let rowsCache = [];
  const rows = () => {
    const subs = store.all('inspections');
    const issues = store.all('issues');
    if (cacheKey && cacheKey[0] === subs && cacheKey[1] === issues) return rowsCache;
    const out = [];
    for (const s of subs) {
      for (const r of s.results || []) {
        if (r.pass !== false) continue;
        const issue = (s.issueIds || []).map((id) => store.get('issues', id)).find((i) => i?.source?.itemId === r.itemId) || null;
        out.push({ id: `${s.id}:${r.itemId}`, sub: s, r, issue, vehicleId: s.vehicleId, date: s.date });
      }
    }
    cacheKey = [subs, issues];
    rowsCache = out;
    return out;
  };
  const needsAction = (x) => !x.issue || x.issue.status === 'open';
  return renderList(ctx, {
    key: 'failures',
    title: '点检不合格项',
    intro: '汇总所有点检未通过的项目及其关联故障的解决状态。',
    rows,
    watch: ['inspections', 'issues', 'vehicles'],
    csvName: 'inspection-failures',
    tabs: [
      { id: 'open', label: '待处理', dot: 'red', filter: needsAction },
      { id: 'resolved', label: '已解决', filter: (x) => !needsAction(x) },
      { id: 'all', label: '全部' },
    ],
    filters: [fieldFilter('vehicle', '车辆', 'vehicleId', options.vehicles({ includeArchived: true })), fieldFilter('item', '检查项', (x) => x.r.label, () => [...new Set(rows().map((x) => x.r.label))].sort().map((l) => ({ value: l, label: l })))],
    defaultSort: { id: 'date', dir: 'desc' },
    search: (x) => [vehicleName(lookup.vehicle(x.vehicleId)), x.r.label, x.r.note, x.sub.by].join(' '),
    rowHref: (x) => `#/inspections/${x.sub.id}`,
    columns: [
      { id: 'item', label: '不合格项', render: (x) => h('span.cell-text', h('span.cell-title', x.r.label), x.r.note ? h('span.cell-sub', x.r.note) : null), sort: (x) => x.r.label, csv: (x) => x.r.label },
      { id: 'vehicle', label: '车辆', render: (x) => vehicleCell(x.vehicleId, { sub: false }), sort: (x) => vehicleName(lookup.vehicle(x.vehicleId)), csv: (x) => vehicleName(lookup.vehicle(x.vehicleId)) },
      { id: 'date', label: '点检日期', render: (x) => formatDate(x.date), sort: (x) => x.sub.submittedAt || x.date },
      { id: 'by', label: '点检人', render: (x) => x.sub.by || dash(), sort: (x) => x.sub.by || '' },
      { id: 'issue', label: '关联故障', render: (x) => (x.issue ? h('a.row.gap-4', { href: `#/issues/${x.issue.id}` }, `#${x.issue.number}`, statusPill('issue', x.issue.status)) : pill('未生成故障单', 'gray')), sort: (x) => x.issue?.status || '' },
    ],
    mobile: (x) => h('div.grow', h('strong', x.r.label), h('div.subtle', `${vehicleName(lookup.vehicle(x.vehicleId))} · ${formatDate(x.date)}`)),
    empty: { icon: 'circle-check', title: '暂无不合格项', text: '点检出现不合格项时将显示在此处，直至对应故障解决。' },
  });
}
