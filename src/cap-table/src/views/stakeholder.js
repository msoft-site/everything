import { openWarrantActions } from '../ui/warrantactions.js';
/**
 * One stakeholder, in full: profile, ownership on both bases, every security
 * they hold, and their slice of the activity log.
 *
 * Doubles as a printable equity statement - the thing a founder hands to the
 * holder or to counsel during diligence. Printing is deliberately the browser's
 * own print-to-PDF rather than a generated document: it needs no dependency,
 * it respects the reader's paper size, and the page is already the statement.
 * This stays single-user by design; it is a document you print, not a portal.
 */

import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { statTile, initials, expiryNote, grantWindowNote, vestingMeter, emptyState, departureNote } from '../ui/bits.js';
import { toast } from '../ui/toast.js';
import { openSecurityForm } from '../ui/securityform.js';
import {
  openGrantActions, grantStatusLabel, openRsuActions, rsuStatusLabel,
} from '../ui/grantactions.js';
import { openStakeholderForm } from '../ui/stakeholderform.js';
import { store } from '../lib/store.js';
import { openDepartureFlow } from '../ui/departure.js';
import { vestingForecastCard } from '../ui/vestingcard.js';
import {
  warrantRemaining, warrantExercised, stakeholderKindInfo, ownershipByStakeholder, vestedQuantity, hasVesting,
  grantOutstanding, grantExercised, grantStatus, grantDiluted, rsuDiluted, convertibleValue, unvestedQuantity,
  postMoneyOwnership, isConverted, unvestedTotal, isISO, status83b,
  isClosed, repurchaseTerms, rsuOutstanding, rsuSettled, rsuStatus, hasLiquidityCondition,
  exerciseEconomics, isMatured,
  plansOf, awardPlanId, dbAsOf,
} from '../lib/captable.js';
import {
  shares, sharesLabel, pct, sharePrice, money, moneyWhole, dateLong, timeAgo, currencyCode, decimalValue, countLabel,
} from '../lib/format.js';
import { toCSV, downloadFile, todayISO } from '../lib/util.js';

