/** Home: the director's and teachers' day at a glance, or a family's "Today". */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { card, stat, pill, emptyState } from '../ui/components.js';
import { app, isFamily, isManager, myStudents } from '../app.js';
import { personName, pluralize, firstName } from '../core/format.js';
import { attendanceName, indexDay, roomRatios, statusOf, currentRoom, firstIn, lastOut, nowHHMM } from '../core/attendance.js';
import { activityName, countByType, openNaps, sortActivities } from '../core/activities.js';
import { upcomingBirthdays, expiringCertifications, sortRooms, hasAllergy } from '../core/people.js';
import { allAccounts } from '../core/billing.js';
import { unreadCount } from '../core/messages.js';
import { formatTime, formatDate, addDays, relativeDay, timeToMinutes } from '../core/dates.js';
import { money, childAvatar, typeTile, roomDot, longDate, lazyImage, openLightbox, activityCard, isWeekend } from './common.js';
import { openLogActivity } from './log.js';

export function render(ctx) {
  return isFamily() ? renderFamily(ctx) : renderStaff(ctx);
}

function greeting() {
  const hr = new Date().getHours();
  return hr < 12 ? '早上好' : hr < 17 ? '下午好' : '晚上好';
}

// ---- Staff -----------------------------------------------------------------

function renderStaff(ctx) {
  const store = app.store;
  let day = app.today();
  store.open([attendanceName(day), activityName(day)]);
  // Keep "now" based numbers fresh through the day, and move to the new
  // day at midnight.
  const tick = setInterval(() => {
    if (day !== app.today()) {
      day = app.today();
      store.open([attendanceName(day), activityName(day)]);
    }
    titles.replaceChildren(...drawTitles());
    body.redraw();
  }, 60000);
  ctx.onDispose(() => clearInterval(tick));

  const body = ctx.live(() => {
    const rooms = sortRooms(store.all('rooms'));
    const att = store.all(attendanceName(day));
    const acts = store.all(activityName(day));
    const idx = indexDay(att);
    const enrolled = store.all('students').filter((s) => s.status === 'active');
    const here = enrolled.filter((s) => statusOf(idx.students.get(s.id)) === 'in');
    const absent = enrolled.filter((s) => statusOf(idx.students.get(s.id)) === 'absent');
    const staffIn = store.all('staff').filter((m) => statusOf(idx.staff.get(m.id)) === 'in');
    const ratios = roomRatios(rooms, att);
    const alerts = ratios.rows.filter((r) => !r.ok).length;
    const loaded = store.isOpen(attendanceName(day));

    return [
      h(
        'div.stats',
        stat({ label: '当前在园幼儿', value: loaded ? `${here.length}` : '...', sub: `在册共 ${enrolled.length} 人`, href: '#/attendance' }),
        stat({ label: '今日缺勤', value: loaded ? String(absent.length) : '...', sub: absent.length ? absent.slice(0, 2).map((s) => firstName(s)).join('、') + (absent.length > 2 ? '等' : '') : '暂无请假报备', href: '#/attendance?filter=absent' }),
        stat({ label: '在岗教职工', value: loaded ? String(staffIn.length) : '...', sub: `在职共 ${store.all('staff').filter((m) => m.active !== false).length} 名教职工`, href: '#/attendance?tab=staff' }),
        stat({ label: '师幼比预警', value: loaded ? String(alerts) : '...', sub: alerts ? '部分班级需增配老师' : '全部班级师幼比达标', tone: alerts ? 'danger' : 'success', href: '#/rooms' }),
      ),
      h(
        'div.home-grid',
        h('div.home-main', ratiosCard(ratios), activityCardToday(acts, rooms, idx, enrolled), photosCard(acts)),
        h('div.home-aside', attentionCard({ acts, idx, enrolled, day }), birthdaysCard(), eventsCard()),
      ),
    ];
  }, ['attendance', 'activities', 'students', 'rooms', 'staff', 'threads', 'invoices', 'payments', 'events']);

  // The greeting and date follow the clock too (morning to evening, and the
  // new day after midnight).
  const drawTitles = () => [h('h1', `${greeting()}`), h('div.subtitle', `${longDate(day)} · ${app.settings().school.name || '我的园所'}`)];
  const titles = h('div.titles', drawTitles());
  return h(
    'div.page',
    h(
      'header.page-header',
      titles,
      h(
        'div.actions',
        h('a.btn', { href: '#/kiosk' }, icon('tablet', 17), h('span.hide-mobile', '签到台')),
        h('a.btn', { href: '#/attendance' }, icon('user-check', 17), '考勤签到'),
        h('button.btn.primary', { type: 'button', onClick: () => openLogActivity() }, icon('plus', 17), '记录照护'),
      ),
    ),
    body,
  );
}

