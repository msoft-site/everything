/**
 * Create or edit a contact: a full-page form split into sections, with a
 * section index on wide screens and a sticky action bar.
 */
import '../styles/contacts.css';
import { h, uniqueId, debounce } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { field, textInput, textarea, select, segmented, moneyInput, tagInput, recordPicker, emptyState } from '../ui/components.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { contactName, contactSortName } from '../core/format.js';
import { conflictSearch } from '../core/matters.js';
import { looksLikeEmail } from '../core/contacts-io.js';
import { allContactTags } from './contacts-shared.js';
import { customFieldInputs } from './custom-fields.js';

const EMAIL_TYPES = ['work', 'personal', 'other'];
const PHONE_TYPES = ['mobile', 'work', 'home', 'fax', 'other'];
const ADDRESS_TYPES = ['work', 'home', 'billing', 'other'];
const PREFIXES = ['', 'Mr.', 'Ms.', 'Mrs.', 'Mx.', 'Dr.', 'Hon.', 'Prof.'];
const TYPE_LABELS = { work: '工作', personal: '个人', mobile: '手机', home: '家庭', fax: '传真', billing: '账单', other: '其他' };
const PREFIX_LABELS = { '': '无', 'Mr.': '先生', 'Ms.': '女士', 'Mrs.': '太太', 'Mx.': '先生/女士', 'Dr.': '博士', 'Hon.': '法官/阁下', 'Prof.': '教授' };

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('contacts', ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h(
      'div.page',
      emptyState({ icon: 'search', title: '未找到该联系人', text: '该联系人可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/contacts' }, '返回联系人列表')] }),
    );
  }
  const src = existing ? structuredClone(existing) : {};
  let type = src.type || (ctx.query.type === 'company' ? 'company' : 'person');
  const prefill = String(ctx.query.name || '').trim();
  let saved = false;

  // ---- Identity ----
  const prefix = select({ name: 'prefix', value: src.prefix || '', options: PREFIXES.map((p) => ({ value: p, label: PREFIX_LABELS[p] || p })) });
  const nameParts = prefill.split(/\s+/);
  const first = textInput({
    name: 'firstName',
    value: src.firstName ?? (type === 'person' && nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : type === 'person' ? prefill : ''),
    autocomplete: 'given-name',
  });
  const middle = textInput({ name: 'middleName', value: src.middleName || '', autocomplete: 'additional-name' });
  const last = textInput({ name: 'lastName', value: src.lastName ?? (type === 'person' && nameParts.length > 1 ? nameParts[nameParts.length - 1] : ''), autocomplete: 'family-name' });
  const companyName = textInput({ name: 'companyName', value: src.type === 'company' ? src.companyName || '' : type === 'company' ? prefill : '', autocomplete: 'organization' });
  const jobTitle = textInput({ name: 'jobTitle', value: src.jobTitle || '', autocomplete: 'organization-title' });
  const companies = () =>
    store
      .all('contacts')
      .filter((c) => c.type === 'company' && c.id !== src.id)
      .sort((a, b) => contactSortName(a).localeCompare(contactSortName(b)));
  // "Add person" on a company's page links the new person to it.
  const presetCompany = !existing && store.get('contacts', ctx.query.company)?.type === 'company' ? ctx.query.company : '';
  const companyPicker = recordPicker({
    name: 'companyId',
    value: src.type !== 'company' ? src.companyId || presetCompany : '',
    label: '所属公司',
    placeholder: '查找或添加公司',
    getItems: companies,
    labelOf: (c) => (c ? contactName(c) : ''),
    footerAction: {
      label: (q) => (q.trim() ? `添加公司“${q.trim()}”` : '输入公司名称以添加'),
      run: (q) => {
        const n = q.trim();
        if (!n) return null;
        const rec = store.put('contacts', { type: 'company', companyName: n, emails: [], phones: [], addresses: [], tags: [] });
        toast(`已将 ${n} 添加到联系人`);
        return rec;
      },
    },
  });
  // A person imported with a company typed as text keeps that text until linked.
  const legacyCompany = src.type !== 'company' && !src.companyId && src.companyName ? h('p.hint.subtle', `导入的公司名称：${src.companyName}。请在上方选择或添加以建立关联。`) : null;

  const personFields = h(
    'div.form-grid',
    field('称谓', prefix, { cls: 'f-prefix' }),
    field('名', first),
    field('中间名', middle),
    field('姓', last),
    field('职位', jobTitle),
    h('div.field', h('label', { for: '' }, '所属公司'), companyPicker, legacyCompany),
  );
  // Label the company picker's input properly.
  const companyLabel = personFields.querySelector('.field:last-child > label');
  companyPicker.id = uniqueId('f');
  companyLabel.setAttribute('for', companyPicker.id);
  const companyFields = h('div.form-grid', field('公司名称', companyName, { required: true, span: 2 }));
  const nameError = h('p.error-text', { role: 'alert', hidden: true });
  const dupNotice = h('div', { 'aria-live': 'polite' });

  const typeSeg = segmented({
    label: '联系人类型',
    value: type,
    items: [
      { value: 'person', label: '个人', icon: 'user' },
      { value: 'company', label: '公司', icon: 'building' },
    ],
    onChange: (v) => {
      type = v;
      syncType();
      checkDuplicates();
      if (!existing) heading.textContent = type === 'company' ? '新建公司' : '新建联系人';
    },
  });
  function syncType() {
    personFields.hidden = type !== 'person';
    companyFields.hidden = type !== 'company';
    nameError.hidden = true;
  }
  syncType();

  // ---- Repeating rows (emails, phones, addresses) ----
  function rowList({ key, items, blank, types, renderInputs, addLabel, emptyText }) {
    let list = items.length ? items.map((x) => ({ ...x })) : [];
    const radioName = uniqueId(`${key}-primary`);
    const wrap = h('div.multi');
    function draw() {
      if (list.length && !list.some((x) => x.primary)) list[0].primary = true;
      wrap.replaceChildren(
        list.length
          ? h(
              'div.multi-rows',
              list.map((item, i) => row(item, i)),
            )
          : h('p.subtle.small', emptyText),
        h('button.btn.sm.ghost.add-row', { type: 'button', onClick: () => add() }, icon('plus', 15), addLabel),
      );
    }
    function row(item, i) {
      const typeSel = select({
        value: item.type || types[0],
        options: types.map((t) => ({ value: t, label: TYPE_LABELS[t] || t })),
        'aria-label': `${addLabel.replace('添加', '')} ${i + 1} 类型`,
        cls: 'multi-type',
      });
      typeSel.addEventListener('change', () => (item.type = typeSel.value));
      const radio = h('input', { type: 'radio', name: radioName, checked: !!item.primary, 'aria-label': `主要${addLabel.replace('添加', '')}` });
      radio.addEventListener('change', () => list.forEach((x) => (x.primary = x === item)));
      return h(
        'div.multi-row',
        renderInputs(item, i),
        typeSel,
        h('label.check.multi-primary', radio, h('span', '主要')),
        h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除${addLabel.replace('添加', '')} ${i + 1}`, title: '移除', onClick: () => remove(item) }, icon('trash', 15)),
      );
    }
    function add() {
      list.push({ ...blank(), type: types[0], primary: !list.length });
      draw();
      wrap.querySelectorAll('.multi-row')[list.length - 1]?.querySelector('input')?.focus();
    }
    function remove(item) {
      list = list.filter((x) => x !== item);
      draw();
      wrap.querySelector('.add-row')?.focus();
    }
    draw();
    return { node: wrap, get: () => list };
  }

  const emails = rowList({
    key: 'email',
    items: src.emails || [],
    blank: () => ({ address: '' }),
    types: EMAIL_TYPES,
    addLabel: '添加邮箱',
    emptyText: '暂无电子邮箱。',
    renderInputs: (item, i) => {
      const input = textInput({ type: 'email', value: item.address || '', placeholder: 'name@example.com', 'aria-label': `电子邮箱 ${i + 1}`, autocomplete: 'email', cls: 'multi-main' });
      input.addEventListener('input', () => {
        item.address = input.value;
        input.removeAttribute('aria-invalid');
      });
      input.addEventListener('blur', () => input.toggleAttribute('aria-invalid', !!input.value.trim() && !looksLikeEmail(input.value)));
      return input;
    },
  });
  const phones = rowList({
    key: 'phone',
    items: src.phones || [],
    blank: () => ({ number: '' }),
    types: PHONE_TYPES,
    addLabel: '添加电话',
    emptyText: '暂无电话号码。',
    renderInputs: (item, i) => {
      const input = textInput({ type: 'tel', value: item.number || '', placeholder: '138-0000-0000', 'aria-label': `电话号码 ${i + 1}`, autocomplete: 'tel', cls: 'multi-main' });
      input.addEventListener('input', () => (item.number = input.value));
      return input;
    },
  });
  const addresses = rowList({
    key: 'address',
    items: src.addresses || [],
    blank: () => ({ street: '', street2: '', city: '', region: '', postal: '', country: '' }),
    types: ADDRESS_TYPES,
    addLabel: '添加地址',
    emptyText: '暂无地址。',
    renderInputs: (item, i) => {
      const n = i + 1;
      const inp = (key, label, ac, cls) => {
        const el = textInput({ value: item[key] || '', placeholder: label, 'aria-label': `地址 ${n} ${label}`, autocomplete: ac, cls });
        el.addEventListener('input', () => (item[key] = el.value));
        return el;
      };
      return h(
        'div.addr-grid.multi-main',
        inp('street', '街道地址', 'address-line1', 'addr-street'),
        inp('street2', '单元、室号或楼层', 'address-line2', 'addr-street'),
        inp('city', '城市', 'address-level2'),
        inp('region', '省/州', 'address-level1'),
        inp('postal', '邮政编码', 'postal-code'),
        inp('country', '国家/地区', 'country-name'),
      );
    },
  });

  // ---- Other details ----
  const website = textInput({ name: 'website', type: 'url', value: src.website || '', placeholder: 'https://', autocomplete: 'url' });
  const dob = textInput({ name: 'dob', type: 'date', value: src.dob || '' });
  const tags = tagInput({ name: 'tags', tags: src.tags || [], suggestions: allContactTags() });
  const rate = moneyInput({ name: 'rateCents', cents: src.rateCents || 0, placeholder: '律所默认费率' });
  const notes = textarea({ name: 'notes', value: src.notes || '', rows: 5, placeholder: '背景信息、偏好或律所需要了解的其他事项' });
  const dobField = field('出生日期', dob);

  // ---- Duplicate detection ----
  function currentName() {
    return type === 'company'
      ? companyName.value.trim()
      : [first.value, last.value]
          .map((s) => s.trim())
          .filter(Boolean)
          .join(' ');
  }
  const checkDuplicates = debounce(() => {
    const name = currentName();
    if (name.length < 3) return dupNotice.replaceChildren();
    const hits = conflictSearch(name, { contacts: store.all('contacts').filter((c) => c.id !== src.id && c.type === type), matters: [] })
      .filter((r) => r.score >= 60)
      .slice(0, 3);
    dupNotice.replaceChildren(
      hits.length
        ? h(
            'div.notice.warning',
            icon('warning', 16),
            h(
              'span',
              h('strong', hits.length === 1 ? '存在同名或相似名称的联系人：' : '存在多个相似名称的联系人：'),
              hits.map((r, i) => [i ? '、' : '', h('a', { href: `#/contacts/${r.contact.id}`, target: '_blank', rel: 'noopener' }, contactName(r.contact))]),
              '。请确认避免重复创建。',
            ),
          )
        : '',
    );
  }, 250);
  for (const el of [first, last, companyName]) el.addEventListener('input', checkDuplicates);
  if (!existing && prefill) checkDuplicates();

  const custom = customFieldInputs('contact', src.custom);

  // ---- Assemble ----
  const sections = [
    { id: uniqueId('sec'), title: '基本信息', body: h('div.stack', h('div', typeSeg), personFields, companyFields, nameError, dupNotice) },
    { id: uniqueId('sec'), title: '电子邮箱', body: emails.node },
    { id: uniqueId('sec'), title: '电话', body: phones.node },
    { id: uniqueId('sec'), title: '地址', body: addresses.node },
    {
      id: uniqueId('sec'),
      title: '详细信息',
      body: h(
        'div.form-grid',
        field('网站', website),
        dobField,
        field('标签', tags, { span: 2 }),
        field('自定义小时费率', rate, { hint: '当未设置案件或人员费率时，将使用此联系人的费率。' }),
      ),
    },
    custom.count ? { id: uniqueId('sec'), title: '自定义字段', body: custom.node } : null,
    { id: uniqueId('sec'), title: '备注', body: field('备注', notes) },
  ].filter(Boolean);
  // Companies have no date of birth.
  const syncDob = () => (dobField.hidden = type === 'company');
  syncDob();
  typeSeg.addEventListener('click', syncDob);

  const form = h('form.form-page-body', { novalidate: true, 'aria-label': existing ? '编辑联系人' : '新建联系人' });
  form.append(
    h(
      'nav.form-index',
      { 'aria-label': '表单章节' },
      h('div.menu-label', '章节目录'),
      sections.map((s) => h('button.form-index-link', { type: 'button', onClick: () => document.getElementById(s.id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }) }, s.title)),
    ),
    h(
      'div.form-sections',
      sections.map((s) => h('section.card.form-section', { id: s.id, 'aria-labelledby': `${s.id}-h` }, h('div.card-head', h('h2.grow', { id: `${s.id}-h` }, s.title)), h('div.card-body', s.body))),
    ),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    save();
  });

  const cancelHref = existing ? `#/contacts/${existing.id}` : '#/contacts';
  const heading = h('h1', existing ? `编辑 ${contactName(existing)}` : type === 'company' ? '新建公司' : '新建联系人');
  const bar = h(
    'div.form-bar',
    h(
      'div.grow',
      h(
        'nav.crumbs',
        { 'aria-label': '面包屑导航' },
        h('a', { href: '#/contacts' }, '联系人'),
        icon('chevron-right', 14),
        existing ? h('a', { href: `#/contacts/${existing.id}` }, contactName(existing)) : null,
      ),
      heading,
    ),
    h('a.btn', { href: cancelHref }, '取消'),
    h('button.btn.primary', { type: 'submit', form: (form.id = uniqueId('contact-form')) }, icon('save', 16), existing ? '保存更改' : '创建联系人'),
  );

  function collect() {
    const clean = (list, key) => list.filter((x) => String(x[key] || '').trim()).map((x) => ({ ...x, [key]: String(x[key]).trim() }));
    const addrs = addresses
      .get()
      .filter((a) => ['street', 'street2', 'city', 'region', 'postal', 'country'].some((k) => String(a[k] || '').trim()))
      .map((a) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])));
    const fixPrimary = (list) => (list.length && !list.some((x) => x.primary) ? list.map((x, i) => ({ ...x, primary: i === 0 })) : list);
    const isPerson = type === 'person';
    return {
      ...src,
      type,
      prefix: isPerson ? prefix.value : '',
      firstName: isPerson ? first.value.trim() : '',
      middleName: isPerson ? middle.value.trim() : '',
      lastName: isPerson ? last.value.trim() : '',
      jobTitle: isPerson ? jobTitle.value.trim() : '',
      companyId: isPerson ? companyPicker.value || null : null,
      companyName: isPerson ? (companyPicker.value ? '' : src.companyName || '') : companyName.value.trim(),
      emails: fixPrimary(clean(emails.get(), 'address')),
      phones: fixPrimary(clean(phones.get(), 'number')),
      addresses: fixPrimary(addrs),
      website: website.value.trim(),
      dob: isPerson ? dob.value : '',
      tags: tags.tags,
      rateCents: rate.cents || null,
      notes: notes.value.trim(),
      custom: custom.read(),
    };
  }
  const initial = JSON.stringify(collect());

  function save() {
    const rec = collect();
    nameError.hidden = true;
    if (type === 'person' && !rec.firstName && !rec.lastName) {
      nameError.textContent = '请输入名字或姓氏。';
      nameError.hidden = false;
      first.setAttribute('aria-invalid', 'true');
      first.focus();
      return;
    }
    if (type === 'company' && !rec.companyName) {
      companyName.setAttribute('aria-invalid', 'true');
      companyName.focus();
      return;
    }
    const badEmail = rec.emails.find((e) => !looksLikeEmail(e.address));
    if (badEmail) {
      const input = [...form.querySelectorAll('input[type=email]')].find((i) => i.value.trim() === badEmail.address);
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
      toast(`“${badEmail.address}”不是有效的电子邮箱地址。`, { type: 'error' });
      return;
    }
    const out = store.put('contacts', rec);
    saved = true;
    toast(existing ? '联系人已更新' : `已将 ${contactName(out)} 添加到联系人`);
    navigate(`/contacts/${out.id}`);
  }

  return {
    title: existing ? `编辑 ${contactName(existing)}` : '新建联系人',
    node: h('div.page.form-page.contact-form', bar, form),
    dirty: () => !saved && JSON.stringify(collect()) !== initial,
  };
}
