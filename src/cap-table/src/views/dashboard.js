import { el } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { statTile, viewHead, segmented } from '../ui/bits.js';
import { openSecurityForm } from '../ui/securityform.js';
import { store } from '../lib/store.js';
import {
  fullyDiluted, sharesOutstanding, ownershipByClass, ownershipByStakeholder,
  poolRemaining, capitalRaised, impliedValuation, convertibles,
  unvestedTotal, fmvStatus, upcomingEvents, attentionItems, planBalances, plansOf, dbAsOf,
} from '../lib/captable.js';
import {
  sharesCompact, shares, moneyCompact, moneyWhole, sharePrice, pct, timeAgo, dateShort,
} from '../lib/format.js';
import { todayISO, daysBetween } from '../lib/util.js';
import { ownershipChart } from '../charts/ownership.js';
import { vestingForecastCard } from '../ui/vestingcard.js';
import { attentionCard } from '../ui/attention.js';

export function dashboardView({ navigate }) {
  const today = todayISO();
  const db = dbAsOf(store.db, today);
  const fd = fullyDiluted(db.securities, db.company);
  const outstanding = sharesOutstanding(db.securities);
  const pool = poolRemaining(db.company, db.securities);
  /* The plans whose unallocated shares the figure above holds: a retired
     plan's are not counted, so it is not one of the plans the shares sit
     across - the tile said "across 2 plans" over one plan's reserve. */
  const openPlans = planBalances(db).plans.filter((r) => r.eligible).length;
  const raised = capitalRaised(db.securities);
  const valuation = impliedValuation(db);
  const convs = convertibles(db.securities);
  const unvested = unvestedTotal(db.securities, today);
  const fmv = fmvStatus(db, today);

  const root = el('div', {},
    viewHead(
      db.company.name || '股权总览',
      db.company.name
        ? [db.company.entityType, db.company.jurisdiction].filter(Boolean).join(' · ')
          || '公司股权结构与核心指标一览'
        : '公司股权结构与核心指标一览',
      el('button.btn.btn-primary', {
        html: icon('plus', 15, 2.2),
        onclick: () => openSecurityForm(),
      }, ' 签发证券')
    ),

    el('div.stat-grid', {},
      statTile({
        label: '完全稀释总股本', icon: 'pie',
        value: sharesCompact(fd),
        sub: unvested > 0 ? `总计 ${shares(fd)} 股 · 未归属 ${shares(unvested)} 股` : `总计 ${shares(fd)} 股`,
      }),
      statTile({
        label: '已发行流通股', icon: 'table',
        value: sharesCompact(outstanding),
        sub: fd > 0 ? `占完全稀释股本 ${pct(outstanding / fd)}` : '尚未签发股份',
      }),
      statTile({
        label: '累计融资总额', icon: 'coins',
        value: moneyCompact(raised),
        sub: convs.length ? `含 ${convs.length} 份可转证券` : '含定价轮与可转证券',
      }),
      valuation
        ? statTile({
          label: '隐含估值', icon: 'trending-up',
          value: moneyCompact(valuation),
          sub: '最新每股价格 × 完全稀释总股本',
        })
        : statTile({
          label: plansOf(db.company).length > 1 ? '激励计划预留池' : '期权池余额', icon: 'wallet',
          value: sharesCompact(pool),
          sub: plansOf(db.company).length
            ? (openPlans > 1 ? `分布于 ${openPlans} 个有效计划` : '当前未分配')
            : '尚未设立激励计划',
        }),
      fmvTile(fmv)
    ),

    el('div.dash-grid', {},
      el('div', { style: { display: 'grid', gap: '16px' } },
        ownershipCard(navigate, db),
        unvested > 0 ? vestingForecastCard({ securities: db.securities }) : null,
        checklistCard(navigate)
      ),
      el('div', { style: { display: 'grid', gap: '16px' } },
        attentionItems(db, { asOf: today }).length
          ? attentionCard({ db, limit: 4, onMore: () => navigate('#/attention') })
          : null,
        valuation ? poolCard(db) : null,
        upcomingCard(today),
        activityCard()
      )
    )
  );
  return root;
}

