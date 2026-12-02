import { el, clear } from '../ui/dom.js';
import { store } from '../lib/store.js';
import { renewalInfo, formatDate, relativeDays, needsAttention } from '../lib/dates.js';
import { contractRow, emptyState, attentionLine } from '../ui/bits.js';
import { openDecisionSheet, decisionSummary } from '../ui/decision.js';

/**
 * The renewal timeline: every active contract with a clock, grouped by how
 * soon it lands. Groups appear only when they have members.
 */
const GROUPS = [
  { key: 'attention', title: '待处理', sub: '等待您确认并记录续约处理决策' },
  { key: 'decided', title: '已决策', sub: '即将到期，您已明确后续处理方式' },
  { key: 'd30', title: '未来 30 天内' },
  { key: 'd90', title: '31 至 90 天' },
  { key: 'later', title: '更晚到期' },
  { key: 'evergreen', title: '无到期日', sub: '长期有效且无固定续约节点的协议' },
];

function groupOf({ contract, info }) {
  if (needsAttention(contract, info)) return 'attention';
  if (info.handled) return 'decided';
  if (info.phase === 'evergreen') return 'evergreen';
  if (info.daysLeft === null) return null;
  if (info.daysLeft <= 30) return 'd30';
  if (info.daysLeft <= 90) return 'd90';
  return 'later';
}

export function renewalsView() {
  const root = el('div.view');
  const body = el('div');

  function render() {
    clear(body);
    const entries = store.contracts
      .filter((c) => c.status === 'active')
      .map((contract) => ({ contract, info: renewalInfo(contract) }))
      .sort((a, b) => (a.info.daysLeft ?? Infinity) - (b.info.daysLeft ?? Infinity));

    if (!entries.length) {
      body.append(emptyState({
        icon: 'calendar-clock',
        title: '暂无生效中合同',
        sub: '添加带有结束日期的合同后，所有续约与到期节点将自动汇总在此。',
      }));
      return;
    }

    for (const g of GROUPS) {
      const members = entries.filter((e) => groupOf(e) === g.key);
      if (!members.length) continue;
      body.append(el('section.card', {},
        el('div.card-head', {},
          el('div', {},
            // Counted in the heading, the way the Obligations groups are: the
            // two pages group the same way and were read the same way, so a
            // count on one and not the other was the odd thing.
            el('h2.card-title', {}, `${g.title}（${members.length}）`),
            g.sub && el('p.card-sub', {}, g.sub)
          )
        ),
        el('div.list', {}, members.map(({ contract, info }) => {
          const row = contractRow(contract, info, { sub: subtitleFor(contract, info) });
          // The decision belongs where the deadline is seen. A button inside
          // the row's link would be nested interactive content, so the
          // attention rows get their own wrapper with the action beside it.
          if (g.key !== 'attention') return row;
          return el('div.renewal-row', {},
            row,
            el('button.btn.btn-primary.btn-compact.renewal-decide', {
              onclick: () => openDecisionSheet(contract, info),
            }, '记录决策')
          );
        }))
      ));
    }
  }

  function subtitleFor(contract, info) {
    if (info.handled) return decisionSummary(info);
    // The same words the dashboard uses for the same rows: both lists answer
    // "what is this one waiting on", so they should not answer differently.
    if (info.phase === 'expired' || info.phase === 'notice') return attentionLine(contract, info);
    if (info.phase === 'evergreen') return '无到期日';
    return `${formatDate(info.date)}${contract.autoRenew ? '续约' : '到期'}（${relativeDays(info.daysLeft)}）`;
  }

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '续约提醒'),
        el('p.page-sub', {}, '按到期先后排列全部关键时间节点')
      )
    ),
    body
  );

  render();
  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  return root;
}
