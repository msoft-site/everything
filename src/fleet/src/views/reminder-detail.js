import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, canEdit } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { openFormDialog } from '../ui/form.js';
import { formatDate, addDays } from '../core/dates.js';
import { reminderState, reminderNextDue, describeSchedule, compliance } from '../core/reminders.js';
import { statusPill, pill } from '../ui/components.js';
import { detailHeader, kvList, sectionCard, vehicleCell, emptyPage, moreMenuButton, meterText, deleteWithUndo, simpleTable, dueText } from './common.js';
import { resolveReminder } from './reminders.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  if (!store.get('reminders', id)) return emptyPage('未找到该提醒', '可能已被删除。');
  const get = () => store.get('reminders', id);
  const editable = canEdit('reminders');
  const node = ctx.live(() => {
    const r = get();
    if (!r) return null;
    const v = lookup.vehicle(r.vehicleId);
    const today = app.today();
    const st = reminderState(r, v, today, app.settings());
    const comp = compliance(r);
    const program = store.get('servicePrograms', r.programId);
    return h(
      'div',
      detailHeader({
        back: { label: '维保提醒', href: '#/reminders' },
        title: lookup.taskName(r.taskId) || '维保提醒',
        meta: [statusPill('reminder', st.status), vehicleCell(r.vehicleId, { sub: false }), h('span.subtle', describeSchedule(r, v?.meterUnit))],
        actions: editable
          ? [
              h('button.btn.primary', { type: 'button', onClick: () => resolveReminder(r) }, icon('circle-check', 16), '处理'),
              h('a.btn', { href: `#/reminders/${id}/edit` }, icon('pencil', 15), '编辑'),
              moreMenuButton([
                st.status === 'snoozed'
                  ? { label: '取消推迟', icon: 'bell', run: () => (store.patch('reminders', id, { snoozedUntil: null }), toast('已取消推迟')) }
                  : { label: '推迟提醒', icon: 'bell-off', run: () => snooze(r) },
                { label: '修改下次到期', icon: 'calendar', run: () => override(r, st) },
                { label: '删除提醒', icon: 'trash', danger: true, run: () => deleteWithUndo('reminders', r, { label: '维保提醒', message: program ? `此提醒来自维保方案“${program.name}”，删除后仅从当前车辆移除。` : null, onDeleted: () => navigate('/reminders') }) },
              ]),
            ]
          : [],
      }),
      h(
        'div.two-col',
        h(
          'div.col',
          sectionCard('下次到期', kvList([
            ['状态', statusPill('reminder', st.status)],
            ['到期日期', st.nextDate ? formatDate(st.nextDate) : null],
            ['到期里程', st.nextMeter != null ? meterText(st.nextMeter, v) : null],
            ['剩余', dueText(st, v, today)],
            ['当前里程', v?.meter != null ? meterText(v.meter, v) : null],
            ['推迟至', r.snoozedUntil && r.snoozedUntil >= today ? formatDate(r.snoozedUntil) : null],
          ])),
          sectionCard('周期设置', kvList([
            ['车辆', vehicleCell(r.vehicleId)],
            ['重复周期', describeSchedule(r, v?.meterUnit)],
            ['所属方案', program ? h('a', { href: `#/service-programs/${program.id}` }, program.name) : '无'],
            ['上次完成', r.lastDate ? `${formatDate(r.lastDate)}${r.lastMeter != null ? `（${meterText(r.lastMeter, v)}）` : ''}` : null],
            ['按期率', comp === null ? null : `${Math.round(comp * 100)}% 按期`],
          ])),
        ),
        h(
          'div.col',
          h(
            'section.card.panel',
            h('div.card-head', h('h2.grow', '完成历史')),
            h(
              'div.card-body.flush',
              simpleTable({
                rows: [...(r.history || [])].reverse(),
                caption: '完成历史',
                empty: '尚无完成记录。',
                columns: [
                  { id: 'date', label: '完成日期', render: (x) => (store.get('serviceEntries', x.entryId) ? h('a', { href: `#/service/${x.entryId}` }, formatDate(x.date)) : formatDate(x.date)) },
                  { id: 'meter', label: '里程', align: 'r', render: (x) => (x.meter != null ? meterText(x.meter, v) : '-') },
                  { id: 'ontime', label: '是否按期', render: (x) => (x.onTime ? pill('按期', 'green') : pill('逾期', 'red')) },
                ],
              }),
            ),
          ),
        ),
      ),
    );
  }, ['reminders', 'vehicles', 'serviceTasks', 'servicePrograms', 'serviceEntries']);

  function snooze(r) {
    openFormDialog({
      title: '推迟提醒',
      intro: '推迟后，在此日期之前该提醒不会出现在“已逾期”和“即将到期”列表中。',
      record: { until: addDays(app.today(), 14) },
      fields: [{ id: 'until', label: '推迟至', type: 'date', required: true, validate: (v) => (v <= app.today() ? '请选择今天之后的日期。' : null) }],
      saveLabel: '推迟',
      onSave: (v) => (store.patch('reminders', r.id, { snoozedUntil: v.until }), toast('提醒已推迟')),
    });
  }

  function override(r, st) {
    openFormDialog({
      title: '修改下次到期',
      intro: '仅临时调整本次的到期日期或里程；下次完成后将恢复按常规周期计算。',
      record: { nextDate: st.nextDate, nextMeter: st.nextMeter },
      fields: [
        { id: 'nextDate', label: '下次到期日期', type: 'date' },
        { id: 'nextMeter', label: '下次到期里程', type: 'number', min: 0 },
      ],
      onSave: (v) => {
        // A value left at the regular schedule is not an override, so it keeps following the schedule.
        const regular = reminderNextDue({ ...r, nextDate: null, nextMeter: null });
        store.patch('reminders', r.id, { nextDate: !v.nextDate || v.nextDate === regular.nextDate ? null : v.nextDate, nextMeter: v.nextMeter == null || v.nextMeter === regular.nextMeter ? null : v.nextMeter });
        toast('下次到期已更新');
      },
    });
  }
  return { node: h('div.page.detail-page', node), title: lookup.taskName(get().taskId) || '维保提醒' };
}