/** The stakeholder id in `#/stakeholders/:id`, or null on the list route. */
export function stakeholderIdFromHash(hash = location.hash) {
  const m = /^#\/stakeholders\/([^/?]+)/.exec((hash || '').split('?')[0]);
  if (!m) return null;
  // A hand-typed hash can hold a malformed escape ('%'), which makes
  // decodeURIComponent throw - and an exception here takes down the whole
  // view render. The raw segment matches no stakeholder, so the detail
  // view's "that stakeholder is gone" state handles it gracefully.
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

const KIND_LABEL = {
  shares: '股份', option: '期权', rsu: 'RSU', warrant: '认股权证', safe: 'SAFE', note: '可转债',
};

function planNote(s) {
  const plans = plansOf(store.company);
  if (plans.length <= 1 && !s.outsidePlan) return null;
  return plans.find((p) => p.id === awardPlanId(s, plans))?.name || '计划外授予';
}

export function stakeholderView({ navigate, id }) {
  const holder = store.stakeholder(id);
  if (!holder) {
    return el('div', {},
      el('div.card', {}, emptyState({
        icon: 'users',
        title: '该股东记录已不存在',
        text: '该股东可能已被删除。请返回股东列表查看当前股权架构表中的持股人。',
      })),
      el('div.row.row-end', { style: { marginTop: '12px' } },
        el('button.btn.btn-ghost', { onclick: () => navigate('#/stakeholders') }, '返回股东列表')));
  }

  const today = todayISO();
  const db = dbAsOf(store.db, today);
  const held = db.securities
    .filter((s) => s.stakeholderId === holder.id)
    .sort((a, b) => (b.date || b.grantDate || '').localeCompare(a.date || a.grantDate || ''));
  const later = store.securities.filter((s) => s.stakeholderId === holder.id).length - held.length;

  const diluted = ownershipByStakeholder(db, { base: 'diluted', includePool: true });
  const outstanding = ownershipByStakeholder(db, { base: 'outstanding' });
  const dilutedRow = diluted.rows.find((r) => r.stakeholderId === holder.id);
  const outstandingRow = outstanding.rows.find((r) => r.stakeholderId === holder.id);
  const unvested = unvestedTotal(held, today);
  const vests = held.some((s) => !isClosed(s) && (
    (s.kind === 'shares' && s.quantity > 0)
    || (s.kind === 'option' && grantOutstanding(s) > 0)
    || (s.kind === 'rsu' && rsuOutstanding(s) > 0)));

  function exportCSV() {
    const code = currencyCode();
    const rows = [
      [`${db.company.name || '公司'} - ${holder.name} 持股明细（截至 ${today} · 币种 ${code}）`],
      [],
      ['证券编号', '类型', '股份类别', '日期', '股数或本息余额', `价格/行权价/估值上限（${code}）`, '已归属', '状态'],
    ];
    for (const s of held) rows.push(csvRow(s, today, db.securities));
    const slug = holder.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-|-$/g, '') || 'holder';
    downloadFile(`holdings-${slug}-${today}.csv`, toCSV(rows), 'text/csv');
    toast('持股明细已导出');
  }

  const root = el('div', {
    dataset: { viewTitle: holder.name },
  },
    el('div.print-only.statement-head', {},
      el('div.statement-co', {}, db.company.name || '股东持股确认函'),
      el('div.statement-meta', {},
        `${holder.name} 股权持有确认函 · 截至 ${dateLong(today)} · 币种 ${currencyCode()}`)),

    el('div.no-print', {},
      el('button.btn.btn-ghost.back-link', {
        onclick: () => navigate('#/stakeholders'),
        html: icon('chevL', 15, 2.2),
      }, ' 返回全部股东')),

    el('div.holder-head', {},
      el('span.avatar.avatar-lg', { 'aria-hidden': 'true' }, initials(holder.name)),
      el('div.grow', {},
        el('h1.view-title', {}, holder.name),
        el('p.view-sub', {},
          [
            stakeholderKindInfo(holder.kind).label,
            holder.email,
            departureNote(holder, today),
          ].filter(Boolean).join(' · '))),
      el('div.row.no-print', { style: { flexWrap: 'wrap' } },
        el('a.btn.btn-ghost', { href: `#/history?record=${encodeURIComponent(holder.id)}`, html: icon('clock', 15, 2) }, ' 变更历史'),
        el('button.btn.btn-ghost', {
          html: icon('pencil', 15, 2), onclick: () => openStakeholderForm(holder),
        }, ' 编辑'),
        !holder.departed ? el('button.btn.btn-ghost', {
          html: icon('logout', 15, 2), onclick: () => openDepartureFlow(holder),
        }, ' 标记离职') : null,
        el('button.btn.btn-ghost', {
          html: icon('file-down', 15, 2), onclick: exportCSV,
        }, ' 导出 CSV'),
        el('button.btn.btn-primary', {
          html: icon('printer', 15, 2), onclick: () => window.print(),
        }, ' 打印或另存为 PDF'))),

    later > 0 ? el('div.sample-banner.no-print', {},
      el('span.grow', {}, `另有 ${later} 项证券签发日期晚于今日，未计入今日持股确认函。`),
      el('a', { href: '#/securities' }, '查看全部证券')) : null,

    el('div.stat-grid', {},
      statTile({
        label: '完全稀释占比', icon: 'pie',
        value: dilutedRow ? pct(dilutedRow.pct) : '0.00%',
        sub: `${shares(dilutedRow?.shares || 0)} / ${sharesLabel(diluted.total)}`,
      }),
      statTile({
        label: '已发行流通股占比', icon: 'table',
        value: outstandingRow ? pct(outstandingRow.pct) : '0.00%',
        sub: outstandingRow
          ? `${shares(outstandingRow.shares)} / ${countLabel(outstanding.total, '已发行股份')}`
          : '暂未持有已发行股份',
      }),
      statTile({
        label: '未归属股数', icon: 'clock',
        value: shares(unvested),
        sub: unvested > 0 ? '尚在归属期中' : vests ? '所持份额已全部归属' : '无归属计划追踪',
      }),
      statTile({
        label: '持有证券数', icon: 'file-text',
        value: String(held.length),
        sub: held.length ? summarize(held) : '暂未签发任何证券',
      })),

    holdingsCard(held, today, db.securities),
    unvested > 0
      ? el('div', { style: { marginBottom: '16px' } },
        vestingForecastCard({ securities: held, scope: holder.name }))
      : null,
    activityCard(holder),

    el('p.small.muted.statement-footer', { style: { textAlign: 'center', margin: '18px 0 20px' } },
      '本工具仅用于股权记录管理，不构成法律或税务意见。重要事项请咨询专业律师或会计师。')
  );

  return root;
}

