/** Create or edit a tenant. `?leaseId=` adds the new tenant to that lease. */
import { h } from '../../ui/dom.js';
import { app, lookup } from '../../app.js';
import { pageHeader, field, textInput, textarea, emptyState } from '../../ui/components.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { personName } from '../../core/format.js';
import { newId } from '../../core/ids.js';
import { listEditor } from '../common.js';
import { rowsEditor, cleanRows, safeNext } from './form-parts.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('tenants', ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h('div.page', emptyState({ icon: 'users', title: '未找到该租户', text: '该租户可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/tenants' }, '返回租户列表')] }));
  }
  const lease = !existing && ctx.query.leaseId ? store.get('leases', ctx.query.leaseId) : null;
  const draft = existing ? structuredClone(existing) : { firstName: '', lastName: '', company: '', emails: [], phones: [], dob: '', emergency: {}, vehicles: [], pets: [] };
  draft.emergency ??= {};
  draft.vehicles = [...(draft.vehicles || [])];
  draft.pets = [...(draft.pets || [])];
  let saved = false;

  const first = textInput({ name: 'firstName', value: draft.firstName, autocomplete: 'off', autofocus: !existing || null });
  const last = textInput({ name: 'lastName', value: draft.lastName, autocomplete: 'off' });
  const company = textInput({ name: 'company', value: draft.company, autocomplete: 'off' });
  const dob = textInput({ name: 'dob', type: 'date', value: draft.dob || '' });
  const emails = listEditor({ values: draft.emails || [], type: 'email', label: '电子邮箱', addLabel: '添加邮箱' });
  const phones = listEditor({ values: draft.phones || [], type: 'tel', label: '电话', addLabel: '添加电话' });
  const eName = textInput({ value: draft.emergency.name || '' });
  const ePhone = textInput({ type: 'tel', value: draft.emergency.phone || '' });
  const eRel = textInput({ value: draft.emergency.relation || '', placeholder: '例如：父母' });
  const note = existing ? null : textarea({ rows: 3, placeholder: '供团队参考的补充说明' });
  const nameError = h('span.error-text', { role: 'alert', hidden: true }, '请输入名、姓或公司名称。');

  const personal = h(
    'section.card',
    h('div.card-head', h('h2.grow', '租户信息')),
    h(
      'div.card-body.stack',
      h('div.form-grid', field('名', first), field('姓', last), field('公司', company, { hint: '商业租户填写' }), field('出生日期', dob)),
      nameError,
    ),
  );
  const contact = h('section.card', h('div.card-head', h('h2.grow', '联系方式')), h('div.card-body.form-grid', field('电子邮箱', emails), field('电话', phones)));
  const emergency = h(
    'section.card',
    h('div.card-head', h('h2.grow', '紧急联系人')),
    h('div.card-body.form-grid', field('姓名', eName), field('电话', ePhone), field('关系', eRel)),
  );
  const extras = h(
    'section.card',
    h('div.card-head', h('h2.grow', '车辆与宠物')),
    h(
      'div.card-body.stack',
      h('div', h('div.field-label', '车辆'), rowsEditor(draft.vehicles, [{ key: 'make', label: '品牌' }, { key: 'model', label: '型号' }, { key: 'color', label: '颜色' }, { key: 'plate', label: '车牌号' }], { noun: '车辆', addLabel: '添加车辆' })),
      h('div', h('div.field-label', '宠物'), rowsEditor(draft.pets, [{ key: 'name', label: '名称' }, { key: 'type', label: '类型', placeholder: '例如：犬类' }, { key: 'notes', label: '备注' }], { noun: '宠物', addLabel: '添加宠物' })),
    ),
  );
  const notesCard = note ? h('section.card', h('div.card-head', h('h2.grow', '备注')), h('div.card-body', field('内部备注', note, { hint: '仅团队成员可见' }))) : null;

  const back = existing ? `#/tenants/${existing.id}` : lease ? `#/leases/${lease.id}` : '#/tenants';
  const form = h(
    'form.rn-form',
    { novalidate: true },
    lease ? h('div.notice.accent', h('span', `该租户将被添加到租约「${lookup.leaseLabel(lease)}」中。`)) : null,
    h('div.rn-form-cols', h('div.stack', personal, contact, notesCard), h('div.stack', emergency, extras)),
    h('div.rn-form-actions', h('div.spacer'), h('a.btn', { href: back }, '取消'), h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : lease ? '添加租户到租约' : '保存租户')),
  );

  const snapshot = () => JSON.stringify([first.value, last.value, company.value, dob.value, emails.values, phones.values, eName.value, ePhone.value, eRel.value, draft.vehicles, draft.pets, note?.value]);
  const initial = snapshot();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!first.value.trim() && !last.value.trim() && !company.value.trim()) {
      nameError.hidden = false;
      first.setAttribute('aria-invalid', 'true');
      first.focus();
      return;
    }
    const emergencyRec = { name: eName.value.trim(), phone: ePhone.value.trim(), relation: eRel.value.trim() };
    const rec = {
      ...draft,
      firstName: first.value.trim(),
      lastName: last.value.trim(),
      company: company.value.trim(),
      dob: dob.value || '',
      emails: emails.values,
      phones: phones.values,
      emergency: Object.values(emergencyRec).some(Boolean) ? emergencyRec : {},
      vehicles: cleanRows(draft.vehicles),
      pets: cleanRows(draft.pets),
    };
    if (note?.value.trim()) rec.notes = [{ id: newId(), text: note.value.trim(), at: new Date().toISOString(), by: app.user?.username || '' }];
    const t = store.put('tenants', rec);
    if (lease && !(lease.tenantIds || []).includes(t.id)) store.patch('leases', lease.id, (l) => ((l.tenantIds = [...(l.tenantIds || []), t.id]), l));
    saved = true;
    toast(existing ? '租户信息已保存' : lease ? `已将 ${personName(t)} 添加到租约` : `已添加租户 ${personName(t)}`);
    const next = safeNext(ctx.query.next);
    if (next) navigate(`${next}${next.includes('?') ? '&' : '?'}tenantId=${t.id}`);
    else navigate(lease ? `/leases/${lease.id}` : `/tenants/${t.id}`);
  });

  const title = existing ? `编辑 ${personName(existing)}` : '新建租户';
  return {
    node: h('div.page', pageHeader({ title, crumbs: [{ label: '租户', href: '#/tenants' }, ...(existing ? [{ label: personName(existing), href: `#/tenants/${existing.id}` }] : [])] }), form),
    title,
    dirty: () => !saved && snapshot() !== initial,
  };
}
