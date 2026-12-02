/**
 * Equity incentive plans: the sheets that adopt one, resize its reserve,
 * move shares between two, retire one, and explain one's balances.
 *
 * A company used to have one option pool. A plan is that pool with a name,
 * an adoption date, the kinds of award it is written for, and rules for
 * where the shares an award gives back go - so a 2024 plan and its 2026
 * successor keep separate reserves, and cancelling a 2024 grant returns its
 * shares where the 2024 plan says, not wherever the newest plan happens to
 * be. The math lives in lib/captable.js (see the plans section); these
 * sheets only collect what it cannot know and say what it found.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { field, flagInvalid } from './bits.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { store, isRefusal } from '../lib/store.js';
import {
  planBalances, planLedger, planReserve, planIsOpen, planAccepts, planLastActivity, plansOf, awardPlanId,
  PLAN_AWARD_TYPES, RECYCLING_EVENTS, RECYCLING_RULES, recyclingRule, PLAN_NAME_MAX, PLAN_REASON_MAX,
} from '../lib/captable.js';
import { shares, sharesLabel, countLabel, dateLong, amountValue, currencyCode } from '../lib/format.js';
import { parseNum, todayISO, toCSV, downloadFile } from '../lib/util.js';

/** "2024 Equity Incentive Plan (retired)": a plan's name as a picker option. */
export function planOptionLabel(plan) {
  if (!plan) return '计划外授予';
  return planIsOpen(plan) ? plan.name : `${plan.name}（已停用）`;
}

export function forfeitureDestination(award, event = 'cancellation') {
  const plans = plansOf(store.company);
  const plan = plans.find((p) => p.id === awardPlanId(award, plans)) || null;
  if (!plan) {
    return { plan, rule: null, they: '不退回任何预留池（计划外授予）', it: '不退回任何预留池（计划外授予）' };
  }
  const rule = recyclingRule(plan, event);
  if (rule === 'retire') return { plan, rule, they: `保持在「${plan.name}」的已占用状态（不退回预留池）`, it: `保持在「${plan.name}」的已占用状态（不退回预留池）` };
  const successor = rule !== 'return' ? plans.find((p) => p.id === rule) : null;
  if (successor) return { plan, rule, they: `转入「${successor.name}」预留池`, it: `转入「${successor.name}」预留池` };
  return { plan, rule: 'return', they: `退回「${plan.name}」可用预留池`, it: `退回「${plan.name}」可用预留池` };
}

function ruleOptions(plan, plans, event, current) {
  const others = plans.filter((p) => p.id !== plan?.id && (planIsOpen(p) || p.id === current));
  return [
    ...RECYCLING_RULES.map((r) => el('option', { value: r.value, selected: current === r.value }, r.label)),
    ...others.map((p) => el('option', { value: p.id, selected: current === p.id }, `转入 ${planOptionLabel(p)}`)),
  ];
}

const invalid = (control, message) => {
  flagInvalid(control, message);
  control?.focus();
  toast(message, { icon: 'alert' });
};

