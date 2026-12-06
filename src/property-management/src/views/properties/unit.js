/** Unit page: details, current lease, history, listing, maintenance, notes and files. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup, occupancyMap } from '../../app.js';
import { pageHeader, emptyState, moreButton, statusPill } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { confirmDialog } from '../../ui/dialog.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { displayName } from '../../core/format.js';
import { leaseStatus, monthlyRent, effectiveEnd, unitLeases } from '../../core/leases.js';
import { leaseTypeLabel as typeLabel } from '../../core/settings.js';
import { OPEN_WORK_ORDER } from '../../core/counts.js';
import { money, balanceCell, date, kvList, notesCard, sectionEmpty, unitStatus } from '../common.js';
import { attachmentsCard } from '../attachments.js';
import { unitDialog, listingDialog, unlistUnit, tx, recordsUsing, listWords } from './shared.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let title = '房源单元';

  const body = ctx.live(draw, ['units', 'properties', 'leases', 'tenants', 'transactions', 'workOrders', 'vendors']);

  function draw() {
    const u = store.get('units', id);
    const p = u ? store.get('properties', u.propertyId) : null;
    if (!u || !p) {
      return emptyState({ icon: 'door', title: '未找到该单元', text: '该单元可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/properties' }, '返回房产列表')] });
    }
    title = lookup.unitLabel(u.id);
    const today = app.today();
    const current = occupancyMap().get(u.id) || null;
    const status = unitStatus(u);
    const header = pageHeader({
      title: h('span.row.rn-title', p.singleUnit ? p.name : `单元 ${u.name}`, statusPill(status)),
      crumbs: [{ label: '房产项目', href: '#/properties' }, { label: p.name, href: `#/properties/${p.id}?tab=units` }],
      subtitle: [u.beds !== null && u.beds !== undefined ? `${u.beds} 室` : null, u.baths !== null && u.baths !== undefined ? `${u.baths} 卫` : null, u.sqft ? `${u.sqft.toLocaleString('zh-CN')} 平方英尺` : null].filter(Boolean).join(' · ') || null,
      actions: [
        moreButton((btn) => moreMenu(btn, u)),
        h('button.btn', { type: 'button', onClick: () => unitDialog(u.propertyId, u) }, icon('pencil', 16), '编辑'),
        current
          ? h('button.btn.primary', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog({ leaseId: current.id })) }, icon('hand-coins', 16), '记录收款')
          : h('a.btn.primary', { href: `#/leases/new?unitId=${u.id}` }, icon('plus', 16), '新建租约'),
      ],
    });

    const details = h(
      'section.card',
      h('div.card-head', h('h2.grow', '单元详情')),
      h(
        'div.card-body',
        kvList([
          ['所属房产', h('a', { href: `#/properties/${p.id}` }, p.name)],
          ['卧室数', u.beds ?? ''],
          ['卫生间数', u.baths ?? ''],
          ['面积', u.sqft ? `${u.sqft.toLocaleString('zh-CN')} 平方英尺` : ''],
          ['市场租金', money(u.marketRent || 0)],
          ['描述', u.description || ''],
        ]),
      ),
    );

    return [header, h('div.detail', h('div.detail-main', currentCard(u, current, today), historyCard(u, today), maintenanceCard(u), attachmentsCard('units', u, { folder: `files/units/${u.id}` })), h('div.detail-aside', details, current ? null : listingCard(u), notesCard('units', u)))];
  }

  function currentCard(u, lease, today) {
    if (!lease) {
      const next = unitLeases(store, u.id).find((l) => leaseStatus(l, today) === 'future');
      return h(
        'section.card',
        h('div.card-head', h('h2.grow', '当前租约')),
        h(
          'div.card-body.stack',
          h('p.subtle', next ? `当前空置。${lookup.tenantNames(next) || '新租户'} 的租约将于 ${date(next.start)} 起租。` : '该单元当前空置。'),
          h('div.row', next ? h('a.btn', { href: `#/leases/${next.id}` }, '查看待生效租约') : null, h('a.btn.primary', { href: `#/leases/new?unitId=${u.id}` }, icon('plus', 16), '新建租约')),
        ),
      );
    }
    const info = app.ledger().lease(lease.id);
    const end = effectiveEnd(lease) || (lease.type !== 'at-will' ? lease.end : null);
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '当前租约'), h('a.btn.sm.ghost', { href: `#/leases/${lease.id}` }, '打开租约')),
      h(
        'div.card-body.stack',
        h(
          'div.rn-lease-summary',
          h('div', h('div.section-title', '租户'), h('div.rn-people', lease.tenantIds.length ? lease.tenantIds.map((t) => h('a', { href: `#/tenants/${t}` }, lookup.tenantNames({ tenantIds: [t] }))) : h('span.subtle', '无'))),
          h('div', h('div.section-title', '租金'), h('div.num.rn-big', money(monthlyRent(lease, app.today()))), h('div.subtle', typeLabel(lease.type))),
          h('div', h('div.section-title', '欠款余额'), h('div.rn-big', balanceCell(info.balance)), info.lastPayment ? h('div.subtle', `最近付款 ${date(info.lastPayment.date)}`) : h('div.subtle', '暂无付款记录')),
          h('div', h('div.section-title', '到期日'), h('div.rn-big', end ? date(end) : '按月续租'), lease.moveOut?.date ? h('div.subtle', '即将搬离') : null),
        ),
        h(
          'div.row.rn-wrap',
          h('button.btn.sm.primary', { type: 'button', onClick: () => tx().then((m) => m.receivePaymentDialog({ leaseId: lease.id })) }, icon('hand-coins', 14), '记录收款'),
          h('button.btn.sm', { type: 'button', onClick: () => tx().then((m) => m.chargeDialog({ leaseId: lease.id })) }, '记账收费'),
          h('a.btn.sm', { href: `#/leases/${lease.id}?tab=ledger` }, '租户台账'),
        ),
      ),
    );
  }

  function historyCard(u, today) {
    const leases = unitLeases(store, u.id);
    const ledger = app.ledger();
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '历史租约', leases.length ? h('span.count', ` ${leases.length}`) : null)),
      leases.length
        ? h(
            'ul.list',
            leases.map((l) =>
              h(
                'li',
                h(
                  'a.list-item',
                  { href: `#/leases/${l.id}` },
                  h('div.grow', h('div.title', lookup.tenantNames(l) || '无租户'), h('div.meta', `${date(l.start)}${l.end && l.type !== 'at-will' ? ` 至 ${date(effectiveEnd(l) || l.end)}` : effectiveEnd(l) ? ` 至 ${date(effectiveEnd(l))}` : '，按月续租'} · ${money(monthlyRent(l, app.today()))}/月`)),
                  ledger.lease(l.id).balance ? balanceCell(ledger.lease(l.id).balance) : null,
                  statusPill(leaseStatus(l, today)),
                ),
              ),
            ),
          )
        : sectionEmpty('该单元暂无租约记录。'),
    );
  }

  function listingCard(u) {
    const l = u.listing;
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '招租信息'), l?.listed ? statusPill('listed') : null),
      l?.listed
        ? h(
            'div.card-body.stack',
            kvList([
              ['挂牌租金', money(l.rent || 0)],
              ['可入住日期', l.available ? date(l.available) : '随时可入住'],
              ['上架日期', l.listedOn ? date(l.listedOn) : ''],
            ]),
            l.description ? h('p.rn-listing-text', l.description) : null,
            h('div.row', h('button.btn.sm', { type: 'button', onClick: () => listingDialog(u) }, '编辑招租信息'), h('button.btn.sm.ghost', { type: 'button', onClick: () => unlistUnit(u) }, '下架')),
          )
        : h('div.card-body.stack', h('p.subtle', '尚未上架招租。将空置单元上架后，它将显示在“招租房源”中并可跟踪租房申请人。'), h('div', h('button.btn.sm.primary', { type: 'button', onClick: () => listingDialog(u) }, icon('megaphone', 14), '上架招租'))),
    );
  }

  function maintenanceCard(u) {
    const wos = store
      .all('workOrders')
      .filter((w) => w.unitId === u.id)
      .sort((a, b) => Number(OPEN_WORK_ORDER.has(b.status)) - Number(OPEN_WORK_ORDER.has(a.status)) || (b.dueDate || '').localeCompare(a.dueDate || ''));
    return h(
      'section.card',
      h('div.card-head', h('h2.grow', '报修工单', wos.length ? h('span.count', ` ${wos.length}`) : null), h('a.btn.sm.ghost', { href: `#/work-orders/new?propertyId=${u.propertyId}&unitId=${u.id}` }, icon('plus', 14), '新建')),
      wos.length
        ? h(
            'ul.list',
            wos.slice(0, 10).map((w) =>
              h(
                'li',
                h('a.list-item', { href: `#/work-orders/${w.id}` }, h('div.grow', h('div.title', w.title), h('div.meta', [w.vendorId ? displayName(lookup.vendor(w.vendorId)) : '未指派供应商', w.dueDate ? `截止 ${date(w.dueDate)}` : ''].filter(Boolean).join(' · '))), statusPill(w.status)),
              ),
            ),
          )
        : sectionEmpty('该单元暂无报修工单。'),
    );
  }

  function moreMenu(btn, u) {
    const uses = recordsUsing({ unitId: u.id });
    const occupied = !!occupancyMap().get(u.id);
    openMenu(btn, [
      { label: '编辑单元', icon: 'pencil', run: () => unitDialog(u.propertyId, u) },
      { label: '新建租约', icon: 'file-signature', href: `#/leases/new?unitId=${u.id}` },
      { label: '新建报修工单', icon: 'wrench', href: `#/work-orders/new?propertyId=${u.propertyId}&unitId=${u.id}` },
      occupied ? null : u.listing?.listed ? { label: '下架招租', icon: 'eye-off', run: () => unlistUnit(u) } : { label: '上架招租', icon: 'megaphone', run: () => listingDialog(u) },
      { separator: true },
      {
        label: '删除单元',
        icon: 'trash',
        danger: true,
        disabled: uses.length > 0,
        description: uses.length ? `关联有${listWords(uses)}` : null,
        run: async () => {
          const ok = await confirmDialog({ title: `删除单元 ${u.name}？`, message: '离开此页面后将无法撤销该操作。', confirmLabel: '删除单元', danger: true });
          if (!ok) return;
          const removed = store.remove('units', u.id);
          navigate(`/properties/${u.propertyId}?tab=units`);
          toast(`已删除单元 ${u.name}`, { action: { label: '撤销', run: () => store.restore('units', removed) } });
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
