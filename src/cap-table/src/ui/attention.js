import { openWarrantActions } from './warrantactions.js';
/**
 * The needs-attention list: records whose date has passed while their
 * recorded state says otherwise, each with the action that settles it.
 *
 * `upcomingEvents` only looks forward, so an item dropped off the dashboard's
 * coming-up card at exactly the moment it started to matter. This is the other
 * half: a grant that expired and is still diluting, a note past maturity, an
 * 83(b) window that closed unfiled, a 409A that has gone stale.
 *
 * Every row offers; none of them sweeps. Resolving reuses the flows that
 * already exist - cancelling a grant back to the pool, recording a 409A - so
 * there is one way each of those things happens.
 */

import { el } from './dom.js';
import { icon } from './icons.js';
import { field, emptyState, flagInvalid } from './bits.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { openCancelForm, cancelDayFor } from './grantactions.js';
import { openSecurityForm } from './securityform.js';
import { openValuationForm } from './valuationform.js';
import { openRetirePlanForm, forfeitureDestination } from './planform.js';
// As the search dialog does: a class has no page of its own, only its sheet.
import { openClassForm } from '../views/classes.js';
import { store, isRefusal } from '../lib/store.js';
import { attentionItems, convertibleValue, deadline83b, DAYS_83B, currentFMV, dbAsOf } from '../lib/captable.js';
import { shares, moneyWhole, dateLong } from '../lib/format.js';
import { todayISO, daysBetween, monthsBetween, addDaysISO } from '../lib/util.js';

const ITEM_ICON = {
  'grant-expired': 'alert',
  'warrant-expired': 'alert',
  'note-matured': 'coins',
  '83b-missed': 'alert',
  'fmv-stale': 'scale',
  'rsu-departed': 'logout',
  'grant-departed': 'logout',
  'plan-expired': 'wallet',
  'class-over-authorized': 'layers',
};

/** What each row's action button says, and what it does. */
function actionFor(item, { onDone }) {
  if (item.type === 'grant-expired') {
    const grant = store.security(item.securityId);
    if (!grant) return null;
    return {
      label: '注销',
      title: `注销 ${shares(item.quantity)} 份已逾期期权`,
      run: () => openCancelForm(grant, { quantity: item.quantity, date: item.date }),
    };
  }
  if (item.type === 'rsu-departed' || item.type === 'grant-departed') {
    const award = store.security(item.securityId);
    if (!award) return null;
    return {
      label: '注销',
      title: `注销 ${shares(item.quantity)} 份未归属${item.type === 'rsu-departed' ? ' RSU 单位' : '期权'}`,
      run: () => openCancelForm(award, { quantity: item.quantity, date: cancelDayFor(award, item.date) }),
    };
  }
  if (item.type === 'note-matured') {
    const note = store.security(item.securityId);
    if (!note) return null;
    return { label: '处理', title: '记录到期结清或办理展期', run: () => openMaturityForm(note) };
  }
  if (item.type === '83b-missed') {
    const cert = store.security(item.securityId);
    if (!cert) return null;
    return { label: '登记', title: '登记已申报或确认未申报', run: () => open83bForm(cert) };
  }
  if (item.type === 'warrant-expired') {
    const warrant = store.security(item.securityId);
    if (!warrant) return null;
    return {
      label: '查看',
      title: '查看认股权证行权与注销操作',
      run: () => openWarrantActions(warrant),
    };
  }
  if (item.type === 'fmv-stale') {
    return { label: '记录 409A', title: '记录新的 409A 估值', run: () => openValuationForm({ onSaved: onDone }) };
  }
  if (item.type === 'plan-expired') {
    const plan = store.plan(item.planId);
    if (!plan) return null;
    return { label: '停用', title: '停用该计划，或通过编辑延长有效期', run: () => openRetirePlanForm(plan) };
  }
  if (item.type === 'class-over-authorized') {
    const cls = store.shareClass(item.classId);
    if (!cls) return null;
    return { label: '编辑类别', title: '调高法定授权股数', run: () => openClassForm(cls) };
  }
  return null;
}

function figureFor(item) {
  if (item.type === 'grant-expired') return `${shares(item.quantity)} 份未行权`;
  if (item.type === 'warrant-expired') {
    return `${shares(item.quantity)} 份已过期权证（已移出稀释计算）`;
  }
  if (item.type === 'note-matured') return `到期本息 ${moneyWhole(item.amount)}`;
  if (item.type === '83b-missed') return `${shares(item.quantity)} 股限制性股票`;
  if (item.type === 'rsu-departed') return `仍有 ${shares(item.quantity)} 份未归属 RSU 未注销`;
  if (item.type === 'grant-departed') return `仍有 ${shares(item.quantity)} 份未归属期权未注销`;
  if (item.type === 'plan-expired') return `仍有 ${shares(item.quantity)} 股预留份额计入完全稀释`;
  if (item.type === 'class-over-authorized') {
    return `超额 ${shares(item.quantity)} 股：已发行 ${shares(item.issued)} 股 / 授权 ${shares(item.authorized)} 股`;
  }
  return null;
}