function ratiosCard(ratios) {
  const rows = ratios.rows;
  return card({
    title: '各班师幼比',
    actions: h('span.subtle.small', `截至 ${formatTime(nowHHMM())}`),
    flush: true,
    body: rows.length
      ? h(
          'div.ratio-list',
          rows.map((r) =>
            h(
              'a.ratio-row',
              { href: `#/rooms/${r.room.id}` },
              h('span.ratio-name', roomDot(r.room), r.room.ageRange ? h('span.subtle.small', r.room.ageRange) : null),
              h('span.ratio-num', h('strong', String(r.students)), h('span.subtle', r.room.capacity ? ` / ${r.room.capacity}` : ''), h('span.ratio-cap', ' 名幼儿')),
              h('span.ratio-num', h('strong', String(r.staff)), h('span.ratio-cap', ' 名老师')),
              h(
                'span.ratio-state',
                r.room.ratio ? h('span.subtle.small.hide-mobile', `标准 1:${r.room.ratio}`) : null,
                r.ok ? pill(r.students ? `当前 1:${r.label}` : '暂无幼儿', r.students ? 'success' : 'plain') : pill(r.staff ? `需增配 ${r.needed - r.staff} 名老师` : '暂无在岗老师', 'danger'),
              ),
            ),
          ),
        )
      : emptyState({ icon: 'door-open', title: '暂无班级', text: '添加园所班级教室，实时掌握在园人数与师幼比。', compact: true, actions: [h('a.btn.primary', { href: '#/rooms' }, '添加班级')] }),
  });
}

function activityCardToday(acts, rooms, idx, enrolled) {
  const counts = countByType(acts);
  const byRoom = rooms.map((r) => {
    const kids = enrolled.filter((s) => (currentRoom(idx.students.get(s.id)) || s.roomId) === r.id && statusOf(idx.students.get(s.id)) !== 'absent' && statusOf(idx.students.get(s.id)) !== 'none');
    const ids = new Set(kids.map((k) => k.id));
    const mine = acts.filter((a) => ids.has(a.studentId));
    const logged = new Set(mine.map((a) => a.studentId));
    return { room: r, total: mine.length, missing: kids.filter((k) => !logged.has(k.id)) };
  });
  return card({
    title: '今日照护记录',
    actions: h('a.btn.sm.ghost', { href: '#/activities' }, '查看记录', icon('arrow-right', 15)),
    body: acts.length
      ? h(
          'div',
          h('div.type-counts', h('span.big-num', String(acts.length)), h('span.subtle', '条记录'), counts.map((c) => h('span.type-count', typeTile(c.type.id, 'sm'), `${c.type.short || c.type.label} ${c.count}`))),
          h(
            'ul.room-activity',
            byRoom.map((r) =>
              h(
                'li',
                h('a', { href: `#/activities?room=${r.room.id}` }, roomDot(r.room)),
                h('span.subtle', `${r.total} 条记录`),
                h('span.spacer'),
                r.missing.length ? h('span.hint-warn', icon('alert', 14), `${r.missing.length} 人尚无记录`) : r.total ? h('span.hint-ok', icon('circle-check', 14), '已全员记录') : null,
              ),
            ),
          ),
        )
      : emptyState({ icon: 'notebook-pen', title: '今日尚无照护记录', text: '可为单个幼儿或整个班级一键记录餐饮、午睡、如厕和精彩照片。', compact: true, actions: [h('button.btn.primary', { type: 'button', onClick: () => openLogActivity() }, '记录照护')] }),
  });
}