function summarize(held) {
  const counts = new Map();
  for (const s of held) counts.set(s.kind, (counts.get(s.kind) || 0) + 1);
  const label = {
    shares: '份持股凭证', option: '笔期权', rsu: '笔 RSU',
    warrant: '份认股权证', safe: '份 SAFE', note: '份可转债',
  };
  return [...counts.entries()]
    .map(([kind, n]) => `${n} ${label[kind]}`)
    .join(' · ');
}

function holdingsCard(held, today, snapshot) {
  if (!held.length) {
    return el('div.card', { style: { marginBottom: '16px' } },
      el('h2.card-title', {}, '持仓明细'),
      el('p.card-sub', {}, '暂未向该股东签发任何证券。'));
  }

  return el('div.card', { style: { marginBottom: '16px' } },
    el('h2.card-title', {}, '持仓明细'),
    el('p.card-sub', { style: { marginBottom: '10px' } },
      `截至 ${dateLong(today)} 持有的全部股权证券`),
    el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': '持仓明细表', style: { border: 'none' } },
      el('table.data', { style: { minWidth: '620px' } },
        el('thead', {}, el('tr', {},
          el('th', { scope: 'col' }, '证券'),
          el('th', { scope: 'col' }, '日期'),
          el('th.num', { scope: 'col' }, '数量/金额'),
          el('th.num', { scope: 'col' }, '条款'),
          el('th', { scope: 'col' }, '状态'),
          el('th.no-print', { scope: 'col' }, el('span.visually-hidden', {}, '操作')))),
        el('tbody', {}, held.map((s) => holdingRow(s, today, snapshot))))));
}

function exerciseNote(cert) {
  if (!cert.fromOptionId || cert.fromTransferId) return null;
  const grant = store.security(cert.fromOptionId);
  const e = exerciseEconomics(store.db, grant, {
    quantity: cert.quantity, date: cert.date, strike: cert.pricePerShare,
  });
  if (!e.fmv) return el('div.small.muted', {}, '行权日尚无在档 409A 估值');
  return el('div', {},
    el('div.small.muted', {}, `行权日 FMV ${sharePrice(e.fmv.fmvPerShare)}`),
    e.spread > 0
      ? el('div.small', {}, `行权价差 ${moneyWhole(e.spread)}${e.iso ? '（AMT）' : '（普通所得）'}`)
      : el('div.small.muted', {}, '行权无正向价差'),
    e.iso && e.qualifyingDate
      ? el('div.small.muted', {}, `合格处置日 ${dateLong(e.qualifyingDate)}`)
      : null);
}

