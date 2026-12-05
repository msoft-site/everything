/**
 * Coverage and limits: the minimum headcount per role and weekday, plus
 * the three optional working-time limits (see core/rules.js). Both
 * answer the same question from opposite ends, how many people a day
 * needs and how much one person may take, so they share a dialog.
 */
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { dayShort, formatTimeRange } from '../lib/time.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, showFormError } from './components.js';
import { normalizeRules } from '../core/rules.js';
import { roleField } from './roles.js';

/** Monday-first order for day pickers; values are getDay() indices. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function describeDays(days) {
  if (days.length === 7) return '每天';
  return DAY_ORDER.filter((d) => days.includes(d))
    .map((d) => dayShort(d))
    .join('、');
}

export function openCoverageEditor(ctx) {
  const { store } = ctx;
  const body = el('div', { style: { display: 'contents' } });

  function render() {
    const coverage = store.state.settings.coverage ?? [];

    const roleControl = roleField(store, '');
    const countInput = el('input', { class: 'input', type: 'number', min: '1', max: '50', step: '1', value: '1' });
    const startInput = el('input', { class: 'input', type: 'time' });
    const endInput = el('input', { class: 'input', type: 'time' });
    const selectedDays = new Set([1, 2, 3, 4, 5]);
    const dayPicker = el(
      'div',
      { class: 'day-toggles', role: 'group', 'aria-label': '适用星期' },
      DAY_ORDER.map((d) =>
        el(
          'button',
          {
            type: 'button',
            class: 'day-toggle',
            'aria-pressed': String(selectedDays.has(d)),
            onClick: (e) => {
              if (selectedDays.has(d)) selectedDays.delete(d);
              else selectedDays.add(d);
              e.currentTarget.setAttribute('aria-pressed', String(selectedDays.has(d)));
            },
          },
          dayShort(d)
        )
      )
    );
    const errorBox = el('div', { style: { display: 'contents' } });

    body.replaceChildren(
      coverage.length === 0
        ? el('p', { class: 'coverage-empty' }, '暂未设置人手需求。设置后，排班表将自动标记人手不足的日期。')
        : el(
            'div',
            { class: 'card row-list' },
            coverage.map((req) =>
              el(
                'div',
                { class: 'item-row' },
                el(
                  'div',
                  { class: 'item-main' },
                  el('div', { class: 'item-title' }, `${req.role} · 需 ${req.count} 人`),
                  el(
                    'div',
                    { class: 'item-sub' },
                    `${describeDays(req.days)}${req.start ? ` · ${formatTimeRange(req.start, req.end)}` : ' · 全天'}`
                  )
                ),
                el(
                  'button',
                  {
                    class: 'btn btn-ghost btn-sm btn-icon',
                    'aria-label': `删除 ${req.role} 人手需求`,
                    title: '删除需求',
                    onClick: async () => {
                      try {
                        await store.removeCoverage(req.id);
                        render();
                      } catch (err) {
                        toast(err.message, 'error');
                      }
                    },
                  },
                  icon('trash', 15)
                )
              )
            )
          ),
      el('h3', { class: 'coverage-add-title' }, '添加人手需求'),
      el(
        'div',
        { class: 'form-grid keep-2col' },
        el('div', { class: 'field' }, el('label', { for: roleControl.id }, '岗位 / 标签'), roleControl.element),
        field('所需人数', countInput)
      ),
      el('div', { class: 'field' }, el('label', {}, '适用星期'), dayPicker),
      el(
        'div',
        { class: 'form-grid keep-2col' },
        field('开始时段（选填）', startInput),
        field('结束时段', endInput)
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
            const role = roleControl.getValue();
            try {
              await store.addCoverage({
                role,
                days: [...selectedDays],
                count: countInput.value,
                start: startInput.value || null,
                end: endInput.value || null,
              });
            } catch (err) {
              button.disabled = false;
              showFormError(errorBox, err.message);
              return;
            }
            toast('已添加人手需求');
            render();
            store.ensureRole(role).catch((err) => console.error(err));
          },
        },
        '添加需求'
      )
    );
  }

  /**
   * The three limits, saved on change and never blocking anything. Left
   * out of render() on purpose: rewriting the dialog after every
   * keystroke would take the field being typed in with it.
   */
  function limitsSection() {
    const rules = normalizeRules(store.state.settings.rules);
    const errorBox = el('div', { style: { display: 'contents' } });

    const numberField = (key, label, { max, unit }) => {
      const input = el('input', {
        class: 'input',
        type: 'number',
        min: '1',
        max: String(max),
        step: key === 'maxConsecutiveDays' ? '1' : '0.5',
        value: rules[key] ?? '',
        placeholder: '关闭',
        onChange: async (e) => {
          errorBox.replaceChildren();
          const value = e.target.value;
          try {
            await store.updateRules({ [key]: value });
          } catch (err) {
            e.target.value = normalizeRules(store.state.settings.rules)[key] ?? '';
            showFormError(errorBox, err.message);
          }
        },
      });
      return field(`${label}（${unit}）`, input);
    };

    return el(
      'div',
      {},
      el('h3', { class: 'coverage-add-title' }, '工时限制规则'),
      el(
        'p',
        { class: 'coverage-empty' },
        '均为可选项且默认关闭，不会阻止保存排班：触发限制时，排班表、换班审批和智能推荐会发出提醒，并在周排班表中标记对应员工。'
      ),
      el(
        'div',
        { class: 'form-grid keep-2col' },
        numberField('minRestHours', '班次间最短休息', { max: 24, unit: '小时' }),
        numberField('maxDailyHours', '单日工时上限', { max: 24, unit: '小时' })
      ),
      el(
        'div',
        { class: 'form-grid keep-2col' },
        numberField('maxConsecutiveDays', '最多连续工作', { max: 60, unit: '天' })
      ),
      errorBox
    );
  }

  render();
  openModal({ title: '人手配置与工时限制', content: [body, limitsSection()] });
}
