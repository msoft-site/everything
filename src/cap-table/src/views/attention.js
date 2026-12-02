/**
 * The needs-attention list on a page of its own: the same card the dashboard
 * carries, in full, with the counts that say what is overdue and why it
 * matters to the numbers.
 */

import { el } from '../ui/dom.js';
import { viewHead, statTile } from '../ui/bits.js';
import { attentionCard } from '../ui/attention.js';
import { store } from '../lib/store.js';
import { attentionItems, dbAsOf } from '../lib/captable.js';
import { shares, moneyWhole } from '../lib/format.js';
import { todayISO } from '../lib/util.js';

export function attentionView() {
  const today = todayISO();
  /* Today's snapshot, the table the card below reads: read live, the tiles
     counted a future-dated cancellation as already made and read no items
     over a card listing one. */
  const items = attentionItems(dbAsOf(store.db, today), { asOf: today });
  const matured = items.filter((i) => i.type === 'note-matured');
  const missed = items.filter((i) => i.type === '83b-missed');

  // Expired warrants already leave dilution; only unresolved plan awards remain.
  const lapsed = items.filter((i) => ['grant-expired', 'rsu-departed', 'grant-departed'].includes(i.type));
  const stillDiluting = lapsed.reduce((a, i) => a + (i.quantity || 0), 0);
  const owed = matured.reduce((a, i) => a + (i.amount || 0), 0);

  return el('div', {},
    viewHead('待办事项',
      '已过关键日期但尚未同步更新状态的股权记录'),

    items.length
      ? el('div.stat-grid', {},
        statTile({
          label: '待处理项', icon: 'alert',
          value: String(items.length),
          sub: '需核对并处理的记录数',
        }),
        stillDiluting > 0
          ? statTile({
            label: '仍在稀释股本', icon: 'pie',
            value: shares(stillDiluting),
            sub: lapsed.every((i) => i.type === 'grant-expired')
              ? '已逾期但仍计入完全稀释与期权池占用'
              : '已逾期或失效但仍计入完全稀释总股本',
          })
          : null,
        owed > 0
          ? statTile({
            label: '已到期可转债', icon: 'coins',
            value: moneyWhole(owed),
            sub: '到期日应付本金与利息合计',
          })
          : null,
        missed.length
          ? statTile({
            label: '已关闭 83(b) 窗口', icon: 'clock',
            value: String(missed.length),
            sub: '未登记申报且尚未确认处理',
          })
          : null)
      : null,

    attentionCard());
}
