import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store, searchContracts } from '../lib/store.js';
import { renewalInfo, needsAttention } from '../lib/dates.js';
import { contractRow, emptyState, renewalLine, rowSubtitle } from '../ui/bits.js';
import { openContractForm } from '../ui/contract-form.js';
import { debounce, joinDot } from '../lib/util.js';

const FILTERS = [
  { key: 'all', label: '全部', match: () => true },
  { key: 'active', label: '生效中', match: (c, info) => c.status === 'active' && info.phase !== 'expired' },
  { key: 'attention', label: '待处理', match: (c, info) => needsAttention(c, info) },
  { key: 'draft', label: '草稿', match: (c) => c.status === 'draft' },
  { key: 'closed', label: '已结束', match: (c, info) => c.status === 'terminated' || (c.status === 'active' && info.phase === 'expired') },
];

export function contractsView() {
  const root = el('div.view');
  let query = '';
  let filterKey = 'all';

  // Each keystroke rebuilds the whole list, which is the expensive half of a
  // search on a large book. Waiting for a pause in the typing turns a word into
  // one render instead of one per letter, and 120ms is under the threshold
  // where a filter starts to feel slow.
  const runSearch = debounce(() => { query = search.value; renderList(); }, 120);
  const search = el('input.input.search-input', {
    type: 'search', placeholder: '搜索合同标题、联系人或标签',
    'aria-label': '搜索合同',
    oninput: runSearch,
  });

  const chips = el('div.chip-row', { role: 'group', 'aria-label': '筛选合同' });
  const listWrap = el('div');

  function renderChips() {
    // Rebuilding drops focus; put keyboard users back on the active chip.
    const hadFocus = chips.contains(document.activeElement);
    clear(chips);
    for (const f of FILTERS) {
      chips.append(el('button.chip', {
        type: 'button',
        className: `chip${f.key === filterKey ? ' active' : ''}`,
        'aria-pressed': String(f.key === filterKey),
        onclick: () => { filterKey = f.key; renderChips(); renderList(); },
      }, f.label));
    }
    if (hadFocus) chips.querySelector('.chip.active')?.focus();
  }

  function renderList() {
    clear(listWrap);
    const contactsById = store.contactsById();
    const filter = FILTERS.find((f) => f.key === filterKey) || FILTERS[0];
    const matches = searchContracts(store.contracts, query, contactsById)
      .map((c) => ({ contract: c, info: renewalInfo(c) }))
      .filter(({ contract, info }) => filter.match(contract, info))
      .sort((a, b) => {
        // Soonest deadline first; undated after, newest first.
        const ad = a.info.daysLeft ?? Infinity;
        const bd = b.info.daysLeft ?? Infinity;
        return ad - bd || b.contract.updatedAt - a.contract.updatedAt;
      });

    if (!store.contracts.length) {
      listWrap.append(emptyState({
        icon: 'scroll',
        title: '暂无合同',
        sub: '添加您的第一份合同，即可开始追踪续约节点与履约义务。',
        action: el('button.btn.btn-primary', { onclick: () => openContractForm() }, '添加合同'),
      }));
      return;
    }
    if (!matches.length) {
      listWrap.append(emptyState({
        icon: 'search',
        title: '未找到匹配结果',
        sub: '请尝试更换搜索关键词或筛选条件。',
      }));
      return;
    }

    listWrap.append(el('div.card', {},
      el('div.list', {}, matches.map(({ contract, info }) => {
        // The map search already built, rather than a scan of every contact per
        // row: the two together were a full pass over the book for each row.
        const contact = contactsById.get(contract.contactId);
        // A live contract's line is its clock; a draft's or a closed one's is
        // its standing, the same words the dashboard rows use. Without the
        // second half an ended contract showed nothing but its counterparty,
        // as if it had no history to speak of.
        const standing = contract.status === 'active'
          ? renewalLine(contract, info) : rowSubtitle(contract, info);
        const bits = joinDot([contact ? (contact.company || contact.name) : null, standing]);
        return contractRow(contract, info, { sub: bits || '无到期日' });
      }))
    ));
  }

  function render() {
    renderChips();
    renderList();
  }

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '合同台账'),
        el('p.page-sub', {}, '集中归档与管理您的所有合同协议')
      ),
      el('button.btn.btn-primary.head-add', {
        html: icon('plus', 16, 2.2),
        onclick: () => openContractForm(),
      }, ' 新建合同')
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
