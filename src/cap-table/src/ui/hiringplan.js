/**
 * The hiring plan, and what it does to the option pool.
 *
 * `poolRemaining` answers what is left today and the round model tops the pool
 * up to a target percentage, and nothing connected the two - so the question a
 * founder actually has ("does the pool cover the next year of hiring, and if
 * not, how big a top-up does the round need to carry?") lived in a spreadsheet
 * beside the app, and the percentage typed into the round model was a guess
 * made in that spreadsheet.
 *
 * A planned grant is a forecast, never a record: it has its own collection, it
 * never becomes a security on its own, and nothing here counts on the cap
 * table, in the diluted base, or against the pool draw.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { field, flagInvalid, segmented, emptyState } from './bits.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { openSecurityForm } from './securityform.js';
import { monthField } from './monthpicker.js';
import { store, isRefusal, HIRING_HEADCOUNT_MAX } from '../lib/store.js';
import {
  poolForecast, plannedShares, fullyDiluted, POOL_FORECAST_MONTHS, plansOf, planIsOpen, planAccepts, planBalances,
  countsInDiluted, securityDate,
} from '../lib/captable.js';
import { planOptionLabel } from './planform.js';
import { shares, percentValue, monthLabel, amountValue } from '../lib/format.js';
import { parseNum, todayISO } from '../lib/util.js';
import { monthColumns, monthAxis } from '../charts/months.js';

/** The plan a planned grant draws from when its row names none: the most recently adopted open plan. */
export function defaultPlan(plans = plansOf(store.company).filter((p) => planIsOpen(p) && planAccepts(p, 'option'))) {
  return [...plans].sort((a, b) => (b.adopted || '').localeCompare(a.adopted || ''))[0] || null;
}

