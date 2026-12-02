import { el, clear } from '../lib/dom.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { emptyFilter, isFilterActive, DUE_FILTERS } from '../lib/filters.js';
import { LIST_SORTS, LIST_GROUPS } from '../lib/list.js';
import {
  chipsForScope, viewsForScope, sameViewFilter, pruneViewFilter, BUILT_IN_VIEWS,
} from '../lib/savedviews.js';
import { filterFor } from './filterbar.js';
import { viewStateFor, setViewState } from './viewstate.js';
import { openMenu } from './menu.js';
import { openModal, promptDialog, confirmDialog } from './modal.js';
import { initListReorder } from './reorder.js';
import { toast } from './toast.js';

/**
 * Saved views, as a row of chips above the filter bar.
 *
 * A view is a named filter plus the arrangement that went with it. Applying
 * one writes the same session state the filter bar and the list already keep,
 * so nothing downstream has to know this feature exists — which is also why a
 * view applies from the command palette before the view it belongs to is even
 * on screen.
 */

/* Which scopes have already had their remembered view restored this session.
   Clearing a filter by hand must not be undone by walking back into the
   project a minute later. */
const restored = new Set();

/** How an applied view reaches a view that is already mounted. */
const VIEW_APPLIED = 'pm:view-applied';

/** Everything a view holds, taken from the live session state. */
export function currentViewState(scope) {
  const filter = filterFor(scope);
  const { sort, group } = viewStateFor(scope);
  return { filter: { ...filter }, sort: { ...sort }, group };
}

/**
 * Apply a view to a scope. `available` is what the scope can still filter by,
 * so a view that names a deleted label loses that facet rather than quietly
 * returning nothing; the number dropped comes back for the caller to say.
 */
export function applySavedView(scope, view, available = null) {
  const { filter: pruned, dropped } = available
    ? pruneViewFilter(view.filter, available)
    : { filter: view.filter, dropped: 0 };
  Object.assign(filterFor(scope), emptyFilter(), {
    ...pruned,
    labelIds: [...(pruned.labelIds ?? [])],
    assigneeIds: [...(pruned.assigneeIds ?? [])],
    priorities: [...(pruned.priorities ?? [])],
    due: [...(pruned.due ?? [])],
  });
  setViewState(scope, view);
  restored.add(scope);
  store.rememberView(scope, view.id).catch((err) => console.error(err));
  return dropped;
}

/**
 * Tell whatever is on screen that a scope's view changed under it. The chips
 * and the host both re-render — which is what makes applying a view from the
 * command palette work while the board it belongs to is already open.
 */
export function announceView(scope) {
  window.dispatchEvent(new CustomEvent(VIEW_APPLIED, { detail: { scope } }));
}

/** Back to everything, and stop restoring this scope's last view. */
export function clearSavedView(scope) {
  Object.assign(filterFor(scope), emptyFilter());
  restored.add(scope);
  store.rememberView(scope, null).catch((err) => console.error(err));
}

/** Every view a scope offers, built-ins first. Used by the palette too. */
export function scopeViews(scope) {
  return chipsForScope(store.views, scope);
}

/**
 * savedViewsBar({ scope, available, onChange }) → node with .sync() and
 * .destroy()
 *
 * `available` returns { labelIds, assigneeIds } for the scope right now, so a
 * view can be pruned honestly; `onChange` is the host's re-render.
 */
