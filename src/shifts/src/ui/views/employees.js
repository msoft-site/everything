import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { formatHours, isoToday, startOfWeek, dayShort } from '../../lib/time.js';
import { weeklyMinutes } from '../../core/scheduling.js';
import { avatar, emptyState, isMobileViewport } from '../components.js';
import { openEmployeeEditor } from '../editors.js';
import { renderEmployeeProfile } from './employee.js';
import { openRolesEditor } from '../roles.js';
import { confirmDialog } from '../modal.js';
import { toast, undoToast } from '../toast.js';

/** Monday-first order for listing days; data stays indexed 0 = Sunday. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function availabilitySummary(availability) {
  const days = availability?.days;
  if (!days) return '未设置可上班时间';
  const on = DAY_ORDER.filter((i) => days[i] && !days[i].off);
  if (on.length === 7) return '每天可上班';
  if (on.length === 0) return '整周不可上班';
  return `可上班：${on.map((i) => dayShort(i)).join('、')}`;
}

export function renderEmployees(ctx) {
  const { store, ui } = ctx;
  const state = store.state;
  // #/team/<id> is the same route with a person on it.
  if (ui.teamEmployee) return renderEmployeeProfile(ctx, ui.teamEmployee);
  const week = startOfWeek(isoToday());
  const isMobile = isMobileViewport();

  const active = state.employees.filter((e) => e.active);
  const archived = state.employees.filter((e) => !e.active);

  async function archive(employee) {
    try {
      const undo = await store.archiveEmployee(employee.id);
      undoToast(`已归档 ${employee.name}`, undo);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function restore(employee) {
    try {
      await store.unarchiveEmployee(employee.id);
      toast(`${employee.name} 已回到团队`);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /**
   * Unlike archiving, this drops the person's availability and time off
   * and takes their name off every past shift, so it asks first. The
   * undo toast that follows only lasts a few seconds.
   */
  async function remove(employee) {
    const ok = await confirmDialog({
      title: `永久删除 ${employee.name}？`,
      message:
        '其可上班时间和休假记录将被删除，未来班次将变为空缺。过往班次仍保留在报表中，但会显示为“已离职员工”而不是其姓名。若仅归档则会保留全部数据。',
      confirmLabel: '永久删除',
      danger: true,
    });
    if (!ok) return;
    try {
      const undo = await store.deleteEmployee(employee.id);
      undoToast(`已删除 ${employee.name}`, undo);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function activeRow(employee) {
    return el(
      'div',
      { class: 'item-row' },
      // The body of the row opens their page and the controls beside it
      // do their own jobs, so it is a button rather than a click handler
      // on the row: a row is not focusable and answers no key, which put
      // the person's page out of reach of a keyboard entirely.
      el(
        'button',
        { class: 'item-hit', onClick: () => ctx.navigate(`team/${employee.id}`) },
        avatar(employee, 'avatar-lg'),
        el(
          'div',
          { class: 'item-main' },
          el('div', { class: 'item-title' }, employee.name),
          el(
            'div',
            { class: 'item-sub' },
            `${employee.role || '无岗位'} · 本周 ${formatHours(weeklyMinutes(state.shifts, employee.id, week))} · ${availabilitySummary(state.availability[employee.id])}`
          )
        )
      ),
      el(
        'div',
        { class: 'item-actions' },
        el(
          'button',
          {
            class: 'btn btn-ghost btn-sm btn-icon',
            'aria-label': `编辑 ${employee.name}`,
            title: '编辑',
            onClick: () => openEmployeeEditor(ctx, { employee }),
          },
          icon('pencil', 15)
        ),
        // On a phone the row is only wide enough for one of these: the
        // person's name or this button's label. Drop to the icon there
        // so the names stay readable.
        el(
          'button',
          {
            class: `btn btn-ghost btn-sm${isMobile ? ' btn-icon' : ''}`,
            'aria-label': isMobile ? `${employee.name} 的可上班时间` : null,
            title: isMobile ? '可上班时间' : null,
            onClick: () => ctx.navigate(`availability/${employee.id}`),
          },
          icon('clock', 15),
          isMobile ? null : '可上班时间'
        ),
        el(
          'button',
          {
            class: 'btn btn-ghost btn-sm btn-icon',
            'aria-label': `归档 ${employee.name}`,
            title: '归档',
            onClick: () => archive(employee),
          },
          icon('archive', 15)
        )
      )
    );
  }

  function archivedRow(employee) {
    return el(
      'div',
      { class: 'item-row row-muted' },
      el(
        'button',
        { class: 'item-hit', onClick: () => ctx.navigate(`team/${employee.id}`) },
        avatar(employee, 'avatar-lg'),
        el(
          'div',
          { class: 'item-main' },
          el('div', { class: 'item-title' }, employee.name),
          el('div', { class: 'item-sub' }, `${employee.role || '无岗位'} · 保留历史记录和可上班时间`)
        )
      ),
      el(
        'div',
        { class: 'item-actions' },
        el(
          'button',
          { class: 'btn btn-ghost btn-sm', onClick: () => restore(employee) },
          icon('archive-restore', 15),
          '恢复'
        ),
        el(
          'button',
          {
            class: 'btn btn-ghost btn-sm btn-icon',
            'aria-label': `永久删除 ${employee.name}`,
            title: '永久删除',
            onClick: () => remove(employee),
          },
          icon('trash', 15)
        )
      )
    );
  }

  const subtitleParts = [`${active.length} 人`];
  if (archived.length > 0) subtitleParts.push(`${archived.length} 人已归档`);

  const activeList =
    state.employees.length === 0
      ? el(
          'div',
          { class: 'card' },
          emptyState({
            iconName: 'users',
            title: '还没有员工',
            message: '添加需要排班的人员。每个人都有可随时编辑的每周可上班时间。',
            actions: [
              el(
                'button',
                { class: 'btn btn-primary', onClick: () => openEmployeeEditor(ctx) },
                icon('user-plus', 16),
                '添加员工'
              ),
            ],
          })
        )
      : active.length === 0
        ? el(
            'div',
            { class: 'card' },
            emptyState({
              iconName: 'users',
              title: '没有在职员工',
              message: '所有人都已归档。请在下方恢复某人，或添加新员工。',
            })
          )
        : el('div', { class: 'card row-list' }, active.map(activeRow));

  const archivedSection =
    archived.length > 0
      ? el(
          'div',
          {},
          el(
            'button',
            {
              class: 'archived-toggle',
              'aria-expanded': String(Boolean(ui.teamArchivedOpen)),
              // Expanding re-renders the view, which rebuilds this button;
              // the key hands focus back to it (see render() in app.js).
              dataset: { focusKey: 'team:archived' },
              onClick: () => {
                ui.teamArchivedOpen = !ui.teamArchivedOpen;
                ctx.refresh();
              },
            },
            icon('chevron-right', 15),
            `已归档（${archived.length}）`
          ),
          ui.teamArchivedOpen ? el('div', { class: 'card row-list' }, archived.map(archivedRow)) : null
        )
      : null;

  return el(
    'div',
    {},
    el(
      'div',
      { class: 'view-header' },
      el(
        'div',
        {},
        el('h1', {}, '团队'),
        el('p', { class: 'subtitle' }, subtitleParts.join(' · '))
      ),
      el(
        'div',
        { class: 'view-actions' },
        el(
          'button',
          { class: 'btn', title: '管理岗位', onClick: () => openRolesEditor(ctx) },
          icon('tags', 15),
          '岗位'
        ),
        el(
          'button',
          { class: 'btn btn-primary', onClick: () => openEmployeeEditor(ctx) },
          icon('user-plus', 16),
          '添加员工'
        )
      )
    ),
    activeList,
    archivedSection
  );
}
