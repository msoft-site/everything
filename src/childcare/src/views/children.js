/** Children: the roster, with enrollment status, rooms, today's attendance, and CSV import and export. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, chips, searchBox, dataTable, emptyState, select, pill, moreButton } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { setQuery } from '../ui/router.js';
import { app } from '../app.js';
import { personName, matches, pluralize } from '../core/format.js';
import { statusMeta, guardiansOf, sortRooms, hasAllergy } from '../core/people.js';
import { attendanceName, indexDay, statusOf } from '../core/attendance.js';
import { ageLabel, formatDate, ageInMonths } from '../core/dates.js';
import { exportRosterCSV, importRosterCSV } from '../core/roster.js';
import { downloadText } from '../core/csv.js';
import { childLink, childAvatar, attendancePill, roomDot, rememberSort, saveSort } from './common.js';

const FILTERS = [
  { id: 'active', label: '在园', match: (s) => s.status === 'active' },
  { id: 'waitlist', label: '候补', match: (s) => s.status === 'waitlist' },
  { id: 'inquiry', label: '咨询', match: (s) => s.status === 'inquiry' },
  { id: 'former', label: '离园/毕业', match: (s) => s.status === 'inactive' || s.status === 'graduated' },
  { id: 'all', label: '全部', match: () => true },
];

export function render(ctx) {
  const store = app.store;
  let filter = FILTERS.some((f) => f.id === ctx.query.status) ? ctx.query.status : 'active';
  let room = ctx.query.room || 'all';
  let q = ctx.query.q || '';
  let sort = rememberSort('children', { id: 'name', dir: 'asc' });
  const day = app.today();
  store.open([attendanceName(day)]);

  const header = pageHeader({
    title: '幼儿档案',
    actions: [
      moreButton((btn) =>
        openMenu(btn, [
          { label: '导出花名册 (CSV)', icon: 'download', run: exportRoster },
          { label: '导入花名册 (CSV)', icon: 'upload', run: importRoster },
          { label: '打印紧急联系卡', icon: 'printer', href: '#/reports?r=emergency' },
        ]),
      ),
      h('a.btn.primary', { href: '#/children/new' }, icon('plus', 16), '添加幼儿'),
    ],
  });

  const body = ctx.live(() => {
    const all = store.all('students');
    const rooms = sortRooms(store.all('rooms'));
    const idx = indexDay(store.all(attendanceName(day))).students;
    const guardians = store.all('guardians');
    const counts = Object.fromEntries(FILTERS.map((f) => [f.id, all.filter(f.match).length]));
    const f = FILTERS.find((x) => x.id === filter);
    const rows = all.filter((s) => f.match(s) && (room === 'all' || s.roomId === room) && matches(`${personName(s, { preferred: false })} ${s.preferredName || ''}`, q));
    const pipeline = filter === 'waitlist' || filter === 'inquiry';

    if (!all.length)
      return emptyState({
        icon: 'baby',
        title: '添加第一位幼儿',
        text: '您可以逐个录入幼儿信息，或从电子表格批量导入花名册。',
        actions: [h('a.btn.primary', { href: '#/children/new' }, '添加幼儿'), h('button.btn', { type: 'button', onClick: importRoster }, icon('upload', 16), '导入 CSV')],
      });

    const columns = [
      { id: 'name', label: '幼儿', render: (s) => childLink(s, { sub: false }), sort: (s) => personName(s).toLowerCase() },
      { id: 'room', label: '班级', render: (s) => roomDot(store.get('rooms', s.roomId)) || h('span.subtle', '未分班'), sort: (s) => store.get('rooms', s.roomId)?.name || '' },
      { id: 'age', label: '年龄', render: (s) => ageLabel(s.birthday, day) || h('span.subtle', '-'), sort: (s) => ageInMonths(s.birthday, day) ?? -1 },
      pipeline
        ? { id: 'start', label: '期望入园', render: (s) => (s.inquiry?.desiredStart ? formatDate(s.inquiry.desiredStart) : h('span.subtle', '-')), sort: (s) => s.inquiry?.desiredStart || '' }
        : { id: 'today', label: '今日考勤', render: (s) => (s.status === 'active' ? attendancePill(statusOf(idx.get(s.id))) : pill(statusMeta(s.status).label, statusMeta(s.status).tone)), sort: (s) => ['in', 'out', 'absent', 'none'].indexOf(statusOf(idx.get(s.id))) },
      pipeline
        ? { id: 'contact', label: '首次咨询', render: (s) => (s.inquiry?.firstContact ? formatDate(s.inquiry.firstContact) : h('span.subtle', '-')), sort: (s) => s.inquiry?.firstContact || '' }
        : { id: 'allergies', label: '过敏史', render: (s) => (hasAllergy(s) ? h('span.allergy-text', icon('warning', 14), s.allergies) : h('span.subtle', '无')), sort: (s) => s.allergies || '' },
      { id: 'family', label: '家长', render: (s) => familyCell(guardiansOf(guardians, s.id)), sort: (s) => personName(guardiansOf(guardians, s.id)[0]) },
    ];

    return [
      h(
        'div.toolbar',
        chips({ label: '状态筛选', items: FILTERS.map((x) => ({ id: x.id, label: x.label, count: counts[x.id] })), selected: filter, onSelect: (id) => ((filter = id), setQuery({ status: id === 'active' ? null : id }), body.redraw()) }),
        h('span.grow'),
        (() => {
          const s = select({ options: [{ value: 'all', label: '全部班级' }, ...rooms.map((r) => ({ value: r.id, label: r.name }))], value: room, 'aria-label': '班级' });
          s.addEventListener('change', () => ((room = s.value), setQuery({ room: room === 'all' ? null : room }), body.redraw()));
          return s;
        })(),
        searchBox({ value: q, placeholder: '搜索幼儿姓名', onInput: (v) => ((q = v), setQuery({ q: v || null }), body.redraw()) }),
      ),
      dataTable({
        columns,
        rows,
        sort,
        onSort: (s) => ((sort = s), saveSort('children', s), body.redraw()),
        rowHref: (s) => `#/children/${s.id}`,
        caption: '幼儿花名册',
        mobile: (s) =>
          h(
            'a.list-item',
            { href: `#/children/${s.id}` },
            childAvatar(s),
            h('span.grow', h('span.title', personName(s)), h('span.meta', [store.get('rooms', s.roomId)?.name, ageLabel(s.birthday, day)].filter(Boolean).join(' · '))),
            s.status === 'active' ? attendancePill(statusOf(idx.get(s.id))) : pill(statusMeta(s.status).label, statusMeta(s.status).tone),
          ),
        empty: emptyState({ icon: 'search', title: '未找到匹配的幼儿', text: '请尝试更换筛选条件或搜索关键词。', compact: true }),
      }),
      h('p.subtle.small.list-foot', `共 ${rows.length} 名幼儿`),
    ];
  }, ['students', 'rooms', 'guardians', 'attendance']);

  function familyCell(fam) {
    if (!fam.length) return h('span.subtle', '未添加家长');
    const g = fam[0];
    return h('span.person-text', h('span', personName(g)), h('span.person-sub', [g.relation, fam.length > 1 ? `另有 ${fam.length - 1} 位` : ''].filter(Boolean).join(' · ')));
  }

  function exportRoster() {
    const students = store.all('students').filter((s) => FILTERS.find((x) => x.id === filter).match(s));
    downloadText(`roster-${day}.csv`, exportRosterCSV({ students, guardians: store.all('guardians'), rooms: store.all('rooms') }));
    toast(`已导出 ${students.length} 名幼儿`);
  }

  function importRoster() {
    const input = h('input', { type: 'file', accept: '.csv,text/csv' });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      const res = importRosterCSV(await file.text(), { rooms: store.all('rooms') });
      if (!res.students.length) {
        toast('未识别到幼儿数据，文件至少需要包含姓名列。', { type: 'error' });
        return;
      }
      const ok = await confirmDialog({
        title: `导入 ${res.students.length} 名幼儿？`,
        message: `将新增 ${res.students.length} 名幼儿和 ${res.guardians.length} 位家长${res.rooms.length ? `，并新建 ${res.rooms.length} 个班级` : ''}。${res.skipped ? `有 ${res.skipped} 行缺少姓名将被跳过。` : ''}`,
        confirmLabel: '确认导入',
      });
      if (!ok) return;
      if (res.rooms.length) store.bulkPut('rooms', res.rooms);
      store.bulkPut('students', res.students);
      if (res.guardians.length) store.bulkPut('guardians', res.guardians);
      toast(`已导入 ${res.students.length} 名幼儿`);
    });
    input.click();
  }

  return h('div.page', header, body);
}

