/** Add or edit a child: personal details, health, enrollment, tuition plans, and (when new) a first family member. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, field, textInput, textarea, select, card, moneyInput } from '../ui/components.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { app, isManager } from '../app.js';
import { personName } from '../core/format.js';
import { STUDENT_STATUSES, RELATIONS, sortRooms } from '../core/people.js';
import { formatMoney } from '../core/money.js';
import { saveFile, isImage } from '../files.js';
import { childAvatar } from './common.js';

const DAYS = [
  [1, '周一'],
  [2, '周二'],
  [3, '周三'],
  [4, '周四'],
  [5, '周五'],
  [6, '周六'],
  [0, '周日'],
];

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('students', ctx.params.id) : null;
  if (ctx.params.id && !existing) return h('div.page', pageHeader({ title: '未找到该幼儿' }), h('p', h('a', { href: '#/children' }, '返回幼儿档案')));
  const s = structuredClone(existing || { status: ctx.query.status || 'active', roomId: ctx.query.room || sortRooms(store.all('rooms'))[0]?.id || null, schedule: [1, 2, 3, 4, 5], plans: [], doctor: {}, inquiry: {} });
  s.doctor ||= {};
  s.inquiry ||= {};
  s.plans ||= [];
  let dirty = false;
  let photoFile = null;
  const mark = () => (dirty = true);

  const inp = (key, opts = {}) => {
    const i = textInput({ value: s[key] || '', ...opts });
    i.addEventListener('input', () => ((s[key] = i.value), mark()));
    return i;
  };
  const sub = (obj, key, opts = {}) => {
    const i = textInput({ value: obj[key] || '', ...opts });
    i.addEventListener('input', () => ((obj[key] = i.value), mark()));
    return i;
  };
  const area = (key, opts = {}) => {
    const t = textarea({ value: s[key] || '', rows: 2, ...opts });
    t.addEventListener('input', () => ((s[key] = t.value), mark()));
    return t;
  };

  // Photo
  const avatarBox = h('div.photo-edit');
  const drawAvatar = () => {
    let preview;
    if (photoFile) {
      const url = URL.createObjectURL(photoFile);
      preview = h('span.avatar.xl', h('img', { src: url, alt: '' }));
    } else preview = childAvatar({ ...s, firstName: s.firstName || '?', id: s.id || 'new' }, { size: 'xl' });
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
    file.addEventListener('change', () => {
      if (file.files[0] && isImage(file.files[0].type)) {
        photoFile = file.files[0];
        mark();
        drawAvatar();
      }
    });
    avatarBox.replaceChildren(
      preview,
      h('div.stack', h('button.btn.sm', { type: 'button', onClick: () => file.click() }, icon('camera', 15), s.photo || photoFile ? '更换照片' : '上传照片'), s.photo || photoFile ? h('button.btn.sm.ghost', { type: 'button', onClick: () => ((s.photo = null), (photoFile = null), mark(), drawAvatar()) }, '移除') : null, file),
    );
  };
  drawAvatar();

  const status = select({ options: STUDENT_STATUSES.map((x) => ({ value: x.id, label: x.label })), value: s.status });
  const inquiryCard = h('div');
  const drawInquiry = () => {
    if (s.status === 'waitlist' || s.status === 'inquiry') {
      inquiryCard.replaceChildren(
        card({
          title: '招生与候补信息',
          body: h(
            'div.form-grid',
            field('首次咨询日期', sub(s.inquiry, 'firstContact', { type: 'date' })),
            field('参观园所日期', sub(s.inquiry, 'toured', { type: 'date' })),
            field('期望入园日期', sub(s.inquiry, 'desiredStart', { type: 'date' })),
            field('了解渠道', sub(s.inquiry, 'source', { placeholder: '老生推荐、官网、附近居民...' })),
            field('备注', (() => {
              const t = textarea({ value: s.inquiry.notes || '', rows: 2 });
              t.addEventListener('input', () => ((s.inquiry.notes = t.value), mark()));
              return t;
            })(), { span2: true }),
          ),
        }),
      );
    } else {
      inquiryCard.replaceChildren();
    }
  };
  status.addEventListener('change', () => ((s.status = status.value), mark(), drawInquiry()));
  drawInquiry();

  const room = select({ options: [{ value: '', label: '未分班' }, ...sortRooms(store.all('rooms')).map((r) => ({ value: r.id, label: r.name }))], value: s.roomId || '' });
  room.addEventListener('change', () => ((s.roomId = room.value || null), mark()));
  const gender = select({ options: [{ value: '', label: '未指定' }, '女', '男', '其他'], value: s.gender || '' });
  gender.addEventListener('change', () => ((s.gender = gender.value), mark()));

  const days = h(
    'div.day-toggles',
    { role: 'group', 'aria-label': '常规在园日' },
    DAYS.map(([n, label]) => {
      const b = h('button.chip', { type: 'button', 'aria-pressed': String(s.schedule.includes(n)) }, label);
      b.addEventListener('click', () => {
        s.schedule = s.schedule.includes(n) ? s.schedule.filter((x) => x !== n) : [...s.schedule, n].sort();
        b.setAttribute('aria-pressed', String(s.schedule.includes(n)));
        mark();
      });
      return b;
    }),
  );

  // Tuition plans (directors and admins)
  const plansBox = h('div.plan-rows');
  const drawPlans = () => {
    const plans = store.all('plans');
    plansBox.replaceChildren(
      ...s.plans.map((sp, i) => {
        const sel = select({ options: plans.map((p) => ({ value: p.id, label: `${p.name}（${formatMoney(p.amountCents)}/${p.frequency === 'weekly' ? '周' : '月'}）` })), value: sp.planId, 'aria-label': '收费方案' });
        sel.addEventListener('change', () => ((sp.planId = sel.value), mark()));
        const amt = moneyInput({ cents: Number.isFinite(sp.amountCents) ? sp.amountCents : 0, placeholder: '按方案标准价', 'aria-label': '自定义金额' });
        amt.addEventListener('input', () => {
          sp.amountCents = amt.value.trim() ? amt.cents : undefined;
          mark();
        });
        return h('div.plan-row', sel, amt, h('button.icon-btn', { type: 'button', 'aria-label': '移除方案', onClick: () => (s.plans.splice(i, 1), mark(), drawPlans()) }, icon('trash', 16)));
      }),
      plans.length
        ? h('button.btn.sm', { type: 'button', onClick: () => (s.plans.push({ planId: plans[0].id }), mark(), drawPlans()) }, icon('plus', 15), '添加收费方案')
        : h('p.subtle.small', '暂无托育收费方案，请先前往', h('a', { href: '#/billing/plans' }, '账单与收费中创建方案'), '。'),
    );
  };
  drawPlans();

  // First family member (new children only)
  const fam = { firstName: '', lastName: '', relation: '母亲', email: '', phone: '' };
  const famRel = select({ options: RELATIONS, value: fam.relation });
  famRel.addEventListener('change', () => (fam.relation = famRel.value));

  const errors = h('div', { role: 'alert' });
  const firstInput = inp('firstName', { required: true, autocomplete: 'off' });

  let saving = false;
  function save() {
    // A second click while the photo uploads, or before the child's page has loaded, must not add the child twice.
    if (saving) return;
    if (!String(s.firstName || '').trim()) {
      errors.replaceChildren(h('p.notice.danger', icon('alert', 16), h('span', '请填写幼儿的名字。')));
      firstInput.setAttribute('aria-invalid', 'true');
      firstInput.focus();
      return;
    }
    saving = true;
    return (async () => {
      const rec = { ...s, firstName: s.firstName.trim(), lastName: (s.lastName || '').trim() };
      if (!rec.inquiry || !Object.values(rec.inquiry).some(Boolean)) delete rec.inquiry;
      if (!rec.doctor?.name && !rec.doctor?.phone) delete rec.doctor;
      if (photoFile) {
        try {
          rec.id ||= (await import('../core/ids.js')).newId();
          rec.photo = await saveFile(photoFile, { area: 'students', owner: rec.id });
        } catch (err) {
          toast(err.message || '照片上传失败。', { type: 'error' });
        }
      }
      const saved = store.put('students', rec);
      if (!existing && fam.firstName.trim()) {
        store.put('guardians', { firstName: fam.firstName.trim(), lastName: fam.lastName.trim() || saved.lastName, relation: fam.relation, email: fam.email.trim(), phone: fam.phone.trim(), studentIds: [saved.id], canPickup: true, emergency: true, primary: true, billing: true });
      }
      dirty = false;
      toast(existing ? '修改已保存' : `已添加 ${personName(saved)}`);
      navigate(`/children/${saved.id}${existing ? '?tab=profile' : ''}`);
    })().catch((err) => {
      // Only a failed save frees the form: a saved child's page is still on its way.
      saving = false;
      toast(err.message || '保存幼儿信息失败。', { type: 'error' });
    });
  }

  const famField = (key, label, opts = {}) => {
    const i = textInput({ value: fam[key], ...opts });
    i.addEventListener('input', () => (fam[key] = i.value));
    return field(label, i);
  };

  const node = h(
    'div.page.narrow',
    pageHeader({
      title: existing ? `编辑 ${personName(existing)}` : '添加幼儿',
      crumbs: [{ label: '幼儿档案', href: '#/children' }, existing ? { label: personName(existing), href: `#/children/${existing.id}` } : null].filter(Boolean),
    }),
    h(
      'form.form-page',
      { novalidate: true, onSubmit: (e) => (e.preventDefault(), save()) },
      errors,
      card({
        title: '基本信息',
        body: h(
          'div.stack',
          avatarBox,
          h(
            'div.form-grid',
            field('名字', firstInput, { required: true }),
            field('姓氏', inp('lastName')),
            field('小名/昵称', inp('preferredName', { placeholder: '选填' })),
            field('出生日期', inp('birthday', { type: 'date', max: app.today() })),
            field('性别', gender),
            field('在园状态', status),
            field('所属班级', room),
            field('入园日期', inp('startDate', { type: 'date' })),
          ),
          h('div.field', h('span.field-label', '常规在园日'), days),
        ),
      }),
      inquiryCard,
      card({
        title: '健康信息',
        body: h(
          'div.form-grid',
          field('过敏史', area('allergies', { placeholder: '无' }), { span2: true, hint: '将在该幼儿出现的所有界面中以醒目标识提醒老师。' }),
          field('常用药物', area('medications', { placeholder: '无' })),
          field('既往病史/特殊情况', area('conditions', { placeholder: '无' })),
          field('饮食禁忌', inp('dietary', { placeholder: '如素食、不吃海鲜、乳糖不耐受...' })),
          field('家庭住址', inp('address')),
          field('家庭医生/儿保医生', sub(s.doctor, 'name', { placeholder: '医生姓名' })),
          field('医生电话', sub(s.doctor, 'phone', { type: 'tel' })),
        ),
      }),
      isManager() ? card({ title: '托育收费方案', body: h('div.stack', h('p.subtle.small', '批量出账时将按以下方案生成账单；金额留空则默认使用方案标准价。'), plansBox) }) : null,
      !existing
        ? card({
            title: '第一位家长',
            body: h(
              'div.stack',
              h('p.subtle.small', '选填。稍后也可随时添加更多家长和授权接送人。'),
              h('div.form-grid', famField('firstName', '名字'), famField('lastName', '姓氏', { placeholder: '默认同幼儿姓氏' }), field('与幼儿关系', famRel), famField('电话', '电话', { type: 'tel' }), famField('邮箱', '邮箱', { type: 'email' })),
            ),
          })
        : null,
      card({ title: '内部备注', body: field('仅教职工可见', area('staffNotes', { rows: 3, placeholder: '作息习惯、安抚物或老师需要注意的事项' })) }),
      h('div.form-actions', h('a.btn', { href: existing ? `#/children/${existing.id}` : '#/children' }, '取消'), h('button.btn.primary', { type: 'submit' }, existing ? '保存修改' : '添加幼儿')),
    ),
  );
  setTimeout(() => !existing && firstInput.focus(), 0);
  return { node, title: existing ? `编辑 ${personName(existing)}` : '添加幼儿', dirty: () => dirty };
}
