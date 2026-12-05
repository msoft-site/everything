/**
 * Managed roles: the Roles manager dialog (add, rename with cascade,
 * recolor, delete) and the role picker control used by the shift,
 * employee, and coverage editors in place of free-typed text.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { uid } from '../lib/id.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { buttonize, colorSwatches, field, showFormError } from './components.js';
import { EMPLOYEE_COLORS } from '../core/store.js';

const NEW_ROLE = '__new-role__';

/** The managed role entry carrying this label, or null. */
export function roleByName(state, name) {
  const trimmed = String(name ?? '').trim().toLowerCase();
  if (!trimmed) return null;
  return (state.settings.roles ?? []).find((r) => r.name.toLowerCase() === trimmed) ?? null;
}

/**
 * Role picker: a select fed by the managed list, with the record's own
 * legacy label kept selectable and an inline "New role" branch that
 * reveals a text input. Returns { element, id, getValue, onChange };
 * `id` is the select's, so callers can point their label at it.
 */
export function roleField(store, initialValue, { allowEmpty = false } = {}) {
  const roles = store.state.settings.roles ?? [];
  const current = String(initialValue ?? '').trim();
  const known = roles.some((r) => r.name.toLowerCase() === current.toLowerCase());

  const select = el('select', { class: 'select', id: uid('fld') });
  if (allowEmpty) select.appendChild(el('option', { value: '' }, '无岗位'));
  else if (!current && roles.length > 0) {
    select.appendChild(el('option', { value: '', selected: true }, '请选择岗位…'));
  }
  if (current && !known) select.appendChild(el('option', { value: current, selected: true }, current));
  for (const role of roles) {
    select.appendChild(
      el(
        'option',
        { value: role.name, selected: role.name.toLowerCase() === current.toLowerCase() },
        role.name
      )
    );
  }
  select.appendChild(el('option', { value: NEW_ROLE }, '+ 新建岗位…'));
  if (!allowEmpty && !current && roles.length === 0) select.value = NEW_ROLE;

  const input = el('input', {
    class: 'input',
    type: 'text',
    placeholder: '新岗位名称',
    'aria-label': '新岗位名称',
  });
  const wrap = el('div', { class: 'role-field' }, select, input);

  function syncInput(focus) {
    const showing = select.value === NEW_ROLE;
    input.style.display = showing ? '' : 'none';
    if (showing && focus) input.focus();
  }
  select.addEventListener('change', () => syncInput(true));
  syncInput(false);

  return {
    element: wrap,
    id: select.id,
    getValue: () => (select.value === NEW_ROLE ? input.value.trim() : select.value),
    onChange(fn) {
      select.addEventListener('change', fn);
      input.addEventListener('change', fn);
    },
  };
}

