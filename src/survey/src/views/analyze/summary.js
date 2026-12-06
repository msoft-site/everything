/**
 * Question summaries: an overview (response totals and volume over time)
 * and one card per answerable question with a chart, the numbers as a
 * table, and the typed-in answers where there are any.
 */
import { h, append, replace, debounce } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { openDialog } from '../../lib/ui.js';
import { fmtNum, fmtDate, fmtDateTime, fmtDuration, plural } from '../../lib/format.js';
import { questionNumbers, isAnswerable, sliderBounds } from '../../shared/runtime.js';
import { allQuestions, TYPE_BY_ID } from '../../model/survey.js';
import { responsesOverTime, median } from '../../analysis/aggregate.js';
import { answerText } from '../../analysis/answers.js';
import { hbarChart, columnChart, donutChart, stackedRows, segmentBar, fmtPctShort } from './charts.js';

const PAGE = 10;

const fmtStat = (v, digits = 2) => (v == null ? '-' : Number.isInteger(v) ? fmtNum(v) : v.toFixed(digits));

function statTiles(items) {
  return h('dl', { class: 'an-stats' }, items.map(([label, value, sub]) => h('div', { class: 'an-stat' }, h('dt', null, label), h('dd', null, value), sub ? h('dd', { class: 'an-stat-sub' }, sub) : null)));
}

function table(head, rows, { caption = '', numericFrom = 1 } = {}) {
  return h(
    'div',
    { class: 'an-table-wrap' },
    h(
      'table',
      // Wide (a grid with many columns): printed at the page's width.
      { class: head.length > 9 ? 'an-table an-table-wide' : 'an-table' },
      caption ? h('caption', { class: 'sr-only' }, caption) : null,
      h('thead', null, h('tr', null, head.map((c, i) => h('th', { scope: 'col', class: i >= numericFrom ? 'num' : '' }, c)))),
      h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', { class: i >= numericFrom ? 'num' : '' }, c)))))),
    ),
  );
}

/* ---- Overview ---- */

export function overviewCard(responses, total) {
  const complete = responses.filter((r) => (r.outcome || 'complete') === 'complete').length;
  const times = responses.map((r) => r.at - r.st).filter((d) => d > 0).sort((a, b) => a - b);
  const medianTime = median(times) || 0;
  const { unit, buckets } = responsesOverTime(responses);
  const unitLabel = { day: '日', week: '周', month: '月', year: '年' }[unit];
  const fmtBucket = (t) =>
    unit === 'year'
      ? `${new Date(t).getFullYear()} 年`
      : unit === 'month'
        ? new Date(t).toLocaleDateString('zh-CN', { month: 'short', year: 'numeric' })
        : fmtDate(t);
  const peak = buckets.reduce((m, b) => (b.count > m.count ? b : m), { count: 0 });
  let chart = null;
  if (buckets.length > 1) {
    const mid = buckets[Math.floor(buckets.length / 2)];
    chart = h(
      'figure',
      { class: 'an-timeline' },
      h('figcaption', null, `每${unitLabel}答卷数`),
      columnChart(
        buckets.map((b) => ({ label: fmtBucket(b.start), value: b.count, tip: `${unit === 'week' ? '周起始 ' : ''}${fmtBucket(b.start)}：${plural(b.count, '份答卷')}` })),
        {
          label: `从 ${fmtBucket(buckets[0].start)} 到 ${fmtBucket(buckets[buckets.length - 1].start)} 的每${unitLabel}答卷趋势。最高峰：${fmtBucket(peak.start)}，共 ${plural(peak.count, '份答卷')}。`,
          capLimit: 0,
          height: 72,
          axisLabels: [fmtBucket(buckets[0].start), buckets.length > 4 ? fmtBucket(mid.start) : '', fmtBucket(buckets[buckets.length - 1].start)],
        },
      ),
    );
  }
  return h(
    'section',
    { class: 'an-card an-overview', 'aria-label': '概览' },
    statTiles([
      ['答卷总数', fmtNum(responses.length), responses.length !== total ? `共 ${fmtNum(total)} 份` : null],
      ['已完成', fmtNum(complete), responses.length ? `占全部答卷的 ${fmtPctShort((complete / responses.length) * 100)}` : null],
      ['典型用时', medianTime ? fmtDuration(medianTime) : '-', medianTime ? '中位数' : null],
      // A loop, not Math.max(...): spreading 100k+ values exceeds the engine's argument limit.
      ['最新提交', responses.length ? fmtDate(responses.reduce((m, r) => Math.max(m, r.at || 0), 0)) : '-', null],
    ]),
    chart,
  );
}

