import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { contactName, vehicleName, colorFor, telHref } from '../core/format.js';
import { formatDate, relativeDays } from '../core/dates.js';
import { CONTACT_ROLES } from '../core/status.js';
import { renewalState } from '../core/reminders.js';
import { syncOperator, recomputeVehicleMeter } from '../core/actions.js';
import { avatar, statusPill, pill } from '../ui/components.js';
import { detailHeader, kvList, sectionCard, vehicleCell, attachmentsPanel, commentsPanel, emptyPage, moreMenuButton, simpleTable, deleteWithUndo, money, deletedNotice } from './common.js';
import { openAssignmentDialog, assignmentReadings } from './assignments.js';
import { openRenewalDialog, resolveRenewal } from './renewals.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('contacts', id)) return emptyPage('未找到联系人', '该联系人可能已被删除。');
  const get = () => store.get('contacts', id);
  const editable = canEdit('contacts');
  const files = h('div.two-col.top-gap', h('div.col', attachmentsPanel('contacts', id, { title: '文档' })), h('div.col', commentsPanel('contacts', id)));
  const body = ctx.live(() => {
    const c = get();
    files.hidden = !c;
    if (!c) return deletedNotice('联系人', { href: '#/contacts', label: '返回联系人列表' });
    const today = app.today();
    const roles = (c.roles || []).map((r) => CONTACT_ROLES.find((x) => x.id === r)?.label).filter(Boolean);
    const assignments = store.all('assignments').filter((a) => a.contactId === id);
    const rens = store.all('renewals').filter((r) => r.kind === 'contact' && r.contactId === id);
    const wos = store.all('workOrders').filter((w) => w.assigneeId === id && w.status !== 'completed' && w.status !== 'cancelled');
    const issues = store.all('issues').filter((i) => i.assigneeId === id && i.status === 'open');
    return h(
      'div',
      detailHeader({
        back: { label: '联系人', href: '#/contacts' },
        thumb: avatar(contactName(c), { color: colorFor(c.id), size: 'xl' }),
        title: contactName(c),
        sub: [c.jobTitle, lookup.groupName(c.groupId)].filter(Boolean).join(' · '),
        meta: [...roles.map((r) => h('span.mini-tag', r)), c.email ? h('a.row.gap-4', { href: `mailto:${c.email}` }, icon('mail', 14), c.email) : null, c.phone ? h('a.row.gap-4', { href: telHref(c.phone) }, icon('phone', 14), c.phone) : null, c.archived ? pill('已归档', 'gray') : null],
        actions: editable
          ? [
              h('a.btn', { href: `#/contacts/${id}/edit` }, icon('pencil', 15), '编辑'),
              moreMenuButton([
                canEdit('assignments') ? { label: '分配车辆', icon: 'truck', run: () => openAssignmentDialog({ contactId: id }) } : null,
                canEdit('renewals') ? { label: '添加证照续期提醒', icon: 'calendar-clock', run: () => openRenewalDialog({ kind: 'contact', contactId: id }) } : null,
                { label: c.archived ? '恢复' : '归档', icon: c.archived ? 'unarchive' : 'archive', run: () => (store.patch('contacts', id, { archived: !c.archived }), toast(c.archived ? '联系人已恢复' : '联系人已归档')) },
                { label: '删除联系人', icon: 'trash', danger: true, run: () => deleteContact(c) },
              ]),
            ]
          : [],
      }),
      h(
        'div.two-col',
        h(
          'div.col',
          sectionCard('详细信息', kvList([
            ['邮箱', c.email ? h('a', { href: `mailto:${c.email}` }, c.email) : null],
            ['电话', c.phone ? h('a', { href: telHref(c.phone) }, c.phone) : null],
            ['角色', roles.join('、')],
            ['分组', lookup.groupName(c.groupId)],
            ['工号', c.employeeNumber],
            ['工时费率', c.hourlyRate ? `${money(c.hourlyRate)}/小时` : null],
            ['入职日期', c.startDate ? formatDate(c.startDate) : null],
            ['离职日期', c.leaveDate ? formatDate(c.leaveDate) : null],
            ['驾驶证', c.license?.number ? `${c.license.number}${c.license.class ? `，${c.license.class} 照` : ''}${c.license.state ? `，${c.license.state}` : ''}` : null],
            ['备注', c.notes ? h('span.pre-wrap', c.notes) : null],
          ])),
          sectionCard(
            '证照续期',
            rens.length
              ? h('ul.widget-list.no-top', rens.map((r) => { const st = renewalState(r, today, app.settings()); return h('li', h('div.widget-row', r.done ? pill('已完成', 'green') : statusPill('reminder', st.status), h('span.grow', r.type), h('span.subtle', r.dueDate ? `${formatDate(r.dueDate)}，${relativeDays(r.dueDate, today)}` : ''), canEdit('renewals') && !r.done ? h('button.btn.sm', { type: 'button', onClick: () => resolveRenewal(r) }, '完成续期') : null)); }))
              : h('p.mini-empty', '尚未跟踪驾驶证或资格证续期。'),
            { actions: canEdit('renewals') ? h('button.btn.sm.ghost', { type: 'button', onClick: () => openRenewalDialog({ kind: 'contact', contactId: id }) }, icon('plus', 15), '添加') : null },
          ),
        ),
        h(
          'div.col',
          h(
            'section.card.panel',
            h('div.card-head', h('h2.grow', '车辆分配记录'), canEdit('assignments') ? h('button.btn.sm.ghost', { type: 'button', onClick: () => openAssignmentDialog({ contactId: id }) }, icon('plus', 15), '分配') : null),
            h('div.card-body.flush', simpleTable({
              rows: assignments,
              caption: '车辆分配记录',
              defaultSort: { id: 'start', dir: 'desc' },
              empty: '暂无分配车辆。',
              columns: [
                { id: 'vehicle', label: '车辆', render: (a) => vehicleCell(a.vehicleId, { sub: false }), sort: (a) => vehicleName(lookup.vehicle(a.vehicleId)) },
                { id: 'start', label: '开始日期', render: (a) => formatDate(a.start), sort: (a) => a.start },
                { id: 'end', label: '结束日期', render: (a) => (a.end ? formatDate(a.end) : a.start <= today ? pill('当前', 'green') : pill('即将开始', 'blue')), sort: (a) => a.end || '9999' },
              ],
            })),
          ),
          wos.length || issues.length
            ? sectionCard('指派任务', h('ul.widget-list.no-top', ...wos.map((w) => h('li', h('a.widget-row', { href: `#/work-orders/${w.id}` }, statusPill('workOrder', w.status), h('span.grow.truncate', `工单 #${w.number} · ${vehicleName(lookup.vehicle(w.vehicleId))}`)))), ...issues.map((i) => h('li', h('a.widget-row', { href: `#/issues/${i.id}` }, statusPill('priority', i.priority), h('span.grow.truncate', `故障 #${i.number} ${i.summary}`))))))
            : null,
        ),
      ),
    );
  }, ['contacts', 'assignments', 'renewals', 'vehicles', 'workOrders', 'issues']);
  return { node: h('div.page.detail-page', body, files), title: contactName(get()) };
}