/** 'YYYY-MM' for a month input's default: the month after this one. */
function nextMonth(from = todayISO()) {
  const [y, m] = from.slice(0, 7).split('-').map(Number);
  const month = m === 12 ? 1 : m + 1;
  const year = m === 12 ? y + 1 : y;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** One planned role: what it is, how many, how big, and when it starts. */
export function openHireForm(existing = null) {
  const roleInput = el('input.input', {
    type: 'text', value: existing?.role || '', maxlength: 80,
    placeholder: '高级研发工程师', 'aria-label': '岗位名称',
  });
  const countInput = el('input.input', {
    type: 'text', inputmode: 'numeric', value: existing?.headcount ?? 1,
    'aria-label': '拟招聘人数',
  });
  const monthPick = monthField({ value: existing ? existing.startMonth : nextMonth(), label: '预计入职月份' });

  let sizeMode = existing?.sizeMode === 'pct' ? 'pct' : 'shares';
  const sharesInput = el('input.input', {
    type: 'text', inputmode: 'numeric',
    value: existing?.sizeMode === 'shares' && existing.shares > 0 ? amountValue(existing.shares) : '',
    placeholder: '25,000', 'aria-label': '人均授予股数',
  });
  const pctInput = el('input.input', {
    type: 'text', inputmode: 'decimal',
    value: existing?.sizeMode === 'pct' ? String(Number(((existing.pct || 0) * 100).toPrecision(10))) : '',
    placeholder: '0.25', 'aria-label': '人均占完全稀释比例（%）',
  });
  const fd = fullyDiluted(store.securities, store.company);
  const ahead = store.securities.filter((s) => countsInDiluted(s) && securityDate(s) > todayISO()).length;
  const sharesField = field('人均授予股数', sharesInput);
  const plans = plansOf(store.company).filter((p) => planIsOpen(p) && planAccepts(p, 'option'));
  const planSelect = plans.length > 1 ? el('select.select', { 'aria-label': '所属激励计划' },
    el('option', { value: '', selected: !existing?.planId }, `默认计划（${defaultPlan(plans)?.name || '无'}）`),
    plans.map((p) => el('option', { value: p.id, selected: p.id === existing?.planId }, planOptionLabel(p)))) : null;
  const pctField = field('人均持股比例（%）', pctInput,
    fd > 0
      ? `按当前在档完全稀释总股本 ${shares(fd)} 股测算`
        + (ahead ? `（含 ${ahead} 项未来日期记录）` : '')
      : null);
  const sizeSeg = segmented([
    { value: 'shares', label: '按股数' },
    { value: 'pct', label: '按比例' },
  ], {
    label: '授予规模计量方式', value: sizeMode, wide: true,
    onSelect: (value) => {
      sizeMode = value;
      sharesField.style.display = value === 'shares' ? '' : 'none';
      pctField.style.display = value === 'pct' ? '' : 'none';
    },
  });
  sharesField.style.display = sizeMode === 'shares' ? '' : 'none';
  pctField.style.display = sizeMode === 'pct' ? '' : 'none';

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    existing ? '保存岗位' : '添加岗位');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const invalid = (control, message) => {
        flagInvalid(control, message);
        control.focus();
        toast(message, { icon: 'alert' });
      };
      if (!roleInput.value.trim()) return invalid(roleInput, '请输入岗位名称');
      const headcount = parseNum(countInput.value) ?? 0;
      if (!(headcount >= 1)) return invalid(countInput, '请输入计划招聘人数');
      if (!Number.isInteger(headcount)) return invalid(countInput, '招聘人数必须为整数');
      if (headcount > HIRING_HEADCOUNT_MAX) {
        return invalid(countInput, `单个岗位最多规划 ${shares(HIRING_HEADCOUNT_MAX)} 人，超出请拆分为多个岗位`);
      }
      const input = {
        id: existing?.id,
        role: roleInput.value,
        headcount,
        startMonth: monthPick.value,
        sizeMode,
        planId: planSelect ? planSelect.value : (existing?.planId || ''),
      };
      if (sizeMode === 'shares') {
        const size = parseNum(sharesInput.value) ?? 0;
        if (!(size > 0)) return invalid(sharesInput, '请输入每位新员工的授予股数');
        if (!Number.isInteger(size)) return invalid(sharesInput, '人均股数必须为整数，例如 25,000');
        input.shares = size;
      } else {
        const size = parseNum(pctInput.value) ?? 0;
        if (!(size > 0) || size > 50) return invalid(pctInput, '请输入 0 到 50 之间的百分比');
        input.pct = size / 100;
      }
      saveBtn.disabled = true;
      try {
        await store.saveHire(input);
        toast(existing ? '岗位规划已更新' : '已添加至招聘期权计划');
        modal.close();
      } catch (err) {
        console.error(err);
        toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
          { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      '计划授予仅用于测算期权池消耗，不会计入股权架构表、完全稀释股本或已占用期权池，直至您实际签发期权。'),
    field('岗位名称', roleInput),
    el('div.form-grid', {},
      field('计划人数', countInput),
      field('入职月份', monthPick.node)),
    planSelect ? field('所属激励计划', el('div.select-wrap', {}, planSelect), '预计从该激励计划中授予期权') : null,
    el('div.field', {}, el('span.field-label', {}, '授予规模'), sizeSeg),
    sharesField,
    pctField,
    saveBtn);

  const modal = openModal({
    title: existing ? `编辑 ${existing.role}` : '规划期权授予',
    content: form,
  });
}

async function removeHire(row) {
  const ok = await confirmDialog({
    title: `移除 ${row.role}？`,
    message: '仅从招聘期权测算中移除该规划岗位，不会影响股权架构表上的任何正式记录。',
    confirmLabel: '移除',
  });
  if (!ok) return;
  try {
    await store.deleteHire(row.id);
    toast('已移除规划岗位', { icon: 'trash' });
  } catch (err) {
    console.error(err);
    toast('移除失败，请检查网络连接', { icon: 'wifiOff' });
  }
}

