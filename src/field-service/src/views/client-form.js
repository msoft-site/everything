/** Create or edit a client, plus a compact "quick add" dialog. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { pageHeader, field, textInput, textarea, select } from '../ui/components.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { formDialog } from '../ui/dialog.js';
import { newId } from '../core/ids.js';
import { clientName, docLabel } from '../core/format.js';
import { applyEdits } from '../core/workflow.js';

const PHONE_LABELS = ['主要', '手机', '工作', '住宅', '其他'];
const EMAIL_LABELS = ['主要', '工作', '个人', '财务', '其他'];
const TITLES = ['', '先生', '女士', '太太', '博士'];

function blankClient() {
  return {
    title: '',
    firstName: '',
    lastName: '',
    company: '',
    useCompanyName: false,
    phones: [{ label: '主要', number: '' }],
    emails: [{ label: '主要', address: '' }],
    properties: [{ id: newId(), street1: '', street2: '', city: '', region: '', postal: '', country: '' }],
    billingSame: true,
    billing: { street1: '', street2: '', city: '', region: '', postal: '', country: '' },
    leadSource: '',
    tags: [],
    notes: '',
  };
}

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('clients', ctx.params.id) : null;
  if (ctx.params.id && !existing) return h('div.page', pageHeader({ title: '未找到该客户' }), h('a.btn', { href: '#/clients' }, '返回客户列表'));
  const draft = existing ? structuredClone(existing) : blankClient();
  if (!draft.properties?.length) draft.properties = [{ id: newId(), street1: '', street2: '', city: '', region: '', postal: '', country: '' }];
  draft.billing ??= { street1: '', street2: '', city: '', region: '', postal: '', country: '' };
  if (draft.billingSame === undefined) draft.billingSame = true;
  if (!draft.phones?.length) draft.phones = [{ label: '主要', number: '' }];
  if (!draft.emails?.length) draft.emails = [{ label: '主要', address: '' }];
  let saved = false;

  const form = h('form.doc-form', { novalidate: true });
  const bind = (obj, key, input) => {
    input.addEventListener('input', () => {
      obj[key] = input.type === 'checkbox' ? input.checked : input.value;
    });
    return input;
  };

  // ---- Details -------------------------------------------------------------
  const first = bind(draft, 'firstName', textInput({ value: draft.firstName, autocomplete: 'given-name', autofocus: !existing || null }));
  const last = bind(draft, 'lastName', textInput({ value: draft.lastName, autocomplete: 'family-name' }));
  const company = bind(draft, 'company', textInput({ value: draft.company, autocomplete: 'organization' }));
  const title = bind(draft, 'title', select({ value: draft.title, options: TITLES.map((t) => ({ value: t, label: t || '无' })) }));
  const useCompany = h('input', { type: 'checkbox', checked: !!draft.useCompanyName });
  bind(draft, 'useCompanyName', useCompany);
  const nameError = h('span.error-text', { role: 'alert', hidden: true }, '请填写姓名或公司名称。');
  for (const el of [first, last, company]) el.addEventListener('input', () => el.value.trim() && (nameError.hidden = true));

  const details = h(
    'section.card',
    h('div.card-head', h('h2.grow', '客户信息')),
    h(
      'div.card-body.stack',
      h(
        'div.form-grid.client-name-grid',
        field('称谓', title),
        field('名', first),
        field('姓', last),
      ),
      h('div.form-grid', field('公司名称', company, { span2: true })),
      h('label.check', useCompany, '使用公司名称作为主要显示名称'),
      nameError,
    ),
  );

  // ---- Contact ---------------------------------------------------------------
  function repeatList(list, { labels, key, placeholder, type, addLabel, autocomplete }) {
    const wrap = h('div.repeat-group');
    const noun = addLabel.replace(/^添加/, '');
    const draw = () => {
      wrap.replaceChildren(
        ...list.map((entry, i) => {
          const sel = select({ value: entry.label, options: labels, 'aria-label': `第 ${i + 1} 个${noun}类型` });
          sel.addEventListener('change', () => (entry.label = sel.value));
          const inp = textInput({ value: entry[key], placeholder, type, autocomplete, 'aria-label': `第 ${i + 1} 个${noun}` });
          inp.addEventListener('input', () => (entry[key] = inp.value));
          return h(
            'div.repeat-row',
            sel,
            inp,
            h(
              'button.icon-btn',
              {
                type: 'button',
                'aria-label': `移除第 ${i + 1} 个${noun}`,
                disabled: list.length === 1 || null,
                onClick: () => {
                  list.splice(i, 1);
                  draw();
                  wrap.querySelectorAll('input')[Math.min(i, list.length - 1)]?.focus();
                },
              },
              icon('x', 16),
            ),
          );
        }),
        h(
          'div',
          h(
            'button.btn.sm.ghost',
            {
              type: 'button',
              onClick: () => {
                list.push({ label: labels[1] || labels[0], [key]: '' });
                draw();
                wrap.querySelectorAll('input')[list.length - 1]?.focus();
              },
            },
            icon('plus', 14),
            addLabel,
          ),
        ),
      );
    };
    draw();
    return wrap;
  }

  // Keep a source no longer in Settings (or from an import) selectable, so it is shown and kept.
  const sources = [...new Set([...(store.state.settings.leadSources || []), draft.leadSource].filter(Boolean))];
  const leadSource = bind(draft, 'leadSource', select({ value: draft.leadSource || '', options: [{ value: '', label: '未指定' }, ...sources.map((s) => ({ value: s, label: s }))] }));

  const contact = h(
    'section.card',
    h('div.card-head', h('h2.grow', '联系方式')),
    h(
      'div.card-body.stack',
      h('div.field', h('span.field-label', '联系电话'), repeatList(draft.phones, { labels: PHONE_LABELS, key: 'number', placeholder: '138-0000-0000', type: 'tel', addLabel: '添加电话', autocomplete: 'tel' })),
      h('div.field', h('span.field-label', '电子邮箱'), repeatList(draft.emails, { labels: EMAIL_LABELS, key: 'address', placeholder: 'name@example.com', type: 'email', addLabel: '添加邮箱', autocomplete: 'email' })),
      h('div.form-grid', field('客户来源', leadSource), field('标签', tagInput(draft.tags), { hint: '按回车或逗号添加标签' })),
    ),
  );

  // ---- Properties --------------------------------------------------------------
  function addressFields(obj, prefix) {
    const f = (label, key, opts = {}) => field(label, bind(obj, key, textInput({ value: obj[key] || '', autocomplete: opts.ac ? `${prefix} ${opts.ac}` : 'off' })), { span2: !!opts.span2 });
    return h(
      'div.form-grid',
      f('地址 1', 'street1', { span2: true, ac: 'address-line1' }),
      f('地址 2（楼层/单元）', 'street2', { span2: true, ac: 'address-line2' }),
      f('城市', 'city', { ac: 'address-level2' }),
      f('省 / 州', 'region', { ac: 'address-level1' }),
      f('邮政编码', 'postal', { ac: 'postal-code' }),
      f('国家 / 地区', 'country', { ac: 'country-name' }),
    );
  }

  const propsWrap = h('div.stack');
  const drawProps = () => {
    propsWrap.replaceChildren(
      ...draft.properties.map((p, i) =>
        h(
          'div.stack',
          draft.properties.length > 1
            ? h(
                'div.row',
                h('span.form-section-title.grow', icon('pin', 16), `服务地点 ${i + 1}`),
                h(
                  'button.btn.sm.ghost.subtle-danger',
                  {
                    type: 'button',
                    'aria-label': `移除服务地点 ${i + 1}`,
                    onClick: () => {
                      draft.properties.splice(i, 1);
                      drawProps();
                      focusProperty(Math.min(i, draft.properties.length - 1));
                    },
                  },
                  '移除',
                ),
              )
            : null,
          addressFields(p, 'section-prop' + i + ' shipping'),
        ),
      ),
      h(
        'div',
        h(
          'button.btn.sm',
          {
            type: 'button',
            onClick: () => {
              draft.properties.push({ id: newId(), street1: '', street2: '', city: '', region: '', postal: '', country: '' });
              drawProps();
              focusProperty(draft.properties.length - 1);
            },
          },
          icon('plus', 14),
          '添加另一个服务地点',
        ),
      ),
    );
  };
  // Its first field, so keyboard users carry on where the property is.
  const focusProperty = (i) => propsWrap.children[i]?.querySelector('input')?.focus();
  drawProps();

  const billingSame = h('input', { type: 'checkbox', checked: draft.billingSame !== false });
  const billingFields = h('div', { hidden: draft.billingSame !== false }, addressFields(draft.billing, 'billing'));
  billingSame.addEventListener('change', () => {
    draft.billingSame = billingSame.checked;
    billingFields.hidden = billingSame.checked;
  });

  const props = h(
    'section.card',
    h('div.card-head', h('h2.grow', '服务地点')),
    h('div.card-body.stack', propsWrap, h('hr.divider'), h('label.check', billingSame, '账单地址与服务地点相同'), billingFields),
  );

  const notes = h(
    'section.card',
    h('div.card-head', h('h2.grow', '备注')),
    h('div.card-body', field('内部备注', bind(draft, 'notes', textarea({ value: draft.notes, rows: 3, placeholder: '大门密码、宠物情况、客户偏好等...' })), { hint: '仅团队内部可见' })),
  );

  const actions = h(
    'div.form-actions',
    existing ? null : h('span.subtle.hide-mobile', '保存后即可为该客户创建报价单和工单。'),
    h('div.spacer'),
    h('a.btn', { href: existing ? `#/clients/${existing.id}` : '#/clients' }, '取消'),
    h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : '保存客户'),
  );

  form.append(h('div.client-form-cols', h('div.stack', details, contact), h('div.stack', props, notes)), actions);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!draft.firstName.trim() && !draft.lastName.trim() && !draft.company.trim()) {
      nameError.hidden = false;
      first.setAttribute('aria-invalid', 'true');
      first.focus();
      return;
    }
    const rec = {
      ...draft,
      firstName: draft.firstName.trim(),
      lastName: draft.lastName.trim(),
      company: draft.company.trim(),
      phones: draft.phones.filter((p) => p.number.trim()),
      emails: draft.emails.filter((x) => x.address.trim()),
      properties: draft.properties.filter((p) => ['street1', 'city', 'postal', 'region'].some((k) => (p[k] || '').trim())),
    };
    // A property still used by work cannot go: those records would quietly
    // switch to another address.
    const gone = new Set((existing?.properties || []).map((p) => p.id).filter((id) => !rec.properties.some((p) => p.id === id)));
    if (gone.size) {
      const using = ['requests', 'quotes', 'jobs', 'invoices'].flatMap((c) => store.all(c).filter((r) => r.clientId === existing.id && gone.has(r.propertyId)).map((r) => docLabel(c, r)));
      if (using.length) {
        toast(`您移除的服务地点仍被 ${using[0]}${using.length > 1 ? ` 等 ${using.length} 条记录` : ''}使用，请先将其改绑至其他地址。`, { type: 'error', duration: 8000 });
        return;
      }
    }
    const savedRec = store.put('clients', existing ? applyEdits(store.get('clients', existing.id) || existing, JSON.parse(initial), rec) : rec);
    saved = true;
    toast(existing ? '客户信息已更新' : `已添加 ${clientName(savedRec)}`);
    const next = ctx.query.next;
    navigate(next ? `${next}${next.includes('?') ? '&' : '?'}client=${savedRec.id}` : `/clients/${savedRec.id}`);
  });

  const header = pageHeader({
    title: existing ? `编辑 ${clientName(existing)}` : '新建客户',
    crumbs: [{ label: '客户', href: '#/clients' }, ...(existing ? [{ label: clientName(existing), href: `#/clients/${existing.id}` }] : [])],
  });

  // Snapshot after the form is built: building it may normalize the draft.
  const initial = JSON.stringify(draft);
  return {
    node: h('div.page', header, form),
    title: existing ? `编辑 ${clientName(existing)}` : '新建客户',
    dirty: () => !saved && JSON.stringify(draft) !== initial,
  };
}

/** Chips-style tag editor. Mutates the array. */
export function tagInput(tags) {
  const wrap = h('div.tag-input');
  const input = h('input', { type: 'text', placeholder: tags.length ? '' : '添加标签', 'aria-label': '添加标签', autocomplete: 'off' });
  const draw = () => {
    wrap.replaceChildren(
      ...tags.map((t, i) =>
        h(
          'span.tag',
          t,
          h(
            'button',
            {
              type: 'button',
              'aria-label': `移除标签 ${t}`,
              onClick: () => {
                tags.splice(i, 1);
                draw();
                input.focus();
              },
            },
            icon('x', 12),
          ),
        ),
      ),
      input,
    );
    input.placeholder = tags.length ? '' : '添加标签';
  };
  const commit = () => {
    const v = input.value.replace(/,/g, '').trim();
    if (v && !tags.includes(v)) tags.push(v);
    input.value = '';
    draw();
    input.focus();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Backspace' && !input.value && tags.length) {
      tags.pop();
      draw();
      input.focus();
    }
  });
  input.addEventListener('blur', () => input.value.trim() && commit());
  wrap.addEventListener('click', (e) => e.target === wrap && input.focus());
  draw();
  // Let the field() helper label the inner input, by its own label rather
  // than "Add a tag" (two tag fields on one page would sound the same).
  Object.defineProperty(wrap, 'id', {
    get: () => input.id,
    set: (v) => {
      input.id = v;
      input.removeAttribute('aria-label');
    },
  });
  return wrap;
}