const plural = (n, one) => `${n} 条${one}`;

/**
 * Delete a contact with the records that only make sense with them: their
 * vehicle assignments and license renewals. Their vehicles become
 * unassigned. Undo puts all of it back.
 */
function deleteContact(c) {
  const store = app.store;
  const assignments = store.all('assignments').filter((a) => a.contactId === c.id);
  const renewals = store.all('renewals').filter((r) => r.kind === 'contact' && r.contactId === c.id);
  const readings = assignmentReadings(store, assignments.map((a) => a.id));
  const operated = new Map(store.all('vehicles').filter((v) => v.operatorId === c.id || assignments.some((a) => a.vehicleId === v.id)).map((v) => [v.id, v.operatorId || null]));
  const parts = [assignments.length ? plural(assignments.length, '车辆分配记录') : '', renewals.length ? plural(renewals.length, '证照续期记录') : ''].filter(Boolean);
  const message = parts.length ? `${contactName(c)} 及其 ${parts.join('和 ')} 将被永久删除，其名下车辆将变为未分配状态。如需保留历史记录，请改用归档。` : undefined;
  return deleteWithUndo('contacts', c, {
    label: '联系人',
    message,
    extra: () => {
      store.bulkRemove('assignments', assignments.map((a) => a.id));
      store.bulkRemove('renewals', renewals.map((r) => r.id));
      store.bulkRemove('meters', readings.map((m) => m.id));
      for (const vid of operated.keys()) {
        recomputeVehicleMeter(store, vid);
        syncOperator(store, vid, app.today());
        if (store.get('vehicles', vid)?.operatorId === c.id) store.patch('vehicles', vid, { operatorId: null });
      }
    },
    onUndo: () => {
      for (const a of assignments) store.restore('assignments', a);
      for (const r of renewals) store.restore('renewals', r);
      for (const m of readings) store.restore('meters', m);
      for (const [vid, operatorId] of operated) {
        if (!store.get('vehicles', vid)) continue;
        recomputeVehicleMeter(store, vid);
        store.patch('vehicles', vid, { operatorId });
      }
    },
    onDeleted: () => navigate('/contacts'),
  });
}