/* ---- Per-type bodies ---- */

function choiceBody(q, s, view, onView) {
  const rows = s.rows;
  const answered = s.answered;
  const label = `“${q.title || '此题'}”的${TYPE_BY_ID[q.type].label}结果：${rows.map((r) => `${r.label} ${fmtPctShort(r.pct)}`).join('，')}。`;
  // A donut shows parts of one whole: only for single answers, and only
  // while there are few enough slices to tell apart.
  const donutOk = !s.multi && rows.length <= 6 && rows.length > 1;
  // Columns: labels go under each column, unreadable past about a dozen.
  const columnOk = rows.length <= 12;
  const kind = (view === 'donut' && !donutOk) || (view === 'column' && !columnOk) ? 'bar' : view || 'bar';
  let chart;
  if (!answered) chart = noAnswers();
  else if (kind === 'column') chart = columnChart(rows.map((r) => ({ label: r.label, value: r.pct, tip: `${r.label}: ${fmtPctShort(r.pct)} (${fmtNum(r.count)})` })), { label, fmt: fmtPctShort });
  else if (kind === 'donut') chart = donutChart(rows, { label, centerTop: fmtNum(answered), centerBottom: '人作答' });
  else chart = hbarChart(rows, { label });

  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '图表类型' });
  for (const [id, text, ic] of [['bar', '条形图', 'chartBar'], ['column', '柱状图', 'chartColumn'], ['donut', '环形图', 'chartPie']]) {
    if ((id === 'donut' && !donutOk) || (id === 'column' && !columnOk)) continue;
    seg.append(h('button', { type: 'button', role: 'radio', 'aria-checked': String(kind === id), 'aria-label': text, title: text, onclick: () => onView(id) }, icon(ic, { size: 14 })));
  }

  const otherBtn = s.otherTexts.length
    ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => textListDialog(`${q.title || '题目'}：${(q.other && q.other.label) || '其他'}`, s.otherTexts) }, icon('comment', { size: 14 }), `查看 ${plural(s.otherTexts.length, '条手填内容')}`)
    : null;
  return {
    tools: answered ? seg : null,
    body: [
      chart,
      answered
        ? table(['选项', '占比', '人数'], rows.map((r) => [r.label, fmtPctShort(r.pct), fmtNum(r.count)]), { caption: q.title })
        : null,
      s.multi && answered ? h('p', { class: 'an-note' }, '由于本题支持多选，各选项百分比之和可能超过 100%。') : null,
      otherBtn,
    ],
  };
}

/** How many answers a summary left out for being outside the scale. */
function outOfScaleNote(s, scale) {
  if (!s.outOfScale) return null;
  return h('p', { class: 'an-note' }, `有 ${plural(s.outOfScale, '条回答')}超出当前量表范围（${scale}，提交于题目修改前），未计入统计。`);
}

function ratingBody(q, s) {
  if (!s.answered) return { body: noAnswers() };
  const rows = s.rows.slice().reverse().map((r) => ({ ...r, label: `${r.label} / ${s.max} 分` }));
  return {
    body: [
      statTiles([['平均分', `${fmtStat(s.avg)} / ${s.max}`, null]]),
      hbarChart(rows, { label: `评分分布。平均分 ${fmtStat(s.avg)} / ${s.max}。` }),
      table(['评分', '占比', '人数'], rows.map((r) => [r.label, fmtPctShort(r.pct), fmtNum(r.count)]), { caption: q.title }),
      outOfScaleNote(s, `1 至 ${s.max}`),
    ],
  };
}

