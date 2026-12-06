/** Outstanding balances: who owes what, aged by charge date. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, stat, searchBox, dataTable, emptyState, statusPill, select, moreButton } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { setQuery } from '../../ui/router.js';
import { leaseStatus } from '../../core/leases.js';
import { matches, pluralize, primaryPhone, telHref } from '../../core/format.js';
import { formatMoneyShort } from '../../core/money.js';
import { money, balanceCell, date, exportCSV, csvMoney, rememberSort, saveSort } from '../common.js';
import { AGING_BUCKETS, agingBuckets } from '../transactions/logic.js';

export function render(ctx) {
  const store = app.store;
  const state = {
    q: ctx.query.q || '',
    property: ctx.query.property || '',
    credits: ctx.query.credits === '1',
    sort: rememberSort('balances', { id: 'total', dir: 'desc' }),
  };
  const tx = () => import('../transactions/dialogs.js');
  let lastRows = [];

  const header = pageHeader({
    title: '未结欠款',
    subtitle: '存在欠款的租约，按费用入账日期进行账龄统计。',
    actions: [
      moreButton((btn) => openMenu(btn, [{ label: '导出为 CSV', icon: 'file-down', run: () => exportRows() }])),
      h('button.btn.primary', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog()) }, icon('hand-coins', 16), '记录收款'),
    ],
  });

  function exportRows() {
    exportCSV(`outstanding-balances-${app.today()}`, [
      { label: '房产', value: (r) => lookup.property(r.lease.propertyId)?.name || '' },
      { label: '单元', value: (r) => lookup.unit(r.lease.unitId)?.name || '' },
      { label: '租户', value: (r) => lookup.tenantNames(r.lease) },
      { label: '状态', value: (r) => r.status },
      { label: '联系电话', value: (r) => r.phone },
      { label: '最近付款', value: (r) => r.last?.date || '' },
      ...AGING_BUCKETS.map((b) => ({ label: b.label, value: (r) => csvMoney(r.aging[b.id]) })),
      { label: '欠款余额', value: (r) => csvMoney(r.balance) },
    ], lastRows);
  }

  const propSelect = select({
    value: state.property,
    'aria-label': '房产',
    cls: 'sm',
    options: [{ value: '', label: '全部房产' }, ...store.all('properties').slice().sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ value: p.id, label: p.name }))],
  });
  propSelect.addEventListener('change', () => {
    state.property = propSelect.value;
    setQuery({ property: state.property });
    redraw();
  });
  const creditsBox = h('input', { type: 'checkbox', checked: state.credits });
  creditsBox.addEventListener('change', () => {
    state.credits = creditsBox.checked;
    setQuery({ credits: state.credits ? '1' : '' });
    redraw();
  });
  const search = searchBox({
    value: state.q,
    placeholder: '搜索单元或租户',
    label: '搜索欠款',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      redraw();
    },
  });

  function rowsFor() {
    const today = app.today();
    const ledger = app.ledger();
    const out = [];
    for (const lease of store.all('leases')) {
      if (lease.draft) continue;
      if (state.property && lease.propertyId !== state.property) continue;
      const info = ledger.lease(lease.id);
      if (!(info.balance > 0 || (state.credits && info.balance < 0))) continue;
      if (state.q && !matches(`${lookup.leaseLabel(lease)} ${lookup.tenantNames(lease)}`, state.q)) continue;
      const tenants = lookup.tenants(lease.tenantIds);
      out.push({
        id: lease.id,
        lease,
        status: leaseStatus(lease, today),
        phone: tenants.map(primaryPhone).find(Boolean) || '',
        last: info.lastPayment,
        aging: agingBuckets(info.lines, today),
        balance: info.balance,
      });
    }
    return out;
  }

  const statsHost = h('div');
  const tableHost = h('div');

  function redraw() {
    const rows = rowsFor();
    lastRows = rows;
    const owing = rows.filter((r) => r.balance > 0);
    const total = owing.reduce((s, r) => s + r.balance, 0);
    const sumBucket = (id) => owing.reduce((s, r) => s + r.aging[id], 0);
    statsHost.replaceChildren(
      h(
        'div.stats.list-stats',
        stat({ label: '未结欠款总额', value: formatMoneyShort(total), sub: money(total), tone: total ? 'danger' : null }),
        stat({ label: '欠款租约数', value: String(owing.length) }),
        stat({ label: '逾期超 30 天', value: formatMoneyShort(sumBucket('d31') + sumBucket('d61') + sumBucket('d90')), tone: sumBucket('d31') + sumBucket('d61') + sumBucket('d90') ? 'warning' : null }),
        stat({ label: '逾期超 90 天', value: formatMoneyShort(sumBucket('d90')), tone: sumBucket('d90') ? 'danger' : null }),
      ),
    );
    const columns = [
      {
        id: 'lease',
        label: '租约',
        sort: (r) => lookup.leaseLabel(r.lease),
        render: (r) => h('span.ls-lease', h('span.ls-lease-title', lookup.leaseLabel(r.lease)), h('span.ls-lease-sub', lookup.tenantNames(r.lease) || '无租户')),
      },
      { id: 'status', label: '状态', sort: (r) => r.status, render: (r) => h('span.ls-pills', statusPill(r.status), r.lease.evictionPending ? statusPill('eviction') : null) },
      { id: 'phone', label: '电话', render: (r) => (r.phone ? h('a.nowrap', { href: telHref(r.phone) }, r.phone) : h('span.subtle', '')) },
      { id: 'last', label: '最近付款', sort: (r) => r.last?.date || '', render: (r) => (r.last ? h('span.ls-term', h('span', date(r.last.date)), h('span.sub', money(r.last.lines.find((l) => l.amount > 0)?.amount || 0))) : h('span.subtle', '无')) },
      ...AGING_BUCKETS.map((b) => ({ id: b.id, label: b.id === 'd90' ? '90天+' : b.label.replace(/\s+/g, ''), srLabel: b.label, align: 'r', sort: (r) => r.aging[b.id], render: (r) => (r.aging[b.id] ? h(`span.num${b.id === 'd90' ? '.owed' : ''}`, money(r.aging[b.id])) : h('span.subtle', '')) })),
      { id: 'total', label: '余额', align: 'r', sort: (r) => r.balance, render: (r) => balanceCell(r.balance) },
      {
        id: 'act',
        label: '',
        srLabel: '操作',
        render: (r) =>
          r.balance > 0
            ? h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog({ leaseId: r.lease.id })), 'aria-label': `为 ${lookup.leaseLabel(r.lease)} 记录收款` }, '收款')
            : null,
      },
    ];
    const table = dataTable({
      caption: '未结欠款',
      rows,
      pageSize: 2000,
      sort: state.sort,
      onSort: (s) => {
        state.sort = s;
        saveSort('balances', s);
        redraw();
      },
      rowHref: (r) => `#/leases/${r.lease.id}?tab=ledger`,
      columns,
      mobile: (r) =>
        h(
          'a.mobile-row',
          { href: `#/leases/${r.lease.id}?tab=ledger` },
          h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', lookup.leaseLabel(r.lease)), h('div.m-sub', lookup.tenantNames(r.lease) || '无租户'), h('div.m-sub', r.last ? `最近付款 ${date(r.last.date)}` : '暂无付款')),
          h('div.m-end', balanceCell(r.balance), r.aging.d90 ? h('span.pill.danger', '90天以上') : r.aging.d31 + r.aging.d61 ? h('span.pill.warning', '30天以上') : null),
        ),
      empty: emptyState({ compact: true, icon: 'circle-check', title: state.q || state.property ? '无匹配欠款记录' : '所有租户均已结清', text: state.q || state.property ? '请尝试更换搜索关键词或房产筛选。' : '当前没有任何租约存在未结欠款。', headingLevel: 3 }),
    });
    // Totals row under the table.
    const tbl = table.querySelector('table');
    if (tbl && rows.length) {
      tbl.append(
        h(
          'tfoot',
          h(
            'tr',
            h('th', { scope: 'row', colspan: 4 }, `合计（共 ${owing.length} 份租约）`),
            AGING_BUCKETS.map((b) => h('td.r', h('span.num', money(sumBucket(b.id))))),
            h('td.r', h('strong.num', money(total))),
            h('td'),
          ),
        ),
      );
    }
    tableHost.replaceChildren(h('div.sr-only', { role: 'status' }, `共 ${rows.length} 份租约`), table);
  }

  redraw();
  ctx.onDispose(store.subscribe((c) => ['leases', 'transactions', 'tenants'].some((k) => c.has(k)) && redraw()));

  return {
    node: h(
      'div.page',
      header,
      statsHost,
      h('section.card.list-card', { 'aria-label': '未结欠款' }, h('div.toolbar', search, propSelect, h('div.grow'), h('label.check', creditsBox, '包含预存贷方余额')), tableHost),
    ),
    title: '未结欠款',
  };
}
