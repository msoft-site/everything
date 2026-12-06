/** One inspection: condition and notes per area, comparison with the last one. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, statusPill, emptyState, moreButton, card, segmented, textarea, textInput, select, field } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { confirmDialog, formDialog } from '../../ui/dialog.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { date, kvList, notesCard, deleteWithUndo, memberSelect } from '../common.js';
import { attachmentsCard } from '../attachments.js';
import { CONDITIONS, compareInspections, inspectionTypeLabel, INSPECTION_TYPES, printNode, printHeader } from './shared.js';
import { inspectionPlace } from './inspections.js';

const CONDITION_LABEL = Object.fromEntries(CONDITIONS.map((c) => [c.value, c.label]));

// On one day, an outgoing tenant's move-out comes before the next tenant's move-in.
const TYPE_ORDER = { 'move-out': 0, routine: 1, 'move-in': 2 };
const order = (i) => [i.date || '', TYPE_ORDER[i.type] ?? 1, i.createdAt || '', i.id];
const before = (a, b) => {
  const x = order(a);
  const y = order(b);
  for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return x[k] < y[k];
  return false;
};

/** The most recent completed inspection of the same place before this one. */
export function previousInspection(all, current) {
  let best = null;
  for (const i of all) {
    if (i.id === current.id || i.status !== 'completed' || i.propertyId !== current.propertyId || (i.unitId || null) !== (current.unitId || null)) continue;
    // Strictly earlier: two inspections on one day must not each be the other's previous.
    if (before(i, current) && (!best || before(best, i))) best = i;
  }
  return best;
}

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let refocus = null; // data-fk of the control to focus after a redraw

  const save = (fn, fk) => {
    refocus = fk || document.activeElement?.closest('[data-fk]')?.dataset.fk || null;
    store.patch('inspections', id, (x) => (fn(x), x));
  };

  const body = ctx.live(() => {
    const ins = store.get('inspections', id);
    if (!ins) return emptyState({ icon: 'clipboard-check', title: '未找到该巡检记录', headingLevel: 1, text: '该记录可能已被删除。', actions: [h('a.btn.primary', { href: '#/inspections' }, '返回巡检列表')] });
    const done = ins.status === 'completed';
    const prev = previousInspection(store.all('inspections'), ins);
    const changes = prev ? compareInspections(prev, ins) : [];
    const rated = (ins.areas || []).filter((a) => a.condition).length;
    const total = (ins.areas || []).length;

    const complete = async () => {
      if (rated < total) {
        const ok = await confirmDialog({ title: '仍有区域未评分，确认完成？', message: `共 ${total} 个区域，其中 ${total - rated} 个尚未评定状况。`, confirmLabel: '仍然完成' });
        if (!ok) return;
      }
      save((x) => ((x.status = 'completed'), (x.completedOn = app.today())));
      toast('巡检已完成');
    };

    const areaRow = (a, i) => {
      const notes = textarea({ value: a.notes || '', rows: 2, placeholder: '备注', 'aria-label': `${a.name}备注` });
      notes.dataset.fk = `notes-${i}`;
      notes.addEventListener('change', () => save((x) => (x.areas[i].notes = notes.value), `notes-${i}`));
      const seg = segmented({
        label: `${a.name}状况`,
        value: a.condition || '',
        items: CONDITIONS.map((c) => ({ value: c.value, label: c.label })),
        onChange: (v) => save((x) => (x.areas[i].condition = v), `cond-${i}`),
      });
      seg.dataset.fk = `cond-${i}`;
      seg.classList.add('condition-seg');
      const change = changes.find((c) => c.name === a.name);
      const bad = a.condition === 'poor' || a.condition === 'damaged';
      return h(
        `li.area${a.condition ? `.cond-${a.condition}` : ''}`,
        h(
          'div.area-head',
          h('h3.area-name', a.name),
          change && change.change === 'worse' ? h('span.change.worse', icon('trending-down', 13), `上次为${CONDITION_LABEL[change.before]}`) : null,
          change && change.change === 'better' ? h('span.change.better', icon('trending-up', 13), `上次为${CONDITION_LABEL[change.before]}`) : null,
          h('div.grow'),
          bad ? h('a.btn.sm.ghost', { href: `#/work-orders/new?${new URLSearchParams({ ...(ins.unitId ? { unitId: ins.unitId } : { propertyId: ins.propertyId }), title: `${a.name}：${inspectionTypeLabel(ins.type)}后维修` })}` }, icon('wrench', 14), '创建工单') : null,
          h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除 ${a.name}`, onClick: () => removeArea(i) }, icon('trash', 15)),
        ),
        seg,
        notes,
      );
    };

    const removeArea = (i) => {
      const area = ins.areas[i];
      save((x) => x.areas.splice(i, 1), null);
      toast(`已移除「${area.name}」`, { action: { label: '撤销', run: () => store.patch('inspections', id, (x) => (x.areas.splice(i, 0, area), x)) } });
    };
    const newArea = textInput({ placeholder: '添加区域，例如：车库', 'aria-label': '新增区域' });
    newArea.dataset.fk = 'new-area';
    const addArea = () => {
      const v = newArea.value.trim();
      if (!v) return;
      save((x) => (x.areas = [...(x.areas || []), { name: v, condition: null, notes: '' }]), 'new-area');
    };
    newArea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addArea();
      }
    });

    const more = moreButton((btn) =>
      openMenu(btn, [
        { label: '编辑详情', icon: 'pencil', run: () => editDetails(ins) },
        { label: '打印', icon: 'printer', run: () => printInspection(ins, prev) },
        done ? { label: '重新开启', icon: 'undo', run: () => save((x) => ((x.status = 'scheduled'), (x.completedOn = null))) } : null,
        { separator: true },
        { label: '删除', icon: 'trash', danger: true, run: () => deleteWithUndo('inspections', ins, { title: '删除此巡检记录？', label: '已删除巡检记录', after: () => navigate('/inspections') }) },
      ]),
    );

    const main = h(
      'div.detail-main',
      h(
        'section.card',
        h('div.card-head', h('h2.grow', '检查区域', h('span.count', ` 已评 ${rated}/${total}`))),
        h('div.card-body', total ? h('ul.areas', ins.areas.map(areaRow)) : h('p.subtle', '暂无区域，请在下方添加第一个检查区域。'), h('div.row.add-area', newArea, h('button.btn.sm', { type: 'button', onClick: addArea }, icon('plus', 14), '添加区域'))),
      ),
      notesCard('inspections', ins),
      attachmentsCard('inspections', ins, { title: '现场照片', folder: 'files/inspections' }),
    );
    const worse = changes.filter((c) => c.change === 'worse');
    const aside = h(
      'div.detail-aside',
      card({
        title: '详情',
        body: kvList([
          ['位置', ins.unitId ? h('a', { href: `#/units/${ins.unitId}` }, inspectionPlace(ins)) : inspectionPlace(ins)],
          ['类型', inspectionTypeLabel(ins.type)],
          ['日期', date(ins.date)],
          ['检查人', lookup.member(ins.inspectorId)?.name || '无'],
          ['完成日期', ins.completedOn ? date(ins.completedOn) : null],
        ]),
      }),
      card({
        title: '与上次巡检对比',
        body: prev
          ? h(
              'div.stack',
              h('p.subtle', h('a', { href: `#/inspections/${prev.id}` }, `${inspectionTypeLabel(prev.type)}，${date(prev.date)}`)),
              worse.length ? h('ul.change-list', worse.map((c) => h('li', h('strong', c.name), ` 从${CONDITION_LABEL[c.before]}变为${CONDITION_LABEL[c.after]}`))) : h('p', changes.some((c) => c.after) ? '无区域状况变差。' : '请先评定各区域状况以进行对比。'),
              changes.filter((c) => c.change === 'better').length ? h('p.subtle', `有 ${changes.filter((c) => c.change === 'better').length} 处区域状况改善。`) : null,
            )
          : h('p.subtle', '此处此前暂无已完成的巡检记录。'),
      }),
    );
    const view = h(
      'div',
      pageHeader({
        title: `${inspectionTypeLabel(ins.type)}`,
        crumbs: [{ label: '验房巡检', href: '#/inspections' }],
        after: h('div.row.header-pills', statusPill(done ? 'completed' : 'scheduled'), h('span.subtle', `${inspectionPlace(ins)} · ${date(ins.date)}`)),
        actions: [more, !done ? h('button.btn.primary', { type: 'button', onClick: complete }, icon('check', 16), '完成巡检') : h('button.btn', { type: 'button', onClick: () => printInspection(ins, prev) }, icon('printer', 16), '打印')],
      }),
      h('div.detail', main, aside),
    );
    if (refocus) {
      const key = refocus;
      refocus = null;
      requestAnimationFrame(() => {
        const el = view.querySelector(`[data-fk="${key}"]`);
        if (!el) return;
        (el.matches('.seg') ? el.querySelector('[aria-checked="true"]') || el.querySelector('button') : el).focus();
      });
    }
    return view;
  }, ['inspections', 'team']);
  return { node: h('div.page', body), title: '验房巡检' };
}