function fmvTile({ current, months, stale, roundSince }) {
  if (!current) return null;
  const age = months <= 0 ? '本月更新'
    : `更新于 ${months} 个月前`;
  const reasons = [roundSince ? '估值后已完成新一轮融资' : null, stale ? age : null].filter(Boolean);
  return statTile({
    label: '每股公允价值（409A）', icon: 'scale',
    value: sharePrice(current.fmvPerShare),
    sub: reasons.length ? el('span.warn', {}, `建议重新评估 · ${reasons.join(' · ')}`) : `409A ${age}`,
  });
}

let ownershipMode = 'class';

function ownershipCard(navigate, db) {
  const chartWrap = el('div');

  const seg = segmented([
    { value: 'class', label: '按股份类别' },
    { value: 'holders', label: '按股东/持股人' },
  ], {
    label: '持股分布维度', value: ownershipMode,
    onSelect: (value) => { ownershipMode = value; renderChart(); },
  });

  function renderChart() {
    const data = ownershipMode === 'class'
      ? ownershipByClass(db, { base: 'diluted', includePool: true })
      : ownershipByStakeholder(db, { base: 'diluted', includePool: true });
    chartWrap.replaceChildren(ownershipChart(data.rows));
  }
  renderChart();

  return el('div.card', {},
    el('div.card-head', {},
      el('div', {},
        el('h2.card-title', {}, '持股分布'),
        el('p.card-sub', {}, '完全稀释口径（含未分配期权池）')
      ),
      seg
    ),
    chartWrap,
    el('div.row.row-end', { style: { marginTop: '12px' } },
      el('button.btn.btn-ghost', { onclick: () => navigate('#/cap-table') }, '查看股权架构表')
    )
  );
}

function poolCard(db) {
  const rows = planBalances(db).plans.filter((r) => r.authorized > 0);
  if (!rows.length) return null;
  const meter = (r) => {
    const usedPct = r.committed / r.authorized;
    return el('div', { style: { marginBottom: rows.length > 1 ? '12px' : '0' } },
      rows.length > 1 ? el('p.small', { style: { margin: '0 0 6px', fontWeight: '570' } },
        `${r.name}${r.eligible ? '' : '（已停用）'}`) : null,
      el('p.card-sub', { style: { marginBottom: '8px' } },
        `已占用 ${shares(r.committed)} 股 / 总授权 ${shares(r.authorized)} 股`),
      el('div.meter', { role: 'img', 'aria-label': `${r.name}：已占用 ${pct(usedPct)}` },
        el('div.meter-fill', { style: { width: `${Math.min(100, usedPct * 100)}%` } })),
      r.available < 0
        ? el('p.small.warn', { style: { marginTop: '8px' } },
          `已超出预留池 ${shares(-r.available)} 股`)
        : el('p.small.muted', { style: { marginTop: '8px' } },
          `剩余可用 ${shares(r.available)} 股${r.eligible ? '' : '（计划已停用，不计入稀释）'}`));
  };
  return el('div.card', {},
    el('h2.card-title', { style: { marginBottom: '10px' } }, rows.length > 1 ? '激励计划预留池' : rows[0].name),
    rows.map(meter));
}

function checklistCard(navigate) {
  const db = store.db;
  const items = [
    { done: !!db.company.name, label: '完善公司基本资料', go: '#/settings' },
    { done: db.classes.length > 0, label: '创建股份类别', go: '#/classes' },
    { done: db.securities.some((s) => s.kind === 'shares'), label: '签发创始人股份', go: '#/securities' },
    { done: plansOf(db.company).length > 0, label: '设立股权激励计划并预留份额', go: '#/classes' },
    { done: db.securities.some((s) => s.kind !== 'shares'), label: '授予期权或添加 SAFE', go: '#/securities' },
  ];
  const open = items.filter((i) => !i.done);
  if (!open.length || store.settings.sampleData) return null;

  return el('div.card', {},
    el('h2.card-title', {}, '快速上手清单'),
    el('p.card-sub', { style: { marginBottom: '8px' } },
      `已完成 ${items.length - open.length} / ${items.length} 项`),
    items.map((i) => el(`button.check-item${i.done ? '.done' : ''}`, {
      type: 'button',
      onclick: () => navigate(i.go),
    },
      el('span.ring', { html: i.done ? icon('check', 12, 3) : '' }),
      el('span.grow', {}, i.label, el('span.visually-hidden', {}, i.done ? '，已完成' : '，待完成')),
      !i.done ? el('span', { html: icon('chevR', 15, 2), style: { color: 'var(--ink-3)', display: 'inline-flex' } }) : null
    ))
  );
}