function npsBody(q, s) {
  if (!s.answered) return { body: noAnswers() };
  const parts = [
    { label: '贬损者（0–6 分）', count: s.detractors, color: 'var(--danger)' },
    { label: '中立者（7–8 分）', count: s.passives, color: 'var(--text-3)' },
    { label: '推荐者（9–10 分）', count: s.promoters, color: 'var(--success)' },
  ];
  // No score when no answer is on the 0 to 10 scale (all given before the
  // question changed).
  const score = s.score == null ? '-' : s.score > 0 ? `+${s.score}` : String(s.score);
  return {
    body: [
      statTiles([
        ['净推荐值 (NPS)', score, '范围 -100 至 +100'],
        ['推荐者', fmtNum(s.promoters), null],
        ['中立者', fmtNum(s.passives), null],
        ['贬损者', fmtNum(s.detractors), null],
      ]),
      segmentBar(parts, { label: `${s.score == null ? '暂无净推荐值：无 0 至 10 分有效回答' : `净推荐值 ${score}`}。${parts.map((p) => `${p.label}：${p.count}`).join('，')}。` }),
      columnChart(s.rows.map((r) => ({ label: r.label, value: r.count, tip: `${r.label} 分：${fmtNum(r.count)} (${fmtPctShort(r.pct)})` })), { label: '0 至 10 分分布。', height: 110 }),
      table(['分值', '占比', '人数'], s.rows.map((r) => [r.label, fmtPctShort(r.pct), fmtNum(r.count)]), { caption: q.title }),
      h('p', { class: 'an-note' }, '净推荐值 = 推荐者占比 − 贬损者占比。'),
      outOfScaleNote(s, '0 至 10'),
    ],
  };
}

function sliderBody(q, s) {
  if (!s.answered) return { body: noAnswers() };
  const fmtEdge = (v) => String(Number(v.toFixed(2)));
  const { step } = sliderBounds(q);
  // A range holds its start but not its end (the last holds both), so
  // "0 to 10" then "10 to 20" would read as overlapping: name the last
  // value a range can hold when it falls on the slider's steps.
  const range = (b, i) => {
    if (b.from === b.to) return fmtEdge(b.from);
    if (i === s.bins.length - 1) return `${fmtEdge(b.from)} 至 ${fmtEdge(b.to)}`;
    const onSteps = Number.isInteger(Number(((b.to - b.from) / step).toFixed(9))) && Number.isInteger(Number(((b.from - sliderBounds(q).min) / step).toFixed(9)));
    if (!onSteps) return `${fmtEdge(b.from)} 至 <${fmtEdge(b.to)}`;
    const last = b.to - step;
    return fmtEdge(last) === fmtEdge(b.from) ? fmtEdge(b.from) : `${fmtEdge(b.from)} 至 ${fmtEdge(last)}`;
  };
  return {
    body: [
      statTiles([
        ['平均值', fmtStat(s.mean), null],
        ['中位数', fmtStat(s.median), null],
        ['最小值', fmtStat(s.min), null],
        ['最大值', fmtStat(s.max), null],
      ]),
      columnChart(s.bins.map((b, i) => ({ label: range(b, i), value: b.count })), {
        label: `数值分布。平均值 ${fmtStat(s.mean)}。`,
        height: 110,
        capLimit: 10,
      }),
      table([s.bins.every((b) => b.from === b.to) ? '数值' : '区间', '人数'], s.bins.map((b, i) => [range(b, i), fmtNum(b.count)]), { caption: q.title }),
      outOfScaleNote(s, `${fmtEdge(sliderBounds(q).min)} 至 ${fmtEdge(sliderBounds(q).max)}`),
    ],
  };
}

function matrixBody(q, s) {
  if (!s.answered) return { body: noAnswers() };
  const head = ['', ...s.columns.map((c) => c.label), '作答数', '加权平均'];
  return {
    body: [
      stackedRows(s.rows, s.columns, { label: `“${q.title || '此题'}”的矩阵分布，每行一条堆叠条形图。` }),
      table(
        head,
        s.rows.map((r) => [
          r.label,
          ...r.cells.map((c) => (r.answered ? `${fmtPctShort(c.pct)} (${fmtNum(c.count)})` : '-')),
          fmtNum(r.answered),
          r.weightedAvg == null ? '-' : r.weightedAvg.toFixed(2),
        ]),
        { caption: q.title },
      ),
      h('p', { class: 'an-note' }, `加权平均采用各列权重 ${s.columns.filter((c) => c.weight != null).map((c) => c.weight).join('、')}（从左到右）${s.columns.some((c) => c.weight == null) ? '；已删除列的回答计入人数但不参与加权' : ''}。`),
    ],
  };
}