export function savedViewsBar({ scope, available = () => null, onChange }) {
  const chips = el('div.views-chips');
  const note = el('span.views-note', { role: 'status', 'aria-live': 'polite' });

  const moreBtn = el('button.icon-btn.small.views-more', {
    type: 'button',
    html: icon('more', 16, 2),
    'aria-label': '视图选项',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    onclick: () => openMenu(moreBtn, [
      {
        label: '保存当前视图…',
        icon: 'plus',
        // A view of nothing is a view of everything, which needs no name.
        disabled: !isFilterActive(filterFor(scope)),
        onClick: saveCurrent,
      },
      {
        label: '管理视图…',
        icon: 'gear',
        disabled: !viewsForScope(store.views, scope).length,
        onClick: () => openManageViews(scope, () => { render(); onChange?.(); }),
      },
    ]),
  });

  const root = el('div.views-bar', { role: 'group', 'aria-label': '已保存视图' },
    chips, note, el('span.grow'), moreBtn);

  async function saveCurrent() {
    const name = await promptDialog({
      title: '保存当前视图',
      label: '视图名称',
      placeholder: '例如：我本周的任务',
      confirmLabel: '保存视图',
    });
    if (!name) return;
    const { filter, sort, group } = currentViewState(scope);
    try {
      const view = await store.saveView({ name, scope, filter, sort, group });
      await store.rememberView(scope, view.id);
      render();
      toast(`已保存“${view.name}”`, { icon: 'check' });
    } catch (err) {
      console.error(err);
      toast('无法保存视图，请检查网络连接', { icon: 'cloudOff' });
    }
  }

  function apply(view) {
    const dropped = applySavedView(scope, view, available());
    render();
    onChange?.();
    note.textContent = dropped
      ? `有 ${dropped} 个筛选条件已失效`
      : '';
  }

  function unapply() {
    clearSavedView(scope);
    note.textContent = '';
    render();
    onChange?.();
  }

  /**
   * Which chips are lit. The view that was actually applied wins, compared
   * against its own pruned filter — otherwise deleting the label a view
   * filtered by would light a *different* chip that happens to match what is
   * left. With nothing applied, any view whose filter matches lights up, so a
   * filter assembled by hand still finds its name.
   */
  function activeIds() {
    const current = filterFor(scope);
    const list = scopeViews(scope);
    const appliedId = store.lastViewFor(scope);
    const applied = list.find((v) => v.id === appliedId);
    if (applied) {
      const { filter: pruned } = pruneViewFilter(applied.filter, available() ?? {
        labelIds: applied.filter.labelIds, assigneeIds: applied.filter.assigneeIds,
      });
      if (sameViewFilter(pruned, current)) return new Set([applied.id]);
    }
    return new Set(list.filter((v) => sameViewFilter(v.filter, current)).map((v) => v.id));
  }

  function chipEl(view, lit) {
    const active = lit.has(view.id);
    const btn = el('button.view-chip', {
      type: 'button',
      className: `view-chip${active ? ' on' : ''}`,
      'aria-pressed': active ? 'true' : 'false',
      title: active ? `${view.name} — 当前已应用，点击清除` : `显示「${view.name}」`,
      onclick: () => (active ? unapply() : apply(view)),
      // The same options the manage dialog holds, where the chip is.
      oncontextmenu: (e) => {
        if (view.builtIn) return;
        e.preventDefault();
        openMenu(btn, [
          { label: '重命名…', icon: 'pencil', onClick: () => renameView(view, () => { render(); }) },
          {
            label: '删除视图',
            icon: 'trash',
            danger: true,
            onClick: () => deleteView(view, () => { render(); }),
          },
        ]);
      },
    },
      view.builtIn && el('span.view-chip-ic', {
        html: icon('sparkle', 12, 2), 'aria-hidden': 'true',
      }),
      el('span', {}, view.name)
    );
    return btn;
  }

  function render() {
    clear(chips);
    const lit = activeIds();
    for (const view of scopeViews(scope)) chips.append(chipEl(view, lit));
  }

  /**
   * Restore the view this scope was last looked at through — once per session,
   * and never over a filter the user has already set by hand.
   */
  function restore() {
    if (restored.has(scope)) return false;
    restored.add(scope);
    const id = store.lastViewFor(scope);
    if (!id || isFilterActive(filterFor(scope))) return false;
    const view = scopeViews(scope).find((v) => v.id === id);
    if (!view) return false;
    const dropped = applySavedView(scope, view, available());
    note.textContent = dropped
      ? `“${view.name}”中有 ${dropped} 个筛选条件已失效`
      : '';
    return true;
  }

  const onStoreChange = (e) => {
    if (e.detail?.scope === 'views' || e.detail?.scope === 'settings') render();
  };
  store.addEventListener('change', onStoreChange);

  /* Applied from somewhere else — the command palette, say. The bar redraws
     and the host re-renders through it. */
  const onApplied = (e) => {
    if (e.detail?.scope !== scope) return;
    render();
    onChange?.();
  };
  window.addEventListener(VIEW_APPLIED, onApplied);

  // Before the host's first render, so it draws through the restored view.
  restore();
  render();

  return Object.assign(root, {
    /** Called by the host after its own render, to relight the chips. */
    sync() {
      render();
      /* A filter edited by hand is no longer the view it started as, so the
         scope stops remembering one: restoring a named view over someone's own
         filter next session would be a surprise. At most one write, since the
         next call finds nothing to forget. */
      const id = store.lastViewFor(scope);
      if (id && !activeIds().has(id)) {
        store.rememberView(scope, null).catch((err) => console.error(err));
      }
    },
    destroy() {
      store.removeEventListener('change', onStoreChange);
      window.removeEventListener(VIEW_APPLIED, onApplied);
    },
  });
}

async function renameView(view, done) {
  const name = await promptDialog({
    title: '重命名视图',
    label: '视图名称',
    value: view.name,
    confirmLabel: '保存',
  });
  if (!name) return;
  try {
    await store.renameView(view.id, name);
    done?.();
  } catch (err) {
    console.error(err);
    toast('无法重命名，请检查网络连接', { icon: 'cloudOff' });
  }
}