const saveFailed = (err) => {
  console.error(err);
  toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
    { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
};

export function openPlanForm(existing = null) {
  const today = todayISO();
  const plans = plansOf(store.company);
  const nameInput = el('input.input', {
    type: 'text', value: existing?.name || '', maxlength: PLAN_NAME_MAX, required: true,
    placeholder: existing ? '' : `${new Date().getFullYear()} 年股权激励计划`, 'aria-label': '计划名称',
  });
  const adoptedInput = el('input.input', {
    type: 'date', value: existing ? existing.adopted || '' : today, max: today, 'aria-label': '设立日期',
  });
  const expiresInput = el('input.input', {
    type: 'date', value: existing?.expires || '', 'aria-label': '到期日期',
  });
  const classSelect = el('select.select', { 'aria-label': '标的股份类别' },
    el('option', { value: '', selected: !existing?.classId }, '暂未指定'),
    store.classes.map((c) => el('option', { value: c.id, selected: c.id === existing?.classId }, c.name)));
  const typeChecks = PLAN_AWARD_TYPES.map((t) => ({
    value: t.value,
    input: el('input', { type: 'checkbox', checked: (existing?.awardTypes || ['option', 'rsu']).includes(t.value) }),
    label: t.label,
  }));
  const reserveInput = existing ? null : el('input.input', {
    type: 'text', inputmode: 'numeric', placeholder: '1,500,000', 'aria-label': '预留股数',
  });
  const unassigned = existing || plans.length ? [] : store.securities
    .filter((s) => (s.kind === 'option' || s.kind === 'rsu') && !s.planId && !s.outsidePlan);
  const assignCheck = unassigned.length ? el('input', { type: 'checkbox', checked: true }) : null;

  const rules = Object.fromEntries(RECYCLING_EVENTS.map((event) => [event.value, el('select.select', {
    'aria-label': `${event.label}后的份额去向`,
  }, ruleOptions(existing, plans, event.value, recyclingRule(existing, event.value)))]));

  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } },
    existing ? '保存修改' : '设立激励计划');

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) return invalid(nameInput, '请输入激励计划名称');
      const twin = plans.find((p) => p.id !== existing?.id && p.name.trim().toLowerCase() === name.toLowerCase());
      if (twin) return invalid(nameInput, `已存在名为“${twin.name}”的激励计划，请使用其他名称`);
      const adopted = adoptedInput.value;
      if (!adopted && (!existing || existing.adopted)) return invalid(adoptedInput, '请选择计划设立日期');
      if (adopted > today) return invalid(adoptedInput, '计划设立日期不能晚于今天');
      const awardTypes = typeChecks.filter((t) => t.input.checked).map((t) => t.value);
      if (!awardTypes.length) return invalid(typeChecks[0].input, '请至少选择一种该计划支持的授予类型');
      const expires = expiresInput.value;
      if (expires && adopted && expires <= adopted) return invalid(expiresInput, '到期日期必须晚于设立日期');
      let reserve = 0;
      if (reserveInput) {
        const raw = reserveInput.value.trim();
        reserve = raw ? parseNum(raw) : 0;
        if (reserve === null) return invalid(reserveInput, '请输入预留股数，例如 1,500,000');
        if (!Number.isInteger(reserve) || reserve < 0) return invalid(reserveInput, '预留股数必须为整数');
        if (assignCheck?.checked) {
          const drawn = unassigned.reduce((a, s) => a + Math.max(0, s.quantity - (s.cancelled || 0)), 0);
          if (reserve < drawn) {
            return invalid(reserveInput, `纳入本计划的 ${countLabel(unassigned.length, '笔现有授予')}已占用 ${shares(drawn)} 股，预留股数不能小于该数值`);
          }
          const early = unassigned.filter((s) => (s.grantDate || s.date) < adopted);
          if (early.length) {
            return invalid(adoptedInput, `${early[0].label} 授予于 ${dateLong(early[0].grantDate || early[0].date)}（早于当前设立日期）。请将设立日期调整至最早一笔授予当日或之前，或不勾选纳入现有授予`);
          }
          const wrongKind = unassigned.find((s) => !awardTypes.includes(s.kind));
          if (wrongKind) {
            return invalid(typeChecks.find((t) => t.value === wrongKind.kind).input,
              `${wrongKind.label} 属于${wrongKind.kind === 'rsu' ? ' RSU ' : '期权'}授予，纳入该授予的计划必须支持此类型`);
          }
        }
      }
      const recycling = Object.fromEntries(RECYCLING_EVENTS.map((ev) => [ev.value, rules[ev.value].value]));
      const input = { name, adopted, classId: classSelect.value, awardTypes, expires, recycling };
      saveBtn.disabled = true;
      try {
        if (existing) {
          await store.updatePlan(existing.id, input);
          store.logActivity(`已更新激励计划：${name}`, 'pencil');
          toast('激励计划已更新');
        } else {
          await store.addPlan({ ...input, reserve }, { assignExisting: !!assignCheck?.checked });
          store.logActivity(`已设立激励计划：${name}${reserve > 0 ? `（预留 ${sharesLabel(reserve)}）` : ''}`
            + (adopted !== today ? `，生效日期 ${dateLong(adopted)}` : ''), 'wallet');
          toast('激励计划已设立');
        }
        modal.close();
      } catch (err) {
        saveFailed(err);
        saveBtn.disabled = false;
      }
    },
  },
    field('计划名称', nameInput),
    el('div.form-grid', {},
      field('设立日期', adoptedInput, existing && !existing.adopted
        ? '该计划尚未登记设立日期；一旦设定，早于该日期的授予将被拒绝'
        : '早于此日期的授予无法归入本计划'),
      field('到期日期', expiresInput, '选填；到期后不可再签发新授予')),
    field('标的股份类别', el('div.select-wrap', {}, classSelect),
      '本计划下期权行权后默认对应的股份类别；RSU 则在签发时直接指定结算股份类别'),
    el('div.field', {},
      el('span.field-label', {}, '支持的授予类型'),
      typeChecks.map((t) => el('label.check-row', { style: { marginBottom: '6px' } }, t.input, el('span', {}, t.label)))),
    reserveInput
      ? field('初始预留股数', reserveInput,
        '通常占完全稀释股本的 10%～20%，按设立日生效。后续可随时在计划面板中按日期扩容或调整')
      : null,
    assignCheck
      ? el('div', {},
        el('label.check-row', { style: { margin: '2px 0 4px' } }, assignCheck,
          el('span', {}, `纳入在档的 ${countLabel(unassigned.length, '笔未归类授予')}（${unassigned.map((s) => s.label).slice(0, 4).join('、')}${unassigned.length > 4 ? ' 等' : ''}）`)),
        el('p.field-hint', { style: { marginBottom: '12px' } },
          '此前签发的所有授予均出自公司单一期权池。勾选后将全部归入本计划；取消勾选则标记为计划外授予，不占用预留池。'))
      : null,
    el('h3.card-title', { style: { margin: '6px 0 4px' } }, '份额回流规则'),
    el('p.field-hint', { style: { marginBottom: '10px' } },
      '设置不同事件发生后相应份额的处理方式：“退回本计划可用预留池”可重新授予；“永久移出预留池”保持已占用状态；“转入其他计划”则划转至指定承继计划。规则适用于本计划项下的全部历史与未来授予。'),
    RECYCLING_EVENTS.map((ev) => field(ev.label, el('div.select-wrap', {}, rules[ev.value]), ev.hint)),
    saveBtn,
    existing ? el('a.btn.btn-ghost.btn-block', {
      href: '#/history?record=company', html: icon('clock', 15, 2),
      style: { marginTop: '8px' }, onclick: () => modal.close(),
    }, ' 查看变更历史') : null);

  const modal = openModal({ title: existing ? `编辑 ${existing.name}` : '设立股权激励计划', content: form });
}

