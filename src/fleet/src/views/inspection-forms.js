import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, canEdit } from '../app.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { formatInterval, relativeDays, addInterval } from '../core/dates.js';
import { answerable, starterForm, inspectionsDue } from '../core/inspections.js';
import { newId } from '../core/ids.js';
import { pill, emptyState } from '../ui/components.js';
import { moreMenuButton } from './common.js';

export function render(ctx) {
  const store = app.store;
  const editable = canEdit('inspectionForms');
  // Until the builder opens, a second click (a double-click) must not add
  // the template twice.
  let added = false;
  const useStarter = () => {
    if (added) return;
    added = true;
    const f = store.put('inspectionForms', { ...starterForm(newId), archived: false });
    toast('已添加出车前点检表');
    navigate(`/inspection-forms/${f.id}`);
  };
  const body = ctx.live(() => {
    const today = app.today();
    const forms = store.all('inspectionForms').filter((f) => !f.archived);
    const archived = store.all('inspectionForms').filter((f) => f.archived);
    const subs = store.all('inspections');
    const vehicles = store.all('vehicles').filter((v) => !v.archived);
    const due = inspectionsDue(forms, vehicles, subs, today, addInterval);
    if (!forms.length && !archived.length) {
      return h('section.card', emptyState({ icon: 'clipboard-check', title: '暂无点检表单', text: '您可以直接使用预设的出车前点检表并按需调整，或从头创建自定义表单。', actions: editable ? [h('button.btn.primary', { type: 'button', onClick: useStarter }, icon('sparkles', 16), '使用出车前模板'), h('a.btn', { href: '#/inspection-forms/new' }, '从头创建')] : null }));
    }
    const card = (f) => {
      const count = subs.filter((s) => s.formId === f.id).length;
      const fdue = due.filter((d) => d.form.id === f.id);
      const overdue = fdue.filter((d) => d.overdue).length;
      return h(
        'li.form-card',
        h('div.form-card-head', h('span.form-card-icon', icon('clipboard-check', 20)), h('a.grow.form-card-title', { href: editable ? `#/inspection-forms/${f.id}` : `#/inspections?f_form=${f.id}` }, f.name), editable ? moreMenuButton([
          f.archived ? null : { label: '开始点检', icon: 'clipboard-check', run: () => navigate(`/inspections/start?form=${f.id}`) },
          { label: '复制表单', icon: 'copy', run: () => { const c = store.put('inspectionForms', { ...structuredClone(f), id: undefined, createdAt: undefined, archived: false, sample: false, name: `${f.name} (副本)`, items: f.items.map((it) => ({ ...it, id: newId() })) }); navigate(`/inspection-forms/${c.id}`); } },
          { label: f.archived ? '恢复' : '归档', icon: f.archived ? 'unarchive' : 'archive', run: () => (store.patch('inspectionForms', f.id, { archived: !f.archived }), toast(f.archived ? '表单已恢复' : '表单已归档')) },
        ]) : null),
        f.description ? h('p.form-card-desc', f.description) : null,
        h(
          'dl.form-card-stats',
          h('div', h('dt', '检查项'), h('dd', String(answerable(f).length))),
          h('div', h('dt', '适用车辆'), h('dd', f.vehicleIds?.length ? String(f.vehicleIds.length) : '全部')),
          h('div', h('dt', '点检周期'), h('dd', f.schedule?.every ? formatInterval(f.schedule) : '无')),
          h('div', h('dt', '提交次数'), h('dd', h('a', { href: `#/inspections?f_form=${f.id}` }, String(count)))),
        ),
        f.schedule?.every ? h('div.form-card-due', overdue ? pill(`${overdue} 辆车已逾期`, 'red') : pill('所有车辆均按期完成', 'green')) : null,
        h('div.form-card-foot', f.archived ? pill('已归档', 'gray') : h('a.btn.sm', { href: `#/inspections/start?form=${f.id}` }, icon('clipboard-check', 15), '开始')),
      );
    };
    const overdueList = due.filter((d) => d.overdue).slice(0, 12);
    return h(
      'div.stack',
      h('ul.form-cards', forms.map(card)),
      overdueList.length
        ? h(
            'section.card.panel',
            h('div.card-head', h('h2.grow', '逾期的计划点检')),
            h('ul.widget-list.no-top', overdueList.map((d) => h('li', h('a.widget-row', { href: `#/inspections/start?vehicle=${d.vehicle.id}&form=${d.form.id}` }, pill('已逾期', 'red'), h('span.grow.truncate', `${d.vehicle.name} · ${d.form.name}`), h('span.subtle', d.lastDate ? `上次 ${relativeDays(d.lastDate, today)}` : '从未点检'))))),
          )
        : null,
      archived.length ? h('details.archived-forms', h('summary', `已归档表单（${archived.length}）`), h('ul.form-cards', archived.map(card))) : null,
    );
  }, ['inspectionForms', 'inspections', 'vehicles']);
  return {
    node: h('div.page', h('header.page-header', h('div.titles', h('h1', '点检表单'), h('div.subtitle', '供驾驶员和技师填写的检查清单，不合格项将自动生成故障单。')), h('div.actions', editable ? h('button.btn', { type: 'button', onClick: useStarter }, icon('sparkles', 15), '出车前模板') : null, editable ? h('a.btn.primary', { href: '#/inspection-forms/new' }, icon('plus', 16), '新建表单') : null)), body),
    title: '点检表单',
  };
}
