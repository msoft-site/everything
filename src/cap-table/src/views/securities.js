import { openWarrantActions } from '../ui/warrantactions.js';
import { financingTermsRows } from '../lib/financing.js';
import { toCSV, downloadFile } from '../lib/util.js';
import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { viewHead, holderCell, emptyState, expiryNote, grantWindowNote, vestingMeter, segmented } from '../ui/bits.js';
import { confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { openSecurityForm } from '../ui/securityform.js';
import {
  openGrantActions, grantStatusLabel, openRsuActions, rsuStatusLabel,
} from '../ui/grantactions.js';
import { openTransferForm } from '../ui/transfer.js';
import { attachmentChoiceDialog } from '../ui/attachments.js';
import { store, successorsStand, retiredLegStands, isRefusal } from '../lib/store.js';
import {
  warrantRemaining, warrantExercised, convertibleValue, postMoneyOwnership, hasVesting, vestedQuantity,
  grantOutstanding, grantVested, grantExercised, grantStatus, isConverted,
  isISO, isoGrantOverYears, isoOverLimitYears, ISO_ANNUAL_LIMIT, status83b, isClosed,
  cancellationHistory, repurchaseTerms,
  rsuOutstanding, rsuVested, rsuSettled, rsuStatus, hasLiquidityCondition, isMatured,
  isAntiDilutionShares, plansOf, awardPlanId,
} from '../lib/captable.js';
import { shares, sharesLabel, pct, sharePrice, money, moneyWhole, moneyUSD, dateLong } from '../lib/format.js';
import { todayISO } from '../lib/util.js';

const FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'shares', label: '股份' },
  { value: 'option', label: '期权' },
  { value: 'rsu', label: 'RSU' },
  { value: 'warrant', label: '认股权证' },
  { value: 'convertible', label: 'SAFE 与可转债' },
];

const KIND_LABEL = {
  shares: '股份', option: '期权', rsu: 'RSU', warrant: '认股权证', safe: 'SAFE', note: '可转债',
};

/* The day nothing was left: an award forfeited in stages - a departure, then
   the expiration of what stayed exercisable - was cancelled on the last of
   those days, not the first, which is where its vesting stopped. */
const fullyCancelledOn = (award) => cancellationHistory(award).at(-1)?.date || '';
/* "Cancels Nov 1, 2026" while the day is still ahead: the cap table and the
   holder statement count the units until then, and "Cancelled" beside them
   read as a contradiction. The departure note keeps the same tense. */
const cancelledNote = (award, today) => {
  const on = fullyCancelledOn(award);
  return `${on > today ? '将于' : '已于'} ${dateLong(on)} ${on > today ? '作废' : '作废'}`;
};

/* The exercise certificates an award or warrant has that are dated after
   today: their shares, and the first of their days. The register nets them
   now and says so in the future tense, as the cap table counts the rights
   until that day. */
/* Indexed once per render: asked per row, every option and warrant row
   rescanned the whole register, a twentieth of a second at two thousand
   grants. An RSU's settlement certificates are read the same way. */
let aheadIndex = new Map();
function indexAhead(today) {
  const map = new Map();
  for (const c of store.securities) {
    if (c.kind !== 'shares' || c.fromTransferId || !(c.date > today)) continue;
    const id = c.fromWarrantId || c.fromRsuId || c.fromOptionId;
    if (!id) continue;
    const hit = map.get(id) || { quantity: 0, date: '' };
    hit.quantity += Math.max(0, Math.round(Number(c.quantity) || 0));
    if (!hit.date || c.date < hit.date) hit.date = c.date;
    map.set(id, hit);
  }
  return map;
}
function exercisedAhead(source) {
  return aheadIndex.get(source.id) || { quantity: 0, date: '' };
}

/* Module-level so the choice survives store-driven re-renders. */
let filter = 'all';
/* But not a change of dataset: a kind picked in one company arrived pressed
   in the next - "Options" over a company holding one certificate read
   "Nothing matches this filter" over an empty table. The cap table's as-of
   date resets the same way. */