export function openReserveForm(plan) {
  const today = todayISO();
  const balance = planBalances(store.db).plans.find((r) => r.planId === plan.id);
  const floor = balance ? Math.max(0, balance.reserve - balance.available) : 0;
  const input = el('input.input', {
    type: 'text', inputmode: 'numeric', value: planReserve(plan) !== 0 ? amountValue(planReserve(plan)) : '',
    placeholder: '1,500,000', 'aria-label': '预留股数',
  });
  const dateInput = el('input.input', {
    type: 'date', value: today, max: today, ...(plan.adopted ? { min: plan.adopted } : {}), 'aria-label': '生效日期',
  });
  const reasonInput = el('input.input', { type: 'text', maxlength: PLAN_REASON_MAX, placeholder: '例如：董事会决议批准年度自动扩容', 'aria-label': '调整原因' });
  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } }, '保存预留规模');
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const raw = input.value.trim();
      const size = raw ? parseNum(raw) : 0;
      if (size === null) return invalid(input, '请输入预留股数，例如 1,500,000');
      if (!Number.isInteger(size) || size < 0) return invalid(input, '预留股数必须为整数');
      if (size < floor) return invalid(input, `预留股数不能低于本计划当前已占用的 ${shares(floor)} 股`);
      const date = dateInput.value || today;
      if (date > today) return invalid(dateInput, '生效日期不能晚于今天');
      if (plan.adopted && date < plan.adopted) return invalid(dateInput, `${plan.name} 设立于 ${dateLong(plan.adopted)}，预留调整日期不能早于设立日`);
      if (size === planReserve(plan)) {
        return invalid(input, `${plan.name} 当前预留池已是 ${sharesLabel(size)}，请先修改目标股数`);
      }
      saveBtn.disabled = true;
      try {
        await store.resizePlanReserve(plan.id, { size, date, reason: reasonInput.value.trim() });
        store.logActivity(`${plan.name} 预留池已调整为 ${sharesLabel(size)}${date !== today ? `（生效日期 ${dateLong(date)}）` : ''}`, 'wallet');
        toast('预留池规模已更新');
        modal.close();
      } catch (err) {
        saveFailed(err);
        saveBtn.disabled = false;
      }
    },
  },
    field('预留股数', input, balance
      ? `截至今日已占用 ${shares(balance.committed)} 股${balance.pouredIn || balance.pouredOut
        ? `（计入划转后总授权 ${shares(balance.authorized)} 股）` : ''}，预留池不得低于 ${shares(floor)} 股`
      : null),
    field('生效日期', dateInput, '今日或之前；该日期之前的历史快照仍沿用原预留规模'),
    field('调整原因', reasonInput, '选填，将记录在计划变动台账中'),
    saveBtn);
  const modal = openModal({ title: `调整 ${plan.name} 预留池`, content: form });
}