function rankingBody(q, s) {
  if (!s.answered) return { body: noAnswers() };
  const maxScore = Math.max(...s.items.map((i) => i.score || 0), 1);
  return {
    body: [
      h(
        'div',
        { class: 'an-hbars', role: 'img', 'aria-label': `排序结果（按综合排名从高到低）：${s.items.map((i) => i.label).join('、')}。` },
        s.items.map((i, k) =>
          h(
            'div',
            { class: 'an-hbar', 'data-tip': `${i.label}：综合得分 ${fmtStat(i.score)}` },
            h('span', { class: `an-hbar-label${i.removed ? ' faint' : ''}`, 'aria-hidden': 'true' }, `${k + 1}. ${i.label}`),
            h('span', { class: 'an-hbar-track', 'aria-hidden': 'true' }, h('span', { class: 'an-hbar-fill', style: { width: `${((i.score || 0) / maxScore) * 100}%` } })),
            h('span', { class: 'an-hbar-value', 'aria-hidden': 'true' }, fmtStat(i.score)),
          ),
        ),
      ),
      table(['选项', '平均排名', '综合得分'], s.items.map((i) => [i.label, i.avgRank == null ? '-' : i.avgRank.toFixed(2), i.score == null ? '-' : i.score.toFixed(2)]), { caption: q.title }),
      h('p', { class: 'an-note' }, '综合得分说明：排在第一名得分最高，最后一名得 1 分，取所有排序者的平均值，得分越高表示越靠前。'),
    ],
  };
}

