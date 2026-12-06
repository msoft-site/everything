/**
 * Task list templates: reusable checklists (for example "Personal injury
 * intake") that can be applied to a matter to create its tasks at once.
 */
import '../styles/settings.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { field, textInput, select, card, emptyState } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { PRIORITIES, practiceAreaName } from '../core/settings.js';
import { newId } from '../core/ids.js';

const ASSIGNEES = [
  { value: 'responsible', label: '主办律师' },
  { value: 'originating', label: '案源律师' },
  { value: 'staff', label: '经办助理' },
];

export function openTaskListDialog(list = null) {
  let items = (list?.items || []).map((x) => ({ ...x }));
  if (!items.length) items.push({ id: `tli-${newId()}`, name: '', dueOffset: '', priority: 'normal', assignee: 'responsible' });
  const rows = h('ol.tl-items', { 'aria-label': '此清单中的任务' });

  function draw(focusIndex = null) {
    rows.replaceChildren(
      ...items.map((it, i) => {
        const name = h('input.input', { type: 'text', value: it.name, placeholder: '任务名称', 'aria-label': `任务 ${i + 1} 名称` });
        name.addEventListener('input', () => (it.name = name.value));
        const due = h('input.input.num', {
          type: 'number',
          min: '0',
          step: '1',
          value: it.dueOffset === null || it.dueOffset === undefined ? '' : String(it.dueOffset),
          placeholder: '无',
          'aria-label': `任务 ${i + 1} 截止天数（应用清单后第几天）`,
        });
        due.addEventListener('input', () => (it.dueOffset = due.value === '' ? '' : Math.max(0, Math.round(Number(due.value) || 0))));
        const pri = select({ name: `p${i}`, value: it.priority || 'normal', 'aria-label': `任务 ${i + 1} 优先级`, options: PRIORITIES.map((p) => ({ value: p.id, label: p.label })) });
        pri.addEventListener('change', () => (it.priority = pri.value));
        const who = select({ name: `a${i}`, value: it.assignee || 'responsible', 'aria-label': `任务 ${i + 1} 负责人`, options: ASSIGNEES });
        who.addEventListener('change', () => (it.assignee = who.value));
        return h(
          'li.tl-item',
          h('div.tl-name', name),
          h('label.tl-due', h('span.small.subtle', '第'), due, h('span.small.subtle', '天到期')),
          h('div.tl-pri', pri),
          h('div.tl-who', who),
          h(
            'div.tl-actions',
            h(
              'button.icon-btn.sm',
              { type: 'button', 'aria-label': `上移任务 ${i + 1}`, disabled: i === 0 || null, onClick: () => (([items[i - 1], items[i]] = [items[i], items[i - 1]]), draw(i - 1)) },
              icon('arrow-up', 15),
            ),
            h(
              'button.icon-btn.sm',
              {
                type: 'button',
                'aria-label': `下移任务 ${i + 1}`,
                disabled: i === items.length - 1 || null,
                onClick: () => (([items[i + 1], items[i]] = [items[i], items[i + 1]]), draw(i + 1)),
              },
              icon('arrow-down', 15),
            ),
            h('button.icon-btn.sm', { type: 'button', 'aria-label': `移除任务 ${i + 1}`, onClick: () => ((items = items.filter((_, k) => k !== i)), draw(Math.max(0, i - 1))) }, icon('trash', 15)),
          ),
        );
      }),
    );
    // With no rows left, focus goes to "Add task" instead of falling out of the dialog.
    if (focusIndex !== null) (rows.children[focusIndex]?.querySelector('input') || addBtn).focus();
  }
  const addBtn = h(
    'button.btn',
    { type: 'button', onClick: () => (items.push({ id: `tli-${newId()}`, name: '', dueOffset: '', priority: 'normal', assignee: 'responsible' }), draw(items.length - 1)) },
    icon('plus', 15),
    '添加任务',
  );
  draw();

  return formDialog({
    title: list ? '编辑任务清单' : '新建任务清单',
    size: 'full',
    body: h(
      'div.stack',
      h(
        'div.grid-2',
        field('清单名称', textInput({ name: 'name', value: list?.name || '', autofocus: true, placeholder: '例如：遗产规划标准流程' }), { required: true }),
        field(
          '业务领域',
          select({
            name: 'practiceAreaId',
            value: list?.practiceAreaId || '',
            options: [{ value: '', label: '全部业务领域' }, ...app.settings().practiceAreas.map((p) => ({ value: p.id, label: p.name }))],
          }),
        ),
      ),
      h(
        'div.stack-sm',
        h('h3.small-head', '任务列表'),
        rows,
        h('div', addBtn),
      ),
      h('p.subtle.small', '截止日期从清单应用到案件当天起算。留空表示无截止日期。'),
    ),
    submitLabel: list ? '保存清单' : '创建清单',
    onSubmit: (fd) => {
      const clean = items
        .filter((it) => String(it.name || '').trim())
        .map((it) => ({ ...it, name: it.name.trim(), dueOffset: it.dueOffset === '' || it.dueOffset === undefined ? null : Number(it.dueOffset) }));
      if (!clean.length) {
        toast('请至少向清单中添加一项任务。', { type: 'error' });
        rows.querySelector('input')?.focus();
        return false;
      }
      const rec = app.store.put('taskLists', { ...(list || {}), name: String(fd.get('name')).trim(), practiceAreaId: fd.get('practiceAreaId') || '', items: clean });
      toast(list ? '任务清单已保存' : '任务清单已创建');
      return rec;
    },
  });
}

