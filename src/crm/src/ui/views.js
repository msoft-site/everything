/**
 * Saved views in the UI: the chip row above a list's filters, and the
 * small menu behind the one that is active.
 *
 * A chip applies a filter set; the menu renames, reorders, sets the
 * default the page opens with, or deletes. "Save this view" appears
 * whenever what is on screen isn't one of the saved sets already.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { CONTACT_STATUSES } from '../lib/statuses.js';
import { CLOSE_WINDOWS } from '../lib/forecast.js';
import {
  MAX_VIEWS, MAX_VIEW_NAME, applyFilters, isEmptyFilters, matchingView,
  reorderViews, withDefault, describeFilters, viewKind, viewById, defaultView,
  DEAL_SORT_COLUMNS, dealSortLabel,
} from '../lib/views.js';


/** What currently exists, so a stale condition can be dropped on apply. */
export function filterContext(kind) {
  const context = {
    tags: store.allTags(kind).map((t) => t.name),
    fields: store.customFields(kind).map((f) => f.id),
  };
  if (kind === 'deals') {
    context.stages = store.stages().map((s) => s.id);
    context.sortKeys = DEAL_SORT_COLUMNS.map((c) => c.key);
  }
  return context;
}

/**
 * The words a saved view is described in - the same ones the chips, the
 * selects, and the table headings show, so a view never explains itself in
 * vocabulary the user has never seen. `cold` is the Leads list's own
 * cross-cut rather than a stored status, and it lives here with the rest.
 */
function filterWords() {
  return {
    statusLabel: (value) => (value === 'cold' ? '久未联系'
      : CONTACT_STATUSES.find((s) => s.value === value)?.label || value),
    stageLabel: (id) => store.stages().find((s) => s.id === id)?.label || id,
    windowLabel: (value) => CLOSE_WINDOWS.find((w) => w.value === value)?.label || value,
    sortLabel: dealSortLabel,
  };
}

/** One line naming every condition a filter set carries. */
function filterSummary(kind, filters) {
  return describeFilters(kind, filters, filterWords());
}

/**
 * Apply a saved view, reporting anything it had to leave out - a view is a
 * set of conditions, and one of them can outlive the thing it names.
 */
export function useView(kind, view) {
  const { filters, dropped } = applyFilters(kind, view.filters, filterContext(kind));
  if (dropped.length) {
    toast(`${view.name} · 已忽略 ${dropped.join('、')}`, { icon: 'alert', duration: 7000 });
  }
  return filters;
}

const fail = () => toast('保存失败，请检查网络连接', { icon: 'wifiOff' });

/**
 * The filters a list should open with: the view named in the URL (the
 * palette links straight into one), else the list's default view, else
 * nothing. Null when the list opens unfiltered, which is most of the time.
 */
export function startingFilters(kind, params) {
  const id = params?.get?.('view');
  const view = id ? viewById(store.settings, kind, id) : defaultView(store.settings, kind);
  if (!view) return null;
  return { view, filters: useView(kind, view) };
}

/**
 * The chip row. `filters` is what is on screen right now; `onApply` gets a
 * filter set to adopt, and `onChanged` is called when the saved list
 * itself changes (so the row can be rebuilt).
 *
 * Returns null when there is nothing to show and nothing to save - an
 * unfiltered list with no saved views has no business growing a row.
 */
export function viewChips({ kind, filters, onApply, onChanged }) {
  const views = store.views(kind);
  const active = matchingView(store.settings, kind, filters);
  const savable = !isEmptyFilters(kind, filters) && !active;
  if (!views.length && !savable) return null;

  const row = el('div.view-chips', { role: 'group', 'aria-label': '已保存视图' });

  for (const view of views) {
    const on = active?.id === view.id;
    row.append(el('button.filter-chip.view-chip', {
      type: 'button',
      className: `filter-chip view-chip${on ? ' active' : ''}`,
      'aria-pressed': String(on),
      title: filterSummary(kind, view.filters),
      dataset: { focusKey: `view-chip-${view.id}` },
      onclick: () => onApply(useView(kind, view)),
    },
      view.default && el('span', { html: icon('check', 12, 2.6), 'aria-hidden': 'true' }),
      view.name
    ));
    if (!on) continue;
    row.append(el('button.icon-btn.view-menu', {
      type: 'button',
      html: icon('more', 15, 2),
      'aria-label': `管理视图 ${view.name}`,
      'aria-haspopup': 'dialog',
      dataset: { focusKey: `view-menu-${view.id}` },
      onclick: () => openViewMenu({ kind, view, onChanged }),
    }));
  }

  if (savable) {
    const atCap = views.length >= MAX_VIEWS;
    row.append(el('button.filter-chip.view-save', {
      type: 'button',
      disabled: atCap,
      title: atCap ? `每个列表最多保存 ${MAX_VIEWS} 个视图` : null,
      dataset: { focusKey: 'view-save' },
      onclick: () => openSaveView({ kind, filters, onChanged }),
    },
      el('span', { html: icon('plus', 12, 2.6), 'aria-hidden': 'true' }),
      '保存当前视图'
    ));
  }

  return row;
}

