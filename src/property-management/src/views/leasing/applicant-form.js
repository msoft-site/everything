/** New and edit applicant. */
import { h } from '../../ui/dom.js';
import { app, lookup } from '../../app.js';
import { pageHeader, field, textInput, select, moneyInput, emptyState } from '../../ui/components.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { propertyUnitFields } from '../common.js';
import { personName } from '../../core/format.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('applicants', ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h('div.page', emptyState({ icon: 'contact', title: '未找到该申请人', headingLevel: 1, text: '该记录可能已被删除。', actions: [h('a.btn.primary', { href: '#/applicants' }, '返回申请人列表')] }));
  }
  const unit0 = ctx.query.unitId ? lookup.unit(ctx.query.unitId) : null;
  const a = existing || { status: 'new', appliedOn: app.today(), propertyId: unit0?.propertyId || '', unitId: unit0?.id || '' };
  let saved = false;

  const first = textInput({ name: 'firstName', value: a.firstName, autocomplete: 'given-name' });
  const last = textInput({ name: 'lastName', value: a.lastName, autocomplete: 'family-name' });
  const email = textInput({ name: 'email', type: 'email', value: a.email, autocomplete: 'email' });
  const phone = textInput({ name: 'phone', type: 'tel', value: a.phone, autocomplete: 'tel' });
  const place = propertyUnitFields({ propertyId: a.propertyId || '', unitId: a.unitId || '', unitEmpty: '任意单元' });
  const applied = textInput({ name: 'appliedOn', type: 'date', value: a.appliedOn || app.today() });
  const moveIn = textInput({ name: 'moveIn', type: 'date', value: a.moveIn || '' });
  const income = moneyInput({ name: 'income', cents: a.income || 0 });
  const employer = textInput({ name: 'employer', value: a.employer });
  const sources = app.settings().lists?.leadSources || [];
  const source = select({ name: 'source', value: a.source || '', options: [{ value: '', label: '未记录' }, ...[...new Set([...sources, ...(a.source ? [a.source] : [])])].map((s) => ({ value: s, label: s }))] });
  const error = h('span.error-text', { role: 'alert', hidden: true }, '请输入姓或名。');

  const snapshot = () => JSON.stringify([first.value, last.value, email.value, phone.value, place.propertyId, place.unitId, applied.value, moveIn.value, income.value, employer.value, source.value]);

  const form = h(
    'form.pm-form',
    { novalidate: true },
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '申请人信息')),
      h('div.card-body.stack', h('div.form-grid', field('姓', first), field('名', last), field('电子邮箱', email), field('联系电话', phone)), error),
    ),
    h('section.card', h('div.card-head', h('h2.grow', '意向房源与日期')), h('div.card-body', h('div.form-grid', place.node, field('申请日期', applied), field('期望入住日期', moveIn)))),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '收入与客源渠道')),
      h('div.card-body', h('div.form-grid', field('税前月收入', income, { hint: '用于计算月收入与租金比例' }), field('工作单位', employer), field('获知渠道', source))),
    ),
    h(
      'div.form-actions',
      h('div.spacer'),
      h('a.btn', { href: existing ? `#/applicants/${existing.id}` : '#/applicants' }, '取消'),
      h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : '添加申请人'),
    ),
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!first.value.trim() && !last.value.trim()) {
      error.hidden = false;
      first.focus();
      return;
    }
    const unit = place.unitId ? lookup.unit(place.unitId) : null;
    const rec = store.put('applicants', {
      ...a,
      firstName: first.value.trim(),
      lastName: last.value.trim(),
      email: email.value.trim(),
      phone: phone.value.trim(),
      propertyId: unit?.propertyId || place.propertyId || null,
      unitId: unit?.id || null,
      appliedOn: applied.value || app.today(),
      moveIn: moveIn.value || null,
      income: income.cents || 0,
      employer: employer.value.trim(),
      source: source.value || null,
    });
    saved = true;
    toast(existing ? '申请人信息已更新' : `已添加 ${personName(rec)}`);
    navigate(`/applicants/${rec.id}`);
  });

  const initial = snapshot();
  const title = existing ? `编辑 ${personName(existing)}` : '新建申请人';
  return {
    node: h('div.page.narrow', pageHeader({ title, crumbs: [{ label: '租房申请人', href: '#/applicants' }] }), form),
    title,
    dirty: () => !saved && snapshot() !== initial,
  };
}
