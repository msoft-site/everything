/**
 * Labor cost on the schedule: the projection against the week's budget,
 * the breakdown that says which day and which role took it there, and
 * the dialog holding the three numbers behind it.
 *
 * Payroll is the largest controllable cost of the week for the teams
 * this app is for, and the decision that moves it is made while the rota
 * is being built. So the number lives next to the rota, not in the
 * timesheet export.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { formatDate, formatHours } from '../lib/time.js';
import { budgetStatus, formatMoney, laborCost, CURRENCIES } from '../core/payroll.js';
import { openModal } from './modal.js';
import { field, showFormError } from './components.js';
import { toast } from './toast.js';

/** The overtime rule as laborCost wants it, straight off settings. */
export function costOptions(settings) {
  return {
    thresholdHours: settings?.overtimeThresholdHours ?? null,
    multiplier: settings?.overtimeMultiplier ?? null,
  };
}

/** "USD" -> "$", falling back to the code itself. */
function currencySymbol(code) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: code })
      .formatToParts(0)
      .find((p) => p.type === 'currency').value;
  } catch {
    return code;
  }
}

export function openCostSettings(ctx) {
  const { store } = ctx;
  const settings = store.state.settings;

  const budgetInput = el('input', {
    class: 'input',
    type: 'number',
    min: '0',
    step: '10',
    value: settings.laborBudget ?? '',
    placeholder: '不设预算',
  });
  const thresholdInput = el('input', {
    class: 'input',
    type: 'number',
    min: '0',
    max: '168',
    step: '1',
    value: settings.overtimeThresholdHours ?? '',
    placeholder: '关闭',
  });
  const multiplierInput = el('input', {
    class: 'input',
    type: 'number',
    min: '1',
    max: '5',
    step: '0.25',
    value: settings.overtimeMultiplier ?? '',
    placeholder: '关闭',
  });
  const currencySelect = el(
    'select',
    { class: 'select', 'aria-label': '所有时薪的结算货币' },
    CURRENCIES.map((code) =>
      el(
        'option',
        { value: code, selected: code === (settings.currency ?? 'USD') },
        `${code}${currencySymbol(code) !== code ? ` (${currencySymbol(code)})` : ''}`
      )
    )
  );
  const errorBox = el('div', { style: { display: 'contents' } });

  const modal = openModal({
    title: '人力成本设置',
    content: [
      el(
        'p',
        { class: 'share-copy' },
        '均为可选项。每周预算仅用于与预计成本对比参考，不会影响员工实际薪资或阻止排班。'
      ),
      el(
        'div',
        { class: 'form-grid keep-2col' },
        field('每周预算', budgetInput),
        field('结算货币（全局）', currencySelect)
      ),
      el('h3', { class: 'coverage-add-title' }, '加班规则'),
      el(
        'p',
        { class: 'coverage-empty' },
        '每周超出阈值的工时将按工作顺序乘以倍率计算预计成本，便于提前预估长班次的额外支出。需同时填写阈值和倍率才会生效。'
      ),
      el(
        'div',
        { class: 'form-grid keep-2col' },
        field('加班阈值（小时/周）', thresholdInput),
        field('加班倍率', multiplierInput)
      ),
      errorBox,
    ],
    footer: [
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
      el(
        'button',
        {
          class: 'btn btn-primary',
          onClick: async (e) => {
            errorBox.replaceChildren();
            const button = e.currentTarget;
            button.disabled = true;
            try {
              await store.updateCosting({
                laborBudget: budgetInput.value,
                overtimeThresholdHours: thresholdInput.value,
                overtimeMultiplier: multiplierInput.value,
              });
              if (currencySelect.value !== (settings.currency ?? 'USD')) {
                await store.updateSettings({ currency: currencySelect.value });
              }
            } catch (err) {
              button.disabled = false;
              showFormError(errorBox, err.message);
              return;
            }
            modal.close();
            toast('人力成本设置已保存');
          },
        },
        '保存'
      ),
    ],
  });
}

/** One line of a breakdown table. */
function breakdownRow(label, entry, currency, share) {
  return el(
    'div',
    { class: 'cost-row' },
    el('span', { class: 'cost-row-label' }, label),
    el(
      'span',
      { class: 'cost-row-bar', role: 'presentation' },
      el('span', { class: 'cost-row-fill', style: { width: `${Math.round(share * 100)}%` } })
    ),
    el('span', { class: 'cost-row-hours tnum' }, formatHours(entry.minutes)),
    el('span', { class: 'cost-row-money tnum' }, entry.cost > 0 ? formatMoney(entry.cost, currency) : '–')
  );
}

/**
 * The cost panel under the schedule header: projection, budget bar, and
 * a breakdown by day and by role. Rates stay off the printed page, so
 * the whole panel is print-hidden like the note it replaces.
 *
 * Returns null when there is nothing to say: no rates anywhere and no
 * budget set means a team that does not track cost sees no change.
 */
