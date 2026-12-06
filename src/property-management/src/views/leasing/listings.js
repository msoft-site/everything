/** Listings: vacant and soon-vacant units, their listing status, and applicants. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { pageHeader, stat, chips, dataTable, emptyState, field, textarea, moneyInput, textInput, statusPill } from '../../ui/components.js';
import { formDialog } from '../../ui/dialog.js';
import { openMenu } from '../../ui/menu.js';
import { setQuery } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { money, date } from '../common.js';
import { unitLabel } from '../../core/leases.js';
import { formatMoneyShort } from '../../core/money.js';
import { listingCandidates, listingStats, listingText } from './shared.js';
import { viewToggle } from '../maintenance/shared.js';

const VIEW_KEY = 'pm.listings.view';

export function render(ctx) {
  const store = app.store;
  const state = { filter: ctx.query.show || 'all', view: savedView() };

  const body = ctx.live(() => {
    const today = app.today();
    const all = listingCandidates({ units: store.all('units'), properties: store.all('properties'), leases: store.all('leases'), applicants: store.all('applicants'), today });
    const s = listingStats(all);
    const rows = all.filter((c) => (state.filter === 'listed' ? c.listed : state.filter === 'unlisted' ? !c.listed : true)).sort((a, b) => (a.state === b.state ? (a.availableFrom < b.availableFrom ? -1 : 1) : a.state === 'vacant' ? -1 : 1));
    return [
      h(
        'div.stats.list-stats',
        stat({ label: '空置单元', value: String(s.vacant), sub: s.leaving ? `另有 ${s.leaving} 套即将到期` : '当前可租', tone: s.vacant ? 'warning' : null }),
        stat({ label: '招租中', value: String(s.listed), sub: `共 ${all.length} 套可租`, onClick: () => setFilter('listed') }),
        stat({ label: '平均空置天数', value: s.avgDaysVacant === null ? '无' : String(s.avgDaysVacant), sub: '自上任租户搬离起' }),
        stat({ label: '空置月租金损失', value: formatMoneyShort(s.rentLost), sub: '按所有空置单元月租估算', tone: s.rentLost ? 'danger' : null }),
      ),
      h(
        'section.card.list-card',
        { 'aria-label': '待租房源' },
        h(
          'div.toolbar',
          chips({
            label: '招租状态',
            selected: state.filter,
            onSelect: setFilter,
            items: [
              { id: 'all', label: '全部', count: all.length },
              { id: 'listed', label: '招租中', count: all.filter((c) => c.listed).length },
              { id: 'unlisted', label: '未挂牌', count: all.filter((c) => !c.listed).length },
            ],
          }),
          h('div.grow'),
          viewToggle({
            label: '视图布局',
            value: state.view,
            items: [
              { value: 'grid', label: '卡片', icon: 'grid' },
              { value: 'list', label: '列表', icon: 'list' },
            ],
            onChange: (v) => {
              state.view = v;
              try {
                localStorage.setItem(VIEW_KEY, v);
              } catch {}
              body.redraw();
            },
          }),
        ),
        h('div.sr-only', { role: 'status' }, `共 ${rows.length} 个单元`),
        !rows.length
          ? emptyState({
              compact: !!all.length,
              icon: 'key',
              headingLevel: 2,
              title: all.length ? '无符合条件的房源' : '所有单元均已出租',
              text: all.length ? '请尝试切换其他招租状态筛选。' : '当有单元空置或租户登记搬离时，将显示在此处。',
            })
          : state.view === 'grid'
            ? h('ul.listing-grid', rows.map((c) => h('li', listingCard(c, today))))
            : dataTable({
                caption: '待租房源',
                rows,
                columns: [
                  { id: 'unit', label: '单元', cls: 'primary-cell', render: (c) => h('span', h('a', { href: `#/units/${c.unit.id}` }, unitLabel(c.property, c.unit)), h('span.sub', { style: { display: 'block' } }, specs(c.unit))) },
                  { id: 'status', label: '状态', render: (c) => h('span.row', { style: { gap: '6px' } }, statusPill(c.state === 'vacant' ? 'vacant' : 'declined'), c.listed ? statusPill('listed') : null) },
                  { id: 'available', label: '可入住日期', render: (c) => (c.availableFrom <= today ? '随时可入住' : date(c.availableFrom)) },
                  { id: 'vacant', label: '空置天数', align: 'r', render: (c) => (c.daysVacant === null ? h('span.subtle', c.state === 'leaving' ? '已出租' : '无') : String(c.daysVacant)) },
                  { id: 'applicants', label: '申请人', align: 'r', render: (c) => (c.applicants ? h('a', { href: `#/applicants?unit=${c.unit.id}` }, String(c.applicants)) : h('span.subtle', '0')) },
                  { id: 'rent', label: '租金', align: 'r', render: (c) => h('span.num', money(c.rent)) },
                  { id: 'actions', label: '', srLabel: '操作', align: 'r', render: (c) => actionsButton(c) },
                ],
                mobile: (c) => h('div.mobile-row', h('div.grow', { style: { minWidth: '0' } }, h('a.m-title', { href: `#/units/${c.unit.id}` }, unitLabel(c.property, c.unit)), h('div.m-sub', `${money(c.rent)} · ${c.availableFrom <= today ? '随时可入住' : date(c.availableFrom) + ' 可入住'}`)), h('div.m-end', c.listed ? statusPill('listed') : statusPill(c.state === 'vacant' ? 'vacant' : 'declined'), actionsButton(c))),
              }),
      ),
    ];
  }, ['units', 'leases', 'applicants', 'properties']);

  function setFilter(id) {
    state.filter = id;
    setQuery({ show: id === 'all' ? '' : id });
    body.redraw();
  }

  return {
    node: h('div.page', pageHeader({ title: '招租房源', subtitle: '当前空置及租户即将搬离的房源单元' }), body),
    title: '招租房源',
  };
}

function savedView() {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function specs(unit) {
  return [unit.beds ? `${unit.beds} 室` : null, unit.baths ? `${unit.baths} 卫` : null, unit.sqft ? `${unit.sqft.toLocaleString('zh-CN')} 平方英尺` : null].filter(Boolean).join(' · ') || '暂无户型详情';
}

function listingCard(c, today) {
  const u = c.unit;
  return h(
    'article.listing-card',
    { 'aria-labelledby': `lc-${u.id}` },
    h(
      'div.listing-top',
      h('div.grow', { style: { minWidth: '0' } }, h('h3.listing-title', { id: `lc-${u.id}` }, h('a', { href: `#/units/${u.id}` }, unitLabel(c.property, u))), h('div.listing-specs', specs(u))),
      actionsButton(c),
    ),
    h('div.listing-rent', h('span.num', money(c.rent)), h('span.subtle', ' / 月')),
    h(
      'div.listing-tags',
      c.listed ? statusPill('listed') : h('span.pill', '未挂牌'),
      c.state === 'leaving' ? statusPill('declined') : statusPill('vacant'),
    ),
    h(
      'dl.listing-facts',
      h('div', h('dt', '可入住日期'), h('dd', c.availableFrom <= today ? '随时可入住' : date(c.availableFrom, { month: 'short', day: 'numeric' }))),
      h('div', h('dt', '空置天数'), h('dd', c.daysVacant === null ? (c.state === 'leaving' ? '已出租' : '无') : String(c.daysVacant))),
      h('div', h('dt', '申请人'), h('dd', c.applicants ? h('a', { href: `#/applicants?unit=${u.id}` }, String(c.applicants)) : '0')),
    ),
    h(
      'div.listing-actions',
      c.listed
        ? h('button.btn.sm', { type: 'button', onClick: () => listingDialog(c) }, icon('pencil', 14), '编辑招租')
        : h('button.btn.sm.primary', { type: 'button', onClick: () => listingDialog(c) }, icon('megaphone', 14), '上架招租'),
      h('a.btn.sm.ghost', { href: `#/applicants/new?unitId=${u.id}` }, icon('user-plus', 14), '添加申请人'),
    ),
  );
}

function actionsButton(c) {
  return h(
    'button.icon-btn.sm',
    {
      type: 'button',
      'aria-label': `${unitLabel(c.property, c.unit)} 操作`,
      onClick: (e) =>
        openMenu(e.currentTarget, [
          c.listed ? { label: '编辑招租信息', icon: 'pencil', run: () => listingDialog(c) } : { label: '上架招租', icon: 'megaphone', run: () => listingDialog(c) },
          c.listed ? { label: '下架', icon: 'eye-off', run: () => unlist(c) } : null,
          { label: '复制招租文案', icon: 'copy', run: () => copyText(c) },
          { separator: true },
          { label: '查看申请人', icon: 'users', href: `#/applicants?unit=${c.unit.id}` },
          { label: '添加申请人', icon: 'user-plus', href: `#/applicants/new?unitId=${c.unit.id}` },
          { label: '打开单元详情', icon: 'door', href: `#/units/${c.unit.id}` },
        ]),
    },
    icon('more', 16),
  );
}

async function listingDialog(c) {
  const u = c.unit;
  const l = u.listing || {};
  const rent = moneyInput({ name: 'rent', cents: l.rent || u.marketRent || 0, required: true });
  const available = textInput({ type: 'date', name: 'available', value: l.available || c.availableFrom });
  const desc = textarea({ name: 'description', rows: 5, value: l.description || '', placeholder: '房源亮点、户型、车位、是否允许养宠物及水电包含情况' });
  await formDialog({
    title: l.listed ? '编辑招租信息' : `上架招租：${unitLabel(c.property, u)}`,
    submitLabel: l.listed ? '保存招租信息' : '上架招租',
    body: h('div.form-grid', field('月租金', rent, { required: true }), field('可入住日期', available), field('房源描述', desc, { span2: true, hint: '将展示在招租信息中，并在复制招租文案时一并包含。' })),
    onSubmit: () => {
      if (!rent.cents) {
        rent.setAttribute('aria-invalid', 'true');
        rent.focus();
        return false;
      }
      app.store.patch('units', u.id, (x) => ((x.listing = { ...(x.listing || {}), listed: true, rent: rent.cents, available: available.value || null, description: desc.value.trim(), listedOn: x.listing?.listed ? x.listing.listedOn : app.today() }), x));
      toast(l.listed ? '招租信息已更新' : '房源已上架招租');
    },
  });
}

function unlist(c) {
  const before = c.unit.listing;
  app.store.patch('units', c.unit.id, (x) => ((x.listing = { ...(x.listing || {}), listed: false }), x));
  toast('已下架招租信息', { action: { label: '撤销', run: () => app.store.patch('units', c.unit.id, { listing: before }) } });
}

async function copyText(c) {
  const text = listingText(c, { money, date });
  try {
    await navigator.clipboard.writeText(text);
    toast('招租文案已复制');
  } catch {
    toast('无法复制到剪贴板', { type: 'error' });
  }
}