export function openTransferReserveForm({ from = null } = {}) {
  const today = todayISO();
  const plans = plansOf(store.company);
  const balances = planBalances(store.db);
  const available = (id) => balances.plans.find((r) => r.planId === id)?.available ?? 0;
  const fromSelect = el('select.select', { 'aria-label': '转出计划' },
    plans.map((p) => el('option', { value: p.id, selected: p.id === (from?.id || plans[0]?.id) }, `${planOptionLabel(p)} · 可用 ${shares(available(p.id))} 股`)));
  const open = plans.filter((p) => planIsOpen(p) && !(p.expires && p.expires < today));
  const toSelect = el('select.select', { 'aria-label': '转入计划' },
    open.map((p) => el('option', { value: p.id, selected: p.id === open.find((x) => x.id !== fromSelect.value)?.id }, p.name)));
  const qtyInput = el('input.input', { type: 'text', inputmode: 'numeric', placeholder: '25,000', 'aria-label': '划转股数' });
  const dateInput = el('input.input', { type: 'date', value: today, max: today, 'aria-label': '划转日期' });
  const reasonInput = el('input.input', { type: 'text', maxlength: PLAN_REASON_MAX, placeholder: '例如：将结余份额划转至新激励计划', 'aria-label': '划转原因' });
  const hint = el('p.field-hint', {});
  const syncHint = () => {
    const source = plans.find((p) => p.id === fromSelect.value);
    hint.textContent = source
      ? `${source.name} 当前可用 ${shares(Math.max(0, available(source.id)))} 股。若补录历史日期，划转股数亦不能超出该日可用余额。`
      : '';
  };
  fromSelect.addEventListener('change', syncHint);
  syncHint();
  const saveBtn = el('button.btn.btn-primary.btn-block', { type: 'submit', style: { padding: '12px' } }, '确认划转份额');
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const fromPlanId = fromSelect.value;
      const toPlanId = toSelect.value;
      if (!toPlanId) return invalid(toSelect, '请先设立另一个有效激励计划作为转入方');
      if (fromPlanId === toPlanId) return invalid(toSelect, '请选择两个不同的激励计划');
      const quantity = parseNum(qtyInput.value);
      if (!(quantity > 0)) return invalid(qtyInput, '请输入划转股数');
      if (!Number.isInteger(quantity)) return invalid(qtyInput, '划转股数必须为整数');
      if (quantity > available(fromPlanId)) {
        return invalid(qtyInput, `${plans.find((p) => p.id === fromPlanId)?.name} 仅有 ${shares(Math.max(0, available(fromPlanId)))} 股可供划转`);
      }
      const date = dateInput.value || today;
      if (date > today) return invalid(dateInput, '划转日期不能晚于今天');
      saveBtn.disabled = true;
      try {
        await store.transferReserve({ fromPlanId, toPlanId, quantity, date, reason: reasonInput.value.trim() });
        const fromName = plans.find((p) => p.id === fromPlanId)?.name;
        const toName = plans.find((p) => p.id === toPlanId)?.name;
        store.logActivity(`已将 ${sharesLabel(quantity)} 从 ${fromName} 划转至 ${toName}${date !== today ? `（生效日期 ${dateLong(date)}）` : ''}`, 'refresh');
        toast('计划间份额划转已完成');
        modal.close();
      } catch (err) {
        saveFailed(err);
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      '将指定数量的未分配份额从原计划预留池划转至目标计划预留池。公司总预留池规模及所有股东持股比例均保持不变。'),
    field('转出计划', el('div.select-wrap', {}, fromSelect), hint),
    field('转入计划', el('div.select-wrap', {}, toSelect)),
    el('div.form-grid', {},
      field('划转股数', qtyInput),
      field('生效日期', dateInput, '今日或之前')),
    field('划转原因', reasonInput, '选填，将同步记录在两个计划的台账中'),
    saveBtn);
  const modal = openModal({ title: '计划间划转预留份额', content: form });
}

