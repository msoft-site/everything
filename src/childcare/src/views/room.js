/** One room: its children and their status today, assigned staff, and the day's feed. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, tabs, emptyState, pill } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { app, isManager } from '../app.js';
import { personName } from '../core/format.js';
import { sortByName } from '../core/people.js';
import { attendanceName, indexDay, statusOf, currentRoom, firstIn, roomRatios } from '../core/attendance.js';
import { activityName, sortActivities } from '../core/activities.js';
import { formatTime, ageLabel } from '../core/dates.js';
import { childLink, staffAvatar, attendancePill, activityCard } from './common.js';
import { openLogActivity } from './log.js';
import { openRoomForm } from './rooms.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  const day = app.today();
  let tab = ctx.query.tab || 'children';
  store.open([attendanceName(day), activityName(day)]);

  const body = ctx.live(() => {
    const room = store.get('rooms', id);
    if (!room) return emptyState({ icon: 'search', title: '未找到该班级', headingLevel: 1, actions: [h('a.btn', { href: '#/rooms' }, '全部班级')] });
    const att = store.all(attendanceName(day));
    const idx = indexDay(att);
    const enrolled = sortByName(store.all('students').filter((s) => s.status === 'active' && s.roomId === id));
    const visiting = store.all('students').filter((s) => s.roomId !== id && currentRoom(idx.students.get(s.id)) === id);
    const ratio = roomRatios([room], att).rows[0];
    const staff = sortByName(store.all('staff').filter((m) => m.active !== false && ((m.roomIds || []).includes(id) || currentRoom(idx.staff.get(m.id)) === id)));
    const ids = new Set([...enrolled, ...visiting].map((s) => s.id));
    const feed = sortActivities(store.all(activityName(day)).filter((a) => ids.has(a.studentId)));

    const panel =
      tab === 'staff'
        ? staff.length
          ? h('ul.checkin-list', staff.map((m) => h('li.checkin-row', h('a.person-link', { href: `#/staff/${m.id}` }, staffAvatar(m), h('span.person-text', h('span.person-name', personName(m)), h('span.person-sub', m.title || ''))), h('div.checkin-state', currentRoom(idx.staff.get(m.id)) === id ? pill('在本班在岗', 'success') : statusOf(idx.staff.get(m.id)) === 'in' ? pill(`在${store.get('rooms', currentRoom(idx.staff.get(m.id)))?.name || '其他班级'}`, 'info') : pill('未到岗', 'plain')), h('div'))))
          : emptyState({ icon: 'id-card', title: '暂未分配教职工', text: '请在教职工档案中将其分配到本班。', compact: true })
        : tab === 'feed'
          ? feed.length
            ? h('div.feed', feed.slice(0, 100).map((a) => activityCard(a, { onEdit: (rec) => openLogActivity({ edit: rec }) })))
            : emptyState({ icon: 'notebook-pen', title: '今日暂无照护记录', compact: true })
          : enrolled.length || visiting.length
            ? h(
                'ul.checkin-list',
                [...enrolled, ...visiting].map((s) => {
                  const rec = idx.students.get(s.id);
                  return h('li.checkin-row', childLink(s, { sub: false }), h('div.checkin-state', attendancePill(statusOf(rec), ''), firstIn(rec) ? h('span.subtle.small', `${formatTime(firstIn(rec))} 入园`) : null), h('div.subtle.small', visiting.includes(s) ? '临时转班' : ageLabel(s.birthday)));
                }),
              )
            : emptyState({ icon: 'baby', title: '本班暂无幼儿', compact: true, actions: [h('a.btn.primary', { href: `#/children/new?room=${id}` }, '添加幼儿')] });

    return [
      pageHeader({
        title: room.name,
        crumbs: [{ label: '班级教室', href: '#/rooms' }],
        subtitle: h('span.row', { style: { gap: '10px', flexWrap: 'wrap' } }, room.ageRange || null, `在园 ${ratio.students} 人`, `在岗 ${ratio.staff} 人`, room.ratio ? `标准 1:${room.ratio}` : null, ratio.ok ? pill('师幼比达标', 'success') : pill('师幼比超限', 'danger')),
        actions: [isManager() ? h('button.btn', { type: 'button', onClick: () => openRoomForm(room) }, icon('settings', 16), '班级设置') : null, h('a.btn', { href: `#/attendance?room=${id}` }, icon('user-check', 16), '考勤签到'), h('button.btn.primary', { type: 'button', onClick: () => openLogActivity({ roomId: id }) }, icon('plus', 16), '记录照护')],
      }),
      tabs({ label: '班级视图', items: [{ id: 'children', label: '幼儿', count: enrolled.length }, { id: 'staff', label: '教职工', count: staff.length }, { id: 'feed', label: '今日动态', count: feed.length }], selected: tab, onSelect: (t) => ((tab = t), setQuery({ tab: t === 'children' ? null : t }), body.redraw()) }),
      h('div.tab-panel', panel),
    ];
  }, ['rooms', 'students', 'staff', 'attendance', 'activities']);
  return h('div.page', body);
}