function photosCard(acts) {
  const seen = new Set();
  const photos = [];
  for (const a of sortActivities(acts)) {
    for (const m of a.media || []) {
      if (seen.has(m.path)) continue;
      seen.add(m.path);
      photos.push({ m, a });
    }
  }
  if (!photos.length) return null;
  const list = photos.slice(0, 8);
  return card({
    title: '今日精彩瞬间',
    count: photos.length,
    body: h(
      'div.photo-strip',
      list.map(({ m, a }, i) =>
        h('button.media-item', { type: 'button', 'aria-label': `查看照片：${a.note || '照片'}`, onClick: () => openLightbox(list.map((x) => x.m), i, { ref: `activities:${a.day}`, id: a.id }) }, lazyImage(m, { ref: `activities:${a.day}`, id: a.id })),
      ),
    ),
  });
}

function attentionCard({ acts, idx, enrolled, day }) {
  const store = app.store;
  const items = [];
  const now = nowHHMM();
  const close = app.settings().hours?.close || '18:00';
  const sleeping = openNaps(acts);
  if (sleeping.length) items.push({ icon: 'moon', tone: 'info', text: `${sleeping.length} 名幼儿午睡中`, sub: sleeping.slice(0, 3).map((a) => firstName(store.get('students', a.studentId))).join('、'), href: '#/activities' });
  if (timeToMinutes(now) > timeToMinutes(close)) {
    const late = enrolled.filter((s) => statusOf(idx.students.get(s.id)) === 'in');
    if (late.length) items.push({ icon: 'clock', tone: 'warning', text: `${late.length} 名幼儿超过闭园时间未签退`, href: '#/attendance' });
  }
  if (!isWeekend(day) && timeToMinutes(now) > 9 * 60 + 30) {
    const notHere = enrolled.filter((s) => statusOf(idx.students.get(s.id)) === 'none' && (s.schedule || [1, 2, 3, 4, 5]).includes(new Date().getDay()));
    if (notHere.length) items.push({ icon: 'user-x', tone: 'neutral', text: `${notHere.length} 名幼儿尚未到园`, sub: notHere.slice(0, 3).map((s) => firstName(s)).join('、') + (notHere.length > 3 ? '等' : ''), href: '#/attendance?filter=none' });
  }
  const allergic = enrolled.filter((s) => hasAllergy(s) && statusOf(idx.students.get(s.id)) === 'in');
  if (allergic.length) items.push({ icon: 'warning', tone: 'warning', text: `${allergic.length} 名在园幼儿有过敏史`, sub: allergic.slice(0, 3).map((s) => `${firstName(s)}（${s.allergies}）`).join('、'), href: '#/reports?r=allergies' });
  const unread = unreadCount(store.all('threads'), { role: 'staff' });
  if (unread) items.push({ icon: 'messages', tone: 'accent', text: `${unread} 条未读家园消息`, href: '#/messages' });
  const certs = expiringCertifications(store.all('staff'), 30, day);
  if (certs.length) items.push({ icon: 'shield', tone: certs.some((c) => c.left < 0) ? 'danger' : 'warning', text: `${certs.length} 项资质证书即将到期或已过期`, sub: certs.slice(0, 2).map((c) => `${firstName(c.member)}：${c.cert.name}`).join('、'), href: '#/staff' });
  if (isManager()) {
    const accounts = allAccounts(store.all('invoices'), store.all('payments'), day);
    let overdue = 0;
    let n = 0;
    for (const acc of accounts.values()) if (acc.overdue > 0) (overdue += acc.overdue), n++;
    if (n) items.push({ icon: 'wallet', tone: 'danger', text: `逾期欠费 ${money(overdue)}`, sub: `涉及 ${n} 个家庭`, href: '#/billing/balances' });
  }
  return card({
    title: '待关注事项',
    flush: true,
    body: items.length
      ? h(
          'ul.attention',
          items.map((it) => h('li', h('a', { href: it.href }, h(`span.att-icon.tone-${it.tone}`, icon(it.icon, 16)), h('span.grow', h('span.att-text', it.text), it.sub ? h('span.att-sub', it.sub) : null), icon('chevron-right', 16)))),
        )
      : h('p.card-pad.subtle', '一切井井有条，当前暂无待处理事项。'),
  });
}

