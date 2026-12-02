/**
 * The funnel, drawn as one bar per stage.
 *
 * Two things are encoded at once, because the question is two questions:
 * the bar's *width* is how many deals reached that stage (volume down the
 * funnel), and the filled part of it is how many advanced past it
 * (conversion out of it). The words underneath say the same thing in
 * plain language, because a founder needs to be able to repeat the finding
 * out loud - "of 40 deals that reached Qualified, 12 advanced".
 *
 * HTML, like the other charts here: no canvas blur, and every label stays
 * real, selectable text.
 */

import { el } from '../ui/dom.js';
import { stageBadge } from '../ui/bits.js';

const pct = (n) => `${Math.round(n * 100)}%`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * `rows` come from funnelReport(); `stages` is the configured list, so a
 * stage the funnel has since dropped still shows under its own name.
 */
export function funnelChart(rows, stages) {
  const max = Math.max(...rows.map((r) => r.entered), 1);

  return el('div.funnel', {},
    el('div.chart-legend', {},
      el('span.legend-key', {},
        el('span.tip-swatch', { dataset: { kind: 'advanced' }, 'aria-hidden': 'true' }),
        '已推进至下一阶段'),
      el('span.legend-key', {},
        el('span.tip-swatch', { dataset: { kind: 'stalled-here' }, 'aria-hidden': 'true' }),
        '输单或仍停留于此')
    ),
    rows.map((row) => {
      const width = (row.entered / max) * 100;
      const fill = row.entered ? (row.advanced / row.entered) * 100 : 0;
      const words = row.entered
        ? [
            `${row.advanced} 个商机已推进`,
            row.advanceRate === null ? null : pct(row.advanceRate),
            row.lostHere
              ? `${row.lostHere} 个在此输单${row.lossShare ? ` · 占全部输单 ${pct(row.lossShare)}` : ''}`
              : null,
            row.open ? `${row.open} 个仍在跟进` : null,
          ].filter(Boolean).join(' · ')
        : '尚无商机进入此阶段';

      return el('div.funnel-row', {},
        el('div.funnel-head', {},
          stageBadge(row.stage, stages),
          el('span.funnel-count', {},
            row.entered ? `${row.entered} 个商机进入` : '尚未进入')
        ),
        el('div.funnel-track', {
          role: 'img',
          'aria-label': `${row.label}：${row.entered} 个商机进入，${row.advanced} 个已推进`
            + (row.advanceRate === null ? '' : `（${pct(row.advanceRate)}）`),
        },
          el('div.funnel-bar', { style: { width: `${Math.max(width, row.entered ? 3 : 0)}%` } },
            el('div.funnel-bar-fill', { style: { width: `${fill}%` } })
          )
        ),
        el('p.funnel-words', {}, words)
      );
    })
  );
}