export function costPanel(ctx, dates) {
  const { store, ui } = ctx;
  const state = store.state;
  const currency = state.settings.currency ?? 'USD';
  const cost = laborCost(state.shifts, state.employees, dates, costOptions(state.settings));
  const budget = budgetStatus(cost.cost, state.settings.laborBudget);
  // Nobody with a rate and no budget to measure against: a team that does
  // not track cost sees nothing here. (An empty week is that case too,
  // since ratedCount can never exceed the people actually scheduled.)
  if (cost.ratedCount === 0 && budget.budget === null) return null;

  const settingsButton = el(
    'button',
    {
      class: 'btn btn-sm btn-icon',
      'aria-label': '人力成本设置',
      title: '预算、加班规则与货币',
      onClick: () => openCostSettings(ctx),
    },
    icon('sliders', 15)
  );

  const partial =
    cost.ratedCount < cost.employeeCount
      ? `已排班的 ${cost.employeeCount} 人中，有 ${cost.ratedCount} 人设置了时薪`
      : null;

  const notes = [
    partial,
    cost.overtimeMinutes > 0
      ? `含加班费 ${formatMoney(cost.overtimeCost, currency)}（超出 ${state.settings.overtimeThresholdHours} 小时部分共 ${formatHours(
          cost.overtimeMinutes
        )}，按 ${state.settings.overtimeMultiplier} 倍计薪）`
      : null,
  ].filter(Boolean);

  const head = el(
    'div',
    { class: 'cost-head' },
    el(
      'div',
      { class: 'cost-figures' },
      el('span', { class: 'cost-total tnum' }, formatMoney(cost.cost, currency)),
      budget.budget === null
        ? el('span', { class: 'cost-of' }, '本周预计人力成本')
        : el(
            'span',
            { class: 'cost-of tnum' },
            `/ 预算 ${formatMoney(budget.budget, currency)}`
          ),
      budget.budget === null
        ? null
        : el(
            'span',
            { class: `cost-flag${budget.over ? ' is-over' : ''}` },
            budget.over ? icon('warning', 13) : null,
            budget.over
              ? `超出 ${formatMoney(budget.difference, currency)}`
              : `剩余 ${formatMoney(-budget.difference, currency)}`
          )
    ),
    el('span', { class: 'grow' }),
    budget.budget === null
      ? el('button', { class: 'btn btn-sm', onClick: () => openCostSettings(ctx) }, '设置预算')
      : null,
    el(
      'button',
      {
        class: 'btn btn-sm',
        'aria-expanded': String(Boolean(ui.costBreakdownOpen)),
        dataset: { focusKey: 'sched:cost:breakdown' },
        onClick: () => {
          ui.costBreakdownOpen = !ui.costBreakdownOpen;
          ctx.refresh();
        },
      },
      icon(ui.costBreakdownOpen ? 'chevron-down' : 'chevron-right', 15),
      '明细'
    ),
    settingsButton
  );

  const bar =
    budget.budget === null
      ? null
      : el(
          'div',
          {
            class: `cost-bar${budget.over ? ' is-over' : ''}`,
            role: 'img',
            'aria-label': `已使用本周预算的 ${Math.round(budget.ratio * 100)}%`,
          },
          el('span', {
            class: 'cost-bar-fill',
            style: { width: `${Math.min(100, Math.round(budget.ratio * 100))}%` },
          }),
          budget.over
            ? el('span', {
                class: 'cost-bar-over',
                style: { width: `${Math.min(100, Math.round((budget.ratio - 1) * 100))}%` },
              })
            : null
        );

  const maxDay = Math.max(...cost.byDay.map((d) => d.cost), 0);
  const maxRole = Math.max(...cost.byRole.map((r) => r.cost), 0);
  const breakdown = ui.costBreakdownOpen
    ? el(
        'div',
        { class: 'cost-breakdown' },
        el(
          'div',
          {},
          el('h4', {}, '按日期'),
          cost.byDay.length === 0
            ? el('p', { class: 'coverage-empty' }, '暂无排班。')
            : cost.byDay.map((entry) =>
                breakdownRow(formatDate(entry.key), entry, currency, maxDay ? entry.cost / maxDay : 0)
              )
        ),
        el(
          'div',
          {},
          el('h4', {}, '按岗位'),
          cost.byRole.length === 0
            ? el('p', { class: 'coverage-empty' }, '暂无排班。')
            : cost.byRole.map((entry) =>
                breakdownRow(entry.key, entry, currency, maxRole ? entry.cost / maxRole : 0)
              )
        )
      )
    : null;

  return el(
    'div',
    { class: 'card cost-panel print-hidden' },
    head,
    bar,
    notes.length > 0 ? el('p', { class: 'cost-notes' }, notes.join(' · ')) : null,
    breakdown
  );
}