export function openRetirePlanForm(plan) {
  const today = todayISO();
  const plans = plansOf(store.company);
  const last = planLastActivity(store.db, plan.id);
  const balance = planBalances(store.db).plans.find((r) => r.planId === plan.id);
  const successors = plans.filter((p) => p.id !== plan.id && planIsOpen(p));
  const dateInput = el('input.input', {
    type: 'date', value: today, max: today, ...(last ? { min: last } : {}), 'aria-label': '停用日期',
  });
  const pourSelect = el('select.select', { 'aria-label': '结余份额划转至' },
    el('option', { value: '' }, successors.length ? '保留在已停用计划中（不再计入稀释）' : '暂无其他有效计划可承接'),
    successors.map((p) => el('option', { value: p.id }, p.name)));
  const recycleCheck = el('input', { type: 'checkbox', checked: successors.length > 0 });
  const recycleRow = el('label.check-row', { style: { margin: '2px 0 4px' } }, recycleCheck,
    el('span', {}, '后续失效回流的份额也一并转入该承继计划'));
  const syncRecycle = () => { recycleRow.style.display = pourSelect.value ? '' : 'none'; };
  pourSelect.addEventListener('change', syncRecycle);
  syncRecycle();
  const saveBtn = el('button.btn.btn-danger.btn-block', { type: 'submit', style: { padding: '12px' } }, '确认停用计划');
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const date = dateInput.value || today;
      if (date > today) return invalid(dateInput, '停用日期不能晚于今天');
      if (last && date < last) return invalid(dateInput, `${plan.name} 在 ${dateLong(last)} 存在授予或预留变动，停用日期不能早于该日`);
      const pourOverTo = pourSelect.value || null;
      saveBtn.disabled = true;
      try {
        const { pouredOver } = await store.retirePlan(plan.id, {
          date, pourOverTo, recycleTo: pourOverTo && recycleCheck.checked ? pourOverTo : null,
        });
        const to = pourOverTo ? plans.find((p) => p.id === pourOverTo)?.name : '';
        store.logActivity(`已停用 ${plan.name}${date !== today ? `（生效日期 ${dateLong(date)}）` : ''}`
          + (pouredOver > 0 ? `，并将 ${sharesLabel(pouredOver)} 划转至 ${to}` : ''), 'logout');
        toast('激励计划已停用');
        modal.close();
      } catch (err) {
        saveFailed(err);
        saveBtn.disabled = false;
      }
    },
  },
    el('p.confirm-message', {},
      `自停用日起，${plan.name} 将不再签发新授予。其名下已签发的 ${countLabel(balance?.awards || 0, '笔授予')}及历史台账将完整保留，`
      + `未分配的 ${shares(Math.max(0, balance?.available || 0))} 股将移出完全稀释股本`
      + (successors.length ? '（除非您在下方选择将其划转至其他有效计划）。' : '。')),
    field('停用日期', dateInput, last ? `须为 ${dateLong(last)}（最近一次授予或预留变动日）当天或之后` : '今日或之前'),
    field('结余份额划转至', el('div.select-wrap', {}, pourSelect),
      '按停用日将本计划全部可用余额一次性划转至目标计划'),
    recycleRow,
    el('p.field-hint', { style: { marginBottom: '12px' } },
      '计划停用后，原有授予仍可正常行权或注销。勾选上方选项后，原指向本计划的回流规则将自动切换至承继计划。'),
    saveBtn);
  const modal = openModal({ title: `停用 ${plan.name}`, content: form });
}