function grantFromPlan(row) {
  const per = plannedShares(store.db, { ...row, headcount: 1 });
  openSecurityForm({
    kind: 'option',
    prefill: { quantity: per, planId: row.planId || defaultPlan()?.id || '' },
    onSaved: () => toast('期权已签发。该规划岗位仍保留在招聘计划中，全部招满后可手动移除'),
  });
}

function planShortfalls(rows, fd) {
  const balances = planBalances(store.db);
  const fallback = defaultPlan();
  const byPlan = new Map();
  for (const row of rows) {
    const plan = (row.planId && plansOf(store.company).find((p) => p.id === row.planId && planAccepts(p, 'option'))) || fallback;
    if (!plan) continue;
    byPlan.set(plan.id, (byPlan.get(plan.id) || 0) + plannedShares(store.db, row, { fd }));
  }
  return [...byPlan.entries()].map(([planId, planned]) => {
    const row = balances.plans.find((r) => r.planId === planId);
    const available = Math.max(0, row?.available || 0);
    return { plan: row.plan, planned, available, short: Math.max(0, planned - available) };
  });
}

function runwayChart(forecast) {
  const { rows, available, dryMonth } = forecast;
  const summary = '期权池逐月剩余份额：'
    + rows.map((r) => `${monthLabel(r.month)} ${shares(r.remaining)} 股`).join('，')
    + (dryMonth ? `。期权池预计将于 ${monthLabel(dryMonth)} 耗尽` : '');
  return el('div', {},
    el('div.month-chart', { role: 'img', 'aria-label': summary },
      monthColumns(rows, {
        fillOf: (r) => (available > 0 ? r.remaining / available : 0),
        describe: (r) => (r.short > 0
          ? `${monthLabel(r.month)}：缺口 ${shares(r.short)} 股`
          : `${monthLabel(r.month)}：剩余 ${shares(r.remaining)} 股`
            + (r.granted > 0 ? `，当月预计授予 ${shares(r.granted)} 股` : '')),
      }),
      monthAxis(rows)),
    dryMonth
      ? el('p.small.warn', { style: { marginTop: '8px' } },
        `期权池预计将于 ${monthLabel(dryMonth)} 耗尽。`)
      : null);
}

