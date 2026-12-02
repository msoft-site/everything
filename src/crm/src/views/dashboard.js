import { el, clear, append, keepingFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store } from '../lib/store.js';
import {
  weightedPipeline, pipelineValue, wonInMonth, winRate, stageSummary, isTerminalStage,
  stalledDeals, daysInStage, goalProgress,
} from '../lib/forecast.js';
import { recurringSummary, pipelineMRR } from '../lib/recurring.js';
import { touchProgress } from '../lib/activity.js';
import { goingCold, noNextStep, noDecisionMaker } from '../lib/attention.js';
import {
  todayISO, monthKey, shiftMonthKey, compactMoney, formatMonth, sinceLabel,
} from '../lib/util.js';
import {
  pageHead, emptyState, statTile, taskRow, activityRow, section, stageBadge, avatar,
} from '../ui/bits.js';
import { openContactForm, openDealForm, openTaskForm, openActivityForm } from '../ui/forms.js';
import { openOnboarding } from '../ui/onboarding.js';

/** Rows the attention list shows before it says how many it is holding back. */
const ATTENTION_MAX = 6;

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return '夜深了';
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/** One drifting lead, with the two actions that revive it. */
function coldRow({ contact, lastAt }) {
  return el('div.cold-row', {},
    avatar(contact.name),
    el('a.grow.min0', { href: `#/leads?id=${contact.id}` },
      el('div.person-name', {}, contact.name),
      el('div.person-sub', {}, lastAt
        ? `最近联系：${sinceLabel(lastAt).text}`
        : `暂无联系记录 · 创建于 ${sinceLabel(todayISO(new Date(contact.createdAt))).text}`)
    ),
    el('button.icon-btn', {
      html: icon('video', 17, 2),
      'aria-label': `为 ${contact.name} 记录动态`,
      title: '记录动态',
      onclick: () => openActivityForm(null, {
        presets: { contactId: contact.id, companyId: contact.companyId },
      }),
    }),
    el('button.icon-btn', {
      html: icon('followups', 17, 2),
      'aria-label': `为 ${contact.name} 添加跟进任务`,
      title: '添加跟进任务',
      onclick: () => openTaskForm(null, { presets: { contactId: contact.id } }),
    })
  );
}