async function editDetails(ins) {
  const type = select({ value: ins.type, options: INSPECTION_TYPES });
  const day = textInput({ type: 'date', value: ins.date });
  const inspector = memberSelect({ value: ins.inspectorId || '' });
  await formDialog({
    title: '编辑巡检详情',
    body: h('div.form-grid', field('类型', type), field('日期', day), field('检查人', inspector)),
    onSubmit: () => {
      app.store.patch('inspections', ins.id, { type: type.value, date: day.value || ins.date, inspectorId: inspector.value || null });
      toast('巡检详情已更新');
    },
  });
}

function printInspection(ins, prev) {
  const changes = prev ? compareInspections(prev, ins) : [];
  printNode(
    h(
      'div.print-sheet',
      printHeader(`${inspectionTypeLabel(ins.type)}`, `${inspectionPlace(ins)} · ${date(ins.date)}`),
      h(
        'dl.print-kv',
        [
          ['检查人', lookup.member(ins.inspectorId)?.name || ''],
          ['状态', ins.status === 'completed' ? `已完成${ins.completedOn ? `（${date(ins.completedOn)}）` : ''}` : '已排期'],
          ['上次巡检', prev ? date(prev.date) : '无'],
        ].map(([k, v]) => [h('dt', k), h('dd', v)]),
      ),
      h(
        'table.table',
        h('thead', h('tr', h('th', '检查区域'), h('th', '状况'), prev ? h('th', '上次状况') : null, h('th', '备注'))),
        h(
          'tbody',
          (ins.areas || []).map((a) => {
            const c = changes.find((x) => x.name === a.name);
            return h('tr', h('td', a.name), h('td', a.condition ? CONDITION_LABEL[a.condition] : '未评定'), prev ? h('td', c?.before ? CONDITION_LABEL[c.before] : '') : null, h('td', a.notes || ''));
          }),
        ),
      ),
      h('section.print-sign', h('div', '检查人签字'), h('div', '租户签字')),
    ),
    `验房巡检 ${inspectionPlace(ins)} ${ins.date}`,
  );
}