export function openRolesEditor(ctx) {
  const { store } = ctx;
  const body = el('div', { style: { display: 'contents' } });

  function usage(name) {
    const state = store.state;
    const matches = (v) => String(v ?? '').trim().toLowerCase() === name.toLowerCase();
    const shifts = state.shifts.filter((s) => matches(s.role)).length;
    const people = state.employees.filter((e) => matches(e.role)).length;
    const reqs = (state.settings.coverage ?? []).filter((c) => matches(c.role)).length;
    const parts = [];
    if (shifts) parts.push(`${shifts} 个班次`);
    if (people) parts.push(`${people} 名员工`);
    if (reqs) parts.push(`${reqs} 条人手需求`);
    return parts.length ? parts.join(' · ') : '暂未使用';
  }

  function confirmDelete(role) {
    const used = usage(role.name);
    const inner = openModal({
      title: `删除“${role.name}”？`,
      content: el(
        'p',
        { style: { color: 'var(--text-2)', fontSize: '13.5px' } },
        used === '暂未使用'
          ? '该岗位尚未被任何记录使用。'
          : `当前正被 ${used} 使用。保留标签可使原有记录继续显示该名称；彻底清除则会从班次和员工中移除该标签，并删除匹配的人手需求。`
      ),
      footer: [
        el('span', { class: 'grow' }),
        el('button', { class: 'btn', onClick: () => inner.close() }, '取消'),
        used === '暂未使用'
          ? null
          : el(
              'button',
              {
                class: 'btn btn-danger',
                onClick: async () => {
                  try {
                    await store.deleteRole(role.id, { clearRecords: true });
                    toast('岗位已删除，并已从所有记录中清除');
                    inner.close();
                    renderList();
                  } catch (err) {
                    toast(err.message, 'error');
                  }
                },
              },
              '彻底清除'
            ),
        el(
          'button',
          {
            class: used === '暂未使用' ? 'btn btn-danger' : 'btn btn-primary',
            onClick: async () => {
              try {
                await store.deleteRole(role.id);
                toast(used === '暂未使用' ? '岗位已删除' : '岗位已删除，已保留原标签');
                inner.close();
                renderList();
              } catch (err) {
                toast(err.message, 'error');
              }
            },
          },
          used === '暂未使用' ? '删除岗位' : '保留标签'
        ),
      ],
    });
  }

  function renderEdit(role) {
    const nameInput = el('input', { class: 'input', type: 'text', value: role.name });
    let color = role.color ?? null;
    const errorBox = el('div', { style: { display: 'contents' } });

    body.replaceChildren(
      field('岗位名称', nameInput),
      el(
        'div',
        { class: 'field' },
        el('label', {}, '颜色'),
        colorSwatches(EMPLOYEE_COLORS, color, (c) => (color = c), {
          ariaLabel: '岗位颜色',
          allowNone: true,
        })
      ),
      el(
        'p',
        { class: 'export-preview' },
        `重命名将同步更新 ${usage(role.name) === '暂未使用' ? '（当前暂无关联记录）' : usage(role.name)}。`
      ),
      errorBox,
      el(
        'div',
        { class: 'roles-edit-actions' },
        el(
          'button',
          {
            class: 'btn btn-danger btn-icon',
            'aria-label': `删除 ${role.name}`,
            title: '删除岗位',
            onClick: () => confirmDelete(role),
          },
          icon('trash', 15)
        ),
        el('span', { class: 'grow' }),
        el('button', { class: 'btn', onClick: renderList }, '取消'),
        el(
          'button',
          {
            class: 'btn btn-primary',
            onClick: async (e) => {
              errorBox.replaceChildren();
              const button = e.currentTarget;
              button.disabled = true;
              try {
                await store.updateRole(role.id, { name: nameInput.value, color });
                toast('岗位已更新');
                renderList();
              } catch (err) {
                button.disabled = false;
                showFormError(errorBox, err.message);
              }
            },
          },
          '保存岗位'
        )
      )
    );
    nameInput.focus();
  }

  function renderList() {
    const roles = store.state.settings.roles ?? [];
    const nameInput = el('input', { class: 'input', type: 'text', placeholder: '例如：咖啡师、早班开店' });
    let color = null;
    const errorBox = el('div', { style: { display: 'contents' } });

    body.replaceChildren(
      roles.length === 0
        ? el(
            'p',
            { class: 'coverage-empty' },
            '暂无岗位。统一管理岗位可确保班次、员工档案和人手需求使用一致的标签。'
          )
        : el(
            'div',
            { class: 'card row-list' },
            roles.map((role) =>
              el(
                'div',
                { ...buttonize(() => renderEdit(role)), class: 'item-row is-clickable', 'aria-label': `编辑岗位 ${role.name}` },
                el('span', {
                  class: `role-dot${role.color ? '' : ' is-none'}`,
                  style: role.color ? { '--emp': role.color } : {},
                }),
                el(
                  'div',
                  { class: 'item-main' },
                  el('div', { class: 'item-title' }, role.name),
                  el('div', { class: 'item-sub' }, usage(role.name))
                ),
                el('div', { class: 'item-actions' }, icon('pencil', 14))
              )
            )
          ),
      el('h3', { class: 'coverage-add-title' }, '添加岗位'),
      field('名称', nameInput),
      el(
        'div',
        { class: 'field' },
        el('label', {}, '颜色'),
        colorSwatches(EMPLOYEE_COLORS, null, (c) => (color = c), {
          ariaLabel: '岗位颜色',
          allowNone: true,
        })
      ),
      errorBox,
      el(
        'button',
        {
          class: 'btn btn-primary btn-block',
          onClick: async (e) => {
            errorBox.replaceChildren();
            const button = e.currentTarget;
            button.disabled = true;
            try {
              await store.addRole({ name: nameInput.value, color });
              toast('岗位已添加');
              renderList();
            } catch (err) {
              button.disabled = false;
              showFormError(errorBox, err.message);
            }
          },
        },
        '添加岗位'
      )
    );
  }

  renderList();
  openModal({ title: '岗位管理', content: body });
}
