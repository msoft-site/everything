/**
 * Check-in board: every child's status for a day with one-tap check in and
 * out, absences, room moves, and corrections; plus staff clock in and out.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, chips, searchBox, tabs, emptyState, field, textInput, select, textarea, pill } from '../ui/components.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { setQuery } from '../ui/router.js';
import { app, myName, isManager } from '../app.js';
import { personName, pluralize, matches, formatHours } from '../core/format.js';
import { attendanceName, indexDay, statusOf, currentRoom, firstIn, lastOut, minutesPresent, checkIn, checkOut, moveRoom, markAbsent, clearAbsent, removeEvent, updateEvent, staffClockIn, staffClockOut, staffMoveRoom, nowHHMM, studentRecordId, staffRecordId } from '../core/attendance.js';
import { sortByName, sortRooms, pickupPeople, hasAllergy } from '../core/people.js';
import { formatTime } from '../core/dates.js';
import { childAvatar, staffAvatar, dayNav, attendancePill, roomDot } from './common.js';

const STATUS_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'in', label: '在园' },
  { id: 'none', label: '未到园' },
  { id: 'absent', label: '缺勤' },
  { id: 'out', label: '已离园' },
];

export function render(ctx) {
  const store = app.store;
  let day = ctx.query.date || app.today();
  let tab = ctx.query.tab === 'staff' ? 'staff' : 'children';
  let room = ctx.query.room || 'all';
  let filter = ctx.query.filter || 'all';
  let q = '';
  const selected = new Set();

  const open = () => store.open([attendanceName(day)]);
  open();

  // A board left open overnight follows the date, so the morning's check-ins
  // are not recorded on yesterday. Timers stop while a laptop sleeps, so a
  // click on a board that missed midnight first moves it to the new day.
  let following = day === app.today();
  let lastToday = app.today();
  const rollover = () => {
    if (lastToday === app.today()) return false;
    lastToday = app.today();
    if (following) {
      day = lastToday;
      selected.clear();
      open();
      body.redraw();
    }
    drawHeader();
    return following;
  };
  const tick = setInterval(rollover, 60000);
  ctx.onDispose(() => clearInterval(tick));

  const header = h('div');
  const drawHeader = () =>
    header.replaceChildren(
      pageHeader({
        title: '考勤签到',
        subtitle: dayNav({
          value: day,
          max: app.today(),
          onChange: (d) => {
            day = d;
            following = d === app.today();
            selected.clear();
            setQuery({ date: d === app.today() ? null : d });
            open();
            drawHeader();
            body.redraw();
          },
        }),
        actions: [
          h('a.btn', { href: '#/kiosk' }, icon('tablet', 17), '签到台模式'),
          h('a.btn', { href: `#/reports?r=signin&date=${day}` }, icon('printer', 17), h('span.hide-mobile', '签到表')),
        ],
      }),
      tabs({
        label: '人员分类',
        items: [
          { id: 'children', label: '幼儿' },
          { id: 'staff', label: '教职工' },
        ],
        selected: tab,
        onSelect: (t) => {
          tab = t;
          setQuery({ tab: t === 'staff' ? 'staff' : null });
          drawHeader();
          body.redraw();
        },
      }),
    );
  drawHeader();

  const body = ctx.live(() => (tab === 'staff' ? staffBoard(day) : childBoard()), ['attendance', 'students', 'rooms', 'staff', 'guardians']);

  function childBoard() {
    const rooms = sortRooms(store.all('rooms'));
    const idx = indexDay(store.all(attendanceName(day))).students;
    const students = sortByName(store.all('students').filter((s) => s.status === 'active'));
    const roomOf = (s) => currentRoom(idx.get(s.id)) || idx.get(s.id)?.roomId || s.roomId;
    const inRoom = room === 'all' ? students : students.filter((s) => roomOf(s) === room);
    const counts = Object.fromEntries(STATUS_FILTERS.map((f) => [f.id, f.id === 'all' ? inRoom.length : inRoom.filter((s) => statusOf(idx.get(s.id)) === f.id).length]));
    const list = inRoom.filter((s) => (filter === 'all' || statusOf(idx.get(s.id)) === filter) && matches(personName(s), q));
    for (const id of [...selected]) if (!list.some((s) => s.id === id)) selected.delete(id);
    const loaded = store.isOpen(attendanceName(day));

    const bulk = selected.size
      ? h(
          'div.bulk-bar',
          { role: 'region', 'aria-label': '已选幼儿批量操作' },
          h('strong', `已选 ${selected.size} 人`),
          h('button.btn.sm', { type: 'button', onClick: () => bulkCheckIn([...selected]) }, icon('log-in', 15), '批量签到'),
          h('button.btn.sm', { type: 'button', onClick: () => bulkCheckOut([...selected]) }, icon('log-out', 15), '批量签退'),
          h('button.btn.sm', { type: 'button', onClick: () => import('./log.js').then((m) => m.openLogActivity({ studentIds: [...selected], day })) }, icon('notebook-pen', 15), '记录照护'),
          h('span.spacer'),
          h('button.btn.sm.ghost', { type: 'button', onClick: () => (selected.clear(), body.redraw()) }, '清空选择'),
        )
      : null;

    return [
      h(
        'div.toolbar',
        chips({
          label: '班级',
          items: [{ id: 'all', label: '全部班级' }, ...rooms.map((r) => ({ id: r.id, label: r.name }))],
          selected: room,
          onSelect: (id) => ((room = id), setQuery({ room: id === 'all' ? null : id }), body.redraw()),
        }),
      ),
      h(
        'div.toolbar',
        chips({ label: '考勤状态', items: STATUS_FILTERS.map((f) => ({ ...f, count: counts[f.id] })), selected: filter, onSelect: (id) => ((filter = id), setQuery({ filter: id === 'all' ? null : id }), body.redraw()) }),
        h('span.grow'),
        searchBox({ value: q, placeholder: '查找幼儿', onInput: (v) => ((q = v), body.redraw()) }),
      ),
      bulk,
      !loaded
        ? h('div.skeleton-list', [1, 2, 3, 4].map(() => h('div.skeleton')))
        : list.length
          ? h(
              'ul.checkin-list',
              { 'aria-label': '幼儿考勤列表' },
              list.map((s) => childRow(s, idx.get(s.id), roomOf(s))),
            )
          : emptyState({ icon: 'users', title: inRoom.length ? '未找到匹配的幼儿' : '暂无在册幼儿', text: inRoom.length ? '请尝试更换筛选条件。' : '添加幼儿后即可开始办理考勤签到。', compact: true, actions: inRoom.length ? null : [h('a.btn.primary', { href: '#/children/new' }, '添加幼儿')] }),
    ];
  }

  function childRow(s, rec, roomId) {
    const state = statusOf(rec);
    const r = store.get('rooms', roomId);
    const cb = h('input', { type: 'checkbox', checked: selected.has(s.id), 'aria-label': `选择 ${personName(s)}`, onChange: () => (cb.checked ? selected.add(s.id) : selected.delete(s.id), body.redraw()) });
    const times = [];
    if (firstIn(rec)) times.push(`${formatTime(firstIn(rec))} 入园`);
    if (state === 'out' && lastOut(rec)) times.push(`${formatTime(lastOut(rec))} 离园`);
    if (state === 'absent' && rec.absent?.reason) times.push(rec.absent.reason);
    const actions = [];
    if (state === 'none' || state === 'absent') {
      actions.push(h('button.btn.checkin', { type: 'button', dataset: { key: `act-${s.id}` }, onClick: () => doCheckIn(s, roomId) }, icon('log-in', 16), '签到'));
      if (state === 'none') actions.push(h('button.btn.ghost.hide-mobile', { type: 'button', onClick: () => absentDialog(s, rec) }, '缺勤'));
    } else if (state === 'in') {
      actions.push(h('button.btn.checkout', { type: 'button', dataset: { key: `act-${s.id}` }, onClick: () => checkOutDialog(s, rec) }, icon('log-out', 16), '签退'));
    } else if (state === 'out') {
      actions.push(h('button.btn.ghost', { type: 'button', dataset: { key: `act-${s.id}` }, onClick: () => doCheckIn(s, roomId) }, '再次签到'));
    }
    actions.push(
      h(
        'button.icon-btn',
        {
          type: 'button',
          'aria-label': `${personName(s)} 的更多操作`,
          onClick: (e) =>
            openMenu(e.currentTarget, [
              state === 'none' || state === 'absent' ? { label: '填写详情并签到', icon: 'log-in', run: () => checkInDialog(s, roomId) } : null,
              state === 'in' ? { label: '临时转至其他班级', icon: 'door-open', run: () => moveDialog(s, rec) } : null,
              state === 'none' ? { label: '标记缺勤', icon: 'calendar-x', run: () => absentDialog(s, rec) } : null,
              state === 'absent' ? { label: '取消缺勤标记', icon: 'undo', run: () => (clearAbsent(store, day, s.id), toast('已取消缺勤标记')) } : null,
              rec?.events?.length ? { label: '修改签到时间', icon: 'clock', run: () => editTimes(rec, personName(s)) } : null,
              { label: '记录照护', icon: 'notebook-pen', run: () => import('./log.js').then((m) => m.openLogActivity({ studentIds: [s.id], day })) },
              { label: '查看幼儿档案', icon: 'user', href: `#/children/${s.id}` },
            ]),
        },
        icon('more-vertical'),
      ),
    );
    return h(
      `li.checkin-row.state-${state}`,
      h('label.check-col', cb),
      h('a.person-link', { href: `#/children/${s.id}` }, childAvatar(s), h('span.person-text', h('span.person-name', personName(s), hasAllergy(s) ? h('span.allergy-flag', { title: `过敏史：${s.allergies}` }, icon('warning', 13), h('span.sr-only', `过敏史：${s.allergies}`)) : null), h('span.person-sub', r ? r.name : '未分班'))),
      h('div.checkin-state', attendancePill(state, state === 'in' ? r?.name : ''), times.length ? h('span.subtle.small', times.join(' · ')) : null),
      h('div.checkin-actions', actions),
    );
  }

  function doCheckIn(s, roomId) {
    const before = store.get(attendanceName(day), studentRecordId(s.id));
    const rec = checkIn(store, day, s.id, { roomId: roomId || s.roomId, at: day === app.today() ? nowHHMM() : '08:00', by: myName() });
    toast(`${personName(s)} 已签到`, { action: { label: '撤销', run: undoer(day, rec, before) } });
  }

  /**
   * Undo for a toast: removes the event the action added, from the day it
   * was added to, even after moving to another day or adding more events.
   * When nothing came after it, the record goes back to how it was before
   * (a check in clears an absence and sets the room).
   */
  function undoer(d, rec, before = null) {
    const added = rec.events[rec.events.length - 1];
    const prior = before && structuredClone(before);
    const same = (e) => e.type === added.type && e.at === added.at && e.roomId === added.roomId && e.person === added.person && e.by === added.by;
    return () => {
      const name = attendanceName(d);
      const cur = store.get(name, rec.id);
      const events = cur?.events || [];
      let i = events.length - 1;
      while (i >= 0 && !same(events[i])) i--;
      if (i < 0) return;
      if (!prior || i !== events.length - 1) return removeEvent(store, d, rec.id, i);
      const next = { ...structuredClone(cur), events: events.slice(0, i), absent: cur.absent || prior.absent || null, roomId: prior.roomId };
      if (!next.events.length && !next.absent) return store.remove(name, rec.id);
      store.put(name, next);
    };
  }

  function bulkCheckIn(ids) {
    const idx = indexDay(store.all(attendanceName(day))).students;
    let n = 0;
    for (const id of ids) {
      const s = store.get('students', id);
      const st = statusOf(idx.get(id));
      if (!s || st === 'in') continue;
      checkIn(store, day, id, { roomId: idx.get(id)?.roomId || s.roomId, at: day === app.today() ? nowHHMM() : '08:00', by: myName() });
      n++;
    }
    selected.clear();
    body.redraw();
    toast(n ? `已为 ${n} 名幼儿签到` : '所选幼儿均已在园');
  }

  function bulkCheckOut(ids) {
    const idx = indexDay(store.all(attendanceName(day))).students;
    let n = 0;
    for (const id of ids) {
      if (statusOf(idx.get(id)) !== 'in') continue;
      checkOut(store, day, id, { at: day === app.today() ? nowHHMM() : '17:00', by: myName() });
      n++;
    }
    selected.clear();
    body.redraw();
    toast(n ? `已为 ${n} 名幼儿签退` : '所选幼儿当前均未在园');
  }

  function checkInDialog(s, roomId) {
    const rooms = sortRooms(store.all('rooms'));
    const roomSel = select({ options: rooms.map((r) => ({ value: r.id, label: r.name })), value: roomId || s.roomId });
    const time = textInput({ type: 'time', value: day === app.today() ? nowHHMM() : '08:00' });
    const people = pickupPeople(store.all('guardians'), s.id);
    const by = select({ options: [{ value: '', label: '未记录' }, ...people.map((g) => ({ value: personName(g), label: `${personName(g)}${g.relation ? `（${g.relation}）` : ''}` }))], value: '' });
    const note = textarea({ rows: 2, placeholder: '今日交接嘱托或老师需注意事项' });
    openDialog({
      title: `为 ${personName(s)} 签到`,
      size: 'narrow',
      body: h('div.stack', h('div.form-grid', field('班级', roomSel), field('入园时间', time)), field('送园人', by), field('备注', note)),
      footer: ({ close }) => [
        h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
        h(
          'button.btn.primary',
          {
            type: 'button',
            onClick: () => {
              checkIn(store, day, s.id, { roomId: roomSel.value, at: time.value || nowHHMM(), by: myName(), person: by.value, note: note.value.trim() });
              toast(`${personName(s)} 已签到`);
              close();
            },
          },
          '确认签到',
        ),
      ],
    });
  }

  /** Check out, confirming who is picking up from the approved list. */
  function checkOutDialog(s, rec) {
    const people = pickupPeople(store.all('guardians'), s.id);
    let person = '';
    const time = textInput({ type: 'time', value: day === app.today() ? nowHHMM() : '17:00' });
    const other = textInput({ placeholder: '输入接领人姓名' });
    const choose = (name) => ((person = name), (other.value = ''), draw());
    // The options are updated in place, so the chosen one keeps focus; arrow
    // keys move between them as in any radio group.
    const options = people.map((g) =>
      h(
        'button.pickup-option',
        { type: 'button', role: 'radio', dataset: { person: personName(g) }, onClick: () => choose(personName(g)) },
        h('span.avatar.sm', { style: { '--av': '#55606e' }, 'aria-hidden': 'true' }, (g.firstName || '?')[0]),
        h('span.grow', h('span.person-name', personName(g)), h('span.person-sub', g.relation || '授权接送人')),
        icon('circle', 18),
      ),
    );
    const list = h('div.pickup-list', { role: 'radiogroup', 'aria-label': '接领人' }, options);
    const draw = () => {
      const current = options.find((b) => b.dataset.person === person) || options[0];
      for (const b of options) {
        const on = b.dataset.person === person;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = b === current ? 0 : -1;
        b.lastChild.replaceWith(icon(on ? 'circle-check' : 'circle', 18));
      }
    };
    list.addEventListener('keydown', (e) => {
      const i = options.indexOf(document.activeElement);
      const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
      if (i < 0 || !step) return;
      e.preventDefault();
      const next = options[(i + step + options.length) % options.length];
      next.focus();
      choose(next.dataset.person);
    });
    draw();
    other.addEventListener('input', () => {
      if (other.value.trim()) {
        person = '';
        draw();
      }
    });
    openDialog({
      title: `为 ${personName(s)} 签退`,
      size: 'narrow',
      initialFocus: people.length ? '.pickup-option' : null,
      body: h(
        'div.stack',
        people.length ? h('div.field', h('span.field-label', '接领人'), list) : h('p.notice.warning', icon('warning', 16), h('span', '该幼儿暂无登记的授权接送人。')),
        field(people.length ? '其他接领人' : '接领人', other, { hint: people.length ? '请核验身份：此人不在授权接送名单中。' : '可在幼儿档案的“家长”标签页添加授权接送人。' }),
        field('离园时间', time),
      ),
      footer: ({ close }) => [
        h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
        h(
          'button.btn.primary',
          {
            type: 'button',
            onClick: () => {
              const who = person || other.value.trim();
              const rec = checkOut(store, day, s.id, { at: time.value || nowHHMM(), by: myName(), person: who, note: !person && who ? '非授权名单接领人' : '' });
              toast(`${personName(s)} 已签退`, { action: { label: '撤销', run: undoer(day, rec) } });
              close();
            },
          },
          '确认签退',
        ),
      ],
    });
  }

  function moveDialog(s) {
    const rooms = sortRooms(store.all('rooms'));
    openMenu(
      document.activeElement,
      rooms.map((r) => ({ label: `转至 ${r.name}`, icon: 'door-open', run: () => (moveRoom(store, day, s.id, r.id, { at: nowHHMM(), by: myName() }), toast(`${personName(s)} 已转至 ${r.name}`)) })),
      { label: '选择目标班级' },
    );
  }

  function absentDialog(s) {
    const reason = select({ options: app.settings().absenceReasons, value: app.settings().absenceReasons[0] });
    const note = textInput({ placeholder: '选填' });
    openDialog({
      title: `将 ${personName(s)} 标记为缺勤`,
      size: 'narrow',
      body: h('div.stack', field('缺勤原因', reason), field('备注', note)),
      footer: ({ close }) => [
        h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
        h('button.btn.primary', { type: 'button', onClick: () => (markAbsent(store, day, s.id, { reason: reason.value, note: note.value.trim(), by: myName() }), toast(`${personName(s)} 已标记缺勤`), close()) }, '确认缺勤'),
      ],
    });
  }

  function editTimes(rec, name) {
    const draw = (wrap) =>
      wrap.replaceChildren(
        ...rec.events.map((e, i) => {
          const label = e.type === 'in' ? '签到' : e.type === 'out' ? '签退' : '转班';
          const t = textInput({ type: 'time', value: e.at, 'aria-label': `${label}时间` });
          // Not redrawn: a time field fires change for each part typed, and a
          // redraw would take focus away before the minutes are in.
          t.addEventListener('change', () => {
            if (t.value) rec = updateEvent(store, day, rec.id, i, { at: t.value }) || rec;
          });
          return h(
            'div.event-row',
            h('span.event-type', label),
            t,
            h('span.subtle.small.grow', [e.roomId && store.get('rooms', e.roomId)?.name, e.person].filter(Boolean).join(' · ')),
            h(
              'button.icon-btn',
              {
                type: 'button',
                'aria-label': `删除${label}记录`,
                onClick: () => {
                  rec = removeEvent(store, day, rec.id, i);
                  if (!rec) return api.close();
                  draw(wrap);
                },
              },
              icon('trash', 16),
            ),
          );
        }),
      );
    const wrap = h('div.event-list');
    const api = openDialog({ title: `${name} 的考勤时间`, size: 'narrow', body: wrap, footer: ({ close }) => h('button.btn.primary', { type: 'button', onClick: () => close() }, '完成') });
    draw(wrap);
  }

  // ---- Staff ----
  // Clock in and Clock out swap in place and keep focus, so a second press
  // of a double click or double Enter would undo the first: ignore a toggle
  // of the same person right after the last one (as on the child page).
  const toggledAt = new Map();
  const toggle = (id, fn) => () => {
    if (Date.now() - (toggledAt.get(id) || 0) < 700) return;
    toggledAt.set(id, Date.now());
    fn();
  };
  const clock = (m, d, rec, done) => toast(`${personName(m)} ${done}`, { action: { label: '撤销', run: undoer(d, rec) } });

  function staffBoard(day) {
    const idx = indexDay(store.all(attendanceName(day))).staff;
    const members = sortByName(store.all('staff').filter((m) => m.active !== false));
    const rooms = sortRooms(store.all('rooms'));
    const now = day === app.today() ? nowHHMM() : null;
    if (!members.length) return emptyState({ icon: 'id-card', title: '暂无教职工', text: '添加教职工后即可记录出勤并核算师幼比。', actions: isManager() ? [h('a.btn.primary', { href: '#/staff' }, '添加教职工')] : null });
    return h(
      'ul.checkin-list',
      { 'aria-label': '教职工考勤列表' },
      members.map((m) => {
        const rec = idx.get(m.id);
        const state = statusOf(rec);
        const roomId = currentRoom(rec);
        const mins = minutesPresent(rec, now);
        return h(
          `li.checkin-row.state-${state}`,
          h('a.person-link', { href: `#/staff/${m.id}` }, staffAvatar(m), h('span.person-text', h('span.person-name', personName(m)), h('span.person-sub', m.title || ''))),
          h('div.checkin-state', state === 'in' ? pill(roomId ? `在${store.get('rooms', roomId)?.name || '岗'}` : '已打卡上班', 'success') : state === 'out' ? pill('已签退', 'neutral') : pill('未到岗', 'plain'), mins ? h('span.subtle.small', `今日 ${formatHours(mins)}`) : null),
          h(
            'div.checkin-actions',
            state === 'in'
              ? [
                  h(
                    'button.btn.ghost',
                    {
                      type: 'button',
                      onClick: (e) => openMenu(e.currentTarget, rooms.map((r) => ({ label: r.name, icon: 'door-open', checked: r.id === roomId, run: () => staffMoveRoom(store, day, m.id, r.id, { at: nowHHMM(), by: myName() }) })), { label: '切换所在班级' }),
                    },
                    icon('door-open', 16),
                    h('span.hide-mobile', '调班'),
                  ),
                  h('button.btn.checkout', { type: 'button', dataset: { key: `clock-${m.id}` }, onClick: toggle(m.id, () => clock(m, day, staffClockOut(store, day, m.id, { at: now || '17:00', by: myName() }), '已下班签退')) }, icon('log-out', 16), '下班'),
                ]
              : h(
                  'button.btn.checkin',
                  {
                    type: 'button',
                    dataset: { key: `clock-${m.id}` },
                    onClick: (e) =>
                      openMenu(e.currentTarget, rooms.map((r) => ({ label: `在 ${r.name} 上班打卡`, icon: 'door-open', run: toggle(m.id, () => clock(m, day, staffClockIn(store, day, m.id, { roomId: r.id, at: now || '08:00', by: myName() }), '已上班打卡')) })), { label: '选择上班班级' }),
                  },
                  icon('log-in', 16),
                  '上班打卡',
                ),
            rec?.events?.length ? h('button.icon-btn', { type: 'button', 'aria-label': `修改 ${personName(m)} 的打卡时间`, onClick: () => editTimes(store.get(attendanceName(day), staffRecordId(m.id)), personName(m)) }, icon('clock')) : null,
          ),
        );
      }),
    );
  }

  const page = h('div.page', header, body);
  page.addEventListener(
    'click',
    (e) => {
      if (!rollover()) return;
      e.preventDefault();
      e.stopPropagation();
      toast('已进入新的一天，考勤面板已自动切换至今日。', { type: 'info' });
    },
    true,
  );
  return page;
}