const HORIZON_MONTHS = 12;
const IMMINENT_DAYS = 30;
const MAX_UPCOMING = 8;

const EVENT_ICON = {
  cliff: 'clock',
  tranche: 'clock',
  'vest-complete': 'check',
  maturity: 'coins',
  expiration: 'alert',
  '83b-deadline': 'alert',
  'form-3921': 'landmark',
};

function eventText(e) {
  switch (e.type) {
    case 'form-3921':
      return `${e.year} 年度 Form 3921 须向持有人寄送（共 ${e.quantity} 笔 ISO 行权）`;
    case 'cliff':
      return `${e.label} 悬崖期到期 · ${e.name} 将归属 ${shares(e.quantity)} 股`;
    case 'tranche':
      return `${e.label} 分期归属 · ${e.name} 将归属 ${shares(e.quantity)} 股`;
    case '83b-deadline':
      return `${e.label} 的 83(b) 申报窗口即将截止（${e.name}）`;
    case 'vest-complete':
      return `${e.label} 将全部归属完毕（${e.name}）`;
    case 'maturity':
      return `${e.label} 到期 · 应付 ${e.name} ${moneyWhole(e.amount)}`;
    default:
      return e.window
        ? `${e.label} 行权窗口截止 · ${e.name} 尚余 ${shares(e.quantity)} 份未行权`
        : `${e.label} 到期 · ${e.name} 尚余 ${shares(e.quantity)} 份未行权`;
  }
}

function upcomingCard(today) {
  const all = upcomingEvents(store.db, { from: today, horizonMonths: HORIZON_MONTHS });
  const events = all.slice(0, MAX_UPCOMING);
  const more = all.length - events.length;

  return el('div.card', {},
    el('h2.card-title', {}, '近期日程'),
    el('p.card-sub', { style: { marginBottom: events.length ? '6px' : '0' } },
      `未来 ${HORIZON_MONTHS} 个月内的悬崖期、归属节点、83(b) 截止日、到期日及税务申报提醒`),
    events.length
      ? el('div.activity-list', {}, events.map((e) => {
        const days = daysBetween(today, e.date);
        const soon = days <= IMMINENT_DAYS;
        return el('div.activity-item', {},
          el('span.activity-ic', { html: icon(EVENT_ICON[e.type], 15, 1.9) }),
          el('span.grow', {}, eventText(e)),
          el(`span.activity-time${soon ? '.warn' : ''}`, {},
            !soon ? dateShort(e.date, today)
              : days === 0 ? '今天' : days === 1 ? '明天' : `${days} 天后`)
        );
      }))
      : el('p.muted.small', { style: { padding: '10px 0 4px' } },
        '近期暂无到期事项。悬崖期、83(b) 申报截止日、可转债到期、期权到期及 Form 3921 申报节点临近时将自动显示在此。'),
    more > 0
      ? el('p.small.muted', { style: { marginTop: '8px' } },
        `未来 ${HORIZON_MONTHS} 个月内还有 ${more} 个后续日程节点`)
      : null
  );
}

function activityCard() {
  const entries = store.activity.slice(0, 8);
  return el('div.card', {},
    el('h2.card-title', { style: { marginBottom: '6px' } }, '近期动态'),
    entries.length
      ? el('div.activity-list', {}, entries.map((a) => el('div.activity-item', {},
        el('span.activity-ic', { html: icon(a.icon || 'activity', 15, 1.9) }),
        el('span.grow', {}, a.text),
        el('span.activity-time', {}, timeAgo(a.at))
      )))
      : el('p.muted.small', { style: { padding: '6px 0 10px' } },
        '签发首笔证券后，所有股权变动记录将显示在此处。')
  );
}
