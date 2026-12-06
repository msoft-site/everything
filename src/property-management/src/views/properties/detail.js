/** Property page: summary, units, financials, leases, maintenance, notes and files. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup, occupancyMap } from '../../app.js';
import { pageHeader, tabs, emptyState, moreButton, dataTable, segmented, statusPill, stat } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { confirmDialog } from '../../ui/dialog.js';
import { navigate, setQuery } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { formatAddress, mapsUrl, displayName, pluralize } from '../../core/format.js';
import { propertyTypeLabel, propertyGroup } from '../../core/settings.js';
import { leaseStatus, monthlyRent, effectiveEnd } from '../../core/leases.js';
import { kindLabel, txTotal } from '../../core/ledger.js';
import { ACC } from '../../core/accounts.js';
import { startOfMonth, endOfMonth, addMonths } from '../../core/dates.js';
import { OPEN_WORK_ORDER, OPEN_TASK } from '../../core/counts.js';
import { isOverdue } from '../../core/status.js';
import { money, moneyCell, balanceCell, date, kvList, notesCard, sectionEmpty, unitStatus } from '../common.js';
import { attachmentsCard } from '../attachments.js';
import { propertyFigures, propertyCash, incomeByAccount, upcomingEnds, occupancyBar, unitDialog, bulkUnitsDialog, listingDialog, unlistUnit, tx, recordsUsing, listWords } from './shared.js';

const TABS = [
  { id: 'summary', label: '概览' },
  { id: 'units', label: '房源单元' },
  { id: 'financials', label: '财务收支' },
  { id: 'leases', label: '租约' },
  { id: 'maintenance', label: '维修与任务' },
  { id: 'notes', label: '备注' },
  { id: 'files', label: '文件' },
];

const PERIODS = [
  { value: 'month', label: '本月' },
  { value: 'last', label: '上月' },
  { value: 'ytd', label: '今年至今' },
  { value: 'year', label: '去年' },
];

function periodRange(p, today) {
  if (p === 'last') {
    const s = startOfMonth(addMonths(today, -1));
    return [s, endOfMonth(s)];
  }
  if (p === 'ytd') return [`${today.slice(0, 4)}-01-01`, today];
  if (p === 'year') {
    const y = Number(today.slice(0, 4)) - 1;
    return [`${y}-01-01`, `${y}-12-31`];
  }
  return [startOfMonth(today), endOfMonth(today)];
}

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let tab = TABS.some((t) => t.id === ctx.query.tab) ? ctx.query.tab : 'summary';
  let period = PERIODS.some((p) => p.value === ctx.query.period) ? ctx.query.period : 'month';
  let title = '房产详情';

  const body = ctx.live(draw, ['properties', 'units', 'leases', 'tenants', 'owners', 'transactions', 'workOrders', 'tasks', 'team', 'accounts', 'vendors']);

  function selectTab(next) {
    tab = next;
    setQuery({ tab: next === 'summary' ? '' : next });
    body.redraw();
    body.querySelector('.tabs [aria-selected="true"]')?.focus();
  }

  function draw() {
    const p = store.get('properties', id);
    if (!p) {
      return emptyState({ icon: 'building', title: '未找到该房产', text: '该房产可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/properties' }, '返回房产列表')] });
    }
    title = p.name;
    const units = lookup.unitsOf(p.id);
    const header = pageHeader({
      title: h('span.row.rn-title', p.name, p.active === false ? statusPill('closed') : null),
      crumbs: [{ label: '房产项目', href: '#/properties' }],
      subtitle: h('span', `${propertyTypeLabel(p.type)} · ${formatAddress(p.address) || '暂无地址'}`),
      actions: [
        moreButton((btn) => moreMenu(btn, p)),
        h('a.btn.hide-mobile', { href: `#/properties/${p.id}/edit` }, icon('pencil', 16), '编辑'),
        h('button.btn.hide-mobile', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog({})) }, icon('hand-coins', 16), '记录收款'),
        h('a.btn.primary', { href: `#/leases/new?propertyId=${p.id}` }, icon('plus', 16), '新建租约'),
      ],
    });
    const counts = { units: units.length, leases: store.all('leases').filter((l) => l.propertyId === p.id).length };
    const bar = h(
      'div.detail-tabs',
      tabs({
        label: '房产模块',
        items: TABS.map((t) => ({ ...t, count: counts[t.id] })),
        selected: tab,
        onSelect: selectTab,
      }),
    );
    return [header, bar, h('div.tab-panel', { role: 'tabpanel', 'aria-labelledby': `tab-${tab}` }, renderTab(p, units))];
  }

  function renderTab(p, units) {
    if (tab === 'units') return unitsTab(p, units);
    if (tab === 'financials') return financialsTab(p);
    if (tab === 'leases') return leasesTab(p);
    if (tab === 'maintenance') return maintenanceTab(p);
    if (tab === 'notes') return h('div.rn-narrow', notesCard('properties', p));
    if (tab === 'files') return h('div.rn-narrow', attachmentsCard('properties', p, { folder: `files/properties/${p.id}` }));
    return summaryTab(p, units);
  }

  // ---- Summary -----------------------------------------------------------------------

  function summaryTab(p, units) {
    const today = app.today();
    const f = propertyFigures(p.id);
    const leases = store.all('leases').filter((l) => l.propertyId === p.id);
    const ends = upcomingEnds(leases, 90);
    const openWO = store.all('workOrders').filter((w) => w.propertyId === p.id && OPEN_WORK_ORDER.has(w.status));
    const map = mapsUrl(p.address);

    const figures = h(
      'div.stats.rn-stats',
      stat({ label: '出租率', value: units.length ? `${Math.round(f.rate * 100)}%` : '暂无单元', sub: `已租 ${f.occupied} / 共 ${f.units} 套` }),
      stat({ label: '空置单元', value: String(f.vacant), sub: f.listed ? `其中 ${f.listed} 套招租中` : '暂未上架招租', onClick: () => selectTab('units') }),
      stat({ label: '月租金', value: money(f.rent), sub: '当前生效租约' }),
      stat({ label: '未结欠款', value: money(f.balance), tone: f.balance > 0 ? 'danger' : null, href: '#/balances', sub: '租户待缴金额' }),
    );

    const details = h(
      'section.card',
      h('div.card-head', h('h2.grow', '房产详情'), h('a.btn.sm.ghost', { href: `#/properties/${p.id}/edit` }, '编辑')),
      h(
        'div.card-body.stack',
        kvList([
          ['物业类型', `${propertyTypeLabel(p.type)}（${propertyGroup(p.type) === 'Residential' ? '住宅' : '商业'}）`],
          ['地址', h('span', formatAddress(p.address) || '暂无地址', map ? [' ', h('a', { href: map, target: '_blank', rel: 'noopener noreferrer' }, '地图')] : null)],
          ['建成年份', p.yearBuilt ? String(p.yearBuilt) : ''],
          ['管理员', lookup.member(p.managerId)?.name || h('span.subtle', '未指派管理员')],
          ['简介', p.description || ''],
        ]),
        p.amenities?.length ? h('div', h('div.section-title', '配套设施'), h('div.tags.rn-tags', p.amenities.map((a) => h('span.tag', a)))) : null,
      ),
    );

    const expirations = h(
      'section.card',
      h('div.card-head', h('h2.grow', '即将到期租约'), h('a.btn.sm.ghost', { href: '#/renewals' }, '续租管理')),
      ends.length
        ? h(
            'ul.list',
            ends.slice(0, 6).map(({ lease, end }) =>
              h(
                'li',
                h(
                  'a.list-item',
                  { href: `#/leases/${lease.id}` },
                  h('div.grow', h('div.title', lookup.leaseLabel(lease)), h('div.meta', lookup.tenantNames(lease) || '无租户')),
                  h('span.rn-when', date(end)),
                ),
              ),
            ),
          )
        : sectionEmpty('未来 90 天内暂无到期租约。'),
    );

    const maintenance = h(
      'section.card',
      h('div.card-head', h('h2.grow', '待处理工单', openWO.length ? h('span.count', ` ${openWO.length}`) : null), h('a.btn.sm.ghost', { href: `#/work-orders/new?propertyId=${p.id}` }, icon('plus', 14), '新建')),
      openWO.length
        ? h(
            'ul.list',
            openWO.slice(0, 6).map((w) =>
              h(
                'li',
                h(
                  'a.list-item',
                  { href: `#/work-orders/${w.id}` },
                  h('div.grow', h('div.title', w.title), h('div.meta', [w.unitId ? lookup.unit(w.unitId)?.name : '整栋房产', w.dueDate ? `截止 ${date(w.dueDate)}` : ''].filter(Boolean).join(' · '))),
                  w.priority === 'urgent' || w.priority === 'high' ? statusPill(w.priority) : statusPill(w.status),
                ),
              ),
            ),
          )
        : sectionEmpty('暂无待处理工单。'),
    );

    return h('div.stack', figures, h('div.detail', h('div.detail-main', details, expirations, maintenance), h('div.detail-aside', ownersCard(p), bankingCard(p))));
  }

  function ownersCard(p) {
    const owners = p.owners || [];
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '房产业主'), h('a.btn.sm.ghost', { href: `#/properties/${p.id}/edit` }, '编辑')),
      owners.length
        ? h(
            'ul.list',
            owners.map((o) => {
              const owner = lookup.owner(o.ownerId);
              return h(
                'li',
                h(
                  'a.list-item',
                  { href: owner ? `#/owners/${owner.id}` : '#/owners' },
                  h('div.grow', h('div.title', owner ? displayName(owner) : '未知业主'), owner?.managementFee ? h('div.meta', `管理费率 ${owner.managementFee}%`) : null),
                  h('span.num', `${o.pct}%`),
                ),
              );
            }),
          )
        : sectionEmpty('暂未关联业主。', h('a.btn.sm', { href: `#/properties/${p.id}/edit` }, '添加业主')),
    );
  }

  function bankingCard(p) {
    const today = app.today();
    const cash = propertyCash(p.id, today);
    let deposits = 0;
    for (const t of store.all('transactions')) {
      if (t.voided) continue;
      for (const l of t.lines) if (l.propertyId === p.id && l.accountId === ACC.depositsHeld) deposits -= l.amount;
    }
    // A deposit is held once it is paid; one charged but not paid yet is
    // not money in the bank.
    const ledger = app.ledger();
    for (const l of store.all('leases')) if (l.propertyId === p.id) deposits -= Math.max(0, ledger.lease(l.id).byAccount.get(ACC.depositsHeld) || 0);
    const available = cash - deposits - (p.reserve || 0);
    const bank = lookup.account(p.bankAccountId);
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '资金与银行')),
      h(
        'div.card-body',
        kvList([
          ['银行账户', bank ? h('a', { href: `#/banking/${bank.id}` }, bank.name) : h('span.subtle', '未设置')],
          ['现金余额', h('span.num', money(cash))],
          ['代管押金', h('span.num', money(deposits))],
          ['预留备用金', h('span.num', money(p.reserve || 0))],
          ['可用资金', h(`span.num.rn-strong${available < 0 ? '.owed' : ''}`, money(available))],
        ]),
      ),
      h(
        'div.rn-card-actions',
        h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.billDialog({ propertyId: p.id })) }, icon('receipt', 14), '记录账单'),
        p.owners?.length ? h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.ownerTransactionDialog({ kind: 'distribution', ownerId: p.owners[0].ownerId, propertyId: p.id })) }, icon('wallet', 14), '业主分红') : null,
      ),
    );
  }

  // ---- Units ---------------------------------------------------------------------------

  function unitsTab(p, units) {
    const today = app.today();
    const occ = occupancyMap();
    const ledger = app.ledger();
    const sorted = [...units].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const leaseOf = (u) => occ.get(u.id) || null;
    const columns = [
      { id: 'name', label: '单元', sort: (u) => u.name, render: (u) => h('a.primary-link', { href: `#/units/${u.id}` }, u.name) },
      { id: 'size', label: '户型', render: (u) => [u.beds ?? '', u.baths ?? ''].some((x) => x !== '' && x !== null) ? `${u.beds ?? 0} 室 ${u.baths ?? 0} 卫` : h('span.subtle', '未设置') },
      { id: 'sqft', label: '面积', align: 'r', sort: (u) => u.sqft || 0, render: (u) => (u.sqft ? h('span.num', u.sqft.toLocaleString('zh-CN')) : '') },
      { id: 'market', label: '市场租金', align: 'r', sort: (u) => u.marketRent || 0, render: (u) => moneyCell(u.marketRent || 0, { zero: '未设置' }) },
      { id: 'status', label: '状态', sort: (u) => unitStatus(u), render: (u) => statusPill(unitStatus(u)) },
      { id: 'tenants', label: '租户', render: (u) => (leaseOf(u) ? h('a', { href: `#/leases/${leaseOf(u).id}` }, lookup.tenantNames(leaseOf(u)) || '无租户') : h('span.subtle', '无')) },
      { id: 'end', label: '租约到期', sort: (u) => (leaseOf(u) ? effectiveEnd(leaseOf(u)) || leaseOf(u).end || '' : ''), render: (u) => (leaseOf(u) ? date(effectiveEnd(leaseOf(u)) || leaseOf(u).end) || h('span.subtle', '按月续租') : '') },
      { id: 'balance', label: '欠款余额', align: 'r', sort: (u) => (leaseOf(u) ? ledger.lease(leaseOf(u).id).balance : 0), render: (u) => (leaseOf(u) ? balanceCell(ledger.lease(leaseOf(u).id).balance) : '') },
      { id: 'actions', label: '', srLabel: '操作', render: (u) => moreButton((btn) => unitMenu(btn, p, u), `单元 ${u.name} 操作`) },
    ];
    return h(
      'section.card.list-card',
      h(
        'div.toolbar',
        h('h2.rn-toolbar-title', `共 ${units.length} 个单元`),
        h('div.grow'),
        p.singleUnit && units.length ? null : h('button.btn.sm', { type: 'button', onClick: () => bulkUnitsDialog(p.id) }, '批量添加'),
        h('button.btn.sm.primary', { type: 'button', onClick: () => unitDialog(p.id) }, icon('plus', 14), '添加单元'),
      ),
      dataTable({
        caption: `${p.name} 的房源单元`,
        rows: sorted,
        columns,
        rowHref: (u) => `#/units/${u.id}`,
        mobile: (u) =>
          h(
            'a.mobile-row',
            { href: `#/units/${u.id}` },
            h('div.grow', h('div.m-title', u.name), h('div.m-sub', leaseOf(u) ? lookup.tenantNames(leaseOf(u)) || '已出租' : `市场租金 ${money(u.marketRent || 0)}`)),
            h('div.m-end', statusPill(unitStatus(u)), leaseOf(u) && ledger.lease(leaseOf(u).id).balance > 0 ? h('span.num.owed', money(ledger.lease(leaseOf(u).id).balance)) : null),
          ),
        empty: emptyState({ icon: 'door', title: '暂无房源单元', text: '添加该房产下可供出租的单元。', headingLevel: 3, actions: [h('button.btn.primary', { type: 'button', onClick: () => unitDialog(p.id) }, icon('plus', 16), '添加单元')] }),
      }),
    );
  }

  function unitMenu(btn, p, u) {
    const uses = recordsUsing({ unitId: u.id });
    const occupied = !!occupancyMap().get(u.id);
    openMenu(btn, [
      { label: '查看单元', icon: 'door', href: `#/units/${u.id}` },
      { label: '编辑单元', icon: 'pencil', run: () => unitDialog(p.id, u) },
      { label: '新建租约', icon: 'file-signature', href: `#/leases/new?unitId=${u.id}` },
      occupied ? null : u.listing?.listed ? { label: '下架招租', icon: 'eye-off', run: () => unlistUnit(u) } : { label: '上架招租', icon: 'megaphone', run: () => listingDialog(u) },
      { separator: true },
      {
        label: '删除单元',
        icon: 'trash',
        danger: true,
        disabled: uses.length > 0,
        description: uses.length ? `关联有${listWords(uses)}` : null,
        run: async () => {
          const ok = await confirmDialog({ title: `删除单元 ${u.name}？`, message: '该单元及其备注和文件列表将被移除。', confirmLabel: '删除单元', danger: true });
          if (!ok) return;
          const removed = store.remove('units', u.id);
          toast(`已删除单元 ${u.name}`, { action: { label: '撤销', run: () => store.restore('units', removed) } });
        },
      },
    ]);
  }

  // ---- Financials ----------------------------------------------------------------------

  function financialsTab(p) {
    const today = app.today();
    const [from, to] = periodRange(period, today);
    const is = incomeByAccount([p.id], from, to);
    const recent = store
      .all('transactions')
      .filter((t) => !t.voided && (t.propertyId === p.id || t.lines.some((l) => l.propertyId === p.id)))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || '').localeCompare(a.createdAt || '')))
      .slice(0, 15);

    const section = (label, rows, total) => [
      h('tr.rn-is-head', h('th', { scope: 'rowgroup', colspan: 2 }, label)),
      rows.length ? rows.map((r) => h('tr', h('td', h('a', { href: `#/accounts/${r.accountId}` }, r.name)), h('td.r', h('span.num', money(r.amount))))) : h('tr', h('td.subtle', { colspan: 2 }, '无')),
      h('tr.rn-is-total', h('th', { scope: 'row' }, `${label}合计`), h('td.r', h('span.num', money(total)))),
    ];

    const statement = h(
      'section.card',
      h(
        'div.card-head',
        h('h2.grow', '利润表'),
        segmented({
          label: '周期',
          value: period,
          items: PERIODS,
          onChange: (v) => {
            period = v;
            setQuery({ period: v === 'month' ? '' : v });
            body.redraw();
          },
        }),
      ),
      h(
        'div.card-body.flush',
        h(
          'div.table-wrap',
          h(
            'table.table.rn-is',
            h('caption.sr-only', `${p.name} 利润表，${date(from)} 至 ${date(to)}`),
            h('tbody', section('收入', is.income, is.totalIncome), section('支出', is.expense, is.totalExpense)),
            h('tfoot', h('tr.rn-is-net', h('th', { scope: 'row' }, '营业净收益'), h('td.r', h(`span.num${is.net < 0 ? '.owed' : ''}`, money(is.net))))),
          ),
        ),
      ),
      h('div.rn-card-foot.subtle', `${date(from)} 至 ${date(to)}，权责发生制。`, ' ', h('a', { href: `#/reports/income-statement?from=${from}&to=${to}&p=${p.id}` }, '查看完整报表')),
    );

    const txCard = h(
      'section.card',
      h(
        'div.card-head',
        h('h2.grow', '近期交易'),
        h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.expenseDialog({ propertyId: p.id })) }, '记一笔支出'),
        h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.billDialog({ propertyId: p.id })) }, '录入账单'),
      ),
      recent.length
        ? h(
            'ul.list',
            recent.map((t) => {
              const amt = t.lines.filter((l) => l.propertyId === p.id && l.amount > 0).reduce((s, l) => s + l.amount, 0) || txTotal(t);
              return h(
                'li',
                h(
                  'a.list-item',
                  { href: `#/transactions/${t.id}` },
                  h('span.rn-date', date(t.date, { month: 'short', day: 'numeric' })),
                  h('div.grow', h('div.title', t.memo || kindLabel(t.kind)), h('div.meta', [kindLabel(t.kind), t.leaseId ? lookup.leaseLabel(lookup.lease(t.leaseId)) : t.vendorId ? displayName(lookup.vendor(t.vendorId)) : ''].filter(Boolean).join(' · '))),
                  h('span.num', money(amt)),
                ),
              );
            }),
          )
        : sectionEmpty('暂无交易记录。'),
      h('div.rn-card-foot', h('a', { href: `#/ledger?propertyId=${p.id}` }, '在总分类账中查看全部')),
    );

    return h('div.rn-two', statement, txCard);
  }

  // ---- Leases --------------------------------------------------------------------------

  function leasesTab(p) {
    const today = app.today();
    const ledger = app.ledger();
    const order = { active: 0, future: 1, draft: 2, past: 3 };
    const leases = store
      .all('leases')
      .filter((l) => l.propertyId === p.id)
      .sort((a, b) => order[leaseStatus(a, today)] - order[leaseStatus(b, today)] || (a.start < b.start ? 1 : -1));
    return h(
      'section.card.list-card',
      h('div.toolbar', h('h2.rn-toolbar-title', `共 ${leases.length} 份租约`), h('div.grow'), h('a.btn.sm.primary', { href: `#/leases/new?propertyId=${p.id}` }, icon('plus', 14), '新建租约')),
      dataTable({
        caption: `${p.name} 的租约`,
        rows: leases,
        rowHref: (l) => `#/leases/${l.id}`,
        columns: [
          { id: 'unit', label: '租约', render: (l) => h('div', h('div.primary-cell', lookup.unit(l.unitId)?.name || '单元'), h('div.sub', lookup.tenantNames(l) || '无租户')) },
          { id: 'status', label: '状态', render: (l) => h('span.row', statusPill(leaseStatus(l, today)), l.evictionPending ? statusPill('eviction') : null) },
          { id: 'term', label: '租期', render: (l) => `${date(l.start)}${l.end && l.type !== 'at-will' ? ` 至 ${date(l.end)}` : '，按月续租'}` },
          { id: 'rent', label: '月租金', align: 'r', render: (l) => h('span.num', money(monthlyRent(l, app.today()))) },
          { id: 'balance', label: '欠款余额', align: 'r', render: (l) => balanceCell(ledger.lease(l.id).balance) },
        ],
        mobile: (l) =>
          h(
            'a.mobile-row',
            { href: `#/leases/${l.id}` },
            h('div.grow', h('div.m-title', `${lookup.unit(l.unitId)?.name || '单元'} · ${lookup.tenantNames(l) || '无租户'}`), h('div.m-sub', `${date(l.start)}${l.end ? ` 至 ${date(l.end)}` : ''}`)),
            h('div.m-end', statusPill(leaseStatus(l, today)), balanceCell(ledger.lease(l.id).balance)),
          ),
        empty: emptyState({ icon: 'file-signature', title: '暂无租约', text: '创建租约即可开始记录与收取租金。', headingLevel: 3, actions: [h('a.btn.primary', { href: `#/leases/new?propertyId=${p.id}` }, '新建租约')] }),
      }),
    );
  }

  // ---- Maintenance -------------------------------------------------------------------

  function maintenanceTab(p) {
    const today = app.today();
    const wos = store
      .all('workOrders')
      .filter((w) => w.propertyId === p.id)
      .sort((a, b) => Number(OPEN_WORK_ORDER.has(b.status)) - Number(OPEN_WORK_ORDER.has(a.status)) || (b.dueDate || '').localeCompare(a.dueDate || ''));
    const tasks = store
      .all('tasks')
      .filter((t) => t.propertyId === p.id)
      .sort((a, b) => Number(OPEN_TASK.has(b.status)) - Number(OPEN_TASK.has(a.status)) || (a.dueDate || '9').localeCompare(b.dueDate || '9'));
    const row = (href, title, meta, pills) => h('li', h('a.list-item', { href }, h('div.grow', h('div.title', title), h('div.meta', meta)), h('span.row', pills)));
    return h(
      'div.rn-two',
      h(
        'section.card',
        h('div.card-head', h('h2.grow', '报修工单', h('span.count', ` ${wos.length}`)), h('a.btn.sm', { href: `#/work-orders/new?propertyId=${p.id}` }, icon('plus', 14), '新建工单')),
        wos.length
          ? h(
              'ul.list',
              wos.slice(0, 20).map((w) =>
                row(
                  `#/work-orders/${w.id}`,
                  `WO-${w.number}: ${w.title}`,
                  [w.unitId ? `单元 ${lookup.unit(w.unitId)?.name || ''}` : '整栋房产', w.vendorId ? displayName(lookup.vendor(w.vendorId)) : '未指派供应商', w.dueDate ? `截止 ${date(w.dueDate)}` : ''].filter(Boolean).join(' · '),
                  [isOverdue(w, today) ? statusPill('overdue') : null, statusPill(w.status)],
                ),
              ),
            )
          : sectionEmpty('该房产暂无报修工单。'),
      ),
      h(
        'section.card',
        h('div.card-head', h('h2.grow', '待办任务', h('span.count', ` ${tasks.length}`)), h('a.btn.sm', { href: `#/tasks/new?propertyId=${p.id}` }, icon('plus', 14), '新建任务')),
        tasks.length
          ? h(
              'ul.list',
              tasks.slice(0, 20).map((t) =>
                row(`#/tasks/${t.id}`, t.title, [t.unitId ? `单元 ${lookup.unit(t.unitId)?.name || ''}` : '', t.dueDate ? `截止 ${date(t.dueDate)}` : '无截止日期'].filter(Boolean).join(' · '), [isOverdue(t, today) ? statusPill('overdue') : null, statusPill(t.status)]),
              ),
            )
          : sectionEmpty('该房产暂无待办任务。'),
      ),
    );
  }

  // ---- Menu ---------------------------------------------------------------------------

  function moreMenu(btn, p) {
    const uses = recordsUsing({ propertyId: p.id });
    const canDelete = !uses.length;
    openMenu(btn, [
      { label: '编辑房产', icon: 'pencil', href: `#/properties/${p.id}/edit` },
      { label: '添加单元', icon: 'door', run: () => unitDialog(p.id) },
      { label: '记录收款', icon: 'hand-coins', run: () => tx().then((m) => m.receivePaymentDialog({})) },
      { label: '录入账单', icon: 'receipt', run: () => tx().then((m) => m.billDialog({ propertyId: p.id })) },
      { label: '新建报修工单', icon: 'wrench', href: `#/work-orders/new?propertyId=${p.id}` },
      { separator: true },
      p.active === false
        ? { label: '重新启用房产', icon: 'unarchive', run: () => (store.patch('properties', p.id, { active: true }), toast('房产已重新启用')) }
        : {
            label: '停用房产',
            icon: 'archive',
            run: async () => {
              const ok = await confirmDialog({ title: `停用 ${p.name}？`, message: '停用后该房产将从常规列表和选择器中隐藏，但其历史记录和财务账簿仍会保留，您可随时重新启用。', confirmLabel: '停用' });
              if (!ok) return;
              store.patch('properties', p.id, { active: false });
              toast('房产已停用');
            },
          },
      {
        label: '删除房产',
        icon: 'trash',
        danger: true,
        disabled: !canDelete,
        description: canDelete ? null : `关联有${listWords(uses)}，请改用“停用”`,
        run: async () => {
          const ok = await confirmDialog({ title: `删除 ${p.name}？`, message: '该房产及其所有单元将被删除。离开此页面后将无法撤销该操作。', confirmLabel: '删除房产', danger: true });
          if (!ok) return;
          const units = lookup.unitsOf(p.id);
          store.bulkRemove('units', units.map((u) => u.id));
          const removed = store.remove('properties', p.id);
          navigate('/properties');
          toast(`已删除 ${p.name}`, {
            action: {
              label: '撤销',
              run: () => {
                store.restore('properties', removed);
                for (const u of units) store.restore('units', u);
              },
            },
          });
        },
      },
    ]);
  }

  return {
    node: h('div.page', body),
    get title() {
      return title;
    },
  };
}