function overdueText(item, today) {
  const days = Math.max(0, daysBetween(item.date, today));
  if (days === 0) return '今天';
  if (days === 1) return '1 天前';
  if (days < 60) return `${days} 天前`;
  const months = monthsBetween(item.date, today);
  return `${months} 个月前`;
}

function openMaturityForm(note) {
  const today = todayISO();
  const holder = store.stakeholder(note.stakeholderId)?.name || '持有人';
  const dateInput = el('input.input', {
    type: 'date', value: note.maturityDate || today, min: note.date || null,
    'aria-label': '到期结清日期',
  });
  const extendInput = el('input.input', {
    type: 'date', value: '', 'aria-label': '新到期日', min: addDaysISO(today, 1),
  });

  const saveMatured = el('button.btn.btn-primary.btn-block', { style: { padding: '12px' } },
    '标记为已到期结清');
  const saveExtended = el('button.btn.btn-ghost.btn-block', { style: { padding: '12px' } },
    '办理展期');
  const setBusy = (busy) => { saveMatured.disabled = busy; saveExtended.disabled = busy; };
  saveMatured.addEventListener('click', async () => {
    const settled = dateInput.value || today;
    if (note.date && settled < note.date) {
      const message = `${note.label} 签发于 ${dateLong(note.date)}，结清日期不能早于签发日`;
      flagInvalid(dateInput, message);
      dateInput.focus();
      toast(message, { icon: 'alert' });
      return;
    }
    setBusy(true);
    try {
      await store.updateSecurity(note.id, { maturedAt: settled });
      store.logActivity(`${note.label} 已记录为到期结清`, 'coins');
      toast('已记录到期结清');
      modal.close();
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
      setBusy(false);
    }
  });

  saveExtended.addEventListener('click', async () => {
    const next = extendInput.value;
    if (!next || next <= today) {
      const message = '请选择晚于今天的展期新到期日';
      flagInvalid(extendInput, message);
      extendInput.focus();
      toast(message, { icon: 'alert' });
      return;
    }
    setBusy(true);
    try {
      await store.updateSecurity(note.id, { maturityDate: next, maturedAt: '' });
      store.logActivity(`${note.label} 到期日已展期至 ${dateLong(next)}`, 'calendar');
      toast('已更新到期日');
      modal.close();
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
      setBusy(false);
    }
  });

  const modal = openModal({
    title: `${note.label} 已到期`,
    content: el('div', {},
      el('p.confirm-message', {},
        `截至 ${dateLong(note.maturityDate)}，应付 ${holder} 本息合计 ${moneyWhole(convertibleValue(note, note.maturityDate || today))}。`
        + '标记为已到期结清表示已就到期事宜作出安排（如偿还、转入融资轮或书面和解），原可转债记录本身将保持不变。'),
      field('结清日期', dateInput),
      saveMatured,
      el('p.field-hint', { style: { margin: '14px 0 6px' } },
        '如果双方已协商展期，可改为登记新的到期日期。'),
      field('新到期日', extendInput),
      saveExtended),
  });
}

function open83bForm(cert) {
  const today = todayISO();
  const holder = store.stakeholder(cert.stakeholderId)?.name || '持有人';
  const anchor = cert.date83b || cert.date;
  const deadline = deadline83b(cert);
  const dateInput = el('input.input', {
    type: 'date', value: anchor || today, min: anchor || null, max: deadline || null,
    'aria-label': '83(b) 申报日期',
  });

  const saveFiled = el('button.btn.btn-primary.btn-block', { style: { padding: '12px' } },
    '登记为已申报');
  const saveMissed = el('button.btn.btn-ghost.btn-block', { style: { padding: '12px', marginTop: '10px' } },
    '登记为未申报');
  const setBusy = (busy) => { saveFiled.disabled = busy; saveMissed.disabled = busy; };
  saveFiled.addEventListener('click', async () => {
    const filed = dateInput.value || anchor || today;
    if (anchor && filed < anchor) {
      const message = '83(b) 申报日期不能早于股份签发日期';
      flagInvalid(dateInput, message);
      dateInput.focus();
      toast(message, { icon: 'alert' });
      return;
    }
    if (deadline && filed > deadline) {
      const message = `83(b) 选择权须在股份签发后 ${DAYS_83B} 天内（即 ${dateLong(deadline)} 前）完成申报`;
      flagInvalid(dateInput, message);
      dateInput.focus();
      toast(message, { icon: 'alert' });
      return;
    }
    setBusy(true);
    try {
      await store.updateSecurity(cert.id, { filed83b: filed, missed83b: false });
      store.logActivity(`已登记 ${cert.label} 的 83(b) 税务申报`, 'check');
      toast('已保存申报记录');
      modal.close();
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
      setBusy(false);
    }
  });

  saveMissed.addEventListener('click', async () => {
    setBusy(true);
    try {
      await store.updateSecurity(cert.id, { missed83b: true, filed83b: '' });
      store.logActivity(`已确认 ${cert.label} 未申报 83(b)`, 'alert');
      toast('已确认登记，凭证仍显示无 83(b) 申报');
      modal.close();
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '保存失败，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
      setBusy(false);
    }
  });

  const modal = openModal({
    title: `${cert.label} 的 83(b) 申报`,
    content: el('div', {},
      el('p.confirm-message', {},
        `${holder} 持有的 ${shares(cert.quantity)} 股限制性股票已过 30 天 83(b) 申报窗口期。`
        + '若当时已完成申报，请补录申报日期；若未申报，也请确认登记以关闭提醒（窗口期不可重开，凭证将保持显示未申报）。'),
      field('申报日期', dateInput),
      saveFiled,
      saveMissed),
  });
}

