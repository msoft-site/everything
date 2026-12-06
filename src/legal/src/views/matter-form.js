/**
 * Create or edit a matter: a sectioned, full-page form with a section index
 * on wide screens and a sticky action bar.
 */
import '../styles/matter.css';
import { h, uniqueId } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, meId } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { field, textInput, textarea, select, moneyInput, checkbox, toggle, tagInput, choiceCards, emptyState } from '../ui/components.js';
import { contactPicker, userSelect, practiceAreaSelect } from './common.js';
import { customFieldInputs } from './custom-fields.js';
import { MATTER_STATUSES, stagesFor } from '../core/settings.js';
import { displayNumber, tasksFromList } from '../core/matters.js';
import { newId } from '../core/ids.js';
import { parseMoney } from '../core/money.js';

export function render(ctx) {
  const store = app.store;
  const s = app.settings();
  const existing = ctx.params.id ? store.get('matters', ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h(
      'div.page',
      emptyState({ icon: 'search', title: '未找到该案件', text: '该案件可能已被删除。', headingLevel: 1, actions: [h('a.btn', { href: '#/matters' }, '返回案件列表')] }),
    );
  }
  const m = existing || {};
  const b = m.billing || { billable: true, method: 'hourly' };
  const today = app.today();

  // ---- Controls ----
  const client = contactPicker({ name: 'clientId', value: m.clientId || ctx.query.client || '', required: true, label: '委托人', placeholder: '查找或新建委托人' });
  const description = textInput({ name: 'description', value: m.description || '', placeholder: '例如：张某诉李某合同纠纷案' });
  const responsible = userSelect({ name: 'responsibleId', value: existing ? m.responsibleId || '' : meId() || '', allowNone: false, required: true });
  const originating = userSelect({ name: 'originatingId', value: existing ? m.originatingId || '' : meId() || '', noneLabel: '无' });
  const staff = userSelect({ name: 'staffId', value: m.staffId || '', noneLabel: '无' });
  const area = practiceAreaSelect({ value: m.practiceAreaId || '', required: true });
  const stageWrap = h('div.field-slot');
  let stage = null;
  const drawStage = () => {
    stage = select({ name: 'stageId', value: m.stageId || '', options: [{ value: '', label: '未设置阶段' }, ...stagesFor(s, area.value).map((x) => ({ value: x.id, label: x.name }))] });
    if (m.stageId && ![...stage.options].some((o) => o.value === m.stageId)) stage.value = '';
    stageWrap.replaceChildren(field('案件阶段', stage));
  };
  area.addEventListener('change', drawStage);
  drawStage();

  let status = m.status || 'open';
  const openDate = textInput({ name: 'openDate', type: 'date', value: m.openDate || today });
  const pendingDate = textInput({ name: 'pendingDate', type: 'date', value: m.pendingDate || today });
  const closedDate = textInput({ name: 'closedDate', type: 'date', value: m.closedDate || today });
  const pendingField = field('待处理日期', pendingDate);
  const closedField = field('结案日期', closedDate);
  const syncStatus = () => {
    pendingField.hidden = status !== 'pending';
    closedField.hidden = status !== 'closed';
  };
  const statusCards = choiceCards({
    name: 'status',
    value: status,
    label: '案件状态',
    options: MATTER_STATUSES.map((x) => ({ value: x.id, label: x.label })),
    onChange: (v) => ((status = v), syncStatus()),
  });
  syncStatus();

  const sol = textInput({ name: 'solDate', type: 'date', value: m.solDate || '' });
  const solDone = checkbox({ name: 'solSatisfied', label: '诉讼时效已满足', checked: !!m.solSatisfied });
  const tags = tagInput({ name: 'tags', tags: m.tags || [], suggestions: [...new Set(store.all('matters').flatMap((x) => x.tags || []))] });
  const clientRef = textInput({ name: 'clientRef', value: m.clientRef || '' });
  const location = textInput({ name: 'location', value: m.location || '' });
  const notes = textarea({ name: 'notes', value: m.notes || '', rows: 3, placeholder: '关于此案件的内部备注' });

  // Related contacts
  let related = (m.related || []).map((r) => ({ ...r }));
  const relatedList = h('div.related-rows');
  function drawRelated() {
    relatedList.replaceChildren(
      ...related.map((r, i) => {
        const picker = contactPicker({ name: `rel_${r.id}`, value: r.contactId, label: `关联联系人 ${i + 1}`, onChange: (v) => (r.contactId = v) });
        const rel = select({
          name: `relType_${r.id}`,
          value: r.relationship || '',
          'aria-label': `关系 ${i + 1}`,
          options: [{ value: '', label: '关系类型' }, ...s.relationships.map((x) => ({ value: x, label: x }))],
        });
        rel.addEventListener('change', () => (r.relationship = rel.value));
        const billTo = checkbox({ name: `relBill_${r.id}`, label: '账单接收人', checked: !!r.billRecipient, onChange: (v) => (r.billRecipient = v) });
        return h(
          'div.related-row',
          h('div.grow', picker),
          rel,
          billTo,
          h('button.icon-btn', { type: 'button', 'aria-label': `移除关联联系人 ${i + 1}`, onClick: () => ((related = related.filter((x) => x !== r)), drawRelated(), addRelated.focus()) }, icon('trash', 16)),
        );
      }),
    );
  }
  drawRelated();
  const addRelated = h(
    'button.btn.sm',
    { type: 'button', onClick: () => (related.push({ id: newId(), contactId: '', relationship: '' }), drawRelated(), relatedList.lastElementChild?.querySelector('input[role=combobox]')?.focus()) },
    icon('plus', 15),
    '添加关联联系人',
  );

  // Billing
  const billable = toggle({ name: 'billable', label: '此案件可计费', checked: b.billable !== false });
  let method = b.method || 'hourly';
  const methodCards = choiceCards({
    name: 'method',
    value: method,
    label: '计费方式',
    options: [
      { value: 'hourly', label: '按小时计费', icon: 'clock' },
      { value: 'flat', label: '固定收费', icon: 'dollar' },
      { value: 'contingency', label: '风险代理', icon: 'percent' },
    ],
    onChange: (v) => ((method = v), syncMethod()),
  });
  const rate = moneyInput({ name: 'rate', cents: b.rateCents || 0, placeholder: '使用各人员默认费率' });
  const flatFee = moneyInput({ name: 'flatFee', cents: b.flatFeeCents || 0 });
  const contingency = textInput({ name: 'contingencyPct', type: 'number', min: '0', max: '100', step: '0.5', value: b.contingencyPct ? String(b.contingencyPct) : '', cls: 'num' });
  const budget = moneyInput({ name: 'budget', cents: b.budgetCents || 0, placeholder: '无预算限制' });
  const rateField = field('自定义小时费率', rate, { hint: '留空则按各经办人员自身的费率计费。' });
  const flatField = field('固定费用金额', flatFee);
  const contField = field('风险代理比例', contingency, { hint: '占追回/获赔金额的百分比' });
  const syncMethod = () => {
    rateField.hidden = method !== 'hourly';
    flatField.hidden = method !== 'flat';
    contField.hidden = method !== 'contingency';
  };
  syncMethod();
  const trustMin = moneyInput({ name: 'trustMin', cents: m.trustMinimumCents || 0 });

  const custom = customFieldInputs('matter', m.custom);

  // Task lists (new matters only)
  const lists = store.all('taskLists');
  const listChecks = lists.map((l) => checkbox({ name: `list_${l.id}`, label: `${l.name}（${(l.items || []).length} 项任务）` }));

  // ---- Sections ----
  const sections = [
    ['client', '委托人', [field('委托人', client, { required: true }), h('div.subtle.small', '输入名称以查找现有联系人或新建联系人。')]],
    [
      'details',
      '案件详情',
      [
        field('案件描述', description, { required: true }),
        h(
          'div.grid-2',
          field('主办律师', responsible, { required: true }),
          field('案源律师', originating),
          field('经办助理', staff),
          field('客户参考号', clientRef),
          field('业务领域', area, { required: true }),
          stageWrap,
          field('地点', location),
        ),
        h('fieldset.field', h('legend', '案件状态'), statusCards),
        h('div.grid-2', field('立案日期', openDate), pendingField, closedField),
        h(
          'div.grid-2',
          field('诉讼时效日期', sol, { hint: '临近时将在日程和提醒中显示。' }),
          h('div.field.sol-check', h('span.field-spacer', { 'aria-hidden': 'true' }), solDone),
        ),
        field('标签', tags),
        field('备注', notes),
      ],
    ],
    ['related', '关联联系人', [h('p.subtle', '对方当事人、对方律师、证人及其他相关方。他们将纳入利益冲突检索范围。'), relatedList, h('div', addRelated)]],
    [
      'billing',
      '计费设置',
      [
        billable,
        h('fieldset.field', h('legend', '计费方式'), methodCards),
        h('div.grid-2', rateField, flatField, contField, field('案件预算', budget, { hint: '当工作金额接近预算时发出提醒。' })),
      ],
    ],
    ['trust', '托管账户', [h('div.grid-2', field('最低托管余额', trustMin, { hint: '当此案件的托管资金低于此金额时发出提醒。' }))]],
    custom.count ? ['custom', '自定义字段', [custom.node]] : null,
    !existing && lists.length ? ['tasks', '任务清单', [h('p.subtle', '保存案件时从模板批量创建任务。'), h('div.stack-sm', listChecks)]] : null,
  ].filter(Boolean);

  const form = h('form.matter-form', { novalidate: true, id: uniqueId('mf') });
  const index = h(
    'nav.form-index',
    { 'aria-label': '表单章节' },
    h('div.menu-label', '章节目录'),
    sections.map(([id, label]) =>
      h('a', { href: `#sec-${id}`, onClick: (e) => (e.preventDefault(), form.querySelector(`#sec-${id}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })) }, label),
    ),
  );
  form.append(
    ...sections.map(([id, label, body]) => h('section.card.form-section', { id: `sec-${id}`, 'aria-labelledby': `sec-${id}-h` }, h('h2', { id: `sec-${id}-h` }, label), h('div.stack', body))),
  );

  const title = existing ? '编辑案件' : '新建案件';
  const saveBtn = h('button.btn.primary', { type: 'submit', form: form.id }, existing ? '保存案件' : '创建案件');
  const bar = h(
    'header.form-bar',
    h(
      'div.titles',
      h(
        'nav.crumbs',
        { 'aria-label': '面包屑导航' },
        h('a', { href: '#/matters' }, '案件卷宗'),
        existing ? [icon('chevron-right', 14), h('a', { href: `#/matters/${existing.id}` }, existing.displayNumber)] : null,
      ),
      h('h1', title),
    ),
    h('div.actions', h('a.btn', { href: existing ? `#/matters/${existing.id}` : '#/matters', onClick: () => (saved = true) }, '取消'), saveBtn),
  );

  let saved = false;
  const snapshot = () => JSON.stringify([...new FormData(form).entries(), client.value, related, tags.tags]);
  let initial = '';
  queueMicrotask(() => (initial = snapshot()));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    for (const el of form.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
    const missing = [];
    if (!client.value) missing.push(client.input);
    if (!description.value.trim()) missing.push(description);
    if (!area.value) missing.push(area);
    if (!responsible.value) missing.push(responsible);
    if (missing.length) {
      for (const el of missing) el.setAttribute('aria-invalid', 'true');
      missing[0].focus();
      toast('请填写带星号的必填字段。', { type: 'error' });
      return;
    }
    const opened = openDate.value || today;
    const early = [status === 'pending' && pendingDate.value && pendingDate.value < opened ? pendingDate : null, status === 'closed' && closedDate.value && closedDate.value < opened ? closedDate : null].filter(Boolean);
    if (early.length) {
      for (const el of early) el.setAttribute('aria-invalid', 'true');
      early[0].focus();
      toast(`${early[0] === closedDate ? '结案' : '待处理'}日期不能早于立案日期。`, { type: 'error' });
      return;
    }
    const badMoney = (el) => !!el.value.trim() && !(parseMoney(el.value) >= 0);
    const pct = contingency.value.trim();
    const wrong = [
      method === 'hourly' && badMoney(rate) ? rate : null,
      method === 'flat' && badMoney(flatFee) ? flatFee : null,
      method === 'contingency' && pct && !(Number(pct) >= 0 && Number(pct) <= 100) ? contingency : null,
      badMoney(budget) ? budget : null,
      badMoney(trustMin) ? trustMin : null,
    ].filter(Boolean);
    if (wrong.length) {
      for (const el of wrong) el.setAttribute('aria-invalid', 'true');
      wrong[0].focus();
      toast(wrong[0] === contingency ? '请输入 0 到 100 之间的风险代理比例。' : '请输入不小于零的金额，例如 1,500.00。', { type: 'error' });
      return;
    }
    saveBtn.disabled = true;
    try {
      const clientRec = lookup.contact(client.value);
      // Start from the stored record, so fields this form does not show
      // (changed elsewhere while it was open, like a billed flat fee) survive.
      const base = (existing && store.get('matters', existing.id)) || m;
      const baseBilling = base.billing || b;
      const rec = {
        ...base,
        clientId: client.value,
        description: description.value.trim(),
        responsibleId: responsible.value,
        originatingId: originating.value || null,
        staffId: staff.value || null,
        clientRef: clientRef.value.trim(),
        location: location.value.trim(),
        practiceAreaId: area.value,
        stageId: stage.value || null,
        status,
        openDate: openDate.value || today,
        pendingDate: status === 'pending' ? pendingDate.value || today : m.pendingDate || '',
        closedDate: status === 'closed' ? closedDate.value || today : '',
        solDate: sol.value || '',
        solSatisfied: !!solDone.querySelector('input').checked,
        tags: tags.tags,
        notes: notes.value.trim(),
        related: related.filter((r) => r.contactId),
        billing: {
          ...baseBilling,
          billable: billable.querySelector('input').checked,
          method,
          rateCents: method === 'hourly' && rate.cents > 0 ? rate.cents : null,
          flatFeeCents: method === 'flat' ? flatFee.cents : baseBilling.flatFeeCents || 0,
          contingencyPct: method === 'contingency' ? Number(contingency.value) || 0 : baseBilling.contingencyPct || 0,
          budgetCents: budget.cents || 0,
        },
        trustMinimumCents: trustMin.cents || 0,
        custom: custom.read(),
      };
      if (!existing) {
        rec.number = await store.nextNumber('matters');
        rec.displayNumber = displayNumber(rec.number, { format: s.numbering.format, client: clientRec, openDate: rec.openDate });
      } else if (existing.clientId !== rec.clientId && s.numbering.format === 'number-client') {
        rec.displayNumber = displayNumber(rec.number, { format: s.numbering.format, client: clientRec, openDate: rec.openDate });
      }
      const out = store.put('matters', rec);
      if (!existing) {
        const chosen = lists.filter((l, i) => listChecks[i].querySelector('input').checked);
        const tasks = chosen.flatMap((l) => tasksFromList(l, out, out.openDate, (id) => lookup.user(id)?.active !== false));
        if (tasks.length) store.bulkPut('tasks', tasks);
        toast(`已创建案件 ${out.displayNumber}${tasks.length ? `，并生成 ${tasks.length} 项任务` : ''}`);
      } else toast('案件已保存');
      saved = true;
      navigate(`/matters/${out.id}`);
    } finally {
      saveBtn.disabled = false;
    }
  });

  return {
    title,
    node: h('div.page.form-page', bar, h('div.form-layout', index, form)),
    dirty: () => !saved && initial && snapshot() !== initial,
  };
}
