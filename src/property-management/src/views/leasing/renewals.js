/** Renewals: leases ending soon, by renewal decision, plus month-to-month leases. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, statusPill, stat, field, moneyInput, textInput, textarea, dataTable, emptyState } from '../../ui/components.js';
import { formDialog } from '../../ui/dialog.js';
import { openMenu } from '../../ui/menu.js';
import { navigate, setQuery } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { money, date } from '../common.js';
import { addMonths, addDays, diffDays } from '../../core/dates.js';
import { pluralize } from '../../core/format.js';
import { statusLabel } from '../../core/status.js';
import { renewalBuckets, RENEWAL_COLUMNS, raiseRent } from './shared.js';
import { monthlyRent } from '../../core/leases.js';
import { filterSelect } from '../maintenance/shared.js';

const WINDOWS = [60, 90, 120, 180];

export function render(ctx) {
  const store = app.store;
  const state = { window: WINDOWS.includes(Number(ctx.query.days)) ? Number(ctx.query.days) : 120 };

  const body = ctx.live(() => {
    const today = app.today();
    const notice = app.settings().leases?.noticeDays ?? 60;
    const { columns, monthToMonth } = renewalBuckets(store.all('leases'), today, { windowDays: state.window, noticeDays: notice });
    const total = RENEWAL_COLUMNS.reduce((s, c) => s + columns[c].length, 0);
    const urgent = columns['not-started'].filter((r) => r.expiringSoon).length;
    return [
      h(
        'div.stats.list-stats',
        stat({ label: '即将到期', value: String(total), sub: `未来 ${state.window} 天` }),
        stat({ label: '尚未决策', value: String(columns['not-started'].length), sub: urgent ? `其中 ${urgent} 份在 ${notice} 天内到期` : '尚未发送邀约', tone: urgent ? 'danger' : null }),
        stat({ label: '已发邀约', value: String(columns.offered.length), sub: '等待租户回复' }),
        stat({ label: '即将搬离', value: String(columns.declined.length), sub: columns.declined.length ? '可上架招租' : '暂无', href: columns.declined.length ? '#/listings' : null }),
      ),
      h(
        'div.toolbar',
        h('h2.section-heading.grow', '固定租期租约'),
        filterSelect({
          label: '到期时间范围',
          value: String(state.window),
          options: WINDOWS.map((d) => ({ value: String(d), label: `${d} 天内到期` })),
          onChange: (v) => {
            state.window = Number(v);
            setQuery({ days: v === '120' ? '' : v });
            body.redraw();
          },
        }),
      ),
      h(
        'div.board.renewal-board',
        { role: 'list', 'aria-label': '按状态分组的续租情况' },
        RENEWAL_COLUMNS.map((status) =>
          h(
            'section.board-col',
            { role: 'listitem', 'aria-label': `${statusLabel(status)}，${columns[status].length}` },
            h('header.board-head', statusPill(status), h('span.board-count', String(columns[status].length))),
            columns[status].length ? h('ul.board-list', columns[status].map((r) => h('li', renewalCard(r, status, today)))) : h('p.board-empty', '暂无'),
          ),
        ),
      ),
      h('h2.section-heading', { style: { marginTop: '28px' } }, '按月续租租约'),
      h(
        'section.card.list-card',
        { 'aria-label': '按月续租租约' },
        dataTable({
          caption: '按月续租租约',
          rows: monthToMonth,
          rowHref: (r) => `#/leases/${r.lease.id}`,
          columns: [
            { id: 'lease', label: '租约', cls: 'primary-cell', render: (r) => h('span', lookup.leaseLabel(r.lease), h('span.sub', { style: { display: 'block' } }, lookup.tenantNames(r.lease) || '无租户')) },
            { id: 'since', label: '转按月日期', render: (r) => date(r.since) },
            { id: 'months', label: '已续月数', align: 'r', render: (r) => String(Math.max(0, Math.floor(diffDays(r.since, today) / 30.44))) },
            { id: 'rent', label: '月租金', align: 'r', render: (r) => h('span.num', money(r.rent)) },
            { id: 'act', label: '', srLabel: '操作', align: 'r', render: (r) => h('a.btn.sm', { href: `#/leases/new?renews=${r.lease.id}` }, '签定新租期') },
          ],
          mobile: (r) => h('a.mobile-row', { href: `#/leases/${r.lease.id}` }, h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', lookup.leaseLabel(r.lease)), h('div.m-sub', `${lookup.tenantNames(r.lease) || '无租户'} · 自 ${date(r.since)} 起`)), h('div.m-end', h('span.num', money(r.rent)))),
          empty: emptyState({ compact: true, icon: 'repeat', title: '暂无按月续租租约', headingLevel: 3 }),
        }),
      ),
    ];
  }, ['leases', 'tenants', 'settings']);

  return { node: h('div.page', pageHeader({ title: '租约续签', subtitle: '提前规划续租：在通知期结束前尽早向租户发送续租邀约。' }), body), title: '租约续签' };
}

function renewalCard(r, status, today) {
  const l = r.lease;
  const actions = [];
  if (status === 'not-started') actions.push(h('button.btn.sm.primary', { type: 'button', onClick: () => offerDialog(l) }, '发送邀约'));
  if (status === 'offered') actions.push(h('button.btn.sm.primary', { type: 'button', onClick: () => accept(l) }, '已接受'));
  if (status === 'accepted' && !r.renewed) actions.push(h('a.btn.sm.primary', { href: `#/leases/new?renews=${l.id}` }, '创建续签租约'));
  if (r.renewed) actions.push(h('a.btn.sm', { href: `#/leases/${r.renewed.id}` }, icon('check', 14), '查看续签租约'));
  return h(
    `article.board-card${r.expiringSoon && status === 'not-started' ? '.urgent' : ''}`,
    h(
      'div.board-card-top',
      h('a.board-card-title', { href: `#/leases/${l.id}` }, lookup.leaseLabel(l)),
      h('button.icon-btn.sm', { type: 'button', 'aria-label': `${lookup.leaseLabel(l)} 续租操作`, onClick: (e) => openMenu(e.currentTarget, menuItems(l, status, r)) }, icon('more', 16)),
    ),
    h('div.board-card-sub', lookup.tenantNames(l) || '无租户'),
    h(
      'div.board-card-meta',
      h(`span${r.expiringSoon ? '.due-soon' : ''}`, { title: status === 'declined' ? '搬离日期' : '租约到期日' }, icon('calendar-clock', 13), `${date(l.moveOut?.date || l.end, { month: 'short', day: 'numeric' })}（${r.daysLeft === 0 ? '今天' : `剩 ${r.daysLeft} 天`}）`),
    ),
    h(
      'div.renewal-rents',
      h('span', h('span.subtle', '现租 '), h('span.num', money(r.rent))),
      r.offerRent ? h('span', h('span.subtle', '邀约 '), h('span.num', money(r.offerRent)), r.rent ? h('span.subtle', ` (${r.offerRent >= r.rent ? '+' : ''}${(((r.offerRent - r.rent) / r.rent) * 100).toFixed(1)}%)`) : null) : null,
    ),
    l.renewal?.notes ? h('p.board-card-note', l.renewal.notes) : null,
    actions.length ? h('div.board-card-actions', actions) : null,
  );
}

function menuItems(l, status, r) {
  return [
    status !== 'declined' ? { label: status === 'offered' ? '编辑邀约' : '发送邀约', icon: 'send', run: () => offerDialog(l) } : null,
    ['not-started', 'offered'].includes(status) ? { label: '标记为已接受', icon: 'check', run: () => accept(l) } : null,
    status !== 'declined' && !r.renewed ? { label: '标记为即将搬离', icon: 'log-out', run: () => declineDialog(l) } : null,
    status === 'declined' && l.moveOut?.date ? { label: '取消退房', icon: 'undo', run: () => cancelMoveOut(l) } : null,
    status !== 'not-started' && !r.renewed && !(status === 'declined' && l.moveOut?.date) ? { label: '重置状态', icon: 'undo', run: () => reset(l) } : null,
    { separator: true },
    { label: '打开租约', icon: 'file-signature', href: `#/leases/${l.id}` },
  ];
}

function setRenewal(l, renewal, msg) {
  const before = { renewal: l.renewal || null, moveOut: l.moveOut || null };
  app.store.patch('leases', l.id, (x) => ((x.renewal = renewal), x));
  toast(msg, { action: { label: '撤销', run: () => app.store.patch('leases', l.id, before) } });
}

async function offerDialog(l) {
  const rentNow = monthlyRent(l, app.today());
  const cur = l.renewal || {};
  const rent = moneyInput({ name: 'rent', cents: cur.offerRent || raiseRent(rentNow, 3), required: true });
  const pct = textInput({ type: 'number', name: 'pct', step: '0.5', value: rentNow && cur.offerRent ? (((cur.offerRent - rentNow) / rentNow) * 100).toFixed(1) : '3', 'aria-label': '涨幅百分比' });
  pct.addEventListener('input', () => (rent.cents = raiseRent(rentNow, pct.value)));
  rent.addEventListener('input', () => {
    if (rentNow) pct.value = (((rent.cents - rentNow) / rentNow) * 100).toFixed(1);
  });
  const end = textInput({ type: 'date', name: 'end', value: cur.offerEnd || (l.end ? addMonths(l.end, 12) : addDays(addMonths(app.today(), 12), -1)) });
  const notes = textarea({ name: 'notes', rows: 3, value: cur.notes || '', placeholder: '续租条款、优惠条件或租户反馈' });
  await formDialog({
    title: `${lookup.leaseLabel(l)} 续租邀约`,
    submitLabel: cur.status === 'offered' ? '保存邀约' : '标记为已发送邀约',
    body: h(
      'div.stack',
      h('p.subtle', `当前月租金 ${money(rentNow)}，租约将于 ${date(l.end)} 到期。`),
      h('div.form-grid', field('新月租金', rent, { required: true }), field('涨幅 (%)', pct), field('新租期截止日', end), field('备注', notes, { span2: true })),
    ),
    onSubmit: () => {
      if (!rent.cents) {
        rent.focus();
        return false;
      }
      setRenewal(l, { ...cur, status: 'offered', offerRent: rent.cents, offerEnd: end.value || null, notes: notes.value.trim(), offeredOn: cur.offeredOn || app.today() }, '续租邀约已记录');
    },
  });
}

function accept(l) {
  app.store.patch('leases', l.id, (x) => ((x.renewal = { ...(x.renewal || {}), status: 'accepted', acceptedOn: app.today() }), x));
  toast('已标记为接受续租，请设置新租约条款。');
  navigate(`/leases/new?renews=${l.id}`);
}

async function declineDialog(l) {
  const notice = textInput({ type: 'date', name: 'notice', value: app.today() });
  const moveOut = textInput({ type: 'date', name: 'moveOut', value: l.end || addDays(app.today(), 30) });
  const reason = textInput({ name: 'reason', value: l.renewal?.notes || '', placeholder: '例如：已购置新房' });
  const record = h('input', { type: 'checkbox', checked: true });
  const fields = h('div.form-grid', field('收到通知日期', notice), field('搬离日期', moveOut), field('原因', reason, { span2: true }));
  record.addEventListener('change', () => (fields.hidden = !record.checked));
  await formDialog({
    title: '租户即将搬离',
    submitLabel: '保存',
    body: h('div.stack', h('label.check', record, '在租约中同步记录退房信息'), fields, h('p.subtle', { style: { fontSize: '13px' } }, '记录退房后，系统将在搬离日期之后停止计收租金，并将该单元显示在“招租房源”中。')),
    onSubmit: () => {
      const before = { renewal: l.renewal || null, moveOut: l.moveOut || null };
      app.store.patch('leases', l.id, (x) => {
        x.renewal = { ...(x.renewal || {}), status: 'declined', notes: reason.value.trim() || x.renewal?.notes || '' };
        if (record.checked && moveOut.value) x.moveOut = { ...(x.moveOut || {}), date: moveOut.value, noticeDate: notice.value || null, reason: reason.value.trim() };
        return x;
      });
      toast('已标记为即将搬离', { action: { label: '撤销', run: () => app.store.patch('leases', l.id, before) } });
    },
  });
}

function reset(l) {
  setRenewal(l, { status: 'not-started' }, '已重置续租状态');
}

function cancelMoveOut(l) {
  const before = { renewal: l.renewal || null, moveOut: l.moveOut || null };
  app.store.patch('leases', l.id, { moveOut: null, renewal: { status: 'not-started' } });
  toast('已取消退房登记', { action: { label: '撤销', run: () => app.store.patch('leases', l.id, before) } });
}