/** Create a client without leaving the current form. Resolves the client or null. */
export async function quickClientDialog(prefill = '') {
  const parts = prefill.trim().split(/\s+/);
  const firstGuess = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '';
  const lastGuess = parts.length > 1 ? parts.at(-1) : '';
  let created = null;
  await formDialog({
    title: '新建客户',
    submitLabel: '创建客户',
    body: h(
      'div.form-grid',
      field('名', textInput({ name: 'firstName', value: firstGuess, autocomplete: 'given-name' })),
      field('姓', textInput({ name: 'lastName', value: lastGuess, autocomplete: 'family-name' })),
      field('公司名称', textInput({ name: 'company', autocomplete: 'organization' }), { span2: true }),
      field('电话', textInput({ name: 'phone', type: 'tel', autocomplete: 'tel' })),
      field('邮箱', textInput({ name: 'email', type: 'email', autocomplete: 'email' })),
      field('详细地址', textInput({ name: 'street1', autocomplete: 'address-line1' }), { span2: true }),
      field('城市', textInput({ name: 'city', autocomplete: 'address-level2' })),
      field('省 / 州', textInput({ name: 'region', autocomplete: 'address-level1' })),
      field('邮政编码', textInput({ name: 'postal', autocomplete: 'postal-code' })),
    ),
    onSubmit: (fd, form) => {
      const g = (k) => String(fd.get(k) || '').trim();
      if (!g('firstName') && !g('lastName') && !g('company')) {
        form.querySelector('[name=firstName]').setAttribute('aria-invalid', 'true');
        form.querySelector('[name=firstName]').focus();
        toast('请填写姓名或公司名称', { type: 'error' });
        return false;
      }
      const hasAddr = g('street1') || g('city');
      created = app.store.put('clients', {
        firstName: g('firstName'),
        lastName: g('lastName'),
        company: g('company'),
        useCompanyName: !g('firstName') && !g('lastName'),
        phones: g('phone') ? [{ label: '主要', number: g('phone') }] : [],
        emails: g('email') ? [{ label: '主要', address: g('email') }] : [],
        properties: hasAddr ? [{ id: newId(), street1: g('street1'), street2: '', city: g('city'), region: g('region'), postal: g('postal'), country: '' }] : [],
        billingSame: true,
        tags: [],
        notes: '',
      });
      toast(`已添加 ${clientName(created)}`);
      return created;
    },
  });
  return created;
}
