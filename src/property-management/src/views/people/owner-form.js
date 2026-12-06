/** Create or edit a rental owner. `?next=` returns to the page that asked (e.g. a property form). */
import { h } from '../../ui/dom.js';
import { app } from '../../app.js';
import { pageHeader, field, textInput, textarea, segmented, emptyState } from '../../ui/components.js';
import { formDialog } from '../../ui/dialog.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { displayName } from '../../core/format.js';
import { newId } from '../../core/ids.js';
import { listEditor, addressFields } from '../common.js';
import { safeNext } from './form-parts.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('owners', ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h('div.page', emptyState({ icon: 'briefcase', title: '未找到该业主', text: '该业主可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/owners' }, '返回业主列表')] }));
  }
  const draft = existing ? structuredClone(existing) : { kind: 'person', firstName: '', lastName: '', company: '', emails: [], phones: [], address: {}, managementFee: '', agreementStart: '', agreementEnd: '' };
  let kind = draft.kind || 'person';
  let saved = false;

  const first = textInput({ value: draft.firstName || '', autofocus: !existing || null });
  const last = textInput({ value: draft.lastName || '' });
  const company = textInput({ value: draft.company || '', autocomplete: 'organization' });
  const emails = listEditor({ values: draft.emails || [], type: 'email', label: '电子邮箱', addLabel: '添加邮箱' });
  const phones = listEditor({ values: draft.phones || [], type: 'tel', label: '电话', addLabel: '添加电话' });
  const addr = addressFields(draft.address || {});
  const fee = textInput({ type: 'number', min: 0, max: 100, step: 'any', value: draft.managementFee ?? '', cls: 'num' });
  const aStart = textInput({ type: 'date', value: draft.agreementStart || '' });
  const aEnd = textInput({ type: 'date', value: draft.agreementEnd || '' });
  const note = existing ? null : textarea({ rows: 3, placeholder: '供团队参考的补充说明' });
  const nameError = h('span.error-text', { role: 'alert', hidden: true }, '请输入姓名或公司名称。');

  const companyField = field('公司名称', company);
  const nameGrid = h('div.form-grid');
  const paintKind = () => {
    nameGrid.replaceChildren(
      ...(kind === 'company' ? [h('div.span-2', companyField), field('联系人名', first), field('联系人姓', last)] : [field('名', first), field('姓', last), h('div.span-2', field('公司（选填）', company))]),
    );
  };
  paintKind();

  const who = h(
    'section.card',
    h('div.card-head', h('h2.grow', '业主信息')),
    h(
      'div.card-body.stack',
      segmented({
        label: '业主类型',
        value: kind,
        items: [
          { value: 'person', label: '个人', icon: 'user' },
          { value: 'company', label: '公司', icon: 'building' },
        ],
        onChange: (v) => {
          kind = v;
          paintKind();
        },
      }),
      nameGrid,
      nameError,
    ),
  );
  const contact = h('section.card', h('div.card-head', h('h2.grow', '联系方式')), h('div.card-body.stack', h('div.form-grid', field('电子邮箱', emails), field('电话', phones)), h('div.form-grid', ...addr.node)));
  const agreement = h(
    'section.card',
    h('div.card-head', h('h2.grow', '委托管理协议')),
    h('div.card-body.form-grid', withSuffix(field('管理费比例', fee, { hint: '按实收租金的百分比计取' }), fee, '%'), h('div'), field('协议开始日期', aStart), field('协议结束日期', aEnd)),
  );
  const noteCard = note ? h('section.card', h('div.card-head', h('h2.grow', '备注')), h('div.card-body', field('内部备注', note, { hint: '仅团队成员可见' }))) : null;

  const next = safeNext(ctx.query.next);
  const back = existing ? `#/owners/${existing.id}` : next ? `#${next}` : '#/owners';
  const form = h(
    'form.rn-form',
    { novalidate: true },
    h('div.rn-form-cols', h('div.stack', who, contact), h('div.stack', agreement, noteCard)),
    h('div.rn-form-actions', h('div.spacer'), h('a.btn', { href: back }, '取消'), h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : '保存业主')),
  );

  const snapshot = () => JSON.stringify([kind, first.value, last.value, company.value, emails.values, phones.values, addr.value(), fee.value, aStart.value, aEnd.value, note?.value]);
  const initial = snapshot();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const needCompany = kind === 'company';
    if (needCompany ? !company.value.trim() : !first.value.trim() && !last.value.trim() && !company.value.trim()) {
      nameError.textContent = needCompany ? '请输入公司名称。' : '请输入姓名。';
      nameError.hidden = false;
      (needCompany ? company : first).setAttribute('aria-invalid', 'true');
      (needCompany ? company : first).focus();
      return;
    }
    if (aStart.value && aEnd.value && aEnd.value < aStart.value) {
      toast('协议结束日期不能早于开始日期。', { type: 'error' });
      aEnd.focus();
      return;
    }
    const rec = {
      ...draft,
      kind,
      firstName: first.value.trim(),
      lastName: last.value.trim(),
      company: company.value.trim(),
      emails: emails.values,
      phones: phones.values,
      address: addr.value(),
      managementFee: fee.value === '' ? null : Math.max(0, Math.min(100, Number(fee.value) || 0)),
      agreementStart: aStart.value || '',
      agreementEnd: aEnd.value || '',
    };
    if (note?.value.trim()) rec.notes = [{ id: newId(), text: note.value.trim(), at: new Date().toISOString(), by: app.user?.username || '' }];
    const o = store.put('owners', rec);
    saved = true;
    toast(existing ? '业主信息已保存' : `已添加业主 ${displayName(o)}`);
    if (next) navigate(`${next}${next.includes('?') ? '&' : '?'}ownerId=${o.id}`);
    else navigate(`/owners/${o.id}`);
  });

  const title = existing ? `编辑 ${displayName(existing)}` : '新建业主';
  return {
    node: h('div.page', pageHeader({ title, crumbs: [{ label: '业主', href: '#/owners' }, ...(existing ? [{ label: displayName(existing), href: `#/owners/${existing.id}` }] : [])] }), form),
    title,
    dirty: () => !saved && snapshot() !== initial,
  };
}

