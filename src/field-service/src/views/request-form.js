/** New and edit request (incoming work, optionally with an on-site assessment). */
import { h } from '../ui/dom.js';
import { app, lookup } from '../app.js';
import { pageHeader, field, textInput, textarea, select, emptyState } from '../ui/components.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { clientPicker, propertySelect, assigneePicker } from './common.js';
import { addDays } from '../core/dates.js';
import { applyEdits } from '../core/workflow.js';

const SOURCES = ['电话', '邮件', '网站', '到店咨询', '转介绍', '其他'];
const TIMES = [
  ['any', '任意时间'],
  ['morning', '上午'],
  ['afternoon', '下午'],
  ['evening', '晚上'],
];

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('requests', ctx.params.id) : null;
  if (ctx.params.id && !existing) return h('div.page', emptyState({ icon: 'inbox', title: '未找到该服务请求', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/requests' }, '返回服务请求列表')] }));
  const client0 = ctx.query.client ? store.get('clients', ctx.query.client) : null;
  const draft = existing
    ? structuredClone(existing)
    : {
        clientId: client0?.id || null,
        propertyId: client0?.properties?.[0]?.id || null,
        title: '',
        details: '',
        source: '电话',
        availability: { dates: [], times: [] },
        assessment: null,
        notes: '',
      };
  draft.availability ??= { dates: [], times: [] };
  let saved = false;

  const propWrap = h('div');
  const drawProperty = () => {
    const sel = propertySelect(lookup.client(draft.clientId), draft.propertyId, (v) => (draft.propertyId = v));
    propWrap.replaceChildren(...(sel ? [field('服务地点', sel)] : []));
  };
  const clientError = h('span.error-text', { role: 'alert', hidden: true }, '请选择提交请求的客户。');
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

  const bind = (key, input) => (input.addEventListener('input', () => (draft[key] = input.value)), input);
  const title = bind('title', textInput({ value: draft.title, placeholder: '例如：室外水龙头漏水' }));
  const details = bind('details', textarea({ value: draft.details, rows: 5, placeholder: '客户需要什么服务？请记录有助于准确报价的细节。' }));
  const source = select({ value: draft.source || '电话', options: SOURCES });
  source.addEventListener('change', () => (draft.source = source.value));

  const d1 = textInput({ type: 'date', value: draft.availability.dates[0] || '' });
  const d2 = textInput({ type: 'date', value: draft.availability.dates[1] || '' });
  const syncDates = () => (draft.availability.dates = [d1.value, d2.value].filter(Boolean));
  d1.addEventListener('input', syncDates);
  d2.addEventListener('input', syncDates);
  const times = h(
    'div.row',
    { style: { flexWrap: 'wrap', gap: '16px' } },
    TIMES.map(([id, label]) =>
      h(
        'label.check',
        h('input', {
          type: 'checkbox',
          checked: draft.availability.times.includes(id),
          onChange: (e) => {
            const set = new Set(draft.availability.times);
            e.target.checked ? set.add(id) : set.delete(id);
            draft.availability.times = [...set];
          },
        }),
        label,
      ),
    ),
  );

  // Assessment
  const wantAssessment = h('input', { type: 'checkbox', checked: !!draft.assessment });
  const a = draft.assessment || { date: addDays(app.today(), 1), start: '10:00', end: '11:00', assignees: [], instructions: '' };
  const aDate = textInput({ type: 'date', value: a.date || '' });
  const aStart = textInput({ type: 'time', value: a.start || '', step: 900 });
  const aEnd = textInput({ type: 'time', value: a.end || '', step: 900 });
  const aNotes = textarea({ value: a.instructions || '', rows: 2, placeholder: '现场勘查时需要重点检查的内容' });
  const aTeam = assigneePicker(a.assignees, () => {});
  const assessFields = h('div.stack', { hidden: !draft.assessment }, h('div.form-grid.three', field('日期', aDate), field('开始时间', aStart), field('结束时间', aEnd)), h('div.field', h('span.field-label', '团队成员'), aTeam), field('勘查说明', aNotes));
  wantAssessment.addEventListener('change', () => (assessFields.hidden = !wantAssessment.checked));
  const readAssessment = () =>
    wantAssessment.checked
      ? { ...(draft.assessment || {}), date: aDate.value || null, start: aStart.value, end: aEnd.value, assignees: a.assignees, instructions: aNotes.value, completedAt: draft.assessment?.completedAt || null }
      : null;
  const saveBtn = h('button.btn.primary', { type: 'submit' }, existing ? '保存更改' : '保存请求');

  const form = h(
    'form.doc-form',
    { novalidate: true },
    h(
      'div.doc-top',
      h('section.card', h('div.card-head', h('h2.grow', '客户')), h('div.card-body.stack', h('div.field', h('span.field-label', '客户'), picker, clientError), propWrap, h('div.form-grid', field('请求标题', title), field('来源', source)))),
      h(
        'section.card',
        h('div.card-head', h('h2.grow', '期望时间')),
        h('div.card-body.stack', h('p.subtle', { style: { fontSize: '13px' } }, '客户希望在什么时间安排服务？'), h('div.form-grid', field('首选日期', d1), field('备选日期', d2)), h('div.field', h('span.field-label', '期望时段'), times)),
      ),
    ),
    h('section.card', h('div.card-head', h('h2.grow', '服务详情')), h('div.card-body', field('需求详情', details))),
    h('section.card', h('div.card-head', h('h2.grow', '现场勘查')), h('div.card-body.stack', h('label.check', wantAssessment, '报价前安排上门勘查'), assessFields)),
    h('div.form-actions', h('div.spacer'), h('a.btn', { href: existing ? `#/requests/${existing.id}` : '#/requests' }, '取消'), saveBtn),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    // Getting a request number can take a moment; a second click must not save twice.
    if (saveBtn.disabled) return;
    if (!draft.clientId) {
      clientError.hidden = false;
      picker.querySelector('input')?.focus();
      return;
    }
    if (wantAssessment.checked && aStart.value && aEnd.value && aEnd.value <= aStart.value) {
      aEnd.setAttribute('aria-invalid', 'true');
      aEnd.focus();
      toast('结束时间必须晚于开始时间。', { type: 'error' });
      return;
    }
    draft.assessment = readAssessment();
    saveBtn.disabled = true;
    try {
      let rec;
      if (existing) {
        rec = store.put('requests', applyEdits(store.get('requests', existing.id) || existing, JSON.parse(initial), draft));
        toast('服务请求已更新');
      } else {
        rec = store.put('requests', { ...draft, number: await store.nextNumber('requests') });
        toast(`已创建服务请求 #${rec.number}`);
      }
      saved = true;
      navigate(`/requests/${rec.id}`);
    } finally {
      saveBtn.disabled = false;
    }
  });

  // Snapshot after the form is built: building it may normalize the draft.
  // The assessment fields only reach the draft on save, so read them here too.
  const snapshot = () => JSON.stringify({ ...draft, assessment: readAssessment() });
  const initial = snapshot();
  return {
    node: h('div.page', pageHeader({ title: existing ? `编辑服务请求 #${existing.number}` : '新建服务请求', crumbs: [{ label: '服务请求', href: '#/requests' }] }), form),
    title: existing ? `编辑服务请求 #${existing.number}` : '新建服务请求',
    dirty: () => !saved && snapshot() !== initial,
  };
}