export function dashboardView() {
  const root = el('div.view');
  const body = el('div');

  function render() {
    clear(body);
    const { currency, stageProbabilities: overrides } = store.settings;
    const stageList = store.stages();

    const hasAnything = store.deals.length || store.contacts.length || store.companies.length;
    if (!hasAnything) {
      body.append(emptyState({
        icon: 'dashboard',
        title: '开启您的高效销售之旅',
        message: '添加正在接洽的联系人以及跟进中的商机，这里将成为您的日常销售看板：今日待办、最新动态以及管道总估值。',
        action: el('div.empty-actions', {},
          el('button.btn.btn-primary', { onclick: () => openContactForm() }, '添加线索'),
          el('button.btn.btn-ghost', { onclick: openOnboarding }, '功能导览')
        ),
      }));
      return;
    }

    const today = todayISO();
    const thisMonth = monthKey();
    const open = store.deals.filter((d) => !isTerminalStage(d.stage));
    const prevMonth = shiftMonthKey(thisMonth, -1);
    const wonNow = wonInMonth(store.deals, thisMonth);
    const wonPrev = wonInMonth(store.deals, prevMonth);
    const rate = winRate(store.deals);
    const goal = goalProgress(store.deals, store.settings.revenueGoal, thisMonth);
    /* Recurring revenue: committed MRR from won contracts still inside
       their term, plus what is still in play. The tile only appears once
       there is a subscription to report - a book of one-time deals has
       nothing to say here and doesn't need a fifth empty number. */
    const recurring = recurringSummary(store.deals, thisMonth);
    const openRecurring = pipelineMRR(store.deals);
    const showRecurring = recurring.count > 0 || openRecurring.count > 0;
    /* Touches this week against the weekly target - the number a founder
       can still do something about today. Only with a target set: without
       one the count is a fact, not progress. */
    const touches = touchProgress(store.activities, store.settings.touchTargets, today);

    const openTasks = store.openTasks();
    const needsAttention = openTasks.filter((t) => t.due <= today);
    const upcoming = openTasks.filter((t) => t.due > today).slice(0, 3);
    const stalled = stalledDeals(store.deals, store.settings.staleDays).slice(0, 3);
    const coldDays = store.settings.coldDays;
    const cold = goingCold(store.contacts, (id) => store.lastContactedAt(id), { coldDays }).slice(0, 4);
    const nextless = noNextStep(store.deals, {
      lastTouchOf: (d) => store.lastTouchedDeal(d),
      hasOpenTask: (id) => store.hasOpenTask(id),
      coldDays,
    }).slice(0, 3);
    /* Deals with nobody named as the person who signs. Only worth raising
       once the book has people on its deals at all - on a fresh account
       every deal would qualify, which is noise, not attention. */
    const anyRole = store.deals.some((d) => (d.contacts || []).some((e) => e.role));
    const undecided = anyRole ? noDecisionMaker(store.deals).slice(0, 3) : [];

    /* Won delta vs last month - only when last month had something to compare
       to. The month is named the way the tile's own label names this one:
       "vs Jul", not "vs Jul 2026" beside "Won in Aug". The year comes back in
       January, where last month really is a different one - and dropping it
       the rest of the time keeps the line off a second row on a phone. */
    const delta = wonPrev > 0
      ? { good: wonNow >= wonPrev, text: `较${formatMonth(prevMonth, { year: 'auto' })} ${wonNow >= wonPrev ? '+' : '-'}${compactMoney(Math.abs(wonNow - wonPrev), currency)}` }
      : null;

    const stages = stageSummary(open, overrides, stageList).filter((s) => !isTerminalStage(s.stage));
    const maxStage = Math.max(...stages.map((s) => s.value), 1);

    append(body, [
      el('div.stat-grid', {
        className: `stat-grid${showRecurring || touches.pace ? ' wide' : ''}`,
      },
        statTile({
          label: '进行中商机总额',
          value: compactMoney(pipelineValue(store.deals), currency),
          sub: `${open.length} 个商机推进中`,
        }),
        // The unit lives in the label, not the value: a "/mo" suffix on the
        // number is the character that tipped "$3,000/mo" into an ellipsis
        // in a phone-width tile.
        showRecurring && statTile({
          label: '月经常性收入 (MRR)',
          value: compactMoney(recurring.mrr, currency),
          sub: recurring.count
            ? `年化 ${compactMoney(recurring.arr, currency)} · ${recurring.count} 份合约`
            : `进行中订阅 ${compactMoney(openRecurring.mrr, currency)}/月`,
        }),
        statTile({
          label: '加权业绩预测',
          value: compactMoney(weightedPipeline(store.deals, overrides, stageList), currency),
          sub: '按阶段概率加权',
        }),
        goal.pace
          // With a goal set, the won tile answers "against what?" - amount,
          // share of target, and whether that share is ahead of the calendar.
          ? statTile({
              label: `${formatMonth(thisMonth, { year: 'auto' })}已赢单`,
              value: compactMoney(wonNow, currency),
              progress: {
                pct: goal.pct,
                tone: goal.pace === 'met' ? 'good' : goal.pace === 'behind' ? 'warn' : '',
                label: `已完成目标 ${compactMoney(goal.goal, currency)} 的 ${Math.round(goal.pct * 100)}%`,
              },
              sub: el('span', {},
                `占目标 ${compactMoney(goal.goal, currency)} 的 ${Math.round(goal.pct * 100)}% · `,
                el('span', {
                  className: `stat-pace ${goal.pace === 'behind' ? 'warn' : 'good'}`,
                }, goal.pace === 'met' ? '已达标'
                  : goal.pace === 'on-track' ? '进度正常'
                  : `距进度差 ${compactMoney(goal.gap, currency)}`)
              ),
            })
          : statTile({
              label: `${formatMonth(thisMonth, { year: 'auto' })}已赢单`,
              value: compactMoney(wonNow, currency),
              delta,
              sub: delta ? null : '本月成交额',
            }),
        statTile({
          label: '赢单率',
          value: rate.rate === null ? '暂无' : `${Math.round(rate.rate * 100)}%`,
          sub: rate.rate === null ? '暂无已结单商机' : `共 ${rate.won + rate.lost} 个已结单`,
        }),
        touches.pace && statTile({
          label: '本周跟进触达',
          value: `${touches.logged} / ${touches.target}`,
          progress: {
            pct: touches.pct,
            tone: touches.pace === 'met' ? 'good' : touches.pace === 'behind' ? 'warn' : '',
            label: `已记录 ${touches.logged} / ${touches.target}`,
          },
          // No link in the sub: at six tiles the line is narrow, and
          // "activity log" wrapped onto a row of its own for a
          // destination the nav already offers.
          sub: el('span', {
            className: `stat-pace ${touches.pace === 'behind' ? 'warn' : 'good'}`,
          }, touches.pace === 'met' ? '已达标'
            : touches.pace === 'on-track' ? '进度正常'
            : `落后 ${touches.gap} 次`),
        })
      ),

      section('今日关注',
        el('a.btn.btn-ghost.btn-sm', { href: '#/followups' }, '全部跟进'),
        needsAttention.length
          ? el('div.task-list', {}, needsAttention.slice(0, ATTENTION_MAX).map((t) =>
              taskRow(t, { onEdit: (task) => openTaskForm(task) })))
          : el('div.all-clear', { html: icon('check', 18, 2.4) },
              el('span', {}, '暂无逾期或今日到期的跟进任务。')),
        // The cap keeps this page scannable, but it must not read as the
        // whole answer. Follow-ups come soonest-first, so a founder ten
        // days behind saw the ten oldest and nothing else - today's work
        // included - under a heading that claims to be what needs them now.
        needsAttention.length > ATTENTION_MAX && el('div.list-more-note', {},
          `还有 ${needsAttention.length - ATTENTION_MAX} 项逾期或今日到期`),
        upcoming.length > 0 && el('div.upnext', {},
          el('span.upnext-label', {}, '即将到期'),
          el('div.task-list', {}, upcoming.map((t) => taskRow(t, { onEdit: (task) => openTaskForm(task) })))
        ),
        /* Deals nobody has moved in a while: the other half of "what needs
           me today", and invisible until now. */
        /* Who signs? A deal can look busy - calls logged, follow-ups
           booked - while nobody has named the person who can say yes. */
        undecided.length > 0 && el('div.upnext', {},
          el('span.upnext-label', {}, '尚未明确决策人'),
          el('div.deal-list.flush', {}, undecided.map(({ deal }) =>
            el('div.deal-row', {},
              el('a.grow.min0', { href: `#/pipeline?id=${deal.id}` },
                el('div.deal-row-name', {}, deal.name),
                el('div.person-sub', {},
                  store.companyById(deal.companyId)?.name
                  || store.contactById(deal.contactId)?.name || '无关联记录')
              ),
              el('button.btn.btn-ghost.btn-sm', {
                html: icon('userPlus', 14, 2),
                onclick: () => openDealForm(deal),
              }, ' 添加')
            )))
        ),
        stalled.length > 0 && el('div.upnext', {},
          el('span.upnext-label', {}, '停滞商机'),
          el('div.deal-list.flush', {}, stalled.map((d) =>
            el('a.deal-row', { href: `#/pipeline?id=${d.id}` },
              el('div.grow.min0', {},
                el('div.deal-row-name', {}, d.name),
                el('div.person-sub', {},
                  store.companyById(d.companyId)?.name
                  || store.contactById(d.contactId)?.name || '无关联记录')
              ),
              el('span.age-pill', { dataset: { tone: 'stalled' } },
                el('span', { html: icon('clock', 12, 2.2), 'aria-hidden': 'true' }),
                `在「${stageList.find((s) => s.id === d.stage)?.label || d.stage}」停留 ${daysInStage(d)} 天`)
            )))
        )
      ),

      /* Going cold: the risk nobody scheduled. Needs attention covers what
         you promised to do; this covers what you forgot to. */
      (cold.length > 0 || nextless.length > 0) && section('久未联系',
        el('a.btn.btn-ghost.btn-sm', { href: '#/leads' }, '全部线索'),
        cold.length > 0 && el('div.cold-list', {}, cold.map((r) => coldRow(r))),
        nextless.length > 0 && el('div.upnext', {},
          el('span.upnext-label', {}, '缺少下一步计划的进行中商机'),
          el('div.deal-list.flush', {}, nextless.map((r) =>
            el('div.deal-row', {},
              el('a.grow.min0', { href: `#/pipeline?id=${r.deal.id}` },
                el('div.deal-row-name', {}, r.deal.name),
                el('div.person-sub', {}, r.lastAt
                  ? `最近联系：${sinceLabel(r.lastAt).text} · 暂无跟进计划`
                  : '暂无动态记录，暂无跟进计划')
              ),
              el('button.btn.btn-ghost.btn-sm', {
                html: icon('followups', 14, 2),
                onclick: () => openTaskForm(null, {
                  presets: { dealId: r.deal.id, contactId: r.deal.contactId },
                }),
              }, ' 安排跟进')
            )))
        )
      ),

      el('div.two-col', {},
        section('漏斗概览',
          el('a.btn.btn-ghost.btn-sm', { href: '#/pipeline' }, '打开看板'),
          open.length
            ? el('div.stage-bars', {}, stages.map((s) => el('div.stage-bar-row', {},
                stageBadge(s.stage),
                el('div.stage-bar-track', {},
                  el('div.stage-bar-fill', {
                    style: { width: `${s.count ? Math.max(2, (s.value / maxStage) * 100) : 0}%` },
                  })),
                el('span.stage-bar-value', {},
                  s.count ? compactMoney(s.value, currency) : '–',
                  el('span.stage-bar-sub', {}, ` · ${s.count}`))
              )))
            : el('p.card-empty', {}, '暂无进行中商机。',
                el('button.btn-inline', { onclick: () => openDealForm() }, '立即添加'), '。')
        ),
        section('近期动态',
          el('button.btn.btn-ghost.btn-sm', {
            html: icon('plus', 14, 2.2),
            onclick: () => openActivityForm(),
          }, ' 记录'),
          store.activities.length
            ? el('div.activity-list', {}, store.recentActivities(5).map((a) =>
                activityRow(a, { onEdit: (act) => openActivityForm(act) })))
            : el('p.card-empty', {}, '您记录的会议、电话与备注会显示在这里。')
        )
      ),
    ]);
  }

  const renderOnChange = keepingFocus(render);
  store.addEventListener('change', renderOnChange);
  render();

  const username = store.user?.username;
  root.append(
    pageHead(username ? `${greeting()}，${username}` : greeting()),
    body
  );
  root.destroy = () => store.removeEventListener('change', renderOnChange);
  return root;
}
