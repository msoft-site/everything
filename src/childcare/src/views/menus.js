/**
 * Menus: what is served each day of the week. Teachers' meal entries are
 * prefilled from it. One record per week, keyed by the Monday.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, emptyState } from '../ui/components.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { setQuery } from '../ui/router.js';
import { app, isFamily } from '../app.js';
import { startOfWeek, addDays, formatDate } from '../core/dates.js';

export const MEALS = [
  { key: 'breakfast', label: '早餐' },
  { key: 'amSnack', label: '上午加餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'pmSnack', label: '下午加餐' },
  { key: 'dinner', label: '晚餐' },
];

export function render(ctx) {
  const store = app.store;
  let week = startOfWeek(/^\d{4}-\d{2}-\d{2}$/.test(ctx.query.week || '') ? ctx.query.week : app.today(), 1);
  const days = [1, 2, 3, 4, 5];

  const body = ctx.live(() => {
    const rec = store.get('menus', week);
    const meals = MEALS.filter((m) => (app.settings().mealTypes || []).includes(m.label) || rec?.days && days.some((d) => rec.days[d]?.[m.key]));
    const edit = !isFamily();
    const save = (day, key, value) => {
      const cur = structuredClone(store.get('menus', week) || { id: week, weekStart: week, days: {} });
      cur.days ||= {};
      cur.days[day] = { ...(cur.days[day] || {}), [key]: value };
      store.put('menus', cur);
    };
    const nav = h(
      'div.toolbar',
      h('button.icon-btn.bordered', { type: 'button', 'aria-label': '上一周', onClick: () => go(-7) }, icon('chevron-left')),
      h('strong.month-label', `${formatDate(week, { month: 'long', day: 'numeric' })}当周`),
      h('button.icon-btn.bordered', { type: 'button', 'aria-label': '下一周', onClick: () => go(7) }, icon('chevron-right')),
      week !== startOfWeek(app.today(), 1) ? h('button.btn.sm.ghost', { type: 'button', onClick: () => ((week = startOfWeek(app.today(), 1)), setQuery({ week: null }), body.redraw()) }, '本周') : null,
      h('span.grow'),
      edit
        ? h(
            'button.btn',
            {
              type: 'button',
              onClick: async () => {
                const prev = store.get('menus', addDays(week, -7));
                if (!prev) return toast('上周没有可复制的食谱。', { type: 'info' });
                const target = week;
                const cur = store.get('menus', target);
                const hasMenu = cur && Object.values(cur.days || {}).some((d) => Object.values(d || {}).some(Boolean));
                if (hasMenu && !(await confirmDialog({ title: '替换本周食谱？', message: '本周已填写食谱，复制上周食谱将覆盖当前内容。', confirmLabel: '确认替换' }))) return;
                store.put('menus', { ...structuredClone(prev), id: target, weekStart: target, createdAt: undefined });
                toast('已复制上周食谱');
                // Editors do not redraw on menu changes, so show the copy now.
                if (week === target) body.redraw();
              },
            },
            icon('copy', 16),
            '复制上周食谱',
          )
        : null,
      h('button.btn', { type: 'button', onClick: () => window.print() }, icon('printer', 16), '打印'),
    );
    if (!rec && !edit) return [nav, emptyState({ icon: 'utensils', title: '本周暂未发布食谱', compact: true })];
    return [
      nav,
      h(
        'div.table-wrap.menu-wrap',
        h(
          'table.table.menu-table',
          h('caption.sr-only', `${formatDate(week)}当周食谱`),
          h('thead', h('tr', h('th', { scope: 'col' }, h('span.sr-only', '餐次')), days.map((d) => h(`th${addDays(week, d - 1) === app.today() ? '.today' : ''}`, { scope: 'col' }, formatDate(addDays(week, d - 1), { weekday: 'short', month: 'short', day: 'numeric' }))))),
          h(
            'tbody',
            meals.map((m) =>
              h(
                'tr',
                h('th', { scope: 'row' }, m.label),
                days.map((d) => {
                  const v = rec?.days?.[d]?.[m.key] || '';
                  if (!edit) return h('td', v || h('span.subtle', '-'));
                  const t = h('textarea.menu-cell', { rows: 2, 'aria-label': `${m.label}，${formatDate(addDays(week, d - 1), { weekday: 'long' })}`, placeholder: '添加菜品' });
                  t.value = v;
                  t.addEventListener('change', () => save(d, m.key, t.value.trim()));
                  return h('td', t);
                }),
              ),
            ),
          ),
        ),
      ),
      edit
        ? h('p.subtle.small.mt', '修改会自动保存。记录幼儿餐饮动态时将自动预填对应食谱。')
        : rec?.notes
          ? h('p.mt', rec.notes)
          : null,
    ];
  }, isFamily() ? ['menus', 'settings'] : ['settings']); // Editors redraw on navigation only, so typing never loses focus.

  function go(n) {
    week = addDays(week, n);
    setQuery({ week });
    body.redraw();
  }

  return h('div.page.wide-page', pageHeader({ title: '每周食谱' }), body);
}
