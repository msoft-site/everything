/**
 * Every obligation, across every contract, grouped by urgency.
 *
 * Obligations were a first-class concept that could only be worked one
 * contract at a time: there was nowhere to answer "what do I owe this week?"
 * or "what do they owe us?". This is that page.
 */

import { el, clear, preservingFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store, allObligations } from '../lib/store.js';
import { emptyState, obligationRow } from '../ui/bits.js';
import { toast } from '../ui/toast.js';
import { openObligationForm } from '../ui/obligation-form.js';
import { debounce } from '../lib/util.js';

const OWNER_FILTERS = [
  { key: 'all', label: '全部责任方', match: () => true },
  { key: 'us', label: '我方', match: (ob) => (ob.owner || 'us') === 'us' },
  { key: 'them', label: '对方', match: (ob) => ob.owner === 'them' },
  { key: 'mutual', label: '双方', match: (ob) => ob.owner === 'mutual' },
];

const GROUPS = [
  { key: 'overdue', title: '已逾期', sub: '已超过截止日期但尚未完成' },
  { key: 'week', title: '本周到期' },
  { key: 'month', title: '本月到期' },
  { key: 'later', title: '后续待办' },
  { key: 'undated', title: '无截止日期', sub: '长期持续生效且未绑定具体日期的常态义务' },
  { key: 'done', title: '已完成' },
];

function groupOf({ obligation, daysLeft }) {
  if (obligation.done) return 'done';
  if (daysLeft === null) return 'undated';
  if (daysLeft < 0) return 'overdue';
  if (daysLeft <= 7) return 'week';
  if (daysLeft <= 31) return 'month';
  return 'later';
}

export function obligationsView() {
  const root = el('div.view');
  let query = '';
  let ownerKey = 'all';
  let showDone = false;

  const runSearch = debounce(() => { query = search.value; renderList(); }, 120);
  const search = el('input.input.search-input', {
    type: 'search', placeholder: '搜索履约义务或合同标题',
    'aria-label': '搜索履约义务',
    oninput: runSearch,
  });

  const chips = el('div.chip-row', { role: 'group', 'aria-label': '筛选履约义务' });
  const listWrap = el('div');

  function renderChips() {
    // Rebuilding drops focus. There are two independent choices on this row —
    // whose duty, and whether completed ones show — so "the active chip" is
    // not one chip: putting focus there sent a keyboard user who had just
    // pressed Completed back to Everyone, four chips away. The position is
    // fixed, so that is what focus follows.
    const focused = [...chips.children].indexOf(document.activeElement);
    clear(chips);
    for (const f of OWNER_FILTERS) {
      chips.append(el('button.chip', {
        type: 'button',
        className: `chip${f.key === ownerKey ? ' active' : ''}`,
        'aria-pressed': String(f.key === ownerKey),
        onclick: () => { ownerKey = f.key; renderChips(); renderList(); },
      }, f.label));
    }
    // Completed items are out of the way but never hidden for good.
    chips.append(el('button.chip', {
      type: 'button',
      className: `chip${showDone ? ' active' : ''}`,
      'aria-pressed': String(showDone),
      html: icon('done', 13, 2.2),
      onclick: () => { showDone = !showDone; renderChips(); renderList(); },
    }, ' 显示已完成'));
    if (focused > -1) chips.children[focused]?.focus();
  }

  function renderList() {
    clear(listWrap);
    const owner = OWNER_FILTERS.find((f) => f.key === ownerKey) || OWNER_FILTERS[0];
    const q = query.trim().toLowerCase();
    const entries = allObligations(store.contracts, { includeDone: showDone })
      .filter(({ contract, obligation }) => owner.match(obligation)
        && (!q || `${obligation.text} ${contract.title}`.toLowerCase().includes(q)));

    const anyAtAll = allObligations(store.contracts, { includeDone: true }).length > 0;
    if (!anyAtAll) {
      listWrap.append(emptyState({
        icon: 'checklist',
        title: '暂无履约义务',
        sub: '履约义务记录合同双方的付款、交付与通知要求。您可在合同详情页手动添加，或通过 AI 从合同文本中自动提取。',
        action: store.contracts.length
          ? el('a.btn.btn-primary', { href: '#/contracts' }, '选择一份合同')
          : null,
      }));
      return;
    }
    if (!entries.length) {
      listWrap.append(emptyState({
        icon: 'search',
        title: '未找到匹配结果',
        sub: showDone ? '请尝试更换搜索关键词或筛选条件。' : '请尝试更换搜索条件，或勾选“显示已完成”。',
      }));
      return;
    }

    for (const g of GROUPS) {
      const members = entries.filter((e) => groupOf(e) === g.key);
      if (!members.length) continue;
      listWrap.append(el('section.card', {},
        el('div.card-head', {},
          el('div', {},
            el('h2.card-title', {}, `${g.title}（${members.length}）`),
            g.sub && el('p.card-sub', {}, g.sub)
          )
        ),
        el('div.list', {}, members.map(({ contract, obligation }) =>
          obligationRow(contract, obligation, {
            withContract: true,
            onToggle: (done) => {
              store.setObligation(contract.id, obligation.id, { done })
                .catch(() => toast('保存失败，请检查网络连接', { icon: 'wifiOff' }));
            },
            onEdit: () => openObligationForm({ contract, obligation }),
            onDelete: () => removeObligation(contract, obligation),
          })))
      ));
    }
  }

  async function removeObligation(contract, obligation) {
    let removed;
    try {
      removed = await store.deleteObligation(contract.id, obligation.id);
    } catch {
      toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
      return;
    }
    if (!removed) return;
    toast('履约义务已删除', {
      icon: 'trash',
      action: {
        label: '撤销',
        onClick: () => {
          store.restoreObligation(contract.id, removed.obligation, removed.index)
            .catch(() => toast('恢复失败，请检查网络连接', { icon: 'wifiOff' }));
        },
      },
    });
  }

  function render() {
    // Ticking a duty rebuilds this whole list from under the checkbox that
    // did it, so the keyboard has to be put back on it (or on whatever took
    // its place, when completing it moved it out of view).
    preservingFocus(root, () => { renderChips(); renderList(); }, { fallback: '.ob-check' });
  }

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '履约义务'),
        el('p.page-sub', {}, '汇总全部生效中合同的双方履约事项')
      )
    ),
    el('div.toolbar', {},
      el('div.search-wrap', { html: icon('search', 16, 2) }, search),
      chips
    ),
    listWrap
  );

  render();
  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  return root;
}
