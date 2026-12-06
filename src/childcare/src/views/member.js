/** One staff member: contact, rooms, certifications, and weekly timecard. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { card, pill, emptyState, field, textInput } from '../ui/components.js';
import { formDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { app, isManager, role } from '../app.js';
import { personName, formatHours, telHref } from '../core/format.js';
import { attendanceName, staffRecordId, firstIn, lastOut, minutesPresent, statusOf, nowHHMM } from '../core/attendance.js';
import { startOfWeek, addDays, formatDate, formatTime, diffDays } from '../core/dates.js';
import { staffAvatar, roomDot } from './common.js';
import { openStaffForm } from './staff.js';
import { inviteStaff } from './invite.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let week = startOfWeek(app.today(), app.settings().weekStart ?? 1);
  const days = () => Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const load = () => store.open(days().filter((d) => d <= app.today()).map(attendanceName));
  load();

  const body = ctx.live(() => {
    const m = store.get('staff', id);
    if (!m) return emptyState({ icon: 'search', title: '未找到该教职工', headingLevel: 1, actions: [h('a.btn', { href: '#/staff' }, '全部教职工')] });
    const today = app.today();
    let total = 0;
    const rows = days().map((d) => {
      const rec = store.get(attendanceName(d), staffRecordId(m.id));
      const mins = minutesPresent(rec, d === today ? nowHHMM() : null);
      total += mins;
      return h('tr', h('td', formatDate(d, { weekday: 'short', month: 'short', day: 'numeric' })), h('td', firstIn(rec) ? formatTime(firstIn(rec)) : '-'), h('td', statusOf(rec) === 'in' ? pill('在岗', 'success') : lastOut(rec) ? formatTime(lastOut(rec)) : '-'), h('td.r', mins ? formatHours(mins) : '-'));
    });
    const certs = [...(m.certifications || [])].sort((a, b) => String(a.expires || '9').localeCompare(String(b.expires || '9')));
    return [
      h(
        'header.child-head',
        staffAvatar(m, { size: 'xl' }),
        h('div.child-titles', h('nav.crumbs', { 'aria-label': '面包屑导航' }, h('a', { href: '#/staff' }, '教职工'), icon('chevron-right', 14)), h('h1', personName(m)), h('div.child-meta', m.title ? h('span', m.title) : null, ...(m.roomIds || []).map((r) => roomDot(store.get('rooms', r))), m.active === false ? pill('已离职', 'neutral') : null)),
        isManager() ? h('div.child-actions', !m.memberUuid ? h('button.btn', { type: 'button', onClick: () => inviteStaff(m) }, icon('send', 16), '邀请加入应用') : null, !m.memberUuid && role() === 'owner' ? h('button.btn', { type: 'button', onClick: () => inviteStaff(m, 'admin') }, icon('shield', 16), '邀请为管理员') : null, h('button.btn.primary', { type: 'button', onClick: () => openStaffForm(m) }, icon('pencil', 16), '编辑')) : null,
      ),
      h(
        'div.profile-grid',
        card({
          title: '联系方式',
          body: h(
            'dl.kv',
            h('dt', '电话'),
            h('dd', m.phone ? h('a', { href: telHref(m.phone) }, m.phone) : h('span.subtle', '未填写')),
            h('dt', '邮箱'),
            h('dd', m.email ? h('a', { href: `mailto:${m.email}` }, m.email) : h('span.subtle', '未填写')),
            h('dt', '入职日期'),
            h('dd', m.hireDate ? formatDate(m.hireDate) : h('span.subtle', '未填写')),
            h('dt', '应用权限'),
            h('dd', m.memberUuid ? pill(`已加入（${m.memberName || '教职工'}）`, 'success') : pill('未邀请', 'plain')),
            isManager() && m.pin ? [h('dt', '签到台 PIN 码'), h('dd', h('button.btn.sm.ghost', { type: 'button', onClick: (e) => ((e.currentTarget.textContent = m.pin), (e.currentTarget.disabled = true)) }, '查看'))] : null,
          ),
        }),
        card({
          title: '资质证书',
          actions: isManager() ? h('button.btn.sm.ghost', { type: 'button', onClick: () => editCert(m) }, icon('plus', 15), '添加') : null,
          flush: true,
          body: certs.length
            ? h(
                'ul.mini-list',
                certs.map((c) => {
                  const left = c.expires ? diffDays(today, c.expires) : null;
                  return h(
                    'li',
                    h('span.grow', h('span.person-name', c.name), h('span.person-sub', c.expires ? `有效期至 ${formatDate(c.expires)}` : '长期有效')),
                    left === null ? null : left < 0 ? pill('已过期', 'danger') : left <= 30 ? pill(`剩余 ${left} 天`, 'warning') : pill('有效', 'success'),
                    isManager() ? h('button.icon-btn.sm', { type: 'button', 'aria-label': `编辑 ${c.name}`, onClick: () => editCert(m, c) }, icon('pencil', 15)) : null,
                  );
                }),
              )
            : h('p.card-pad.subtle', '暂无资质证书记录。'),
        }),
      ),
      card({
        title: '考勤工时卡',
        actions: h(
          'div.row',
          h('button.icon-btn.bordered', { type: 'button', 'aria-label': '上一周', onClick: () => ((week = addDays(week, -7)), load(), body.redraw()) }, icon('chevron-left')),
          h('span.small', `${formatDate(week, { month: 'short', day: 'numeric' })}当周`),
          h('button.icon-btn.bordered', { type: 'button', 'aria-label': '下一周', disabled: addDays(week, 7) > today || null, onClick: () => ((week = addDays(week, 7)), load(), body.redraw()) }, icon('chevron-right')),
        ),
        flush: true,
        body: h('div.table-wrap', h('table.table', h('thead', h('tr', h('th', '日期'), h('th', '上班'), h('th', '下班'), h('th.r', '工时'))), h('tbody', rows), h('tfoot', h('tr', h('th', { colspan: 3 }, '合计'), h('th.r', formatHours(total)))))),
      }),
    ];
  }, ['staff', 'rooms', 'attendance']);
  return h('div.page', body);
}

function editCert(m, cert = null) {
  formDialog({
    title: cert ? '编辑资质证书' : '添加资质证书',
    size: 'narrow',
    submitLabel: cert ? '保存' : '添加',
    body: h('div.stack', field('证书名称', textInput({ name: 'name', value: cert?.name || '', placeholder: '例如：儿童急救与心肺复苏证书', required: true })), field('有效期至', textInput({ name: 'expires', type: 'date', value: cert?.expires || '' }))),
    extraFooter: cert ? ({ close }) => h('button.btn.ghost.danger-text', { type: 'button', onClick: () => (app.store.patch('staff', m.id, (cur) => ({ ...cur, certifications: (cur.certifications || []).filter((c) => c !== cert && !(c.name === cert.name && c.expires === cert.expires)) })), close()) }, '移除') : null,
    onSubmit: (fd) => {
      const next = { name: String(fd.get('name')).trim(), expires: fd.get('expires') || '' };
      app.store.patch('staff', m.id, (cur) => {
        const list = (cur.certifications || []).filter((c) => !(cert && c.name === cert.name && c.expires === cert.expires));
        return { ...cur, certifications: [...list, next] };
      });
      toast('资质证书已保存');
    },
  });
}
