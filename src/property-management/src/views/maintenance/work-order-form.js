/** New and edit work order. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup, occupancyMap } from '../../app.js';
import { pageHeader, field, textInput, textarea, select, moneyInput, emptyState, segmented } from '../../ui/components.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { money, propertyUnitFields, vendorSelect, memberSelect } from '../common.js';
import { tenantName } from '../../core/leases.js';
import { statusLabel, PRIORITIES, WORK_ORDER_STATUSES } from '../../core/status.js';
import { addDays } from '../../core/dates.js';
import { ENTRY_LABEL, workOrderTotal } from './shared.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('workOrders', ctx.params.id) : null;
  if (ctx.params.id && !existing) {
    return h('div.page', emptyState({ icon: 'wrench', title: '未找到该维修工单', headingLevel: 1, text: '该工单可能已被删除。', actions: [h('a.btn.primary', { href: '#/work-orders' }, '返回维修工单')] }));
  }
  const q = ctx.query;
  const unit0 = q.unitId ? lookup.unit(q.unitId) : null;
  const task0 = q.taskId ? store.get('tasks', q.taskId) : null;
  const draft = existing
    ? structuredClone(existing)
    : {
        title: task0?.title || q.title || '',
        description: task0?.description || '',
        propertyId: unit0?.propertyId || task0?.propertyId || q.propertyId || '',
        unitId: unit0?.id || task0?.unitId || '',
        vendorId: q.vendorId || '',
        assigneeId: '',
        status: 'new',
        priority: task0?.priority && PRIORITIES.includes(task0.priority) ? task0.priority : 'normal',
        dueDate: addDays(app.today(), 7),
        entry: 'allowed',
        entryNotes: '',
        requestedBy: task0?.tenantId || '',
        taskId: task0?.id || null,
        items: [],
      };
  draft.items = (draft.items || []).map((it) => ({ ...it }));
  let saved = false;

  const title = textInput({ value: draft.title, placeholder: '例如：厨房水槽漏水' });
  const description = textarea({ value: draft.description, rows: 4, placeholder: '故障现象、位置以及供应商需要了解的事项' });
  const reqWrap = h('div');
  const place = propertyUnitFields({ propertyId: draft.propertyId || '', unitId: draft.unitId || '', required: true, onChange: () => drawRequester() });
  function drawRequester() {
    const lease = place.unitId ? occupancyMap().get(place.unitId) : null;
    const tenants = lookup.tenants(lease?.tenantIds || []);
    if (!tenants.some((t) => t.id === draft.requestedBy) && !(existing && existing.requestedBy === draft.requestedBy)) draft.requestedBy = '';
    const s = select({ value: draft.requestedBy || '', options: [{ value: '', label: tenants.length ? '非租户报修' : '暂无在租租户' }, ...tenants.map((t) => ({ value: t.id, label: tenantName(t) }))] });
    s.addEventListener('change', () => (draft.requestedBy = s.value));
    reqWrap.replaceChildren(field('报修人', s));
  }
  drawRequester();

  const vendor = vendorSelect({ value: draft.vendorId || '', empty: '暂未指定供应商' });
  const assignee = memberSelect({ value: draft.assigneeId || '' });
  const priority = segmented({ label: '优先级', value: draft.priority || 'normal', items: PRIORITIES.map((p) => ({ value: p, label: statusLabel(p) })), onChange: (v) => (draft.priority = v) });
  const due = textInput({ type: 'date', value: draft.dueDate || '' });
  const status = select({ value: draft.status, options: WORK_ORDER_STATUSES.map((s) => ({ value: s, label: statusLabel(s) })) });
  const entry = select({ value: draft.entry || 'allowed', options: Object.entries(ENTRY_LABEL).map(([value, label]) => ({ value, label })) });
  const entryNotes = textInput({ value: draft.entryNotes || '', placeholder: '例如：室内有宠物，钥匙在 4 号密码盒' });

  // Line items
  const itemsBody = h('tbody');
  const totalCell = h('td.r.num.total-cell');
  function drawItems() {
    itemsBody.replaceChildren(
      ...draft.items.map((it, i) => {
        const d = textInput({ value: it.description || '', 'aria-label': `第 ${i + 1} 项说明`, placeholder: '配件或人工' });
        const qty = textInput({ type: 'number', min: '0', step: 'any', value: it.qty ?? 1, cls: 'num', 'aria-label': `第 ${i + 1} 项数量` });
        const amt = moneyInput({ cents: it.amount || 0, 'aria-label': `第 ${i + 1} 项单价` });
        const line = h('td.r.num');
        const sync = () => {
          it.description = d.value;
          it.qty = Number(qty.value) || 0;
          it.amount = amt.cents;
          line.textContent = money(Math.round(it.qty * it.amount));
          totalCell.textContent = money(workOrderTotal(draft));
        };
        d.addEventListener('input', sync);
        qty.addEventListener('input', sync);
        amt.addEventListener('input', sync);
        line.textContent = money(Math.round((Number(it.qty) || 0) * (it.amount || 0)));
        return h(
          'tr',
          h('td', d),
          h('td.qty-col', qty),
          h('td.amt-col', amt),
          line,
          h('td.r', h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除第 ${i + 1} 项`, onClick: () => (draft.items.splice(i, 1), drawItems()) }, icon('trash', 15))),
        );
      }),
    );
    totalCell.textContent = money(workOrderTotal(draft));
  }
  drawItems();
  const addItem = () => {
    draft.items.push({ description: '', qty: 1, amount: 0 });
    drawItems();
    itemsBody.querySelector('tr:last-child input')?.focus();
  };

  const error = h('span.error-text', { role: 'alert', hidden: true });
  const form = h(
    'form.pm-form',
    { novalidate: true },
    h('section.card', h('div.card-head', h('h2.grow', '维修内容')), h('div.card-body.stack', field('标题', title, { required: true }), field('描述', description), error)),
    h('section.card', h('div.card-head', h('h2.grow', '维修地点与入户')), h('div.card-body', h('div.form-grid', place.node, reqWrap, field('入户权限', entry), field('入户备注', entryNotes, { span2: true })))),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '指派与计划')),
      h('div.card-body.stack', h('div.form-grid', field('供应商', vendor), field('负责人', assignee), field('截止日期', due), existing ? field('状态', status) : null), h('div.field', h('span.field-label', '优先级'), priority)),
    ),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '配件与人工'), h('button.btn.sm', { type: 'button', onClick: addItem }, icon('plus', 14), '添加明细')),
      h(
        'div.card-body.flush',
        h(
          'div.table-wrap',
          h(
            'table.table.items-table',
            h('caption.sr-only', '配件与人工明细'),
            h('thead', h('tr', h('th', '项目说明'), h('th.qty-col', '数量'), h('th.amt-col', '单价'), h('th.r', '小计'), h('th', h('span.sr-only', '移除')))),
            itemsBody,
            h('tfoot', h('tr', h('td', { colspan: 3 }, h('span.subtle', '预估费用')), totalCell, h('td'))),
          ),
        ),
      ),
    ),
    h('div.form-actions', h('div.spacer'), h('a.btn', { href: existing ? `#/work-orders/${existing.id}` : '#/work-orders' }, '取消'), h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : '创建工单')),
  );

  /** Current form values, without touching draft (line item inputs write to draft.items). */
  const values = () => ({
    ...draft,
    title: title.value.trim(),
    description: description.value.trim(),
    propertyId: place.propertyId,
    unitId: place.unitId,
    vendorId: vendor.value || null,
    assigneeId: assignee.value || null,
    dueDate: due.value || null,
    entry: entry.value,
    entryNotes: entryNotes.value.trim(),
    status: existing ? status.value : draft.status,
    items: draft.items.filter((it) => (it.description || '').trim() || it.amount).map((it) => ({ ...it, description: (it.description || '').trim() })),
  });

  let busy = false; // creating waits for a number from the server
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    Object.assign(draft, values());
    if (!draft.title) {
      error.textContent = '请输入工单标题。';
      error.hidden = false;
      title.focus();
      return;
    }
    if (!draft.propertyId) {
      error.textContent = '请选择所属房产。';
      error.hidden = false;
      place.property.focus();
      return;
    }
    if (!existing && draft.status === 'new' && (draft.vendorId || draft.assigneeId)) draft.status = 'assigned';
    if (existing && ['completed', 'closed'].includes(draft.status) && !draft.completedOn) draft.completedOn = app.today();
    if (!['completed', 'closed'].includes(draft.status)) draft.completedOn = null;
    let rec;
    if (existing) {
      rec = store.put('workOrders', draft);
      toast('工单已更新');
    } else {
      busy = true;
      const submit = form.querySelector('button[type=submit]');
      submit.disabled = true;
      try {
        rec = store.put('workOrders', { ...draft, number: await store.nextNumber('workOrders') });
      } finally {
        busy = false;
        submit.disabled = false;
      }
      if (draft.taskId) store.patch('tasks', draft.taskId, (t) => ((t.workOrderId = rec.id), t.status === 'new' ? (t.status = 'in-progress') : null, t));
      toast(`已创建维修工单 WO-${rec.number}`);
    }
    saved = true;
    navigate(`/work-orders/${rec.id}`);
  });

  const snap = () => JSON.stringify(values());
  const initial = snap();
  const pageTitle = existing ? `编辑 WO-${existing.number}` : '新建维修工单';
  return {
    node: h('div.page.narrow', pageHeader({ title: pageTitle, crumbs: [{ label: '维修工单', href: '#/work-orders' }] }), form),
    title: pageTitle,
    dirty: () => !saved && snap() !== initial,
  };
}
