/** New and edit job, including one-off and recurring scheduling. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, field, textInput, textarea, select, segmented, emptyState } from '../ui/components.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { clientPicker, propertySelect, lineItemsEditor, totalsBlock, assigneePicker } from './common.js';
import { createJob, buildVisits, defaultTaxRate, applyEdits } from '../core/workflow.js';
import { describeSchedule, generateVisitDates } from '../core/recurrence.js';
import { formatDate, timeToMinutes, minutesToTime, isISODate, isTime } from '../core/dates.js';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const WEEKDAYS_LONG = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('jobs', ctx.params.id) : null;
  if (ctx.params.id && !existing) return h('div.page', emptyState({ icon: 'hammer', title: '未找到该工单', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/jobs' }, '返回工单列表')] }));

  const s = app.settings();
  const client0 = ctx.query.client ? store.get('clients', ctx.query.client) : null;
  const draft = existing
    ? structuredClone(existing)
    : {
        clientId: client0?.id || null,
        propertyId: client0?.properties?.[0]?.id || null,
        title: '',
        instructions: '',
        schedule: { start: isISODate(ctx.query.date) ? ctx.query.date : app.today(), repeat: 'none', startTime: isTime(ctx.query.time) ? ctx.query.time : '09:00', endTime: isTime(ctx.query.time) ? minutesToTime(timeToMinutes(ctx.query.time) + 120) : '11:00', anytime: false, interval: 1, weekdays: [], monthlyBy: 'day', end: { type: 'count', count: 12 } },
        assignees: ctx.query.member ? [ctx.query.member] : [],
        items: [],
        taxRate: defaultTaxRate(s),
        discount: null,
        billing: s.jobs?.defaultBilling || 'on_completion',
        notes: '',
      };
  draft.schedule ??= { start: null, repeat: 'none' };
  const sch = draft.schedule;
  sch.interval ??= 1;
  sch.weekdays ??= [];
  sch.monthlyBy ??= 'day';
  sch.end ??= { type: 'count', count: 12 };
  // A one-off job's visit may have been moved on the schedule since it was
  // booked: show where it is now, so saving does not move it back.
  const openOnes = existing && (sch.repeat || 'none') === 'none' ? (existing.visits || []).filter((v) => !v.completedAt && !v.invoiceId) : [];
  if (openOnes.length === 1 && openOnes[0].date) {
    const v = openOnes[0];
    Object.assign(sch, { start: v.date, anytime: !v.start }, v.start ? { startTime: v.start, endTime: v.end || '' } : {});
  }
  let unscheduled = !sch.start;
  if (unscheduled && ctx.query.schedule) {
    // Arrived here to schedule this job (after converting a quote or request).
    unscheduled = false;
    sch.start = app.today();
    sch.startTime ||= '09:00';
    sch.endTime ||= '11:00';
  }
  if (unscheduled) sch.start = null;
  let saved = false;

  // ---- Client and description ------------------------------------------------
  const propWrap = h('div');
  const drawProperty = () => {
    const sel = propertySelect(lookup.client(draft.clientId), draft.propertyId, (v) => (draft.propertyId = v));
    propWrap.replaceChildren(...(sel ? [field('服务地点', sel)] : []));
  };
  const clientError = h('span.error-text', { role: 'alert', hidden: true }, '请选择该工单对应的客户。');
  const picker = clientPicker({
    value: draft.clientId,
    autofocus: !existing && !draft.clientId,
    onChange: (c) => {
      draft.clientId = c?.id || null;
      draft.propertyId = c?.properties?.[0]?.id || null;
      clientError.hidden = true;
      drawProperty();
    },
  });
  drawProperty();
  const title = textInput({ value: draft.title, placeholder: '例如：每周草坪养护' });
  title.addEventListener('input', () => (draft.title = title.value));
  const instructions = textarea({ value: draft.instructions, rows: 3, placeholder: '服务团队上门时需要了解的作业说明' });
  instructions.addEventListener('input', () => (draft.instructions = instructions.value));

  const clientCard = h(
    'section.card',
    h('div.card-head', h('h2.grow', '客户与工单')),
    h('div.card-body.stack', h('div.field', h('span.field-label', '客户'), picker, clientError), propWrap, field('工单标题', title), field('作业说明', instructions, { hint: '将显示在每次上门任务中' })),
  );

  // ---- Details -------------------------------------------------------------
  const billing = select({
    value: draft.billing,
    options: [
      { value: 'on_completion', label: '工单完成后开票' },
      { value: 'per_visit', label: '每次上门后开票' },
      { value: 'none', label: '不提醒开票' },
    ],
  });
  billing.addEventListener('change', () => (draft.billing = billing.value));
  const team = assigneePicker(draft.assignees, () => {});
  const detailsCard = h(
    'section.card',
    h('div.card-head', h('h2.grow', '工单详情')),
    h(
      'div.card-body.stack',
      h('dl.kv', h('dt', '工单编号'), h('dd', draft.number ? `#${draft.number}` : '保存后自动生成')),
      h('div.field', h('span.field-label', '服务团队'), team),
      field('开票提醒', billing, { hint: '到达该节点时工单将显示为“待开票”' }),
    ),
  );

  // ---- Schedule ------------------------------------------------------------
  const scheduleBody = h('div.schedule-builder');
  const preview = h('div.schedule-preview', { 'aria-live': 'polite' });

  function updatePreview() {
    if (unscheduled) {
      preview.textContent = '在您选择日期前，此工单将显示在待排班列表中。';
      return;
    }
    const dates = generateVisitDates(sch);
    const kept = (existing?.visits || []).filter((v) => v.completedAt).length;
    if (sch.repeat === 'none') preview.textContent = `单次上门：${formatDate(sch.start, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}。`;
    else preview.textContent = `${describeSchedule(sch)}。共 ${dates.length} 次上门${dates.length ? `（${formatDate(dates[0])} 至 ${formatDate(dates.at(-1))}）` : ''}。${kept ? ` 已完成的 ${kept} 次上门将保持不变。` : ''}`;
  }

  function drawSchedule() {
    const type = segmented({
      label: '工单类型',
      value: sch.repeat === 'none' ? 'one' : 'recurring',
      items: [
        { value: 'one', label: '单次工单', icon: 'calendar' },
        { value: 'recurring', label: '定期工单', icon: 'repeat' },
      ],
      onChange: (v) => {
        sch.repeat = v === 'one' ? 'none' : sch.repeat === 'none' ? 'weekly' : sch.repeat;
        if (v === 'recurring') unscheduled = false;
        if (!sch.start) sch.start = app.today();
        drawSchedule();
      },
    });

    const start = textInput({ type: 'date', value: sch.start || '', disabled: unscheduled || null });
    start.addEventListener('input', () => {
      sch.start = start.value || null;
      updatePreview();
    });
    const anytime = h('input', { type: 'checkbox', checked: !!sch.anytime });
    const startTime = textInput({ type: 'time', value: sch.startTime || '', disabled: sch.anytime || unscheduled || null, step: 900 });
    const endTime = textInput({ type: 'time', value: sch.endTime || '', disabled: sch.anytime || unscheduled || null, step: 900 });
    startTime.addEventListener('input', () => {
      const prevLen = (timeToMinutes(sch.endTime) ?? 0) - (timeToMinutes(sch.startTime) ?? 0);
      sch.startTime = startTime.value;
      // Keep the visit length when moving the start.
      if (prevLen > 0 && startTime.value) {
        sch.endTime = minutesToTime(timeToMinutes(startTime.value) + prevLen);
        endTime.value = sch.endTime;
      }
    });
    endTime.addEventListener('input', () => (sch.endTime = endTime.value));
    anytime.addEventListener('change', () => {
      sch.anytime = anytime.checked;
      startTime.disabled = endTime.disabled = anytime.checked;
    });

    const nodes = [type];
    if (sch.repeat === 'none') {
      const later = h('input', { type: 'checkbox', checked: unscheduled });
      later.addEventListener('change', () => {
        unscheduled = later.checked;
        if (!unscheduled && !sch.start) sch.start = app.today();
        drawSchedule();
      });
      nodes.push(h('label.check', later, '稍后排班'));
    }
    nodes.push(
      h(
        'div.form-grid.three',
        field(sch.repeat === 'none' ? '日期' : '首次上门', start),
        field('开始时间', startTime),
        field('结束时间', endTime),
      ),
      h('label.check', anytime, '当日全天随时（不限定具体时间）'),
    );

    if (sch.repeat !== 'none') {
      const freq = select({
        value: sch.repeat,
        options: [
          { value: 'daily', label: '每天' },
          { value: 'weekly', label: '每周' },
          { value: 'monthly', label: '每月' },
          { value: 'yearly', label: '每年' },
        ],
      });
      freq.addEventListener('change', () => {
        sch.repeat = freq.value;
        drawSchedule();
      });
      const interval = textInput({ type: 'number', min: 1, max: 52, value: String(sch.interval || 1), cls: 'num' });
      interval.addEventListener('input', () => {
        sch.interval = Math.max(1, Number(interval.value) || 1);
        updatePreview();
      });
      const unit = { daily: '天', weekly: '周', monthly: '月', yearly: '年' }[sch.repeat];
      const intervalField = field('重复间隔', interval);
      const affix = h('div.input-affix.end-only');
      interval.replaceWith(affix);
      affix.append(interval, h('span.affix-end', unit));
      nodes.push(h('div.form-grid.three', field('重复频率', freq), intervalField));

      if (sch.repeat === 'weekly') {
        const wd = sch.weekdays.length ? sch.weekdays : sch.start ? [new Date(sch.start + 'T12:00').getDay()] : [1];
        sch.weekdays = [...wd];
        nodes.push(
          h(
            'div.field',
            h('span.field-label#wd-label', '重复星期'),
            h(
              'div.weekday-picker',
              { role: 'group', 'aria-labelledby': 'wd-label' },
              WEEKDAYS.map((d, i) =>
                h(
                  'button',
                  {
                    type: 'button',
                    'aria-pressed': String(sch.weekdays.includes(i)),
                    'aria-label': WEEKDAYS_LONG[i],
                    onClick: (e) => {
                      const on = sch.weekdays.includes(i);
                      if (on && sch.weekdays.length === 1) return;
                      sch.weekdays = on ? sch.weekdays.filter((x) => x !== i) : [...sch.weekdays, i].sort();
                      e.currentTarget.setAttribute('aria-pressed', String(!on));
                      updatePreview();
                    },
                  },
                  d,
                ),
              ),
            ),
          ),
        );
      }
      if (sch.repeat === 'monthly') {
        const by = select({
          value: sch.monthlyBy,
          options: [
            { value: 'day', label: '每月同一日期' },
            { value: 'weekday', label: '每月同一星期（例如第 2 个周二）' },
          ],
        });
        by.addEventListener('change', () => {
          sch.monthlyBy = by.value;
          updatePreview();
        });
        nodes.push(field('每月重复方式', by));
      }

      const endType = select({
        value: sch.end.type,
        options: [
          { value: 'count', label: '按上门次数结束' },
          { value: 'until', label: '按截止日期结束' },
        ],
      });
      const count = textInput({ type: 'number', min: 1, max: 400, value: String(sch.end.count || 12), cls: 'num' });
      const until = textInput({ type: 'date', value: sch.end.date || '' });
      const endInput = h('div', sch.end.type === 'count' ? field('上门次数', count) : field('截止日期', until));
      endType.addEventListener('change', () => {
        sch.end = endType.value === 'count' ? { type: 'count', count: Number(count.value) || 12 } : { type: 'until', date: until.value || null };
        drawSchedule();
      });
      count.addEventListener('input', () => {
        sch.end = { type: 'count', count: Math.max(1, Math.min(400, Number(count.value) || 1)) };
        updatePreview();
      });
      until.addEventListener('input', () => {
        sch.end = { type: 'until', date: until.value };
        updatePreview();
      });
      nodes.push(h('div.form-grid', field('结束条件', endType), endInput));
    }
    nodes.push(h('div.notice', icon('calendar-days'), preview));
    scheduleBody.replaceChildren(...nodes);
    updatePreview();
  }
  drawSchedule();

  const scheduleCard = h('section.card', h('div.card-head', h('h2.grow', '排班日程')), h('div.card-body', scheduleBody));

  // ---- Items ---------------------------------------------------------------
  const totals = totalsBlock(draft, { editable: true });
  const items = lineItemsEditor(draft, { onChange: () => totals.refresh() });
  const itemsCard = h(
    'section.card',
    h('div.card-head', h('h2.grow', '产品与服务'), h('span.subtle', { style: { fontSize: '13px' } }, draft.billing === 'per_visit' ? '按次计费' : '按整个工单计费')),
    h('div.card-body.flush', items, h('hr.divider'), totals),
  );
  billing.addEventListener('change', () => (itemsCard.querySelector('.card-head .subtle').textContent = draft.billing === 'per_visit' ? '按次计费' : '按整个工单计费'));

  const notes = textarea({ value: draft.notes || '', rows: 3, placeholder: '仅团队内部可见' });
  notes.addEventListener('input', () => (draft.notes = notes.value));
  const notesCard = h('section.card', h('div.card-head', h('h2.grow', '内部备注')), h('div.card-body', field('备注', notes)));

  const saveBtn = h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : '保存工单');
  const form = h(
    'form.doc-form',
    { novalidate: true },
    h('div.doc-top', clientCard, h('div.stack', { style: { gap: '16px' } }, detailsCard)),
    scheduleCard,
    itemsCard,
    notesCard,
    h('div.form-actions', h('div.spacer'), h('a.btn', { href: existing ? `#/jobs/${existing.id}` : '#/jobs' }, '取消'), saveBtn),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!draft.clientId) {
      clientError.hidden = false;
      picker.querySelector('input')?.focus();
      return;
    }
    if (!unscheduled && !sch.start) {
      toast('请选择日期，或勾选“稍后排班”。', { type: 'error' });
      return;
    }
    if (!unscheduled && !sch.anytime && sch.startTime && sch.endTime && sch.endTime <= sch.startTime) {
      toast('结束时间必须晚于开始时间。', { type: 'error' });
      return;
    }
    if (sch.repeat !== 'none' && sch.end.type === 'until' && (!sch.end.date || sch.end.date < sch.start)) {
      toast('截止日期必须晚于首次上门日期。', { type: 'error' });
      return;
    }
    if (unscheduled) sch.start = null;
    draft.items = draft.items.filter((it) => it.name?.trim() || it.unitPrice);
    saveBtn.disabled = true;
    try {
      let rec;
      if (existing) {
        // Visits as they are now: one may have been completed while the form was open.
        const visits = store.get('jobs', existing.id)?.visits || existing.visits || [];
        // Only a new schedule regenerates visits; otherwise visits moved,
        // added or reassigned one by one stay as they are.
        if (JSON.stringify(sch) !== initialSchedule) draft.visits = buildVisits(sch.start ? sch : null, draft.assignees, visits);
        else if (JSON.stringify(draft.assignees) !== initialAssignees) draft.visits = visits.map((v) => (v.completedAt || v.invoiceId ? v : { ...v, assignees: [...draft.assignees] }));
        else draft.visits = visits;
        rec = store.put('jobs', applyEdits(store.get('jobs', existing.id) || existing, JSON.parse(initial), draft));
        toast('工单已更新');
      } else {
        rec = await createJob(store, draft);
        toast(`已创建工单 #${rec.number}`);
      }
      saved = true;
      navigate(`/jobs/${rec.id}`);
    } finally {
      saveBtn.disabled = false;
    }
  });

  const header = pageHeader({
    title: existing ? `编辑工单 #${existing.number}` : '新建工单',
    crumbs: [{ label: '工单', href: '#/jobs' }, ...(existing ? [{ label: `#${existing.number}`, href: `#/jobs/${existing.id}` }] : [])],
  });
  // Snapshot after the form is built: building it may normalize the draft.
  const initial = JSON.stringify(draft);
  const initialSchedule = JSON.stringify(sch);
  const initialAssignees = JSON.stringify(draft.assignees);
  return { node: h('div.page', header, form), title: existing ? `编辑工单 #${existing.number}` : '新建工单', dirty: () => !saved && JSON.stringify(draft) !== initial };
}