function holdingRow(s, today, snapshot) {
  const cls = store.shareClass(s.classId);
  let quantity;
  let terms;
  let status;

  if (s.kind === 'shares') {
    quantity = shares(s.quantity);
    terms = s.pricePerShare > 0 ? `${sharePrice(s.pricePerShare)}/股` : '-';
    if (s.transferPricePerShare > 0) {
      terms = el('div', {},
        el('div', {}, terms),
        el('div.small.muted', {}, `受让价 ${sharePrice(s.transferPricePerShare)}/股`));
    }
    const exercise = exerciseNote(s);
    if (exercise) terms = el('div', {}, el('div', {}, terms), exercise);
    if (isClosed(s)) {
      const bought = repurchaseTerms(s);
      status = el('span.small.muted', {},
        `${dateLong(s.closedAt)} 已${s.closedReason === 'repurchase' ? '回购' : '转让'}`
        + (bought ? ` · ${shares(bought.quantity)} 股，对价 ${money(bought.consideration)}` : ''));
    } else {
      const st = status83b(s, today);
      const line83b = !st ? null
        : st.state === 'filed' ? el('div.small.muted', {}, `83(b) 已申报（${dateLong(st.date)}）`)
          : st.state === 'open' ? el('div.small.warn', {}, `83(b) 截止 ${dateLong(st.deadline)}`)
            : el('div.small.muted', {}, st.acknowledged ? '83(b) 未申报（已确认）' : '83(b) 未申报');
      status = hasVesting(s)
        ? el('div', {}, vestingMeter(vestedQuantity(s, today), s.quantity, cls?.name || null), line83b)
        : el('span.small.muted', {}, cls?.name || '已全部归属');
    }
  } else if (s.kind === 'option') {
    const outstanding = grantOutstanding(s);
    const diluted = grantDiluted(s, snapshot);
    const exercised = grantExercised(s);
    const uncertified = Math.max(0, diluted - (outstanding - exercised));
    quantity = el('div', {},
      el('div', {}, shares(diluted)),
      exercised > 0 ? el('div.small.muted', {},
        `已行权 ${shares(exercised)} 份${uncertified > 0 ? `（${shares(uncertified)} 份未补发凭证）` : ''}`) : null);
    terms = [s.strike > 0 ? `行权价 ${sharePrice(s.strike)}` : null, isISO(s) ? 'ISO' : 'NSO', planNote(s)]
      .filter(Boolean).join(' · ');
    const gs = grantStatus(s, today);
    const vestedHere = Math.max(0, diluted - unvestedQuantity(s, today, snapshot));
    status = el('div', {},
      diluted > 0
        ? vestingMeter(vestedHere, diluted)
        : outstanding > 0 ? null : el('span.small.muted', {}, '无有效余额'),
      gs !== 'active' && gs !== 'expired' ? el('div.small.muted', {}, grantStatusLabel(s, today)) : null,
      gs === 'active' || gs === 'partially-exercised' || gs === 'expired'
        ? grantWindowNote(s, today)
        : null);
  } else if (s.kind === 'rsu') {
    const outstanding = rsuOutstanding(s);
    const settled = rsuSettled(s);
    const diluted = rsuDiluted(s, snapshot);
    const uncertified = Math.max(0, diluted - (outstanding - settled));
    quantity = el('div', {},
      el('div', {}, shares(diluted)),
      settled > 0 ? el('div.small.muted', {},
        `已结算 ${shares(settled)} 份${uncertified > 0 ? `（${shares(uncertified)} 份未补发凭证）` : ''}`) : null);
    terms = [
      '无行权价',
      hasLiquidityCondition(s) ? '流动性触发条件' : null,
      planNote(s),
    ].filter(Boolean).join(' · ');
    const rs = rsuStatus(s, today);
    const vestedHere = Math.max(0, diluted - unvestedQuantity(s, today, snapshot));
    status = el('div', {},
      diluted > 0
        ? vestingMeter(vestedHere, diluted, cls?.name || null)
        : outstanding > 0 ? null : el('span.small.muted', {}, '无有效余额'),
      rs !== 'active' ? el('div.small.muted', {}, rsuStatusLabel(s, today)) : null,
      hasLiquidityCondition(s)
        ? el('div.small.muted', {}, '发生流动性事件时结算')
        : null);
  } else if (s.kind === 'warrant') {
    const exercised = warrantExercised(s, snapshot);
    const spent = s.quantity - (s.cancelled || 0) - exercised <= 0;
    quantity = shares(warrantRemaining(s, snapshot, today));
    terms = s.strike > 0 ? `行权价 ${sharePrice(s.strike)}` : '-';
    const movements = [exercised > 0 ? `已行权 ${shares(exercised)}` : null,
      s.cancelled > 0 ? `已注销 ${shares(s.cancelled)}` : null].filter(Boolean).join(' · ');
    status = el('div', {},
      el('div.small.muted', {}, cls?.name || '-'),
      movements ? el('div.small.muted', {}, movements) : null,
      spent ? null : expiryNote(s.expires, today));
  } else {
    quantity = moneyWhole(convertibleValue(s, today));
    const parts = [];
    if (s.valuationCap > 0) {
      parts.push(`${moneyWhole(s.valuationCap)} ${s.kind === 'safe' ? `${s.safeType === 'post' ? '投后' : '投前'}` : ''}估值上限`);
    }
    if (s.discount > 0) parts.push(`${s.discount}% 折扣`);
    if (s.kind === 'note' && s.interestRate > 0) parts.push(`${s.interestRate}% 年利率`);
    terms = parts.join(' · ') || '-';
    const guaranteed = postMoneyOwnership(s);
    status = isConverted(s)
      ? el('span.small.muted', {}, `${dateLong(s.convertedAt)} 已转股`)
      : el('div', {},
        el('div.small.muted', {}, '待下轮融资转股'),
        guaranteed !== null ? el('div.small', {}, `投后占比 ${pct(guaranteed)}`) : null,
        isMatured(s)
          ? el('div.small.muted', {}, `已到期结清（${dateLong(s.maturedAt)}）`)
          : expiryNote(s.maturityDate, today, { verb: '到期日', past: '已到期' }));
  }

  return el('tr', {},
    el('td', {}, el('div', {},
      el('div', { style: { fontWeight: '570' } }, s.label),
      el('span.kind-pill', {}, KIND_LABEL[s.kind]),
      s.attachments?.length ? el('span.small.muted', {
        style: { display: 'inline-flex', alignItems: 'center', gap: '2px', marginLeft: '6px', verticalAlign: 'middle' },
        title: `${s.attachments.length} 个附件`,
      },
        el('span', { html: icon('paperclip', 12, 2), style: { display: 'inline-flex' } }),
        String(s.attachments.length),
        el('span.visually-hidden', {}, ' 个附件')) : null)),
    el('td', { style: { whiteSpace: 'nowrap' } }, dateLong(s.date || s.grantDate)),
    el('td.num', {}, quantity),
    el('td.num', {}, terms),
    el('td', {}, status),
    el('td.no-print', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
      s.kind === 'option' ? el('button.icon-btn', {
        html: icon('more', 16, 2), 'aria-label': `${s.label} 生命周期操作`,
        title: '行权或注销',
        'aria-haspopup': 'dialog',
        onclick: () => openGrantActions(store.security(s.id)),
      }) : null,
      s.kind === 'warrant' ? el('button.icon-btn', {
        html: icon('more', 16, 2), 'aria-label': `${s.label} 生命周期操作`,
        title: '行权或注销认股权证', 'aria-haspopup': 'dialog',
        onclick: () => openWarrantActions(store.security(s.id)),
      }) : null,
      s.kind === 'rsu' ? el('button.icon-btn', {
        html: icon('more', 16, 2), 'aria-label': `${s.label} 生命周期操作`,
        title: '结算或注销',
        'aria-haspopup': 'dialog',
        onclick: () => openRsuActions(store.security(s.id)),
      }) : null,
      el('button.icon-btn', {
        html: icon('pencil', 16, 2), 'aria-label': `编辑 ${s.label}`,
        onclick: () => openSecurityForm({ existing: store.security(s.id) }),
      })));
}

