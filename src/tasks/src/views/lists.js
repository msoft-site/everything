import { el } from '../lib/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { store } from '../lib/store.js';
import { taskCard } from '../ui/taskrow.js';
import { openTaskForm } from '../ui/taskform.js';
import { openListForm } from '../ui/listform.js';
import { openShareSheet } from '../ui/sharesheet.js';
import { openRowMenu } from '../ui/rowmenu.js';
import { makeSortable } from '../ui/sortable.js';
import { quickAddBar } from '../ui/quickadd.js';
import { plural } from '../lib/util.js';

/** All lists as tappable cards. */
export function listsView({ navigate }) {
  const root = el('div', {},
    el('header.view-head', {},
      el('div', {},
        el('h1.view-title', {}, '清单'),
        el('p.view-sub', {}, '个人与共享清单')
      ),
      el('div.view-actions', {},
        el('button.btn.btn-primary', {
          html: icon('plus', 15, 2.4),
          onclick: () => openListForm({ onSaved: (l) => l && navigate(`#/list/${l.id}`) }),
        }, ' 新建清单')
      )
    )
  );

  if (!store.lists.length) {
    root.append(el('div.card', {}, el('div.empty', {},
      el('div.empty-icon', { html: icon('grid', 26) }),
      el('h3', {}, '暂无清单'),
      el('p', {}, '使用清单分类管理家庭、工作与各类项目，立即创建第一个清单吧。')
    )));
    return root;
  }

  // The keyboard/screen-reader path to reordering (dragging is the other):
  // the same Move up/down menu task rows use, one per card.
  async function moveListBy(list, dir) {
    const seq = store.lists;
    const i = seq.findIndex((x) => x.id === list.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= seq.length) return;
    const args = dir < 0
      ? { prevId: seq[j - 1]?.id || null, nextId: seq[j].id }
      : { prevId: seq[j].id, nextId: seq[j + 1]?.id || null };
    await store.reorderList(list.id, args);
    toast(dir < 0 ? '已上移' : '已下移', { duration: 1200 });
  }

  const listActions = (l) => {
    const i = store.lists.findIndex((x) => x.id === l.id);
    return [
      { icon: 'chevUp', label: '上移', disabled: i <= 0, onClick: () => moveListBy(l, -1) },
      { icon: 'chevDown', label: '下移', disabled: i === store.lists.length - 1, onClick: () => moveListBy(l, 1) },
    ];
  };

  const grid = el('div.list-grid', {},
    store.lists.map((l) => {
      const open = store.tasks.filter((t) => t.listId === l.id && !t.done).length;
      return el('div.list-card', { dataset: { listId: l.id } },
        el('button.l-open', { 'aria-label': `打开清单：${l.name}`, onclick: () => navigate(`#/list/${l.id}`) },
          el('span.l-icon', {
            html: icon(l.icon, 19),
            style: { background: `color-mix(in srgb, var(--slot-${l.slot}) 14%, transparent)`, color: `var(--slot-${l.slot})` },
          }),
          el('div.grow', {},
            el('div.l-name', {}, l.name,
              l.collab ? el('span.shared-mark', { html: icon('users', 13, 2.2), title: '共享清单：所有成员均可编辑' })
                : l.shared ? el('span.shared-mark', { html: icon('eye', 13, 2.2), title: '已通过只读链接共享' }) : null),
            el('div.l-sub', {}, open ? `${open} 项待办` : '全部完成')
          ),
          el('span.l-count', {}, String(open || ''))
        ),
        el('button.icon-btn.row-menu', {
          html: icon('more', 17),
          'aria-label': `“${l.name}”的更多操作`,
          'aria-haspopup': 'dialog',
          onclick: (e) => {
            e.stopPropagation();
            openRowMenu({ id: l.id, title: l.name }, listActions(l));
          },
        })
      );
    })
  );
  makeSortable(grid, {
    itemSelector: '.list-card',
    grid: true,
    onDrop: (item, prev, next) => store.reorderList(item.dataset.listId, {
      prevId: prev?.dataset.listId || null,
      nextId: next?.dataset.listId || null,
    }),
  });
  root.append(grid);

  const tags = store.allTags();
  if (tags.length) {
    root.append(
      el('div.section-label', {}, '标签'),
      el('div.tag-cloud', {},
        tags.map(({ tag, open }) => el('button.tag-chip.big', {
          onclick: () => navigate(`#/tag/${encodeURIComponent(tag)}`),
        },
          `#${tag}`,
          open ? el('span.count', {}, String(open)) : null
        )))
    );
  }

  return root;
}

