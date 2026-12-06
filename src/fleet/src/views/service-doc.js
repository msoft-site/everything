/** Read-only pieces for service entry and work order pages. */
import { h } from '../ui/dom.js';
import { app, lookup } from '../app.js';
import { lineLabor, lineParts, docTotals } from '../core/totals.js';
import { formatDecimal } from '../core/format.js';
import { formatDate } from '../core/dates.js';
import { statusPill } from '../ui/components.js';
import { money, sectionCard, miniEmpty } from './common.js';

export function lineItemsView(doc) {
  const items = doc.lineItems || [];
  const t = docTotals(doc);
  if (!items.length) return sectionCard('费用明细', miniEmpty('暂无明细项目。'));
  return h(
    'section.card.panel',
    { 'aria-label': '费用明细' },
    h('div.card-head', h('h2.grow', '费用明细'), h('span.subtle', `${items.length} 个项目`)),
    h('div.metric-row.flat', metricSmall('工时费', money(t.labor)), metricSmall('配件费', money(t.parts)), metricSmall('总计', money(t.total))),
    h(
      'div.table-wrap',
      h(
        'table.table.compact.li-table',
        h('caption.sr-only', '费用明细'),
        h('thead', h('tr', h('th', { scope: 'col' }, '项目'), h('th.r', { scope: 'col' }, '工时费'), h('th.r', { scope: 'col' }, '配件费'), h('th.r', { scope: 'col' }, '小计'))),
        h(
          'tbody',
          items.map((li) => {
            const task = lookup.task(li.taskId);
            return h(
              'tr',
              h(
                'td',
                h('div.cell-title', task?.name || li.description || '自定义项目'),
                task && li.description ? h('div.cell-sub', li.description) : null,
                li.laborHours ? h('div.cell-sub', `${formatDecimal(li.laborHours, 2)} 小时${li.laborRate ? ` × ${money(li.laborRate)}/小时` : ''}`) : null,
                ...(li.parts || []).map((p) => h('div.cell-sub', `${formatDecimal(p.qty, 2)} × ${p.name || lookup.part(p.partId)?.description || '配件'}（单价 ${money(p.unitCost)}）`)),
              ),
              h('td.r.money', money(lineLabor(li))),
              h('td.r.money', money(lineParts(li))),
              h('td.r.money.strong', money(lineLabor(li) + lineParts(li))),
            );
          }),
        ),
      ),
    ),
    h(
      'dl.totals.readonly',
      h('div', h('dt', '小计'), h('dd.money', money(t.subtotal))),
      t.discount ? h('div', h('dt', `折扣${doc.discount?.type === 'percent' ? ` (${doc.discount.value}%)` : ''}`), h('dd.money', `-${money(t.discount)}`)) : null,
      t.tax ? h('div', h('dt', `税费 (${doc.taxPercent}%)`), h('dd.money', money(t.tax))) : null,
      h('div.grand', h('dt', '总计'), h('dd.money', money(t.total))),
    ),
  );
}

export function linkedView(doc) {
  const store = app.store;
  const issues = (doc.issueIds || []).map((id) => store.get('issues', id)).filter(Boolean);
  const rems = (doc.reminderIds || []).map((id) => store.get('reminders', id)).filter(Boolean);
  if (!issues.length && !rems.length) return null;
  return sectionCard(
    '关联解决',
    h(
      'ul.widget-list.no-top',
      ...issues.map((i) => h('li', h('a.widget-row', { href: `#/issues/${i.id}` }, statusPill('issue', i.status), h('span.grow.truncate', `故障 #${i.number} ${i.summary}`)))),
      ...rems.map((r) => h('li', h('a.widget-row', { href: `#/reminders/${r.id}` }, h('span.pill.blue', '提醒'), h('span.grow.truncate', lookup.taskName(r.taskId) || '维保'), r.lastDate ? h('span.subtle', `上次完成 ${formatDate(r.lastDate)}`) : null))),
    ),
  );
}

function metricSmall(label, value) {
  return h('div.metric', h('span.metric-label', label), h('span.metric-value', value));
}
