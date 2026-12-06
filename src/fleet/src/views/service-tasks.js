import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { renderList, fieldFilter } from '../ui/grid.js';
import { openFormDialog } from '../ui/form.js';
import { app, canEdit } from '../app.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { dash, money, archiveBulk } from './common.js';
import { docTotals } from '../core/totals.js';

export function render(ctx) {
  const store = app.store;
  const editable = canEdit('serviceTasks');
  const usage = () => {
    const m = new Map();
    for (const e of store.all('serviceEntries')) for (const li of e.lineItems || []) if (li.taskId) m.set(li.taskId, (m.get(li.taskId) || 0) + 1);
    return m;
  };
  let used = usage();
  ctx.onDispose(store.subscribe((c) => c.has('serviceEntries') && (used = usage())));
  const remCount = (t) => store.all('reminders').filter((r) => r.taskId === t.id).length;
  return renderList(ctx, {
    key: 'service-tasks',
    title: '维保项目',
    intro: '用于维保提醒、维修工单和维保记录的保养与维修项目目录。',
    coll: 'serviceTasks',
    watch: ['reminders', 'serviceEntries'],
    csvName: 'service-tasks',
    actions: editable ? [h('button.btn.primary', { type: 'button', onClick: () => openTaskDialog({}) }, icon('plus', 16), '添加维保项目')] : [],
    tabs: [
      { id: 'active', label: '在用', filter: (t) => !t.archived },
      { id: 'archived', label: '已归档', filter: (t) => t.archived },
    ],
    filters: [fieldFilter('category', '分类', 'category', () => app.settings().serviceCategories.map((c) => ({ value: c, label: c })))],
    defaultSort: { id: 'name', dir: 'asc' },
    search: (t) => [t.name, t.category, t.description].join(' '),
    columns: [
      { id: 'name', label: '名称', fixed: true, render: (t) => (editable ? h('button.link-btn.strong', { type: 'button', onClick: () => openTaskDialog(t) }, t.name) : h('strong', t.name)), sort: (t) => t.name },
      { id: 'category', label: '分类', render: (t) => t.category || dash(), sort: (t) => t.category || '' },
      { id: 'description', label: '说明', render: (t) => h('span.truncate', t.description || ''), sort: (t) => t.description || '' },
      { id: 'reminders', label: '关联提醒', align: 'r', render: (t) => String(remCount(t)), sort: remCount },
      { id: 'entries', label: '执行次数', align: 'r', render: (t) => String(used.get(t.id) || 0), sort: (t) => used.get(t.id) || 0 },
    ],
    mobile: (t) => h('div.grow', h('strong', t.name), h('div.subtle', t.category || '')),
    bulk: editable ? [archiveBulk('serviceTasks', '维保项目')] : null,
    empty: { icon: 'wrench', title: '暂无维保项目', text: '添加需要跟踪的保养和维修项目，如更换机油、轮胎换位等。' },
  });
}

export function openTaskDialog(t) {
  const store = app.store;
  const s = app.settings();
  const existing = t.id ? store.get('serviceTasks', t.id) : null;
  return openFormDialog({
    title: existing ? '编辑维保项目' : '新建维保项目',
    record: { category: s.serviceCategories[0], ...t },
    fields: [
      { id: 'name', label: '名称', required: true, span: 2 },
      { id: 'category', label: '分类', type: 'select', options: () => s.serviceCategories },
      { id: 'description', label: '说明', type: 'textarea', rows: 3, span: 2 },
    ],
    extraFooter: existing
      ? ({ close }) =>
          h(
            'button.btn.subtle-danger',
            {
              type: 'button',
              onClick: async () => {
                const onLine = (d) => (d.lineItems || []).some((li) => li.taskId === existing.id);
                const inUse = store.all('reminders').some((r) => r.taskId === existing.id) || store.all('serviceEntries').some(onLine) || store.all('workOrders').some(onLine) || store.all('servicePrograms').some((p) => (p.schedules || []).some((x) => x.taskId === existing.id));
                if (inUse || existing.archived) {
                  store.patch('serviceTasks', existing.id, { archived: !existing.archived });
                  toast(existing.archived ? '维保项目已恢复' : '该项目已在历史记录中使用，已归档而非删除。');
                  return close();
                }
                if (await confirmDialog({ title: '删除维保项目？', message: `将删除“${existing.name}”。`, confirmLabel: '删除', danger: true })) {
                  store.remove('serviceTasks', existing.id);
                  close();
                }
              },
            },
            icon(existing.archived ? 'unarchive' : 'trash', 15),
            existing.archived ? '恢复' : '删除',
          )
      : null,
    onSave: (v) => {
      const saved = store.put('serviceTasks', { archived: false, ...(existing || {}), ...v });
      toast(existing ? '维保项目已保存' : '维保项目已添加');
      return saved;
    },
  });
}

export { money, docTotals };