export async function reopenPlan(plan) {
  const ok = await confirmDialog({
    title: `重新启用 ${plan.name}？`,
    message: `重新启用后，该计划将恢复签发新授予，其未分配份额将重新计入完全稀释股本，原 ${dateLong(plan.retiredAt)} 的停用状态将被撤销。`,
    confirmLabel: '重新启用', danger: false,
  });
  if (!ok) return;
  try {
    await store.updatePlan(plan.id, { status: 'active' });
    store.logActivity(`已重新启用 ${plan.name}`, 'refresh');
    toast('激励计划已重新启用');
  } catch (err) {
    saveFailed(err);
  }
}

export async function removePlan(plan) {
  const ok = await confirmDialog({
    title: `删除 ${plan.name}？`,
    message: planReserve(plan) > 0
      ? `该计划预留的 ${sharesLabel(planReserve(plan))} 及其历史变动将一并删除。若需保留历史记录，建议改为“停用”。`
      : '当前没有任何授予来源于此计划，删除不会影响其他记录。',
    confirmLabel: '删除',
  });
  if (!ok) return;
  try {
    await store.deletePlan(plan.id);
    store.logActivity(`已删除激励计划：${plan.name}`, 'trash');
    toast('激励计划已删除', { icon: 'trash' });
  } catch (err) {
    saveFailed(err);
  }
}

const LEDGER_KIND = {
  adoption: '预留池', resize: '预留池', 'top-up': '预留池', transfer: '划转', split: '拆股', retirement: '停用',
  grant: '授予', cancellation: '注销', expiration: '过期', exercise: '行权', settlement: '结算',
  repurchase: '回购', 'pour-over': '回流转入',
};

