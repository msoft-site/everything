/** Inspections: scheduled and completed unit inspections. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, chips, dataTable, emptyState, statusPill, field, textInput, select } from '../../ui/components.js';
import { formDialog } from '../../ui/dialog.js';
import { navigate, setQuery } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { date, propertyUnitFields, memberSelect } from '../common.js';
import { STANDARD_AREAS, INSPECTION_TYPES, inspectionTypeLabel, filterSelect, propertyOptions } from './shared.js';

/** Open the "New inspection" dialog; resolves to the created record or null. */
export async function newInspectionDialog({ propertyId = '', unitId = '', type = 'routine' } = {}) {
  const place = propertyUnitFields({ propertyId, unitId, required: true, unitEmpty: '公共区域' });
  const kind = select({ name: 'type', value: type, options: INSPECTION_TYPES });
  const day = textInput({ type: 'date', name: 'date', value: app.today() });
  const inspector = memberSelect({ name: 'inspectorId', value: app.store.all('team')[0]?.id || '' });
  const areaList = h('div.area-picks');
  const areas = [...STANDARD_AREAS];
  const drawAreas = () =>
    areaList.replaceChildren(
      ...areas.map((a, i) =>
        h('span.tag', a, h('button', { type: 'button', 'aria-label': `移除 ${a}`, onClick: () => (areas.splice(i, 1), drawAreas()) }, icon('x', 12))),
      ),
    );
  drawAreas();
  const newArea = textInput({ placeholder: '添加检查区域，例如：车库', 'aria-label': '新增区域' });
  const addArea = () => {
    const v = newArea.value.trim();
    if (v && !areas.some((a) => a.toLowerCase() === v.toLowerCase())) areas.push(v);
    newArea.value = '';
    drawAreas();
    newArea.focus();
  };
  newArea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addArea();
    }
  });
  let created = null;
  await formDialog({
    title: '新建验房巡检',
    submitLabel: '创建巡检',
    body: h(
      'div.stack',
      h('div.form-grid', place.node, field('类型', kind), field('日期', day), field('检查人', inspector)),
      h('div.field', h('span.field-label', '待检区域'), areaList, h('div.row', newArea, h('button.btn.sm', { type: 'button', onClick: addArea }, '添加'))),
    ),
    onSubmit: () => {
      if (!place.propertyId) {
        place.property.focus();
        return false;
      }
      const unit = place.unitId ? lookup.unit(place.unitId) : null;
      created = app.store.put('inspections', {
        propertyId: unit?.propertyId || place.propertyId,
        unitId: unit?.id || null,
        type: kind.value,
        date: day.value || app.today(),
        inspectorId: inspector.value || null,
        status: 'scheduled',
        areas: areas.map((name) => ({ name, condition: null, notes: '' })),
      });
      toast('已创建巡检记录');
    },
  });
  if (created) navigate(`/inspections/${created.id}`);
  return created;
}

export function inspectionPlace(i) {
  return i.unitId ? lookup.unitLabel(i.unitId) : `${lookup.property(i.propertyId)?.name || '房产'} · 公共区域`;
}

export function render(ctx) {
  const store = app.store;
  const state = { filter: ctx.query.status || 'all', property: ctx.query.property || '' };
  const body = ctx.live(() => {
    const all = store.all('inspections');
    if (!all.length) {
      return h('section.card', emptyState({ icon: 'clipboard-check', title: '暂无验房巡检记录', text: '按区域记录入住验房、退房验房及日常巡检情况，并可附带照片。', headingLevel: 2, actions: [h('button.btn.primary', { type: 'button', onClick: () => newInspectionDialog() }, icon('plus', 16), '新建巡检')] }));
    }
    const base = all.filter((i) => !state.property || i.propertyId === state.property);
    const filters = [
      { id: 'all', label: '全部', match: () => true },
      { id: 'scheduled', label: '已排期', match: (i) => i.status !== 'completed' },
      { id: 'completed', label: '已完成', match: (i) => i.status === 'completed' },
    ];
    const f = filters.find((x) => x.id === state.filter) || filters[0];
    const rows = base.filter(f.match);
    return h(
      'section.card.list-card',
      { 'aria-label': '验房巡检列表' },
      h(
        'div.toolbar',
        chips({ label: '状态', selected: f.id, onSelect: (id) => ((state.filter = id), setQuery({ status: id === 'all' ? '' : id }), body.redraw()), items: filters.map((x) => ({ id: x.id, label: x.label, count: base.filter(x.match).length })) }),
        h('div.grow'),
        filterSelect({ label: '房产', value: state.property, options: propertyOptions(), onChange: (v) => ((state.property = v), setQuery({ property: v }), body.redraw()) }),
      ),
      dataTable({
        caption: '验房巡检',
        rows,
        sort: { id: 'date', dir: 'desc' },
        rowHref: (i) => `#/inspections/${i.id}`,
        columns: [
          { id: 'date', label: '日期', sort: (i) => i.date, render: (i) => h('span.nowrap', date(i.date)) },
          { id: 'unit', label: '单元/区域', cls: 'primary-cell', render: (i) => inspectionPlace(i) },
          { id: 'type', label: '类型', render: (i) => inspectionTypeLabel(i.type) },
          { id: 'inspector', label: '检查人', render: (i) => lookup.member(i.inspectorId)?.name || h('span.subtle', '无') },
          { id: 'issues', label: '异常项', align: 'r', render: (i) => issuesCell(i) },
          { id: 'status', label: '状态', render: (i) => statusPill(i.status === 'completed' ? 'completed' : 'scheduled') },
        ],
        mobile: (i) => h('a.mobile-row', { href: `#/inspections/${i.id}` }, h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', inspectionPlace(i)), h('div.m-sub', `${inspectionTypeLabel(i.type)} · ${date(i.date)}`)), h('div.m-end', statusPill(i.status === 'completed' ? 'completed' : 'scheduled'))),
        empty: emptyState({ compact: true, icon: 'search', title: '没有匹配的巡检记录', headingLevel: 3 }),
      }),
    );
  }, ['inspections', 'units', 'team']);
  return {
    node: h('div.page', pageHeader({ title: '验房巡检', actions: [h('button.btn.primary', { type: 'button', onClick: () => newInspectionDialog() }, icon('plus', 16), '新建巡检')] }), body),
    title: '验房巡检',
  };
}

function issuesCell(i) {
  const n = (i.areas || []).filter((a) => a.condition === 'poor' || a.condition === 'damaged').length;
  return n ? h('span.overdue', String(n)) : h('span.subtle', i.status === 'completed' ? '0' : '暂无');
}
