/** Products and services. */
import { el, swap } from '../ui/dom.js';
import { dataTable, sortRows } from '../ui/table.js';
import { amountNode } from '../ui/format.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/dialog.js';
import { pageHead, splitButton, searchBox, emptyState, viewState } from './page.js';
import { store } from '../lib/store.js';
import { openItemForm } from '../forms/item.js';
import { openImport } from './importer.js';
import { setQuery } from '../ui/router.js';

export function renderItems(main, route) {
  const st = viewState('items', { q: '', show: 'active', sort: { key: 'name', dir: 'asc' } });
  if (route.query.edit) {
    const it = store.item(route.query.edit);
    setQuery({ edit: null });
    if (it) setTimeout(() => openItemForm({ item: it }));
  }
  const q = st.q.trim().toLowerCase();
  let rows = store.itemsList({ includeInactive: st.show !== 'active' }).filter((i) => st.show !== 'inactive' || i.active === false);
  if (q) rows = rows.filter((i) => `${i.name} ${i.sku || ''} ${i.desc || ''}`.toLowerCase().includes(q));
  const used = new Map();
  for (const t of store.txns.values()) for (const l of t.lines || []) if (l.itemId) used.set(l.itemId, (used.get(l.itemId) || 0) + 1);
  const columns = [
    { key: 'name', label: '名称', primary: true, render: (i) => el('div', {}, el('div.cell-main', {}, i.name, i.active === false ? el('span.badge', { style: { marginLeft: '8px' } }, '已停用') : null), i.desc ? el('div.cell-sub.truncate', { style: { maxWidth: '420px' } }, i.desc) : null), sortValue: (i) => i.name.toLowerCase() },
    { key: 'sku', label: 'SKU 编码', hideMobile: true, render: (i) => i.sku || '', sortValue: (i) => i.sku || '' },
    { key: 'kind', label: '类型', render: (i) => (i.kind === 'nonInventory' ? '非库存商品' : '服务'), sortValue: (i) => i.kind },
    { key: 'income', label: '收入科目', hideMobile: true, render: (i) => store.accountName(i.incomeAccountId), sortable: false },
    { key: 'price', label: '销售单价', align: 'right', amount: true, render: (i) => amountNode(i.price || 0), sortValue: (i) => i.price || 0 },
    { key: 'cost', label: '采购成本', align: 'right', hideMobile: true, render: (i) => (i.purchased ? amountNode(i.cost || 0) : ''), sortValue: (i) => i.cost || 0 },
    { key: 'tax', label: '应税', hideMobile: true, render: (i) => (i.taxable ? '是' : ''), sortable: false },
    {
      key: 'action', label: '操作', srLabel: '操作', className: 'actions-cell', sortable: false,
      render: (i) => el('button.row-link', {
        type: 'button',
        onclick: async () => {
          if (used.has(i.id)) {
            store.saveItem({ ...i, active: i.active === false });
            toast(i.active === false ? '已启用' : '已停用');
          } else if (await confirmDialog({ title: `确定要删除“${i.name}”吗？`, message: '该项目尚未在任何交易中使用。', confirmLabel: '删除', danger: true })) {
            store.remove('items', i.id);
            toast('已删除');
          }
        },
      }, used.has(i.id) ? (i.active === false ? '启用' : '停用') : '删除'),
    },
  ];
  rows = sortRows(rows, columns, st.sort);
  const table = dataTable({
    columns, rows, ariaLabel: '商品与服务',
    sort: st.sort, onSort: (s) => { st.sort = s; renderItems(main, { ...route, query: {} }); },
    onRowClick: (i) => openItemForm({ item: i }),
    empty: emptyState({ iconName: 'item', title: q ? '无匹配结果' : '暂无商品或服务', text: '预先保存您销售的商品或服务，开具发票时即可一键带出。', action: q ? null : el('button.btn.btn-primary', { type: 'button', onclick: () => openItemForm() }, '新建商品或服务') }),
  });
  swap(main, el('div.page', {},
    pageHead({ title: '商品与服务', crumbs: [['销售应收', 'sales'], ['商品与服务']], actions: [splitButton('新建', () => openItemForm(), [{ label: '从 CSV 导入', icon: 'upload', onClick: () => openImport('items') }])] }),
    el('div.toolbar', {},
      searchBox({ value: st.q, placeholder: '按名称或 SKU 搜索', label: '搜索商品与服务', onInput: (v) => { st.q = v; renderItems(main, { ...route, query: {} }); main.querySelector('input[type="search"]')?.focus(); } }),
      el('select.select', { 'aria-label': '筛选状态', onchange: (e) => { st.show = e.target.value; renderItems(main, { ...route, query: {} }); } },
        ...[['active', '启用中'], ['all', '全部'], ['inactive', '已停用']].map(([v, l]) => el('option', { value: v, selected: st.show === v }, l)))),
    table.root));
}