async function deleteView(view, done) {
  const ok = await confirmDialog({
    title: `删除视图“${view.name}”？`,
    message: '仅删除该视图，不会影响任何任务数据。',
    confirmLabel: '删除视图',
  });
  if (!ok) return;
  try {
    await store.deleteView(view.id);
    done?.();
  } catch (err) {
    console.error(err);
    toast('无法删除，请检查网络连接', { icon: 'cloudOff' });
  }
}

/**
 * Rename, delete, and reorder — in a list, because that is where dragging a
 * row means something. Built-ins are shown as what they are: always there,
 * and not yours to rename.
 */
export function openManageViews(scope, onDone) {
  const list = el('div.recover-list.views-manage');

  function render() {
    clear(list);
    const saved = viewsForScope(store.views, scope);
    if (!saved.length) {
      list.append(el('p.form-hint', {}, '暂无已保存视图。先在看板中设置好筛选条件，再通过视图菜单保存即可。'));
    }
    for (const view of saved) {
      list.append(el('div.recover-row.views-row', { dataset: { id: view.id } },
        el('button.checklist-grip.drag-handle', {
          type: 'button',
          html: icon('grip', 14, 2),
          'aria-label': `调整「${view.name}」的顺序。按 Alt 加方向键上下移动。`,
          title: '拖拽排序',
          onkeydown: (e) => {
            if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            const at = viewsForScope(store.views, scope).findIndex((v) => v.id === view.id);
            const to = e.key === 'ArrowUp' ? at - 1 : at + 1;
            if (to < 0 || to >= saved.length) return;
            move(view.id, to);
          },
        }),
        el('span.recover-main', {},
          el('div.recover-title', {}, view.name),
          el('div.recover-sub', {}, describeView(view))
        ),
        el('button.icon-btn.small', {
          type: 'button',
          html: icon('pencil', 14, 2),
          'aria-label': `重命名 ${view.name}`,
          onclick: () => renameView(view, () => { render(); onDone?.(); }),
        }),
        el('button.icon-btn.small', {
          type: 'button',
          html: icon('trash', 14, 2),
          'aria-label': `删除 ${view.name}`,
          onclick: () => deleteView(view, () => { render(); onDone?.(); }),
        })
      ));
    }
  }

  function move(id, toIndex) {
    store.moveView(scope, id, toIndex).then((moved) => {
      if (!moved) return;
      render();
      onDone?.();
      list.querySelector(`[data-id="${CSS.escape(id)}"] .drag-handle`)?.focus();
    }).catch((err) => {
      console.error(err);
      toast('无法保存排序，请检查网络连接', { icon: 'cloudOff' });
    });
  }

  render();

  const reorder = initListReorder(list, {
    itemSelector: '.views-row',
    handleSelector: '.drag-handle',
    onReorder: (id, toIndex) => move(id, toIndex),
  });

  const doneBtn = el('button.btn.btn-primary', {});
  const modal = openModal({
    title: '已保存视图',
    dismissOnBack: true,
    onClose: () => reorder.destroy(),
    content: el('div', {},
      list,
      el('p.form-hint', {}, '「已逾期」「高优先级」与「未排期」为系统内置视图，始终可用且不可修改。'),
      el('div.row.row-end', {}, doneBtn)
    ),
  });
  doneBtn.textContent = '完成';
  doneBtn.addEventListener('click', () => modal.close());
  return modal;
}

const labelFor = (list, key, fallback) =>
  list.find((item) => (item.key ?? item.value) === key)?.label ?? fallback;

/** A one-line account of what a view shows, in the words the menus use. */
export function describeView(view) {
  const parts = [];
  const f = view.filter ?? {};
  if (f.text?.trim()) parts.push(`“${f.text.trim()}”`);
  if (f.labelIds?.length) parts.push(`${f.labelIds.length} 个标签`);
  if (f.assigneeIds?.length) parts.push(`${f.assigneeIds.length} 位负责人`);
  if (f.priorities?.length) parts.push(`${f.priorities.length} 个优先级`);
  if (f.due?.length) parts.push(f.due.map((d) => labelFor(DUE_FILTERS, d, d)).join('、'));
  if (!parts.length) parts.push('全部任务');
  const sort = view.sort?.key && view.sort.key !== 'board'
    ? `按${labelFor(LIST_SORTS, view.sort.key, view.sort.key)}排序`
      + (view.sort.dir === 'desc' ? '（降序）' : '')
    : null;
  const group = view.group && view.group !== 'column'
    ? `按${labelFor(LIST_GROUPS, view.group, view.group)}分组`
    : null;
  return [parts.join(' · '), sort, group].filter(Boolean).join(' · ');
}

/** Built-in views, for anything that wants to list them without the store. */
export { BUILT_IN_VIEWS };