function activityCard(holder) {
  const needles = [holder.name, ...(holder.formerNames || [])].map((n) => n.toLowerCase());
  const others = store.stakeholders.filter((h) => h.id !== holder.id).map((h) => h.name.toLowerCase());
  const mentions = (text) => {
    const t = text.toLowerCase();
    for (const needle of needles) {
      const longer = others.filter((name) => name.length > needle.length && name.includes(needle));
      const covered = [];
      for (const name of longer) {
        for (let i = t.indexOf(name); i !== -1; i = t.indexOf(name, i + 1)) {
          covered.push([i, i + name.length]);
        }
      }
      for (let i = t.indexOf(needle); i !== -1; i = t.indexOf(needle, i + 1)) {
        if (!covered.some(([a, b]) => i >= a && i + needle.length <= b)) return true;
      }
    }
    return false;
  };
  const entries = store.activity.filter((a) => mentions(a.text)).slice(0, 10);
  if (!entries.length) return null;
  return el('div.card', {},
    el('h2.card-title', { style: { marginBottom: '6px' } }, '关联动态'),
    el('div.activity-list', {}, entries.map((a) => el('div.activity-item', {},
      el('span.activity-ic', { html: icon(a.icon || 'activity', 15, 1.9) }),
      el('span.grow', {}, a.text),
      el('span.activity-time', {}, timeAgo(a.at))))));
}