export function openPlanLedger(plan) {
  const ledger = planLedger(store.db, plan.id);
  const balance = planBalances(store.db).plans.find((r) => r.planId === plan.id);
  if (!ledger || !balance) return toast(`${plan.name} 已不在档案中`, { icon: 'alert' });
  const signed = (n) => (n > 0 ? `+${shares(n)}` : n < 0 ? `-${shares(-n)}` : '');
  const metric = (label, value) => el('div.round-metric', {}, el('span', {}, label), el('span.v', {}, value));
  const restated = (store.company.splits || []).length > 0;

  const rows = ledger.rows.map((r) => el('tr', {},
    el('td', { style: { whiteSpace: 'nowrap' } }, r.date ? dateLong(r.date) : '无日期'),
    el('td', {},
      el('div', {}, r.label),
      r.detail ? el('div.small.muted', {}, r.detail) : null),
    el('td', {}, el('span.kind-pill', {}, LEDGER_KIND[r.kind] || r.kind)),
    el('td.num', { style: { whiteSpace: 'nowrap' } }, signed(r.authorized) || (r.informational ? el('span.muted', {}, '0') : '')),
    el('td.num', { style: { whiteSpace: 'nowrap' } }, signed(r.committed) || (r.informational ? el('span.muted', {}, '0') : '')),
    el('td.num', { style: { whiteSpace: 'nowrap' } }, shares(r.balance.available))));

  const exportBtn = el('button.btn.btn-ghost', {
    type: 'button', html: icon('file-down', 14, 2),
    onclick: () => {
      const out = [
        [`${store.company.name || '公司'} - ${plan.name} 预留池变动台账（截至 ${todayISO()} · 股数按当前拆股口径 · 币种 ${currencyCode()}）`],
        [],
        ['日期', '变动事项', '明细说明', '类型', '授权额变动', '占用额变动', '变动后授权总额', '变动后已占用', '变动后可用余额'],
        ...ledger.rows.map((r) => [r.date, r.label, r.detail, LEDGER_KIND[r.kind] || r.kind, r.authorized, r.committed,
          r.balance.authorized, r.balance.committed, r.balance.available]),
        [],
        ['期末结余', '', '', '', '', '', ledger.closing.authorized, ledger.closing.committed, ledger.closing.available],
      ];
      downloadFile(`plan-${plan.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-|-$/g, '') || 'plan'}-${todayISO()}.csv`, toCSV(out), 'text/csv');
      toast('台账已导出为 CSV');
    },
  }, ' 导出 CSV');

  const content = el('div', {},
    el('div', { style: { marginBottom: '14px' } },
      metric('计划自身预留', shares(balance.reserve)),
      balance.pouredIn > 0 ? metric('从其他计划转入', `+${shares(balance.pouredIn)}`) : null,
      balance.pouredOut > 0 ? metric('转出至其他计划', `-${shares(balance.pouredOut)}`) : null,
      metric('总授权份额', shares(balance.authorized)),
      metric('已占用份额', shares(balance.committed)),
      metric('当前可用余额', shares(balance.available)),
      !planIsOpen(plan) ? metric('计入完全稀释', '0（已停用）') : null),
    el('p.field-hint', { style: { marginBottom: '10px' } },
      `期初授权 ${shares(0)}、占用 ${shares(0)}，累加以下全部变动记录${ledger.reconciles ? '恰好核对等于' : '未能核对等于'}`
      + `当前授权总额 ${shares(ledger.closing.authorized)} 与已占用份额 ${shares(ledger.closing.committed)}。`
      + (restated ? '所有股数均按当前拆股后口径列示，拆股取整差额已单独记账。' : '')),
    ledger.rows.length
      ? el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': `${plan.name} 变动台账表` },
        el('table.data', { style: { minWidth: '760px' } },
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, '日期'),
            el('th', { scope: 'col', style: { minWidth: '280px' } }, '变动事项'),
            el('th', { scope: 'col' }, '类型'),
            el('th.num', { scope: 'col' }, '授权变动'),
            el('th.num', { scope: 'col' }, '占用变动'),
            el('th.num', { scope: 'col' }, '变动后可用'))),
          el('tbody', {}, rows)))
      : el('p.small.muted', {}, '暂无任何预留或授予变动记录。'),
    el('div.row.row-end', { style: { marginTop: '12px' } }, exportBtn));
  openModal({ title: `${plan.name} 变动台账`, content, wide: true });
}