/** One list: its open tasks, then completed. */
export function listDetailView(listId, { navigate }) {
  const list = store.listById(listId);
  if (!list) {
    return el('div.card', { style: { marginTop: '24px' } }, el('div.empty', {},
      el('div.empty-icon', { html: icon('grid', 26) }),
      el('h3', {}, '未找到清单'),
      el('p', {}, '该清单可能已被删除。'),
      el('button.btn.btn-ghost', { style: { marginTop: '14px' }, onclick: () => navigate('#/lists') }, '查看全部清单')
    ));
  }

  // Detail view is the list's own space: the user's manual (drag) order
  // rules here, while Today/Upcoming keep their date-first grouping.
  const open = store.manualTasks(list.id);
  const done = store.completedTasks(list.id);

  async function moveBy(task, dir) {
    const seq = store.manualTasks(list.id);
    const i = seq.findIndex((t) => t.id === task.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= seq.length) return;
    const args = dir < 0
      ? { prevId: seq[j - 1]?.id || null, nextId: seq[j].id }
      : { prevId: seq[j].id, nextId: seq[j + 1]?.id || null };
    await store.reorderTask(task.id, args);
    toast(dir < 0 ? '已上移' : '已下移', { duration: 1200 });
  }

  const rowActions = (task) => {
    const seq = store.manualTasks(list.id);
    const i = seq.findIndex((t) => t.id === task.id);
    if (i < 0) return null; // completed rows have no ordering
    return [
      { icon: 'chevUp', label: '上移', disabled: i === 0, onClick: () => moveBy(task, -1) },
      { icon: 'chevDown', label: '下移', disabled: i === seq.length - 1, onClick: () => moveBy(task, 1) },
    ];
  };

  const root = el('div', {},
    el('header.view-head', {},
      el('button.icon-btn', { html: icon('chevL', 20), 'aria-label': '返回清单列表', onclick: () => navigate('#/lists') }),
      el('span.l-icon', {
        html: icon(list.icon, 19), 'aria-hidden': 'true',
        style: {
          background: `color-mix(in srgb, var(--slot-${list.slot}) 14%, transparent)`, color: `var(--slot-${list.slot})`,
        },
      }),
      el('div.grow', { style: { minWidth: 0 } },
        el('h1.view-title', {}, list.name),
        el('p.view-sub', {},
          list.collab?.role === 'member' ? `由 ${list.collab.ownerName || '创建者'} 共享`
            : list.collab ? '共享清单：所有成员均可编辑'
              : list.shared ? '已通过实时只读链接共享'
                : `${open.length} 项待办任务`)
      ),
      el('div.view-actions', {},
        el('button.icon-btn', {
          html: icon('share', 18),
          'aria-label': list.shared || list.collab ? '共享设置' : '共享清单',
          style: list.shared || list.collab ? { color: 'var(--accent)' } : null,
          onclick: () => openShareSheet(list),
        }),
        // Members don't own the list's name/color — the owner's manifest
        // would overwrite any local edit on the next sync.
        list.collab?.role !== 'member' && el('button.icon-btn', {
          html: icon('pencil', 18), 'aria-label': '编辑清单',
          onclick: () => openListForm({ list }),
        }),
        el('button.btn.btn-primary', {
          html: icon('plus', 15, 2.4),
          onclick: () => openTaskForm({ listId: list.id }),
        }, ' 添加')
      )
    )
  );

  root.append(quickAddBar({ listId: list.id }));

  if (open.length) {
    const openCard = taskCard(open, { actions: rowActions });
    makeSortable(openCard, {
      itemSelector: '.task-row',
      carrySelector: '.subtask-strip',
      onDrop: (item, prev, next) => store.reorderTask(item.dataset.taskId, {
        prevId: prev?.dataset.taskId || null,
        nextId: next?.dataset.taskId || null,
      }),
    });
    root.append(openCard);
  } else {
    root.append(el('div.card', {}, el('div.empty', {},
      el('div.empty-icon', { html: icon('checkBig', 26) }),
      el('h3', {}, done.length ? '全部完成' : '暂无任务'),
      el('p', {}, done.length ? '此清单中的所有任务均已完成。' : '为这个清单添加第一条任务吧。')
    )));
  }

  if (done.length) {
    root.append(
      el('div.section-label', {}, '已完成', el('span.count', {}, `${done.length} 项`)),
      taskCard(done)
    );
  }

  return root;
}
