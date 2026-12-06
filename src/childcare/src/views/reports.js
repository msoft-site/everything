/**
 * Reports: attendance, staff hours, activities, health, families, enrollment,
 * and billing. Every report is a table that prints cleanly and exports to CSV.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, emptyState, searchBox, textInput, spinner } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { app, isManager } from '../app.js';
import { personName, formatHours, formatDecimalHours, matches } from '../core/format.js';
import { sortByName, sortRooms, guardiansOf, immunizationSummary, upcomingBirthdays, statusMeta } from '../core/people.js';
import { attendanceName, firstIn, lastOut, minutesPresent, indexDay } from '../core/attendance.js';
import { activityName, describe, TYPE, ACTIVITY_TYPES } from '../core/activities.js';
import { allAccounts } from '../core/billing.js';
import { PAYMENT_METHODS } from '../core/settings.js';
import { addDays, daysInRange, formatDate, formatTime, ageLabel, startOfMonth, ageInMonths } from '../core/dates.js';
import { toCSV, downloadText } from '../core/csv.js';
import { money } from './common.js';

const S = () => app.store;
const room = (id) => S().get('rooms', id)?.name || '';
const kid = (id) => S().get('students', id);
const guardianLine = (g) => [personName(g), g.relation ? `（${g.relation}）` : '', g.phone].filter(Boolean).join(' ');

const REPORTS = [
  // Attendance
  {
    id: 'signin',
    group: '考勤管理',
    title: '每日签到表',
    desc: '单日幼儿入园、离园时间及接送人明细，便于留档备查。',
    range: 'day',
    async run({ from }) {
      const recs = (await S().read([attendanceName(from)]))[attendanceName(from)];
      const idx = indexDay(recs).students;
      const kids = sortByName(S().all('students').filter((s) => s.status === 'active'));
      return {
        headers: ['幼儿', '班级', '入园时间', '送园人', '离园时间', '接领人', '签字确认'],
        rows: kids.map((s) => {
          const r = idx.get(s.id);
          const inEv = r?.events?.find((e) => e.type === 'in');
          const outEv = [...(r?.events || [])].reverse().find((e) => e.type === 'out');
          return [personName(s), room(s.roomId), r?.absent && !r.events?.length ? `缺勤${r.absent.reason ? `：${r.absent.reason}` : ''}` : inEv ? formatTime(inEv.at) : '', inEv?.person || '', outEv ? formatTime(outEv.at) : '', outEv?.person || '', ''];
        }),
      };
    },
  },
  {
    id: 'attendance',
    group: '考勤管理',
    title: '考勤汇总表',
    desc: '统计指定日期范围内每位幼儿的出勤天数、缺勤天数及在园时长。',
    range: 'range',
    async run({ from, to }) {
      const names = daysInRange(from, to).map(attendanceName);
      const data = await S().read(names);
      const by = new Map();
      for (const n of names)
        for (const r of data[n] || []) {
          if (r.kind === 'staff' || !r.studentId) continue;
          const row = by.get(r.studentId) || { days: 0, absent: 0, mins: 0 };
          if (r.events?.length) row.days++;
          else if (r.absent) row.absent++;
          row.mins += minutesPresent(r);
          by.set(r.studentId, row);
        }
      const kids = sortByName(S().all('students').filter((s) => s.status === 'active' || by.has(s.id)));
      return {
        headers: ['幼儿', '班级', '出勤天数', '缺勤天数', '累计小时数', '日均在园时长'],
        rows: kids.map((s) => {
          const r = by.get(s.id) || { days: 0, absent: 0, mins: 0 };
          return [personName(s), room(s.roomId), r.days, r.absent, formatDecimalHours(r.mins), r.days ? formatHours(r.mins / r.days) : ''];
        }),
      };
    },
  },
  {
    id: 'absences',
    group: '考勤管理',
    title: '缺勤记录表',
    desc: '汇总每一条缺勤记录的原因、备注及报备人。',
    range: 'range',
    async run({ from, to }) {
      const names = daysInRange(from, to).map(attendanceName);
      const data = await S().read(names);
      const rows = [];
      for (const n of names)
        for (const r of data[n] || []) if (r.absent && !r.events?.length && r.studentId) rows.push([formatDate(n.slice(11)), personName(kid(r.studentId)), room(r.roomId || kid(r.studentId)?.roomId), r.absent.reason || '', r.absent.note || '', r.absent.byFamily ? `${r.absent.by || '家长'}（家长）` : r.absent.by || '']);
      return { headers: ['日期', '幼儿', '班级', '原因', '备注', '报备人'], rows };
    },
  },
  {
    id: 'timecards',
    group: '教职工',
    title: '教职工工时汇总',
    desc: '统计每位教职工的出勤天数与工时，便于薪资核算。',
    manager: true,
    range: 'range',
    async run({ from, to }) {
      const names = daysInRange(from, to).map(attendanceName);
      const data = await S().read(names);
      const by = new Map();
      for (const n of names)
        for (const r of data[n] || []) {
          if (r.kind !== 'staff') continue;
          const row = by.get(r.staffId) || { days: 0, mins: 0 };
          if (r.events?.length) row.days++;
          row.mins += minutesPresent(r);
          by.set(r.staffId, row);
        }
      return {
        headers: ['教职工', '岗位/职务', '出勤天数', '累计工时', '小时数（小数）'],
        rows: sortByName(S().all('staff').filter((m) => m.active !== false || by.has(m.id))).map((m) => {
          const r = by.get(m.id) || { days: 0, mins: 0 };
          return [personName(m), m.title || '', r.days, formatHours(r.mins), formatDecimalHours(r.mins)];
        }),
      };
    },
  },
  {
    id: 'timeclock',
    group: '教职工',
    title: '教职工打卡明细',
    desc: '按日列出教职工每一次上班打卡与下班签退记录。',
    manager: true,
    range: 'range',
    async run({ from, to }) {
      const names = daysInRange(from, to).map(attendanceName);
      const data = await S().read(names);
      const rows = [];
      for (const n of names)
        for (const r of data[n] || []) {
          if (r.kind !== 'staff') continue;
          const m = S().get('staff', r.staffId);
          rows.push([formatDate(n.slice(11)), personName(m), formatTime(firstIn(r)) || '', formatTime(lastOut(r)) || '', formatDecimalHours(minutesPresent(r))]);
        }
      return { headers: ['日期', '教职工', '上班时间', '下班时间', '工时（小时）'], rows };
    },
  },
  {
    id: 'certifications',
    group: '教职工',
    title: '资质证书有效期',
    desc: '查看教职工持有的各类资质证书及到期时间。',
    manager: true,
    async run() {
      const rows = [];
      for (const m of sortByName(S().all('staff').filter((x) => x.active !== false))) for (const c of m.certifications || []) rows.push([personName(m), c.name, c.expires ? formatDate(c.expires) : '长期有效', c.expires && c.expires < app.today() ? '已过期' : '']);
      return { headers: ['教职工', '资质证书', '有效期至', '状态'], rows };
    },
  },
  // Daily care
  {
    id: 'activity',
    group: '日常照护',
    title: '照护记录明细',
    desc: '完整导出每条照护记录的时间、幼儿、类型与详情。',
    range: 'range',
    maxDays: 31,
    async run({ from, to }) {
      const names = daysInRange(from, to).map(activityName);
      const data = await S().read(names);
      const rows = [];
      for (const n of names) for (const a of (data[n] || []).sort((x, y) => x.at.localeCompare(y.at))) rows.push([formatDate(a.day), formatTime(a.at), personName(kid(a.studentId)), room(a.roomId), TYPE[a.type]?.label || a.type, describe(a), a.note || '', a.by || '', a.staffOnly ? '是' : '']);
      return { headers: ['日期', '时间', '幼儿', '班级', '类型', '详情', '备注', '记录人', '仅教职工可见'], rows };
    },
  },
  {
    id: 'activity-counts',
    group: '日常照护',
    title: '各班照护记录统计',
    desc: '统计各班级记录的各类照护动态数量。',
    range: 'range',
    maxDays: 31,
    async run({ from, to }) {
      const names = daysInRange(from, to).map(activityName);
      const data = await S().read(names);
      const by = new Map();
      for (const n of names)
        for (const a of data[n] || []) {
          const k = a.roomId || 'none';
          if (!by.has(k)) by.set(k, {});
          by.get(k)[a.type] = (by.get(k)[a.type] || 0) + 1;
        }
      return { headers: ['班级', ...ACTIVITY_TYPES.map((t) => t.short || t.label)], rows: [...by].map(([r, c]) => [room(r) || '未分班', ...ACTIVITY_TYPES.map((t) => c[t.id] || 0)]) };
    },
  },
  {
    id: 'meals',
    group: '日常照护',
    title: '膳食供应统计',
    desc: '按日和餐次统计供餐人次与喂奶次数，便于伙食核算。',
    range: 'range',
    maxDays: 31,
    async run({ from, to }) {
      const names = daysInRange(from, to).map(activityName);
      const data = await S().read(names);
      const meals = app.settings().mealTypes;
      const rows = [];
      for (const n of names) {
        const list = (data[n] || []).filter((a) => a.type === 'meal');
        if (!list.length) continue;
        const count = (m) => new Set(list.filter((a) => a.details?.kind !== 'bottle' && a.details?.meal === m).map((a) => a.studentId)).size;
        rows.push([formatDate(n.slice(11)), ...meals.map(count), list.filter((a) => a.details?.kind === 'bottle').length]);
      }
      return { headers: ['日期', ...meals, '奶瓶喂养'], rows };
    },
  },
  {
    id: 'incidents',
    group: '日常照护',
    title: '意外事件报告',
    desc: '汇总所有意外事件经过、处理措施及家长通知记录。',
    range: 'range',
    maxDays: 92,
    async run({ from, to }) {
      const names = daysInRange(from, to).map(activityName);
      const data = await S().read(names);
      const rows = [];
      for (const n of names) for (const a of data[n] || []) if (a.type === 'incident') rows.push([formatDate(a.day), formatTime(a.at), personName(kid(a.studentId)), a.details?.kind || '', a.details?.location || '', a.note || '', a.details?.action || '', a.details?.notified || '', a.by || '']);
      return { headers: ['日期', '时间', '幼儿', '事件类型', '发生地点', '经过描述', '处理措施', '通知家长情况', '报告人'], rows };
    },
  },
  {
    id: 'medications',
    group: '日常照护',
    title: '喂药记录表',
    desc: '记录每一次喂药的时间、药物名称、剂量与执行人。',
    range: 'range',
    maxDays: 92,
    async run({ from, to }) {
      const names = daysInRange(from, to).map(activityName);
      const data = await S().read(names);
      const rows = [];
      for (const n of names) for (const a of data[n] || []) if (a.type === 'meds') rows.push([formatDate(a.day), formatTime(a.at), personName(kid(a.studentId)), a.details?.medication || '', a.details?.dose || '', a.by || '', a.note || '']);
      return { headers: ['日期', '时间', '幼儿', '药物名称', '剂量', '执行人', '备注'], rows };
    },
  },
  // Children and families
  {
    id: 'allergies',
    group: '幼儿与家长',
    title: '过敏史与健康需求',
    desc: '汇总所有在园幼儿的过敏史、常用药物、特殊病史及饮食禁忌。',
    async run() {
      const kids = sortByName(S().all('students').filter((s) => s.status === 'active' && (s.allergies || s.medications || s.conditions || s.dietary)));
      return { headers: ['幼儿', '班级', '过敏史', '常用药物', '既往病史/特殊情况', '饮食禁忌'], rows: kids.map((s) => [personName(s), room(s.roomId), s.allergies || '', s.medications || '', s.conditions || '', s.dietary || '']) };
    },
  },
  {
    id: 'emergency',
    group: '幼儿与家长',
    title: '紧急联系卡',
    desc: '汇总所有在园幼儿的紧急联系人、授权接送人及家庭医生，支持直接打印。',
    async run() {
      const kids = sortByName(S().all('students').filter((s) => s.status === 'active'));
      return {
        headers: ['幼儿', '班级', '出生日期', '过敏史', '紧急联系人', '授权接送人', '家庭医生'],
        rows: kids.map((s) => {
          const fam = guardiansOf(S().all('guardians'), s.id);
          return [personName(s), room(s.roomId), s.birthday ? formatDate(s.birthday) : '', s.allergies || '', fam.filter((g) => g.emergency).map(guardianLine).join('；'), fam.filter((g) => g.canPickup).map((g) => personName(g)).join('、'), [s.doctor?.name, s.doctor?.phone].filter(Boolean).join(' ')];
        }),
      };
    },
  },
  {
    id: 'contacts',
    group: '幼儿与家长',
    title: '家长通讯录',
    desc: '汇总所有家长和监护人的电话、邮箱及权限信息。',
    async run() {
      const rows = [];
      for (const g of sortByName(S().all('guardians'))) rows.push([personName(g), g.relation || '', (g.studentIds || []).map((id) => personName(kid(id))).join('、'), g.phone || '', g.email || '', g.canPickup ? '是' : '', g.emergency ? '是' : '', g.memberUuid ? '是' : '']);
      return { headers: ['姓名', '关系', '关联幼儿', '电话', '邮箱', '允许接送', '紧急联系人', '已开通应用'], rows };
    },
  },
  {
    id: 'ages',
    group: '幼儿与家长',
    title: '年龄与生日清单',
    desc: '查看所有在园幼儿的当前年龄与下一次生日日期。',
    async run() {
      const today = app.today();
      const kids = S().all('students').filter((s) => s.status === 'active').sort((a, b) => (ageInMonths(a.birthday, today) ?? 0) - (ageInMonths(b.birthday, today) ?? 0));
      const next = new Map(upcomingBirthdays(kids, 366, today).map((b) => [b.student.id, b.date]));
      return { headers: ['幼儿', '班级', '出生日期', '年龄', '下次生日'], rows: kids.map((s) => [personName(s), room(s.roomId), s.birthday ? formatDate(s.birthday) : '', ageLabel(s.birthday, today), next.get(s.id) ? formatDate(next.get(s.id)) : '']) };
    },
  },
  {
    id: 'immunizations',
    group: '幼儿与家长',
    title: '预防接种记录',
    desc: '汇总所有在园幼儿已登记的疫苗接种剂次与日期。',
    async run() {
      const rows = [];
      for (const s of sortByName(S().all('students').filter((x) => x.status === 'active'))) {
        const imm = immunizationSummary(s);
        if (!imm.length) rows.push([personName(s), '暂无记录', '', '']);
        for (const v of imm) rows.push([personName(s), v.vaccine, v.dates.length, v.dates.map((d) => formatDate(d)).join('、')]);
      }
      return { headers: ['幼儿', '疫苗名称', '剂次', '接种日期'], rows };
    },
  },
  {
    id: 'enrollment',
    group: '招生与班额',
    title: '各班招生与学位统计',
    desc: '查看每个班级的核定容量、在册人数、剩余学位及候补人数。',
    async run() {
      const kids = S().all('students');
      return {
        headers: ['班级', '适龄范围', '核定容量', '在册人数', '剩余学位', '候补人数'],
        rows: sortRooms(S().all('rooms')).map((r) => {
          const enrolled = kids.filter((s) => s.roomId === r.id && s.status === 'active').length;
          return [r.name, r.ageRange || '', r.capacity || '', enrolled, r.capacity ? Math.max(0, r.capacity - enrolled) : '', kids.filter((s) => s.roomId === r.id && s.status === 'waitlist').length];
        }),
      };
    },
  },
  {
    id: 'waitlist',
    group: '招生与班额',
    title: '候补与咨询名单',
    desc: '跟踪所有等待学位的家庭及其期望入园日期。',
    async run() {
      const list = S().all('students').filter((s) => s.status === 'waitlist' || s.status === 'inquiry').sort((a, b) => String(a.inquiry?.firstContact || '').localeCompare(String(b.inquiry?.firstContact || '')));
      return { headers: ['幼儿', '状态', '年龄', '意向班级', '首次咨询', '参观日期', '期望入园', '家长联系'], rows: list.map((s) => [personName(s), statusMeta(s.status).label, ageLabel(s.birthday), room(s.roomId), s.inquiry?.firstContact ? formatDate(s.inquiry.firstContact) : '', s.inquiry?.toured ? formatDate(s.inquiry.toured) : '', s.inquiry?.desiredStart ? formatDate(s.inquiry.desiredStart) : '', guardiansOf(S().all('guardians'), s.id).map(guardianLine).join('；')]) };
    },
  },
  // Billing
  {
    id: 'balances',
    group: '账单与收费',
    title: '家庭余额与欠费表',
    desc: '汇总每个家庭的应收、已缴、当前余额及逾期金额。',
    manager: true,
    async run() {
      const accounts = allAccounts(S().all('invoices'), S().all('payments'), app.today());
      // Deleted children's statements stay on record, and in this report.
      const known = new Set(S().all('students').map((s) => s.id));
      const gone = [...accounts.keys()].filter((id) => !known.has(id)).map((id) => [null, accounts.get(id)]);
      const row = ([s, a]) => [personName(s), money(a.billed), money(a.paid), money(a.balance), money(a.overdue)];
      return { headers: ['幼儿', '累计应收', '累计实收', '当前余额', '逾期金额'], rows: [...sortByName(S().all('students').filter((s) => accounts.has(s.id))).map((s) => [s, accounts.get(s.id)]), ...gone].map(row) };
    },
  },
  {
    id: 'payments',
    group: '账单与收费',
    title: '收款明细表',
    desc: '按日期和收款方式汇总所有已收款项。',
    manager: true,
    range: 'range',
    async run({ from, to }) {
      // Credits and discounts lower a balance but are not money received.
      const list = S().all('payments').filter((p) => p.kind !== 'credit' && p.date >= from && p.date <= to).sort((a, b) => a.date.localeCompare(b.date));
      const method = (id) => PAYMENT_METHODS.find((m) => m.id === id)?.label || id || '';
      return { headers: ['日期', '幼儿', '收款方式', '流水号/参考号', '金额'], rows: list.map((p) => [formatDate(p.date), personName(kid(p.studentId)), method(p.method), p.reference || '', money(p.amountCents)]), total: money(list.reduce((s, p) => s + p.amountCents, 0)) };
    },
  },
];

export function render(ctx) {
  const id = ctx.query.r;
  const report = REPORTS.find((r) => r.id === id && (!r.manager || isManager()));
  return report ? renderReport(ctx, report) : renderIndex(ctx);
}

function renderIndex() {
  let q = '';
  const list = h('div');
  const draw = () => {
    const groups = new Map();
    for (const r of REPORTS) {
      if (r.manager && !isManager()) continue;
      if (!matches(`${r.title} ${r.desc} ${r.group}`, q)) continue;
      if (!groups.has(r.group)) groups.set(r.group, []);
      groups.get(r.group).push(r);
    }
    list.replaceChildren(
      ...[
        ...[...groups].map(([g, items]) => h('section.report-group', h('h2', g), h('div.report-cards', items.map((r) => h('a.report-card', { href: `#/reports?r=${r.id}` }, h('span.person-name', r.title), h('span.person-sub', r.desc)))))),
        !groups.size ? emptyState({ icon: 'search', title: '未找到匹配的报表', compact: true }) : null,
      ].filter(Boolean),
    );
  };
  draw();
  return h('div.page', pageHeader({ title: '统计报表' }), h('div.toolbar', searchBox({ placeholder: '搜索报表名称或说明', onInput: (v) => ((q = v), draw()) })), list);
}

function renderReport(ctx, report) {
  const today = app.today();
  let from = ctx.query.from || (report.range === 'day' ? ctx.query.date || today : startOfMonth(today));
  let to = ctx.query.to || today;
  const out = h('div.report-out');
  const fromIn = textInput({ type: 'date', value: from, max: today, 'aria-label': report.range === 'day' ? '日期' : '开始日期' });
  const toIn = textInput({ type: 'date', value: to, max: today, 'aria-label': '结束日期' });
  let result = null;
  let runs = 0;
  let building = null; // the latest run, for an Export CSV pressed while it builds
  // The printed header names the range on screen, which changes after the page is drawn.
  const printRange = h('span.print-only');

  async function run() {
    if (report.range === 'range' && report.maxDays && daysInRange(from, to).length > report.maxDays) {
      from = addDays(to, -(report.maxDays - 1));
      fromIn.value = from;
      toast(`此报表每次最多统计 ${report.maxDays} 天的数据。`, { type: 'info' });
    }
    printRange.textContent = report.range ? ` · ${formatDate(from)}${report.range === 'range' ? ` 至 ${formatDate(to)}` : ''}` : '';
    // Dates can change while a report builds: only the latest run may show,
    // and the CSV never exports a range other than the one on screen.
    const my = ++runs;
    result = null;
    out.replaceChildren(h('div.row.subtle', spinner(), '正在生成报表'));
    let built;
    try {
      built = await report.run({ from, to });
    } catch (err) {
      if (my !== runs) return;
      console.error(err);
      out.replaceChildren(emptyState({ icon: 'alert', title: '报表生成失败', text: err.message || '请检查网络连接后重试。', compact: true }));
      return;
    }
    if (my !== runs) return;
    result = built;
    out.replaceChildren(
      result.rows.length
        ? h(
            'div.table-wrap',
            { tabindex: '0', role: 'region', 'aria-label': report.title },
            h('table.table.report-table', h('caption.sr-only', report.title), h('thead', h('tr', result.headers.map((x) => h('th', { scope: 'col' }, x)))), h('tbody', result.rows.map((r) => h('tr', r.map((c) => h('td', String(c ?? '')))))), result.total ? h('tfoot', h('tr', h('th', { colspan: result.headers.length - 1 }, '合计'), h('th', result.total))) : null),
          )
        : emptyState({ icon: 'clipboard', title: '暂无报表数据', text: report.range ? '请尝试更换日期范围。' : '', compact: true }),
      h('p.subtle.small.mt', `共 ${result.rows.length} 行`),
    );
  }

  const apply = () => {
    from = fromIn.value || from;
    to = report.range === 'day' ? from : toIn.value || to;
    if (to < from) [from, to] = [to, from];
    setQuery({ from, to: report.range === 'range' ? to : null });
    building = run();
  };
  fromIn.addEventListener('change', apply);
  toIn.addEventListener('change', apply);

  // Pressed while the report builds: export it once it is on screen.
  const csv = async () => {
    for (let b = null; !result && b !== building; ) await (b = building);
    if (!result) return;
    downloadText(`${report.id}-${from}${report.range === 'range' ? `-to-${to}` : ''}.csv`, toCSV([result.headers, ...result.rows]));
  };

  building = run();
  return {
    title: report.title,
    node: h(
      'div.page.wide-page',
      pageHeader({
        title: report.title,
        crumbs: [{ label: '统计报表', href: '#/reports' }],
        subtitle: h('span', report.desc, printRange),
        actions: [h('button.btn', { type: 'button', onClick: csv }, icon('download', 16), '导出 CSV'), h('button.btn', { type: 'button', onClick: () => window.print() }, icon('printer', 16), '打印')],
      }),
      report.range
        ? h(
            'div.toolbar.no-print',
            report.range === 'day' ? [h('label.small', '日期'), fromIn] : [h('label.small', '自'), fromIn, h('label.small', '至'), toIn],
            report.range === 'range'
              ? h(
                  'div.chips',
                  [
                    ['本月', startOfMonth(today), today],
                    ['近 7 天', addDays(today, -6), today],
                    ['近 30 天', addDays(today, -29), today],
                  ].map(([label, f, t]) => h('button.chip', { type: 'button', onClick: () => ((fromIn.value = f), (toIn.value = t), apply()) }, label)),
                )
              : null,
          )
        : null,
      out,
    ),
  };
}

