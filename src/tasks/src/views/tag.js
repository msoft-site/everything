import { el } from '../lib/dom.js';
import { icon } from '../ui/icons.js';
import { store, compareTasks } from '../lib/store.js';
import { taskCard } from '../ui/taskrow.js';
import { plural } from '../lib/util.js';

/** Every task carrying a tag, across all lists. */
export function tagView(tag, { navigate }) {
  const open = store.tasks.filter((t) => !t.done && t.tags?.includes(tag)).sort(compareTasks);
  const done = store.tasks.filter((t) => t.done && t.tags?.includes(tag))
    .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));

  const root = el('div', {},
    el('header.view-head', {},
      el('button.icon-btn', { html: icon('chevL', 20), 'aria-label': '返回清单列表', onclick: () => navigate('#/lists') }),
      el('div.grow', { style: { minWidth: 0 } },
        el('h1.view-title', {}, `#${tag}`),
        el('p.view-sub', {}, `全部清单中共有 ${open.length} 项待办任务`)
      )
    )
  );

  if (open.length) {
    root.append(taskCard(open, { showList: true }));
  } else {
    root.append(el('div.card', {}, el('div.empty', {},
      el('div.empty-icon', { html: icon('search', 26) }),
      el('h3', {}, done.length ? '全部完成' : '暂无带有此标签的任务'),
      el('p', {}, done.length
        ? '带有此标签的所有任务均已完成。'
        : `可在编辑任务时添加标签，或在快速添加栏中输入 #${tag}。`)
    )));
  }

  if (done.length) {
    root.append(
      el('div.section-label', {}, '已完成', el('span.count', {}, `${done.length} 项`)),
      taskCard(done, { showList: true })
    );
  }

  return root;
}