function birthdaysCard() {
  const list = upcomingBirthdays(app.store.all('students'), 30, app.today());
  return card({
    title: '近期生日',
    flush: true,
    body: list.length
      ? h(
          'ul.mini-list',
          list.slice(0, 5).map((b) => h('li', h('a.person-link', { href: `#/children/${b.student.id}` }, childAvatar(b.student, { size: 'sm' }), h('span.person-text', h('span.person-name', personName(b.student)), h('span.person-sub', `即将满 ${b.turning} 岁`))), h('span.subtle.small', b.inDays === 0 ? h('strong', '今天') : relativeDay(b.date, app.today())))),
        )
      : h('p.card-pad.subtle', '未来 30 天内暂无幼儿过生日。'),
  });
}

function eventsCard() {
  const today = app.today();
  const end = addDays(today, 21);
  const events = app.store
    .all('events')
    .filter((e) => (e.endDate || e.date) >= today && e.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.start || '').localeCompare(String(b.start || '')))
    .slice(0, 5);
  return card({
    title: '近期日程',
    actions: h('a.btn.sm.ghost', { href: '#/calendar' }, '园所日历'),
    flush: true,
    body: events.length
      ? h(
          'ul.mini-list',
          events.map((e) =>
            h(
              'li',
              h('span.date-chip', { 'aria-hidden': 'true' }, h('span', formatDate(e.date, { month: 'short' })), h('strong', formatDate(e.date, { day: 'numeric' }))),
              h('span.grow', h('span.person-name', e.title), h('span.person-sub', [relativeDay(e.date, today), e.allDay === false && e.start ? formatTime(e.start) : ''].filter(Boolean).join(' · '))),
              e.kind === 'closure' ? pill('闭园放假', 'warning') : null,
            ),
          ),
        )
      : h('p.card-pad.subtle', '未来三周内暂无安排日程。'),
  });
}

// ---- Family ------------------------------------------------------------------

function renderFamily(ctx) {
  const store = app.store;
  let day = ctx.query.date || app.today();
  let childId = ctx.query.child || null;
  const load = () => store.open([attendanceName(day), activityName(day)]);
  load();

  const body = ctx.live(() => {
    const kids = myStudents().filter((s) => s.status === 'active' || s.status === 'waitlist');
    if (!kids.length) return emptyState({ icon: 'baby', title: '暂未关联幼儿', text: '园所尚未将您的账号与幼儿档案关联，请联系老师核对家长信息。' });
    const child = kids.find((k) => k.id === childId) || kids[0];
    childId = child.id;
    const rec = indexDay(store.all(attendanceName(day))).students.get(child.id);
    const acts = sortActivities(store.all(activityName(day)).filter((a) => a.studentId === child.id && !a.staffOnly));
    return [
      kids.length > 1
        ? h(
            'div.child-switch',
            { role: 'group', 'aria-label': '切换幼儿' },
            kids.map((k) => h('button', { type: 'button', 'aria-pressed': String(k.id === child.id), dataset: { key: `child-${k.id}` }, onClick: () => ((childId = k.id), body.redraw()) }, childAvatar(k, { size: 'sm' }), firstName(k))),
          )
        : null,
      statusHero(child, rec, day),
      h(
        'div.home-grid',
        h(
          'div.home-main',
          h(
            'div.feed-day-head',
            h('h2', day === app.today() ? '今日动态' : formatDate(day, { weekday: 'long', month: 'long', day: 'numeric' })),
            h(
              'div.row',
              h('button.icon-btn.bordered', { type: 'button', 'aria-label': '前一天', onClick: () => ((day = addDays(day, -1)), load(), body.redraw()) }, icon('chevron-left')),
              h('button.icon-btn.bordered', { type: 'button', 'aria-label': '后一天', disabled: day >= app.today() || null, onClick: () => ((day = addDays(day, 1)), load(), body.redraw()) }, icon('chevron-right')),
              h('a.btn.sm', { href: `#/children/${child.id}?tab=report&date=${day}` }, icon('file', 15), '每日报告'),
            ),
          ),
          store.isOpen(activityName(day))
            ? acts.length
              ? h('div.feed', acts.map((a) => activityCard(a, { showChild: false })))
              : emptyState({ icon: 'sun', title: day === app.today() ? '今日暂未分享动态' : '当日暂无动态', text: day === app.today() ? '老师记录的餐饮、午睡、照片和备注会实时显示在这里。' : '老师当日未分享动态。', compact: true })
            : h('div.skeleton-feed', h('div.skeleton'), h('div.skeleton'), h('div.skeleton')),
        ),
        h('div.home-aside', familyBalanceCard(kids), announcementsCard(child), eventsCard()),
      ),
    ];
  }, ['students', 'attendance', 'activities', 'invoices', 'payments', 'announcements', 'events']);

  return h('div.page', h('header.page-header', h('div.titles', h('h1', `${greeting()}`), h('div.subtitle', `${longDate(app.today())} · ${app.settings().school.name || ''}`))), body);
}