/** Text as frequent words count it: "Staff's" is the word "staffs". */
const wordForm = (t) => String(t).toLowerCase().normalize('NFKC').replace(/'/g, '');

// Search text and page of each question's answer list, so a redraw (new
// responses arriving) does not throw away what the reader was doing.
const listStates = new Map();

/** A searchable, paged list of typed answers. */
function textList(entries, { render, search, words = [], key = '' }) {
  const host = h('div', { class: 'an-texts' });
  const saved = (key && listStates.get(key)) || {};
  let query = saved.query || '';
  let page = saved.page || 0;
  // data-an-key lets the results screen give focus back after a redraw.
  const input = h('input', { class: 'input input-sm', type: 'search', placeholder: '搜索回答', 'aria-label': '搜索回答', value: saved.typed ?? query, 'data-an-key': key && `search:${key}` });
  const list = h('div');
  const status = h('p', { class: 'faint an-note', 'aria-live': 'polite' });
  const pager = h('div', { class: 'an-pager' });
  // A frequent word picked from its button matches that whole word, as it
  // was counted; typed text matches anywhere.
  let wholeWord = !!saved.wholeWord;
  const draw = () => {
    if (key) listStates.set(key, { query, page, wholeWord, typed: input.value });
    const q = wordForm(query);
    const re = wholeWord && q ? new RegExp(`(^|[^\\p{L}\\p{N}])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u') : null;
    const items = q ? entries.filter((e) => (re ? re.test(wordForm(search(e))) : wordForm(search(e)).includes(q))) : entries;
    const pages = Math.max(1, Math.ceil(items.length / PAGE));
    page = Math.min(page, pages - 1);
    const slice = items.slice(page * PAGE, page * PAGE + PAGE);
    replace(list, slice.length ? h('ul', { class: 'an-text-list' }, slice.map((e) => h('li', null, render(e), h('span', { class: 'faint an-text-date' }, fmtDateTime(e.at))))) : h('p', { class: 'faint an-none' }, '没有匹配的回答。'));
    status.textContent = items.length ? `显示第 ${page * PAGE + 1}–${page * PAGE + slice.length} 条，共 ${fmtNum(items.length)} 条` : '';
    replace(
      pager,
      pages > 1
        ? [
            h('button', { type: 'button', class: 'btn btn-sm', disabled: page === 0, 'data-pg': 'newer', 'data-an-key': key && `newer:${key}`, onclick: () => turn(-1, 'newer') }, icon('chevLeft', { size: 14 }), '较新'),
            h('span', { class: 'faint' }, `第 ${page + 1} / ${pages} 页`),
            h('button', { type: 'button', class: 'btn btn-sm', disabled: page >= pages - 1, 'data-pg': 'older', 'data-an-key': key && `older:${key}`, onclick: () => turn(1, 'older') }, '较早', icon('chevRight', { size: 14 })),
          ]
        : null,
    );
  };
  // Paging redraws the pager: stay on the button used, or the other one
  // once the first or last page is reached.
  const turn = (delta, which) => {
    page += delta;
    draw();
    const btn = pager.querySelector(`[data-pg="${which}"]`);
    (btn && !btn.disabled ? btn : pager.querySelector('button:not(:disabled)'))?.focus();
  };
  // Kept on every key, ahead of the debounced filtering.
  input.addEventListener('input', () => key && listStates.set(key, { ...listStates.get(key), typed: input.value }));
  input.addEventListener('input', debounce(() => ((query = input.value.trim()), (wholeWord = false), (page = 0), draw()), 150));
  // Not host.append, which would write each skipped part as "null".
  append(host, [
    words.length
      ? h('div', { class: 'an-words' }, h('span', { class: 'faint' }, '高频词：'),
          words.map((w) => h('button', { type: 'button', class: 'an-word', onclick: () => ((input.value = w.word), (query = w.word), (wholeWord = true), (page = 0), draw()), 'aria-label': `搜索“${w.word}”，出现于 ${w.count} 条回答` }, w.word, h('span', { class: 'faint' }, String(w.count)))))
      : null,
    // Shown whenever word buttons are, since they fill it in: it is also
    // how to clear what they picked.
    entries.length > PAGE || words.length ? input : null,
    list,
    h('div', { class: 'an-list-foot' }, status, pager),
  ]);
  draw();
  return host;
}

function textBody(q, s) {
  if (!s.answered) return { body: noAnswers() };
  return {
    body: textList(s.entries, {
      render: (e) => h('span', { class: 'an-text' }, q.type === 'datetime' ? answerText(q, e.text) : e.text),
      // Dates are found by what is shown ("Mar 18, 2026") as well as stored.
      search: (e) => (q.type === 'datetime' ? `${answerText(q, e.text)} ${e.text}` : e.text),
      words: s.words,
      key: q.id,
    }),
  };
}

function fieldsBody(q, s) {
  if (!s.answered) return { body: noAnswers() };
  return {
    body: textList(s.entries, {
      render: (e) =>
        h('dl', { class: 'an-fields' }, s.fields.filter((f) => e.values[f.id]).map((f) => h('div', null, h('dt', null, f.label), h('dd', null, e.values[f.id])))),
      search: (e) => Object.values(e.values).join(' '),
      key: q.id,
    }),
  };
}

export function textListDialog(title, entries) {
  openDialog({
    title,
    wide: true,
    build: () => textList(entries, { render: (e) => h('span', { class: 'an-text' }, e.text), search: (e) => e.text }),
  });
}

const BODIES = { choice: choiceBody, rating: ratingBody, nps: npsBody, numeric: sliderBody, matrix: matrixBody, ranking: rankingBody, text: textBody, fields: fieldsBody };

/**
 * All question cards. `views` remembers each choice question's chart type
 * across re-renders (filters change, new responses arrive).
 */
// What a card says when no response answered it: with filters on, that is
// about the filters, not the survey. Set for each render.
let noneText = '暂无回答。';
const noAnswers = () => h('p', { class: 'faint an-none' }, noneText);

export function renderSummaries(host, { survey, summary, views, filtered = false }) {
  noneText = filtered ? '没有符合筛选条件的回答。' : '暂无回答。';
  const nums = questionNumbers(survey);
  const cards = [];
  for (const q of allQuestions(survey)) {
    if (!isAnswerable(q)) continue;
    const s = summary.questions[q.id];
    if (!s) continue;
    const card = h('section', { class: 'an-card an-q', 'aria-labelledby': `aq-${q.id}` });
    const draw = () => {
      const fn = BODIES[s.kind];
      const { tools = null, body } = fn(q, s, views.get(q.id), (v) => {
        views.set(q.id, v);
        draw();
        card.querySelector('.seg [aria-checked="true"]')?.focus();
      });
      replace(
        card,
        h(
          'header',
          { class: 'an-q-head' },
          h('div', null,
            h('h2', { id: `aq-${q.id}` }, h('span', { class: 'an-qnum' }, `Q${nums[q.id]}`), q.title || '未命名问题'),
            h('p', { class: 'faint' }, `已答 ${fmtNum(s.answered)} 人，跳过 ${fmtNum(s.skipped)} 人`)),
          tools,
        ),
        body,
      );
    };
    draw();
    cards.push(card);
  }
  replace(host, cards.length ? cards : h('div', { class: 'empty' }, h('h2', null, '暂无可汇总的题目'), h('p', null, '向问卷中添加题目后，其统计结果将显示在这里。')));
}