function csvRow(s, today, snapshot) {
  const cls = store.shareClass(s.classId)?.name || '';
  if (s.kind === 'shares') {
    const st = status83b(s, today);
    const bought = repurchaseTerms(s);
    const status = isClosed(s)
      ? `已${s.closedReason === 'repurchase' ? '回购' : '转让'} ${s.closedAt}`
        + (bought ? ` · ${bought.quantity} 股，对价 ${bought.consideration.toFixed(2)}` : '')
      : !st ? '已签发'
        : st.state === 'filed' ? `已签发 · 83(b) 已申报 ${st.date}`
          : st.state === 'open' ? `已签发 · 83(b) 截止 ${st.deadline}`
            : '已签发 · 83(b) 未申报';
    return [s.label, '股份', cls, s.date || '', s.quantity,
      s.pricePerShare == null ? '' : decimalValue(s.pricePerShare), hasVesting(s) ? vestedQuantity(s, today) : s.quantity, status];
  }
  if (s.kind === 'option') {
    const diluted = grantDiluted(s, snapshot);
    return [s.label, isISO(s) ? '期权（ISO）' : '期权（NSO）', '期权授予',
      s.grantDate || s.date || '', diluted,
      s.strike ? decimalValue(s.strike) : '', Math.max(0, diluted - unvestedQuantity(s, today, snapshot)), grantStatusLabel(s, today)];
  }
  if (s.kind === 'rsu') {
    const diluted = rsuDiluted(s, snapshot);
    return [s.label, 'RSU', cls, s.grantDate || s.date || '', diluted,
      '', Math.max(0, diluted - unvestedQuantity(s, today, snapshot)),
      [rsuStatusLabel(s, today),
        hasLiquidityCondition(s) ? '流动性触发条件' : null].filter(Boolean).join(' · ')];
  }
  if (s.kind === 'warrant') {
    const exercised = warrantExercised(s, snapshot);
    const spent = s.quantity - (s.cancelled || 0) - exercised <= 0;
    const state = spent
      ? (exercised > 0 && !(s.cancelled > 0) ? '已全部行权' : !exercised && s.cancelled > 0 ? '已注销' : '无有效余额')
      : s.expires ? `${s.expires < today ? '已到期' : '到期日'} ${s.expires}` : '有效';
    return [s.label, '认股权证', cls, s.date || '', warrantRemaining(s, snapshot, today), s.strike ? decimalValue(s.strike) : '', '', state];
  }
  const convertibleStatus = isConverted(s) ? `已转股 ${s.convertedAt}`
    : isMatured(s) ? `已到期结清 ${s.maturedAt}`
      : s.maturityDate && s.maturityDate < today ? `已到期 ${s.maturityDate}`
        : '存续';
  return [s.label, s.kind === 'safe' ? 'SAFE' : '可转债', '', s.date || '',
    convertibleValue(s, today).toFixed(2), s.valuationCap || '', '', convertibleStatus];
}