export function hiringPlanCard({ onCover = null } = {}) {
  const plan = store.hiring;
  const forecast = poolForecast(store.db, plan, {
    from: todayISO(), months: POOL_FORECAST_MONTHS,
  });

  const addBtn = el('button.btn.btn-ghost', {
    html: icon('plus', 15, 2.2), onclick: () => openHireForm(),
  }, ' 添加岗位');

  if (!plan.length) {
    return el('div.card', { style: { marginTop: '16px' } },
      el('div.card-head', {},
        el('div', {},
          el('h2.card-title', {}, '招聘期权计划'),
          el('p.card-sub', {}, '测算未来 18 个月招聘对期权池的消耗需求')),
        addBtn),
      emptyState({
        icon: 'briefcase',
        title: '暂无招聘授予规划',
        text: '添加计划招聘的岗位及预计授予规模，系统将按月推演期权池余量，帮助您精准测算下一轮融资所需的期权池扩容比例。',
        cta: '添加规划岗位',
        onCta: () => openHireForm(),
      }));
  }

  const summary = forecast.shortfall > 0
    ? `当前可用未分配份额 ${shares(forecast.available)} 股；招聘计划共需 ${shares(forecast.planned)} 股，存在 ${shares(forecast.shortfall)} 股缺口。`
    : `当前可用未分配份额 ${shares(forecast.available)} 股；招聘计划共需 ${shares(forecast.planned)} 股，预计结余 ${shares(forecast.available - forecast.planned)} 股。`;
  const fd = fullyDiluted(store.securities, store.company);
  const perPlan = plansOf(store.company).length > 1 ? planShortfalls(plan, fd) : [];

  return el('div.card', { style: { marginTop: '16px' } },
    el('div.card-head', {},
      el('div', {},
        el('h2.card-title', {}, '招聘期权计划'),
        el('p.card-sub', {}, '测算未来 18 个月招聘对期权池的消耗需求')),
      addBtn),

    el('div.table-wrap', {
      tabindex: 0, role: 'region', 'aria-label': '招聘期权计划表',
      style: { border: 'none', marginBottom: '12px' },
    },
      el('table.data', { style: { minWidth: '520px' } },
        el('thead', {}, el('tr', {},
          el('th', { scope: 'col' }, '岗位'),
          el('th.num', { scope: 'col' }, '人数'),
          el('th.num', { scope: 'col' }, '人均授予'),
          el('th.num', { scope: 'col' }, '小计股数'),
          el('th', { scope: 'col' }, '预计入职'),
          el('th', { scope: 'col' }, el('span.visually-hidden', {}, '操作')))),
        el('tbody', {}, plan.map((row) => {
          const per = plannedShares(store.db, { ...row, headcount: 1 }, { fd });
          const named = row.planId ? plansOf(store.company).find((p) => p.id === row.planId && planAccepts(p, 'option')) : null;
          return el('tr', {},
            el('td', {},
              el('div', { style: { fontWeight: '570' } }, row.role),
              plansOf(store.company).length > 1
                ? el('div.small.muted', {}, named ? named.name : `${defaultPlan()?.name || '无有效计划'}（默认）`)
                : null),
            el('td.num', {}, String(row.headcount)),
            el('td.num', {}, row.sizeMode === 'pct'
              ? el('div', {},
                el('div', {}, `${percentValue(row.pct)}%`),
                el('div.small.muted', {}, shares(per)))
              : shares(per)),
            el('td.num', {}, shares(plannedShares(store.db, row, { fd }))),
            el('td', { style: { whiteSpace: 'nowrap' } }, row.startMonth
              ? monthLabel(row.startMonth)
              : el('span.small.muted', {}, '暂未排期')),
            el('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
              el('button.btn.btn-ghost', {
                title: '按此岗位规划签发正式期权',
                'aria-label': `签发 ${row.role} 期权`,
                onclick: () => grantFromPlan(row),
              }, '签发'),
              el('button.icon-btn', {
                html: icon('pencil', 16, 2), 'aria-label': `编辑 ${row.role}`,
                onclick: () => openHireForm(row),
              }),
              el('button.icon-btn', {
                html: icon('trash', 16, 2), 'aria-label': `移除 ${row.role}`,
                onclick: () => removeHire(row),
              })));
        })))),

    runwayChart(forecast),
    el('p.small.muted', { style: { marginTop: '10px' } }, summary),
    perPlan.map((x) => el(`p.small.${x.short > 0 ? 'warn' : 'muted'}`, {},
      x.short > 0
        ? `${x.plan.name}：规划 ${shares(x.planned)} 股，可用 ${shares(x.available)} 股，缺口 ${shares(x.short)} 股。`
        : `${x.plan.name}：规划 ${shares(x.planned)} 股，可用 ${shares(x.available)} 股。`)),
    forecast.unscheduled > 0
      ? el('p.small.muted', {},
        `计划中有 ${shares(forecast.unscheduled)} 股尚未排期或已到期，已计入首月消耗。`)
      : null,
    forecast.beyond > 0 && forecast.rows.length
      ? el('p.small.muted', {},
        `计划中有 ${shares(forecast.beyond)} 股的入职月份晚于 ${monthLabel(forecast.rows[forecast.rows.length - 1].month)}（超出当前图表范围），已一并计入总缺口。`)
      : null,
    forecast.shortfall > 0 && onCover
      ? el('div.row.row-end', { style: { marginTop: '10px' } },
        el('button.btn.btn-ghost', {
          onclick: () => onCover(forecast),
        }, '在融资模拟中补足缺口'))
      : null);
}