/** Name it, and it is saved with whatever is on screen. */
function openSaveView({ kind, filters, onChanged }) {
  const name = el('input.input', {
    type: 'text', id: 'view-name', required: true, maxlength: MAX_VIEW_NAME,
    autocomplete: 'off', placeholder: '例如：SaaS 行业久未联系线索',
  });
  const asDefault = el('input', { type: 'checkbox', id: 'view-default' });

  const save = async (e) => {
    e.preventDefault();
    const label = name.value.trim();
    if (!label) { name.reportValidity(); return; }
    const view = { name: label, filters, default: asDefault.checked };
    const next = asDefault.checked
      ? [...withDefault(store.views(kind), null), { ...view, default: true }]
      : [...store.views(kind), view];
    try {
      await store.setViews(kind, next);
    } catch {
      fail();
      return;
    }
    modal.close();
    toast(`视图“${label}”已保存`, { icon: 'check' });
    onChanged?.();
  };

  const form = el('form.form', { onsubmit: save },
    el('p.settings-note.sheet-note', {},
      `将保存当前筛选条件：${filterSummary(kind, filters)}。每次打开列表时都会动态计算。`),
    el('div.settings-body', {},
      el('div.field', {},
        el('label.field-label', { for: 'view-name' }, '视图名称'),
        name
      ),
      el('label.check-row', { for: 'view-default' },
        asDefault,
        el('span', {}, `默认使用此视图打开${viewKind(kind)?.label || '此列表'}`)
      )
    ),
    el('div.form-actions', {},
      el('div.grow'),
      el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
      el('button.btn.btn-primary', { type: 'submit' }, '保存视图')
    )
  );

  const modal = openModal({ title: '保存当前视图', content: form, focusFirst: true });
  return modal;
}

/** Rename, reorder, default, delete - the whole life of a saved view. */
function openViewMenu({ kind, view, onChanged }) {
  const views = store.views(kind);
  const at = views.findIndex((v) => v.id === view.id);

  const write = async (next, message) => {
    try {
      await store.setViews(kind, next);
    } catch {
      fail();
      return;
    }
    modal.close();
    if (message) toast(message, { icon: 'check' });
    onChanged?.();
  };

  const row = (iconName, title, sub, onclick) => el('button.settings-row', {
    type: 'button', onclick,
  },
    el('span.row-ic', { html: icon(iconName, 20, 1.8) }),
    el('div.grow.min0', {},
      el('div.title', {}, title),
      sub && el('div.sub', {}, sub)
    ),
    el('span.row-chev', { html: icon('chevR', 18) })
  );

  const modal = openModal({
    title: view.name,
    content: el('div', {},
      el('div.settings-list', {},
        row('pencil', '重命名', null, () => {
          modal.close();
          setTimeout(() => openRenameView({ kind, view, onChanged }), 120);
        }),
        row(view.default ? 'circleX' : 'check',
          view.default ? '取消设为默认视图' : '设为默认打开视图',
          view.default ? '恢复为默认不筛选打开列表' : '每次进入此列表时自动应用',
          () => write(withDefault(views, view.default ? null : view.id),
            view.default ? '已取消默认视图' : `已将“${view.name}”设为默认视图`)),
        at > 0 && row('chevU', '前移一位', null,
          () => write(reorderViews(views, view.id, -1))),
        at < views.length - 1 && row('chevD', '后移一位', null,
          () => write(reorderViews(views, view.id, 1))),
        row('trash', '删除此视图', '不会影响列表中的任何客户数据', async () => {
          const ok = await confirmDialog({
            title: `删除“${view.name}”？`,
            message: '仅删除已保存的筛选条件，不会影响任何客户或商机记录。',
            confirmLabel: '删除视图',
          });
          if (!ok) return;
          await write(views.filter((v) => v.id !== view.id), '视图已删除');
        })
      )
    ),
  });
  return modal;
}

function openRenameView({ kind, view, onChanged }) {
  const name = el('input.input', {
    type: 'text', id: 'view-rename', value: view.name, required: true,
    maxlength: MAX_VIEW_NAME, autocomplete: 'off',
  });
  const form = el('form.form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const label = name.value.trim();
      if (!label) { name.reportValidity(); return; }
      const next = store.views(kind).map((v) => (v.id === view.id ? { ...v, name: label } : v));
      try {
        await store.setViews(kind, next);
      } catch {
        fail();
        return;
      }
      modal.close();
      onChanged?.();
    },
  },
    el('div.settings-body', {},
      el('div.field', {},
        el('label.field-label', { for: 'view-rename' }, '视图名称'),
        name
      )
    ),
    el('div.form-actions', {},
      el('div.grow'),
      el('button.btn.btn-ghost', { type: 'button', onclick: () => modal.close() }, '取消'),
      el('button.btn.btn-primary', { type: 'submit' }, '重命名')
    )
  );
  const modal = openModal({ title: '重命名视图', content: form, focusFirst: true });
  return modal;
}