async function bulkCancel(items) {
  const grants = items.filter((i) => i.type === 'grant-expired');
  if (!grants.length) return;
  const total = grants.reduce((a, i) => a + i.quantity, 0);
  const where = [...new Set(grants.map((i) => store.security(i.securityId)).filter(Boolean)
    .map((grant) => forfeitureDestination(grant, 'expiration').they))];
  const destination = where.length !== 1 ? '按各自激励计划的过期规则处理' : where[0];
  const ok = await confirmDialog({
    title: `注销 ${grants.length} 笔已逾期期权？`,
    message: `共计 ${shares(total)} 份未行权期权将移出完全稀释股本，并${destination}。`
      + '每笔期权将按各自的行权窗口截止日记录注销。操作前会自动创建恢复点。',
    confirmLabel: '注销期权',
    danger: false,
  });
  if (!ok) return;
  try {
    const { cancelled, quantity } = await store.cancelLapsedGrants(grants.map((i) => i.securityId));
    store.logActivity(
      `已批量注销 ${cancelled} 笔逾期期权（共 ${shares(quantity)} 份）`, 'x');
    toast(`已注销 ${cancelled} 笔逾期期权`);
  } catch (err) {
    console.error(err);
    toast(isRefusal(err) ? err.message : '注销失败，请检查网络连接',
      { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
  }
}

export function attentionCard({ limit = null, onMore = null, db = null } = {}) {
  const today = todayISO();
  const current = db || dbAsOf(store.db, today);
  const items = attentionItems(current, { asOf: today });
  const shown = limit ? items.slice(0, limit) : items;
  const expired = items.filter((i) => i.type === 'grant-expired');

  if (!items.length) {
    const fmv = currentFMV(current.company, today);
    return el('div.card', {}, emptyState({
      icon: 'check',
      title: '暂无待办事项',
      text: '当前无已逾期期权或离职未注销份额仍在稀释股本，无超期未结清可转债，'
        + `全部 83(b) 申报窗口均已处理完毕，且${fmv ? '在档 409A 估值仍在有效期内' : '尚未登记 409A 估值'}。`,
    }));
  }

  const rows = shown.map((item) => {
    const action = actionFor(item, { onDone: null });
    return el('div.attention-row', {},
      el('span.attention-ic', { html: icon(ITEM_ICON[item.type] || 'alert', 16, 2) }),
      el('div.grow', {},
        el('div.t', {}, item.title),
        el('div.s', {}, [item.detail, figureFor(item), overdueText(item, today)]
          .filter(Boolean).join(' · '))),
      action
        ? el('button.btn.btn-ghost', {
          title: action.title, 'aria-label': `${action.label}：${item.title}`, onclick: action.run,
        }, action.label)
        : null);
  });

  return el('div.card', {},
    el('div.card-head', {},
      el('div', {},
        el('h2.card-title', {}, '待办事项'),
        el('p.card-sub', {}, `共有 ${items.length} 条记录已过关键日期，但股权架构表尚未同步更新状态`)),
      expired.length > 1
        ? el('button.btn.btn-ghost', {
          onclick: () => bulkCancel(items),
        }, `一键注销 ${expired.length} 笔逾期期权`)
        : null),
    el('div.attention-list', {}, rows),
    limit && items.length > shown.length && onMore
      ? el('div.row.row-end', { style: { marginTop: '10px' } },
        el('button.btn.btn-ghost', { onclick: onMore },
          `查看全部 ${items.length} 项`))
      : null);
}
