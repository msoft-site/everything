/** Reports: time to hire, stage conversion, days in stage, and sources. */
import { el } from '../../lib/dom.js';
import { emptyState, jobSelect, segmented, statCard } from '../components.js';
import {
  averageDaysInStage,
  offerOutcomes,
  scopeCandidates,
  sourceBreakdown,
  stageConversion,
  timeToHire,
} from '../../core/analytics.js';
import { stageLabel, stagesFrom } from '../../core/pipeline.js';
import { plural } from '../../lib/format.js';

const PERIODS = [
  { value: 'all', label: '全部时间', days: null },
  { value: '90', label: '近 90 天', days: 90 },
  { value: '30', label: '近 30 天', days: 30 },
];

export function renderReports(ctx) {
  const { store, ui } = ctx;
  const { jobs, candidates, offers, settings } = store.state;
  const stageColor = new Map(stagesFrom(settings).map((s) => [s.key, s.color]));
  // Like the pipeline: a filter left pointing at a deleted job must fall
  // back to "All jobs" instead of silently scoping the report to nothing.
  const jobFilter = jobs.some((j) => j.id === ui.reportJob) ? ui.reportJob : '';
  const period = PERIODS.find((p) => p.value === (ui.reportPeriod ?? 'all')) ?? PERIODS[0];
  const nowIso = new Date().toISOString();
  const since = period.days ? new Date(Date.now() - period.days * 86400000).toISOString() : null;

  const scoped = scopeCandidates(candidates, { jobId: jobFilter || null, since });
  // Hire and offer stats are scoped by when the thing happened (the cards
  // promise "in the last N days"), not by when the candidate was added —
  // someone sourced months ago and hired yesterday is this period's hire,
  // and the offer they signed last week is this period's signature.
  const onThisJob = scopeCandidates(candidates, { jobId: jobFilter || null });
  const hires = timeToHire(onThisJob, { since });

  const jobsFilter = jobSelect(jobs, jobFilter, { allLabel: '全部职位' });
  jobsFilter.classList.add('job-filter');
  jobsFilter.setAttribute('aria-label', '按职位筛选');
  jobsFilter.dataset.focusKey = 'reports-job-filter';
  jobsFilter.addEventListener('change', (e) => {
    ui.reportJob = e.target.value;
    ctx.refresh();
  });

  const header = el(
    'div',
    { class: 'view-header' },
    el(
      'div',
      {},
      el('h1', {}, '数据报表'),
      el('p', { class: 'subtitle' }, `统计范围内共 ${scoped.length} 位候选人`)
    ),
    el(
      'div',
      { class: 'view-actions' },
      jobsFilter,
      segmented(
        PERIODS.map((p) => ({ value: p.value, label: p.label })),
        period.value,
        (v) => {
          ui.reportPeriod = v;
          ctx.refresh();
        },
        '时间范围'
      )
    )
  );

  if (scoped.length === 0 && hires.count === 0) {
    // "No data yet" and "your filters excluded everything" are different
    // situations: the first-run copy on a filtered view suggests the data
    // is gone rather than out of scope.
    return [
      header,
      candidates.length === 0
        ? emptyState({
            iconName: 'chart',
            title: '暂无统计数据',
            message: '当候选人在招聘流程中流转后，招聘周期、转化率与渠道统计将显示在此处。',
          })
        : emptyState({
            iconName: 'chart',
            title: '当前筛选范围内无数据',
            message: '所选职位和时间范围内暂无匹配候选人，请放宽时间范围或切换职位。',
          }),
    ];
  }

  const offerStats = offerOutcomes(offers, new Set(onThisJob.map((c) => c.id)), { since });
  // "No resolved offers yet" reads as "this account has never resolved
  // one", which is wrong under a period that simply has none in it.
  const noOutcomes = period.days ? `近 ${period.days} 天内无已签署或已拒绝的 Offer` : '暂无已结束的 Offer';

  const stats = el(
    'div',
    { class: 'stat-grid' },
    statCard({
      label: '录用周期中位数',
      value: hires.median === null ? '–' : `${Math.round(hires.median)} 天`,
      sub: hires.count > 0 ? `基于 ${hires.count} 位录用记录` : '当前范围内暂无录用记录',
      iconName: 'badge-check',
    }),
    statCard({
      label: '录用人数',
      value: String(hires.count),
      sub: period.days ? `近 ${period.days} 天内` : '全部时间',
      iconName: 'rocket',
    }),
    statCard({
      label: 'Offer 接受率',
      value: offerStats.acceptance === null ? '–' : `${Math.round(offerStats.acceptance * 100)}%`,
      sub: offerStats.acceptance === null ? noOutcomes : `已签署 ${offerStats.signed} · 已拒绝 ${offerStats.declined}`,
      iconName: 'signature',
    }),
    statCard({
      label: '候选人总数',
      value: String(scoped.length),
      sub: '当前筛选范围内',
      iconName: 'users',
    })
  );

  /* Stage conversion */
  const conversion = stageConversion(scoped, settings);
  const conversionCard = el(
    'div',
    { class: 'card card-pad' },
    el('h2', { class: 'card-title' }, '阶段转化率'),
    el('p', { class: 'muted small report-note' }, '统计进入各阶段的候选人中，推进至下一阶段的比例。'),
    el(
      'div',
      { class: 'funnel' },
      conversion.map((step) =>
        el(
          'div',
          { class: 'funnel-row is-static' },
          el('span', { class: 'funnel-label' }, `${stageLabel(step.stage, settings)} → ${stageLabel(step.next, settings)}`),
          el(
            'span',
            { class: 'funnel-track' },
            el('span', {
              class: `funnel-bar${step.rate ? '' : ' is-empty'}`,
              style: { width: `${(step.rate ?? 0) * 100}%`, background: stageColor.get(step.stage) },
            })
          ),
          el(
            'span',
            { class: 'funnel-count tnum' },
            step.rate === null ? '–' : `${step.advanced}/${step.reached} · ${Math.round(step.rate * 100)}%`
          )
        )
      )
    )
  );

  /* Average days in stage (hired excluded: it is terminal) */
  const daysRows = averageDaysInStage(scoped, nowIso, settings).filter((r) => r.stage !== 'hired');
  const maxDays = Math.max(1, ...daysRows.map((r) => r.average ?? 0));
  const daysCard = el(
    'div',
    { class: 'card card-pad' },
    el('h2', { class: 'card-title' }, '各阶段平均停留天数'),
    el('p', { class: 'muted small report-note' }, '识别候选人等待最久的流程瓶颈。'),
    el(
      'div',
      { class: 'funnel' },
      daysRows.map((row) =>
        el(
          'div',
          { class: 'funnel-row is-static' },
          el('span', { class: 'funnel-label' }, stageLabel(row.stage, settings)),
          el(
            'span',
            { class: 'funnel-track' },
            el('span', {
              class: `funnel-bar${row.average ? '' : ' is-empty'}`,
              style: { width: `${((row.average ?? 0) / maxDays) * 100}%`, background: stageColor.get(row.stage) },
            })
          ),
          el('span', { class: 'funnel-count tnum' }, row.average === null ? '–' : `${row.average.toFixed(1)} 天`)
        )
      )
    )
  );

  /* Sources */
  const sources = sourceBreakdown(scoped);
  const sourcesCard = el(
    'div',
    { class: 'card card-pad' },
    el('h2', { class: 'card-title' }, '渠道来源分析'),
    el('p', { class: 'muted small report-note' }, '分析各渠道带来的候选人数量与最终录用率。'),
    el(
      'table',
      { class: 'report-table' },
      el(
        'thead',
        {},
        el('tr', {}, el('th', {}, '渠道'), el('th', { class: 'num' }, '候选人数'), el('th', { class: 'num' }, '录用人数'), el('th', { class: 'num' }, '录用率'))
      ),
      el(
        'tbody',
        {},
        sources.map((row) =>
          el(
            'tr',
            {},
            el('td', {}, row.source),
            el('td', { class: 'num tnum' }, String(row.total)),
            el('td', { class: 'num tnum' }, String(row.hired)),
            el('td', { class: 'num tnum' }, row.total > 0 ? `${Math.round((row.hired / row.total) * 100)}%` : '–')
          )
        )
      )
    )
  );

  /* Offer outcomes */
  const offersCard = el(
    'div',
    { class: 'card card-pad' },
    el('h2', { class: 'card-title' }, 'Offer 统计'),
    el(
      'p',
      { class: 'muted small report-note' },
      period.days
        ? `统计范围内候选人近 ${period.days} 天发送、签署或拒绝的 Offer。`
        : '统计范围内候选人的全部 Offer 结果。'
    ),
    el(
      'dl',
      { class: 'detail-list' },
      el('dt', {}, '已发送'),
      el('dd', { class: 'tnum' }, String(offerStats.sent)),
      el('dt', {}, '已签署'),
      el('dd', { class: 'tnum' }, String(offerStats.signed)),
      el('dt', {}, '已拒绝'),
      el('dd', { class: 'tnum' }, String(offerStats.declined)),
      el('dt', {}, '接受率'),
      el('dd', { class: 'tnum' }, offerStats.acceptance === null ? noOutcomes : `${Math.round(offerStats.acceptance * 100)}%`)
    )
  );

  return [header, stats, el('div', { class: 'dash-grid' }, conversionCard, daysCard, sourcesCard, offersCard)];
}