function statusHero(child, rec, day) {
  const state = statusOf(rec);
  const room = app.store.get('rooms', currentRoom(rec) || child.roomId);
  const isToday = day === app.today();
  let title;
  let sub;
  let tone;
  if (state === 'in') {
    title = `${firstName(child)} 正在园中`;
    sub = `${formatTime(firstIn(rec))} 入园${room ? ` · ${room.name}` : ''}`;
    tone = 'success';
  } else if (state === 'out') {
    title = `${firstName(child)} 已安全离园`;
    sub = `在园时段 ${formatTime(firstIn(rec))} 至 ${formatTime(lastOut(rec))}`;
    tone = 'neutral';
  } else if (state === 'absent') {
    title = `${firstName(child)} 今日已请假/缺勤`;
    sub = [rec.absent.reason, rec.absent.note].filter(Boolean).join('：') || '缺勤';
    tone = 'warning';
  } else {
    title = isToday ? `${firstName(child)} 尚未入园` : `${firstName(child)} 当日未出勤`;
    sub = room ? room.name : '';
    tone = 'plain';
  }
  const canReport = isToday && state === 'none' && app.settings().access?.parentsCanReportAbsence !== false;
  return h(
    `section.status-hero.tone-${tone}`,
    { 'aria-label': '今日考勤' },
    childAvatar(child, { size: 'lg' }),
    h('div.grow', h('h2', title), h('p', sub)),
    canReport ? h('button.btn', { type: 'button', onClick: () => import('./child.js').then((m) => m.reportAbsence(child, day)) }, icon('calendar-x', 16), '请假报备') : null,
    state === 'absent' && rec.absent?.byFamily && isToday ? h('button.btn.ghost', { type: 'button', onClick: () => import('./child.js').then((m) => m.reportAbsence(child, day, rec.absent)) }, '修改') : null,
  );
}

function familyBalanceCard(kids) {
  const accounts = allAccounts(app.store.all('invoices'), app.store.all('payments'), app.today());
  let balance = 0;
  let overdue = 0;
  for (const k of kids) {
    const a = accounts.get(k.id);
    if (a) {
      balance += a.balance;
      overdue += a.overdue;
    }
  }
  return card({
    title: '托育费用',
    actions: h('a.btn.sm.ghost', { href: '#/billing' }, '查看账单'),
    body: h(
      'div.balance-mini',
      h('span.subtle', balance < 0 ? '账户预存余额' : '当前待缴'),
      h('strong.big-num', money(Math.abs(balance))),
      overdue > 0 ? pill(`逾期 ${money(overdue)}`, 'danger') : balance > 0 ? pill('待缴纳', 'info') : pill('已结清', 'success'),
    ),
  });
}

function announcementsCard(child) {
  const list = app.store
    .all('announcements')
    .filter((a) => !a.roomIds?.length || a.roomIds.includes(child.roomId))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.at).localeCompare(String(a.at)))
    .slice(0, 3);
  if (!list.length) return null;
  return card({
    title: '园所通知',
    flush: true,
    body: h(
      'ul.announce-mini',
      list.map((a) => h('li', h('a', { href: `#/messages?tab=announcements&id=${a.id}` }, h('span.person-name', a.pinned ? [icon('pin', 13), ' '] : null, a.title), h('span.person-sub', a.body.slice(0, 110) + (a.body.length > 110 ? '...' : ''))))),
    ),
  });
}