/** Put a unit label ("%") after an input that is already inside a field. */
export function withSuffix(fieldNode, input, suffix) {
  const wrap = h('div.input-affix.rn-suffix');
  input.replaceWith(wrap);
  wrap.append(input, h('span.affix-end', { 'aria-hidden': 'true' }, suffix));
  return fieldNode;
}

/** Add a rental owner without leaving the current form. Resolves the owner or null. */
export async function quickOwnerDialog() {
  let created = null;
  await formDialog({
    title: '新建业主',
    submitLabel: '添加业主',
    body: h(
      'div.form-grid',
      field('名', textInput({ name: 'firstName' })),
      field('姓', textInput({ name: 'lastName' })),
      field('公司', textInput({ name: 'company', autocomplete: 'organization' }), { span2: true, hint: '若为公司业主，姓名可留空' }),
      field('电子邮箱', textInput({ name: 'email', type: 'email' })),
      field('电话', textInput({ name: 'phone', type: 'tel' })),
    ),
    onSubmit: (fd, form) => {
      const g = (k) => String(fd.get(k) || '').trim();
      if (!g('firstName') && !g('lastName') && !g('company')) {
        form.querySelector('[name=firstName]').setAttribute('aria-invalid', 'true');
        form.querySelector('[name=firstName]').focus();
        toast('请输入姓名或公司名称。', { type: 'error' });
        return false;
      }
      created = app.store.put('owners', {
        kind: !g('firstName') && !g('lastName') ? 'company' : 'person',
        firstName: g('firstName'),
        lastName: g('lastName'),
        company: g('company'),
        emails: g('email') ? [g('email')] : [],
        phones: g('phone') ? [g('phone')] : [],
        address: {},
      });
      toast(`已添加业主 ${displayName(created)}`);
      return created;
    },
  });
  return created;
}