let filterEpoch = null;

export function securitiesView() {
  if (filterEpoch !== store.dataEpoch) {
    filterEpoch = store.dataEpoch;
    filter = 'all';
  }
  const listWrap = el('div');
  /* The filter rebuilds the list under a control that keeps focus, so a
     screen reader heard the press and nothing of what it did - the same
     silence the search dialog's result count fills. Set on a filter change
     only: the page's own arrival is announced by its heading. */
  const status = el('div.visually-hidden', { role: 'status', 'aria-live': 'polite' });
  let shown = 0;

  function matches(s) {
    if (filter === 'all') return true;
    if (filter === 'convertible') return s.kind === 'safe' || s.kind === 'note';
    return s.kind === filter;
  }

  /* The holder's ISO years over the limit, worked out once per holder per
     render: it scans every grant of the holder, and asked once per grant it
     made the list quadratic in a holder's ISOs - a tenth of a second on top
     of every render at two thousand grants. */
  let isoOverByHolder = new Map();
  function render() {
    const db = store.db;
    isoOverByHolder = new Map();
    listWrap.replaceChildren();
    const items = db.securities.filter(matches)
      .sort((a, b) => (b.date || b.grantDate || '').localeCompare(a.date || a.grantDate || '') || b.createdAt - a.createdAt);
    shown = items.length;

    if (!items.length) {
      listWrap.append(el('div.card', {}, emptyState({
        icon: 'file-text',
        title: db.securities.length ? '无符合筛选条件的证券' : '暂无证券记录',
        text: db.securities.length
          ? '尝试切换其他筛选条件，或签发新的证券。'
          : '股份凭证、期权授予、RSU 奖励、SAFE 和可转债均会汇总于此。',
        cta: '签发证券',
        onCta: () => openSecurityForm(),
      })));
      return;
    }

    const today = todayISO();
    aheadIndex = indexAhead(today);
    const table = el('table.data', { style: { minWidth: '820px' } },
      el('caption.visually-hidden', {}, '证券明细'),
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col' }, '证券'),
        el('th.col-holder', { scope: 'col' }, '股东'),
        el('th', { scope: 'col' }, '日期'),
        el('th.num', { scope: 'col' }, '数量 / 余额'),
        el('th.num', { scope: 'col' }, '价格 / 条款'),
        el('th', { scope: 'col' }, '归属'),
        el('th.no-print', { scope: 'col' }, el('span.visually-hidden', {}, '操作'))
      )),
      el('tbody', {}, items.map((s) => securityRow(s, today)))
    );
    listWrap.append(el('div.table-wrap', { tabindex: 0, role: 'region', 'aria-label': '证券明细表' }, table));
  }

  function securityRow(s, today) {
    const holder = store.stakeholder(s.stakeholderId);
    const kindLabel = KIND_LABEL[s.kind];
    /* Forfeitures already made, and ones dated ahead: the register applies
       a cancellation dated ahead live, by design, and the words keep its
       tense - "cancelled as of Jan 15" beside a cap table that counts the
       options until then, the way the exercise lines read a certificate
       dated ahead. */
    const cancelledLines = () => {
      const history = cancellationHistory(s);
      const past = history.filter((c) => !(c.date > today)).reduce((a, c) => a + c.quantity, 0);
      const later = history.filter((c) => c.date > today);
      const ahead = later.reduce((a, c) => a + c.quantity, 0);
      return [
        past > 0 ? el('div.small.muted', {}, `已作废 ${shares(past)} 股`) : null,
        ahead > 0 ? el('div.small.muted', {}, `将于 ${dateLong(later.map((c) => c.date).sort()[0])} 起作废 ${shares(ahead)} 股`) : null,
      ];
    };

    let qtyCell, priceCell, vestCell, note = null, taxNote = null;
    if (s.kind === 'shares') {
      const cls = store.shareClass(s.classId);
      qtyCell = shares(s.quantity);
      priceCell = s.pricePerShare > 0 ? sharePrice(s.pricePerShare) : '-';
      vestCell = isClosed(s)
        ? el('span.small.muted', {}, cls?.name || '-')
        : hasVesting(s)
          ? vestingMeter(vestedQuantity(s, today), s.quantity, cls?.name || null)
          : el('span.small.muted', {}, cls?.name || '-');
      // Where these shares came from, when they came from an exercise or a
      // transfer - and where they went, once a transfer closed them.
      const exercised = (s.fromOptionId || s.fromWarrantId) && store.security(s.fromOptionId || s.fromWarrantId);
      const settledFrom = s.fromRsuId && store.security(s.fromRsuId);
      const converted = s.fromConvertibleId && store.security(s.fromConvertibleId);
      const transferred = s.fromTransferId && store.security(s.fromTransferId);
      if (transferred) {
        /* Which leg this is. A transfer issues two: the buyer's, and the one
           the seller keeps. Both read "Transferred from", so the shares that
           stayed put - and every share a repurchase left with its holder -
           were described as having moved, which is exactly what did not
           happen to them. The remainder is the holder's own certificate
           continuing on a new label. */
        const remainder = s.stakeholderId === transferred.stakeholderId;
        const event = transferred.closedReason === 'repurchase' ? '回购' : '转让';
        // The consideration the transfer form records on the buyer's leg. The
        // price column above carries the inherited issue price - what the
        // preference returns - so what the buyer actually paid reads here.
        const paid = s.transferPricePerShare > 0
          ? ` · 受让价 ${sharePrice(s.transferPricePerShare)}/股`
          : '';
        note = el('div.small.muted', {}, remainder
          ? `${transferred.label} ${event}后的剩余股份`
          : `受让自 ${transferred.label}${paid}`);
      }
      else if (isAntiDilutionShares(s)) {
        note = el('div.small.muted', {}, `反稀释调整 · ${cls?.name || '优先股'}`);
      }
      else if (exercised) note = el('div.small.muted', {}, `行权自 ${exercised.label}`);
      else if (settledFrom) note = el('div.small.muted', {}, `交割自 ${settledFrom.label}`);
      else if (converted) note = el('div.small.muted', {}, `转股自 ${converted.label}`);
      if (isClosed(s)) {
        // A repurchase has no buyer certificate to read its terms off, so
        // what the company took back and paid is said here.
        const bought = repurchaseTerms(s);
        taxNote = el('div.small.neg', {},
          `${dateLong(s.closedAt)} ${s.closedReason === 'repurchase' ? '已回购' : '已转让'}`
          + (bought ? ` · ${shares(bought.quantity)} 股，对价 ${money(bought.consideration)}` : ''));
      } else {
        // The 83(b) clock on restricted stock: loud while the window is open,
        // quiet once it has lapsed unfiled. A closed certificate stops
        // reporting it - the shares are off the books, and its successors
        // carry whatever schedule (and election) survived.
        const st = status83b(s, today);
        if (st?.state === 'open') {
          /* The last day of the window reads "today", not "in 0 days" - the
             same vocabulary expiryNote and the dashboard's countdown use. A
             30-day statutory deadline that cannot be extended is the last
             place to say "0 days left", which reads as gone rather than as
             the one day still left to file. */
          taxNote = el('div.small.warn', {}, st.daysLeft === 0
            ? '83(b) 申报今日截止'
            : `距离 83(b) 申报截止还有 ${st.daysLeft} 天`);
        } else if (st?.state === 'missed') {
          // An acknowledged miss is the same fact, minus the nagging.
          taxNote = el('div.small.muted', {},
            st.acknowledged ? '未提交 83(b) 申报' : '83(b) 申报已逾期未提交');
        }
      }
    } else if (s.kind === 'rsu') {
      const cls = store.shareClass(s.classId);
      const outstanding = rsuOutstanding(s);
      const settled = rsuSettled(s);
      const status = rsuStatus(s, today);
      // The counter is dateless; a settlement certificate dated ahead says which part of it is not yet today's, as the option row reads its exercises.
      const ahead = exercisedAhead(s, today);
      const byToday = Math.max(0, settled - ahead.quantity);
      qtyCell = el('div', {},
        el('div', {}, shares(outstanding)),
        cancelledLines(),
        byToday > 0 ? el('div.small.muted', {}, `已交割 ${shares(byToday)} 股`) : null,
        ahead.quantity > 0 ? el('div.small.muted', {}, `将于 ${dateLong(ahead.date)} 起交割 ${shares(Math.min(settled, ahead.quantity))} 股`) : null);
      // An RSU has no strike; what its terms say is where the units land.
      priceCell = el('div.small.muted', {}, '无行权价');
      vestCell = el('div', {},
        outstanding > 0
          ? vestingMeter(rsuVested(s, today), outstanding, cls?.name || null)
          : el('span.small.muted', {}, '无未交割余额'),
        hasLiquidityCondition(s)
          ? el('div.small.muted', {}, '流动性事件触发交割')
          : null);
      if (status !== 'active') {
        note = el(`div.small.${status === 'cancelled' ? 'neg' : 'muted'}`, {},
          status === 'cancelled' && fullyCancelledOn(s)
            ? cancelledNote(s, today)
            : (status === 'settled' || status === 'partially-settled') && byToday === 0 && ahead.quantity > 0
              ? `${dateLong(ahead.date)} 起${rsuStatusLabel(s, today)}`
              : rsuStatusLabel(s, today));
      }
    } else if (s.kind === 'warrant') {
      const cls = store.shareClass(s.classId);
      const exercised = warrantExercised(s, store.securities);
      /* The register nets an exercise dated ahead today, by design; the words
         keep its tense. "25,000 exercised" beside a certificate dated next
         month contradicted the cap table, which counts the rights until then. */
      const byToday = warrantExercised(s, store.securities, today);
      const ahead = exercisedAhead(s, today);
      const spent = s.quantity - (s.cancelled || 0) - exercised <= 0;
      /* What left the rights, the way an option row says it: the balance
         read "60,000 / 120,000 originally issued · 40,000 exercised" with the
         20,000 cancelled that reconcile it unsaid. */
      qtyCell = el('div', {},
        el('div', {}, shares(warrantRemaining(s, store.securities, today))),
        cancelledLines(),
        byToday > 0 ? el('div.small.muted', {}, `已行权 ${shares(byToday)} 股`) : null,
        ahead.quantity > 0 ? el('div.small.muted', {}, `将于 ${dateLong(ahead.date)} 起行权 ${shares(ahead.quantity)} 股`) : null);
      priceCell = s.strike > 0 ? sharePrice(s.strike) : '-';
      vestCell = el('div', {},
        el('div.small.muted', {}, cls?.name || '-'),
        // No expiry line on rights that no longer exist.
        spent ? null : expiryNote(s.expires, today));
      if (spent) {
        note = exercised > 0 && !(s.cancelled > 0)
          ? el('div.small.muted', {}, byToday > 0 ? '已全部行权' : `将于 ${dateLong(ahead.date)} 全部行权`)
          : !exercised && s.cancelled > 0 ? el('div.small.neg', {}, cancelledNote(s, today))
            : el('div.small.muted', {}, '无剩余权利');
      }
    } else if (s.kind === 'option') {
      const outstanding = grantOutstanding(s);
      const exercised = grantExercised(s);
      const status = grantStatus(s, today);
      // The counter is dateless; the certificates dated ahead say which part of it is not yet today's.
      const ahead = exercisedAhead(s, today);
      const byToday = Math.max(0, exercised - ahead.quantity);
      qtyCell = el('div', {},
        el('div', {}, shares(outstanding)),
        cancelledLines(),
        byToday > 0 ? el('div.small.muted', {}, `已行权 ${shares(byToday)} 股`) : null,
        ahead.quantity > 0 ? el('div.small.muted', {}, `将于 ${dateLong(ahead.date)} 起行权 ${shares(Math.min(exercised, ahead.quantity))} 股`) : null);
      priceCell = s.strike > 0 ? sharePrice(s.strike) : '-';
      vestCell = el('div', {},
        outstanding > 0
          ? vestingMeter(grantVested(s, today), outstanding)
          : el('span.small.muted', {}, '无剩余期权'),
        // An expiry only matters while there is still something to exercise;
        // the cutoff is the term or a post-termination window, whichever
        // closes first.
        status === 'active' || status === 'partially-exercised' || status === 'expired'
          ? grantWindowNote(s, today) : null);
      if (status !== 'active') {
        note = el(`div.small.${status === 'cancelled' || status === 'expired' ? 'neg' : 'muted'}`, {},
          status === 'cancelled' && fullyCancelledOn(s)
            ? cancelledNote(s, today)
            : (status === 'exercised' || status === 'partially-exercised') && byToday === 0 && ahead.quantity > 0
              ? `${dateLong(ahead.date)} 起${grantStatusLabel(s, today)}`
              : grantStatusLabel(s, today));
      }
      if (isISO(s) && !isoOverByHolder.has(s.stakeholderId)) {
        isoOverByHolder.set(s.stakeholderId, isoOverLimitYears(store.db, s.stakeholderId));
      }
      const overYears = isoGrantOverYears(store.db, s, isoOverByHolder.get(s.stakeholderId) || []);
      if (overYears.length) {
        taxNote = el('div.small.warn', {},
          `${overYears.map((o) => o.year).join('、')} 年超出 ${moneyUSD(ISO_ANNUAL_LIMIT)} ISO 年度限额`
          + (overYears.some((o) => o.estimated) ? '（按行权价估算）' : ''));
      }
    } else {
      qtyCell = moneyWhole(convertibleValue(s, today));
      const terms = [];
      if (s.valuationCap > 0) {
        terms.push(`${moneyWhole(s.valuationCap)} ${s.kind === 'safe' ? `${s.safeType === 'post' ? '投后' : '投前'}` : ''}估值上限`);
      }
      if (s.discount > 0) terms.push(`${s.discount}% 折扣`);
      if (s.kind === 'note' && s.interestRate > 0) terms.push(`${s.interestRate}% 年利率`);
      priceCell = terms.join(' · ') || '-';
      // A post-money cap fixes the holder's percentage the day it's signed,
      // so it's reportable long before any round prices.
      const guaranteed = postMoneyOwnership(s);
      const cert = isConverted(s) && store.security(s.convertedToId);
      vestCell = isConverted(s)
        ? el('div', {},
          el('div.small.muted', {}, cert ? `已转为 ${cert.label}` : '已转股'),
          el('div.small.muted', {}, dateLong(s.convertedAt)))
        : el('div', {},
          el('div.small.muted', {}, '于下一轮融资时转股'),
          guaranteed !== null
            ? el('div.small', { style: { marginTop: '2px' } }, `投后占比 ${pct(guaranteed)}`)
            : null,
          // A maturity that was dealt with says so, instead of warning forever.
          isMatured(s)
            ? el('div.small.muted', {}, `已到期，结清于 ${dateLong(s.maturedAt)}`)
            : expiryNote(s.maturityDate, today, { verb: '到期日', past: '已到期' }));
      if (isConverted(s)) note = el('div.small.muted', {}, '已转股');
    }

    /* Which plan an award draws from, said once the answer is not the only
       one there is: with several plans the label alone leaves the reader
       guessing which reserve a grant came out of, and an award outside every
       plan is the odd one worth marking. */
    const plans = plansOf(store.company);
    const planNote = (s.kind === 'option' || s.kind === 'rsu') && (plans.length > 1 || s.outsidePlan)
      ? el('div.small.muted', {}, plans.find((p) => p.id === awardPlanId(s, plans))?.name || '计划外授予')
      : null;
    return el('tr', {},
      el('td', {}, el('div', {},
        el('div', { style: { fontWeight: '570' } }, s.label),
        el('span.kind-pill', {}, kindLabel),
        s.kind === 'option'
          ? el('span.kind-pill', { style: { marginLeft: '4px' } }, isISO(s) ? 'ISO' : 'NSO')
          : null,
        planNote,
        // The paperclip makes documentation gaps visible at a glance.
        s.attachments?.length ? el('span.small.muted', {
          style: { display: 'inline-flex', alignItems: 'center', gap: '2px', marginLeft: '6px', verticalAlign: 'middle' },
          title: `${s.attachments.length} 个附件`,
        },
          el('span', { html: icon('paperclip', 12, 2), style: { display: 'inline-flex' } }),
          String(s.attachments.length),
          // The paperclip is decorative, so the count says what it counts.
          el('span.visually-hidden', {}, ' 个附件')) : null,
        note,
        taxNote)),
      el('td.col-holder', {}, holderCell(holder)),
      el('td', { style: { whiteSpace: 'nowrap' } }, dateLong(s.date || s.grantDate)),
      el('td.num', {}, qtyCell),
      el('td.num', {}, priceCell),
      el('td', {}, vestCell),
      el('td.no-print', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
        s.kind === 'option' ? el('button.icon-btn', {
          html: icon('more', 16, 2), 'aria-label': `操作 ${s.label}`,
          title: '行权或作废',
          'aria-haspopup': 'dialog',
          onclick: () => openGrantActions(s),
        }) : null,
        s.kind === 'warrant' ? el('button.icon-btn', {
          html: icon('more', 16, 2), 'aria-label': `操作 ${s.label}`,
          title: '行权或作废认股权证', 'aria-haspopup': 'dialog',
          onclick: () => openWarrantActions(store.security(s.id)),
        }) : null,
        s.kind === 'rsu' ? el('button.icon-btn', {
          html: icon('more', 16, 2), 'aria-label': `操作 ${s.label}`,
          title: '交割或作废',
          'aria-haspopup': 'dialog',
          onclick: () => openRsuActions(s),
        }) : null,
        s.kind === 'shares' && !isClosed(s) ? el('button.icon-btn', {
          html: icon('refresh', 16, 2), 'aria-label': `转让或回购 ${s.label}`,
          title: '转让或回购',
          'aria-haspopup': 'dialog',
          onclick: () => openTransferForm(s),
        }) : null,
        el('button.icon-btn', {
          html: icon('pencil', 16, 2), 'aria-label': `编辑 ${s.label}`,
          onclick: () => openSecurityForm({ existing: s }),
        }),
        el('button.icon-btn', {
          html: icon('trash', 16, 2), 'aria-label': `删除 ${s.label}`,
          onclick: () => removeSecurity(s),
        }))
    );
  }

  async function removeSecurity(s) {
    /* An award that has been exercised or settled is the pool's record of
       where those shares came from; the store refuses to delete it while the
       certificates stand, and the reason is better read here than as a
       failed write. */
    const issued = store.certificatesFrom(s.id);
    if (issued.length) {
      toast(`${s.label} 已${s.kind === 'rsu' ? '交割' : '行权'}并生成 ${issued.map((c) => c.label).join('、')}。`
        + '请先删除这些股份凭证，或改为作废该授予的剩余部分', { icon: 'alert' });
      return;
    }
    /* Likewise a certificate a transfer drew successors off: they were sized
       and dated against it, and the exercise behind it nets against it. */
    const successors = store.successorsOf(s.id);
    if (successors.length) {
      toast(successorsStand(s, successors), { icon: 'alert' });
      return;
    }
    /* A leg since repurchased in full, while the certificate it came off
       still stands closed against it: the store refuses it too, for the
       reason retiredLegStands gives. */
    if (s.kind === 'shares' && s.fromTransferId && isClosed(s)) {
      const source = store.security(s.fromTransferId);
      if (source && isClosed(source)) {
        toast(retiredLegStands(s, source), { icon: 'alert' });
        return;
      }
    }
    /* And a converted SAFE or note while the shares it became stand: the
       store refuses it too, and deleting the certificate is the way to undo
       a conversion - it puts the instrument back among the convertibles. */
    const became = store.convertedInto(s);
    if (became) {
      toast(`${s.label} 已转股为 ${became.label}。请先删除该股份凭证，即可使该 ${s.kind === 'safe' ? 'SAFE' : '可转债'} 恢复为未转股状态`, { icon: 'alert' });
      return;
    }
    /* A conversion certificate is the shares a SAFE or note became. Deleting
       it puts the instrument back among the outstanding convertibles, which
       is a consequence worth reading before the press rather than after. */
    const source = s.kind === 'shares' && s.fromConvertibleId
      ? store.security(s.fromConvertibleId) : null;
    const reopens = source && source.convertedToId === s.id
      ? ` ${source.label} 将恢复为未转股的 ${source.kind === 'safe' ? 'SAFE' : '可转债'}，并在下一轮融资时参与转股。`
      : '';
    /* A settlement certificate is the units arriving as shares. Deleting it
       hands the units back to the award - the store's rule - which is worth
       saying, since they reappear as vested and unsettled the moment it goes. */
    const award = s.kind === 'shares' && s.fromRsuId && !s.fromTransferId
      ? store.security(s.fromRsuId) : null;
    const unsettles = award?.kind === 'rsu'
      ? ` 其交割的 ${shares(s.quantity)} 股将退回 ${award.label} 变为未交割状态。`
      : '';
    /* An exercise certificate works the other way round - the store's rule,
       said before the press as the RSU one is: the exercise stays on the
       grant, and the certificate can be issued for it again. Deleting one
       left the diluted count unchanged and the grant offering to certify the
       same exercise, with nothing here to say that would happen. */
    const grant = s.kind === 'shares' && s.fromOptionId && !s.fromTransferId
      ? store.security(s.fromOptionId) : null;
    const uncertifies = grant?.kind === 'option'
      ? ` ${shares(s.quantity)} 股的行权记录仍保留在 ${grant.label} 上；您可在该期权的操作菜单中重新签发凭证。`
      : '';
    /* A warrant's exercise is its certificate - there is no counter on the
       warrant - so deleting the certificate undoes the exercise: the rights
       come back outstanding, and an expired warrant lapses unexercised again. */
    const warrant = s.kind === 'shares' && s.fromWarrantId && !s.fromTransferId
      ? store.security(s.fromWarrantId) : null;
    const unexercises = warrant?.kind === 'warrant'
      ? ` 这是 ${warrant.label} 的行权记录：${shares(s.quantity)} 股认股权将退回原认股权证，`
        + `${warrant.expires && warrant.expires < todayISO() ? '并恢复为已过期未行权状态' : '并恢复为未行权状态'}。`
      : '';
    /* A transfer leg is one half of an event: deleting it undoes the transfer,
       so the other leg goes with it and the certificate they came off reopens
       - the store's rule, said before the press. The same two things stand in
       the way here as there: a leg transferred on, and a leg since bought
       back. */
    const transfer = store.transferOf(s);
    const siblings = transfer ? transfer.legs.filter((c) => c.id !== s.id) : [];
    for (const leg of siblings) {
      const onward = store.successorsOf(leg.id);
      if (onward.length) {
        toast(successorsStand(leg, onward, { subject: `同一笔转让签发的 ${leg.label}` }), { icon: 'alert' });
        return;
      }
      if (isClosed(leg)) {
        toast(`同一笔转让签发的 ${leg.label} 后续已被回购，无法在此撤销该笔转让。请改为从设置中恢复此前创建的恢复点`, { icon: 'alert' });
        return;
      }
    }
    const event = transfer?.source.closedReason === 'repurchase' ? '回购' : '转让';
    const undoes = transfer
      ? ` ${s.label} 源自 ${dateLong(transfer.source.closedAt)} 对 ${transfer.source.label} 的${event}。`
        + `删除它将撤销该次${event}：`
        + (siblings.length
          ? `${siblings.map((c) => c.label).join(' 与 ')} 将一并删除，且 `
          : '')
        + `${transfer.source.label} 将以原有 ${sharesLabel(transfer.source.quantity)} 重新生效。`
      : '';
    // Every record about to go, and the paper behind each of them.
    const going = transfer ? transfer.legs : [s];
    const attachments = going.flatMap((c) => c.attachments || []);
    // A record with paper behind it never deletes silently: the user picks
    // what happens to the files.
    let deleteFiles = false;
    if (attachments.length) {
      const choice = await attachmentChoiceDialog({
        title: `删除 ${s.label}？`,
        count: attachments.length,
        message: reopens || unsettles || uncertifies || unexercises || undoes
          ? `${going.length > 1 ? '这些记录' : '该记录'}在本地存储中关联了 ${attachments.length} 个附件。${reopens}${unsettles}${uncertifies}${unexercises}${undoes} `
            + '撤销操作可恢复记录本身，但无法恢复已删除的文件。'
          : null,
      });
      if (!choice) return;
      deleteFiles = choice === 'delete';
    } else {
      const ok = await confirmDialog({
        title: `删除 ${s.label}？`,
        message: `此操作将移除该证券并改变您的股权架构表。${reopens}${unsettles}${uncertifies}${unexercises}${undoes}`,
        confirmLabel: '删除',
      });
      if (!ok) return;
    }
    try {
      const { undo, removed, reopened } = await store.deleteSecurity(s.id);
      if (deleteFiles) await store.deleteAttachmentFiles(attachments);
      store.logActivity(reopened
        ? `已删除 ${removed.map((c) => c.label).join('、')}；已撤销 ${reopened.label} 的${event}`
        : `已删除 ${s.label}`, 'trash');
      toast(reopened
        ? `已撤销${event} · ${reopened.label} 已恢复生效`
        : '已删除证券', {
        icon: 'trash',
        /* The store's own reason when it declined - the cap table moved on, the
           company changed - rather than a connection message for both. */
        action: {
          label: '撤销',
          // Logged, so the feed does not go on saying the record was deleted.
          onClick: () => undo()
            .then(() => store.logActivity(`已恢复 ${removed.map((c) => c.label).join('、')}`, 'refresh'))
            .catch((err) => toast(isRefusal(err) ? err.message : '无法撤销，请检查网络连接',
              { icon: isRefusal(err) ? 'alert' : 'wifiOff' })),
        },
      });
    } catch (err) {
      console.error(err);
      toast(isRefusal(err) ? err.message : '无法删除，请检查网络连接',
        { icon: isRefusal(err) ? 'alert' : 'wifiOff' });
    }
  }

  const seg = segmented(FILTERS, {
    label: '筛选证券', value: filter, extraClass: 'seg-scroll',
    onSelect: (value) => {
      filter = value;
      render();
      status.textContent = shown
        ? `已显示 ${shown} 项证券`
        // The card below says the same: on an empty company there is nothing to filter.
        : store.securities.length ? '无符合筛选条件的证券' : '暂无证券记录';
    },
  });

  const root = el('div', {},
    viewHead('证券管理', '股权架构表上的全部证券工具',
      el('div.row', { style: { flexWrap: 'wrap' } },
        seg,
        // Only where there is something to export: a table without negotiated terms has an empty report.
        financingTermsRows(store.db).length > 1
          ? el('button.btn.btn-ghost', {
            onclick: () => downloadFile(`financing-terms-${todayISO()}.csv`, toCSV(financingTermsRows(store.db)), 'text/csv'),
          }, '导出融资条款')
          : null,
        el('button.btn.btn-primary', {
          html: icon('plus', 15, 2.2),
          onclick: () => openSecurityForm(),
        }, ' 签发证券'))),
    listWrap,
    status
  );
  render();
  return root;
}