async function deleteTaskList(t) {
  const ok = await confirmDialog({ title: `删除“${t.name}”？`, message: '已通过此清单创建的任务将保留在各自案件中。', confirmLabel: '删除清单', danger: true });
  if (!ok) return;
  app.store.remove('taskLists', t.id);
  toast('任务清单已删除', { action: { label: '撤销', run: () => app.store.restore('taskLists', t) } });
}

export function taskListsSection(ctx) {
  const body = h('div');
  function draw() {
    const lists = [...app.store.all('taskLists')].sort((a, b) => a.name.localeCompare(b.name));
    body.replaceChildren(
      lists.length
        ? h(
            'ul.settings-cards',
            lists.map((t) =>
              h(
                'li.settings-card',
                h('span.settings-card-icon', icon('list-todo', 18)),
                h(
                  'div.grow',
                  h('button.link-btn.settings-card-title', { type: 'button', onClick: () => openTaskListDialog(t) }, t.name),
                  h(
                    'div.subtle.small',
                    [practiceAreaName(app.settings(), t.practiceAreaId) || '全部业务领域', `${(t.items || []).length} 项任务`].join(' · '),
                  ),
                ),
                h(
                  'button.icon-btn.sm',
                  {
                    type: 'button',
                    'aria-label': `${t.name} 的操作`,
                    onClick: (e) =>
                      openMenu(e.currentTarget, [
                        { label: '编辑', icon: 'pencil', run: () => openTaskListDialog(t) },
                        {
                          label: '复制',
                          icon: 'copy',
                          run: () => app.store.put('taskLists', { name: `${t.name}（副本）`, practiceAreaId: t.practiceAreaId, items: (t.items || []).map((x) => ({ ...x, id: `tli-${newId()}` })) }),
                        },
                        { separator: true },
                        { label: '删除', icon: 'trash', danger: true, run: () => deleteTaskList(t) },
                      ]),
                  },
                  icon('more', 16),
                ),
              ),
            ),
          )
        : emptyState({
            compact: true,
            icon: 'list-todo',
            title: '暂无任务清单',
            text: '只需创建一次待办清单，即可一键应用到任意案件并自动生成带截止日期的任务。',
            headingLevel: 3,
          }),
    );
  }
  draw();
  ctx.watch(['taskLists'], draw);
  return card({
    title: '任务清单',
    actions: h('button.btn.primary.sm', { type: 'button', onClick: () => openTaskListDialog() }, icon('plus', 15), '新建任务清单'),
    body,
  });
}
