/** Activities: every time, expense, and flat fee entry, with filters, totals, and bulk edits. */
import '../styles/billing.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, meId } from '../app.js';
import { pageHeader, segmented, searchBox, select, dataTable, emptyState, textInput, pill, field } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { matterLink, userChip, moneyCell, matterPicker, rememberSort, saveSort } from './common.js';
import { openActivityDialog } from './dialogs.js';
import { activityAmount } from '../core/finance.js';
import { filterActivities, activityTotals, activityBillingState, shiftRange } from '../core/billing-ops.js';
import { formatHoursDecimal } from '../core/duration.js';
import { formatMoney } from '../core/money.js';
import { formatDate, namedRange, RANGE_OPTIONS } from '../core/dates.js';
import { categoryName } from '../core/settings.js';
import { matterLabel } from '../core/format.js';
import { downloadCsv } from '../core/csv.js';

const KIND_ICON = { time: 'clock', expense: 'receipt', flat: 'dollar' };
const KIND_LABEL = { time: '工时', expense: '费用', flat: '固定费用' };

export function render(ctx) {
  const store = app.store;
  const s = () => app.settings();
  const q = ctx.query;
  const state = {
    kind: ['time', 'expense', 'flat'].includes(q.kind) ? q.kind : 'all',
    range: q.from || q.to ? 'custom' : q.range || 'month',
    from: q.from || '',
    to: q.to || '',
    user: q.user ?? '',
    billed: ['unbilled', 'billed', 'nonbillable'].includes(q.billed) ? q.billed : 'all',
    matterId: q.matter || '',
    q: q.q || '',
  };
  if (state.range !== 'custom') applyPreset(state.range);

  function applyPreset(name) {
    const r = namedRange(name, app.today(), s().weekStart);
    state.from = r ? r[0] : '';
    state.to = r ? r[1] : '';
  }

  const addBtn = h(
    'div.btn-group',
    h('button.btn.primary', { type: 'button', onClick: () => openActivityDialog({ kind: 'time', matterId: state.matterId }) }, icon('plus', 16), '添加记录'),
    h('button.btn.primary', { type: 'button', 'aria-label': '选择记录类型', onClick: (e) => openAddMenu(e.currentTarget) }, icon('chevron-down', 16)),
  );
  function openAddMenu(anchor) {
    openMenu(
      anchor,
      ['time', 'expense', 'flat'].map((k) => ({ label: `${KIND_LABEL[k]}记录`, icon: KIND_ICON[k], run: () => openActivityDialog({ kind: k, matterId: state.matterId }) })),
      { align: 'end', label: '新建记录' },
    );
  }

  const header = pageHeader({ title: '工时与费用', actions: [addBtn] });

  // ---- Toolbar ----
  const kindSeg = segmented({
    label: '记录类型',
    value: state.kind,
    items: [
      { value: 'all', label: '全部' },
      { value: 'time', label: '工时', icon: 'clock' },
      { value: 'expense', label: '费用', icon: 'receipt' },
      { value: 'flat', label: '固定费用', icon: 'dollar' },
    ],
    onChange: (v) => {
      state.kind = v;
      setQuery({ kind: v === 'all' ? '' : v });
      refresh();
    },
  });
  const rangeSel = select({ name: 'range', 'aria-label': '日期范围', value: state.range, options: [...RANGE_OPTIONS, { value: 'custom', label: '自定义范围' }] });
  const fromI = textInput({ name: 'from', type: 'date', value: state.from, 'aria-label': '开始日期' });
  const toI = textInput({ name: 'to', type: 'date', value: state.to, 'aria-label': '结束日期' });
  const prevBtn = h('button.icon-btn.bordered', { type: 'button', 'aria-label': '上一周期', title: '上一周期', onClick: () => step(-1) }, icon('chevron-left', 16));
  const nextBtn = h('button.icon-btn.bordered', { type: 'button', 'aria-label': '下一周期', title: '下一周期', onClick: () => step(1) }, icon('chevron-right', 16));
  rangeSel.addEventListener('change', () => {
    state.range = rangeSel.value;
    if (state.range !== 'custom') applyPreset(state.range);
    syncRange();
    refresh();
  });
  for (const el of [fromI, toI])
    el.addEventListener('change', () => {
      state.range = 'custom';
      state.from = fromI.value;
      state.to = toI.value;
      syncRange();
      refresh();
    });
  function step(dir) {
    const r = shiftRange(state.from, state.to, dir);
    if (!r) return;
    [state.from, state.to] = r;
    state.range = 'custom';
    syncRange();
    refresh();
  }
  function syncRange() {
    rangeSel.value = state.range;
    fromI.value = state.from;
    toI.value = state.to;
    const can = !!(state.from && state.to);
    prevBtn.disabled = !can;
    nextBtn.disabled = !can;
    setQuery(state.range === 'custom' ? { range: '', from: state.from, to: state.to } : { range: state.range === 'month' ? '' : state.range, from: '', to: '' });
  }

  const userSel = select({
    name: 'user',
    'aria-label': '律所用户',
    value: state.user,
    options: [{ value: '', label: '全部人员' }, { value: 'me', label: '我' }, ...lookup.activeUsers().map((u) => ({ value: u.id, label: u.name }))],
  });
  userSel.addEventListener('change', () => {
    state.user = userSel.value;
    setQuery({ user: state.user });
    refresh();
  });
  const billedSel = select({
    name: 'billed',
    'aria-label': '开票状态',
    value: state.billed,
    options: [
      { value: 'all', label: '全部开票状态' },
      { value: 'unbilled', label: '未开票' },
      { value: 'billed', label: '已开票' },
      { value: 'nonbillable', label: '不可计费' },
    ],
  });
  billedSel.addEventListener('change', () => {
    state.billed = billedSel.value;
    setQuery({ billed: state.billed === 'all' ? '' : state.billed });
    refresh();
  });
  const matterF = matterPicker({
    name: 'matterFilter',
    value: state.matterId,
    label: '按案件筛选',
    placeholder: '全部案件',
    onChange: (id) => {
      state.matterId = id;
      setQuery({ matter: id });
      refresh();
    },
  });
  matterF.classList.add('toolbar-picker');
  const search = searchBox({
    value: state.q,
    placeholder: '搜索描述',
    label: '搜索记录',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      refresh();
    },
  });

  // ---- Table ----
  const bulk = h('div.bulk-bar', { hidden: true });
  const columns = [
    {
      id: 'type',
      label: '类型',
      srLabel: '类型',
      width: '56px',
      fixed: true,
      render: (a) => h('span.kind-icon', { title: KIND_LABEL[a.kind], 'data-kind': a.kind }, icon(KIND_ICON[a.kind] || 'clock', 15), h('span.sr-only', KIND_LABEL[a.kind])),
      sort: (a) => a.kind,
    },
    { id: 'date', label: '日期', width: '112px', render: (a) => formatDate(a.date), sort: (a) => a.date },
    {
      id: 'hours',
      label: '工时',
      align: 'r',
      width: '80px',
      render: (a) => (a.kind === 'time' ? h('span.num', formatHoursDecimal(a.minutes, 1)) : h('span.subtle', '')),
      sort: (a) => (a.kind === 'time' ? a.minutes : -1),
    },
    {
      id: 'description',
      label: '描述',
      fixed: true,
      width: '28%',
      render: (a) => h('button.cell-btn', { type: 'button', 'data-act': a.id, title: a.description || '编辑记录' }, a.description || h('span.subtle', '无描述')),
      sort: (a) => a.description || '',
    },
    { id: 'matter', label: '案件', render: (a) => (a.matterId ? matterLink(a.matterId) : h('span.subtle', '无案件')), sort: (a) => lookup.matter(a.matterId)?.displayNumber || '' },
    { id: 'category', label: '类别', render: (a) => categoryName(s(), a.categoryId), sort: (a) => categoryName(s(), a.categoryId) },
    { id: 'user', label: '人员', render: (a) => userChip(a.userId), sort: (a) => lookup.userName(a.userId) },
    {
      id: 'rate',
      label: '费率/单价',
      align: 'r',
      render: (a) => (a.kind === 'time' ? h('span.num', `${formatMoney(a.rateCents)}/时`) : a.kind === 'expense' ? h('span.num', `${a.qty ?? 1} × ${formatMoney(a.priceCents)}`) : ''),
      sort: (a) => a.rateCents || a.priceCents || 0,
    },
    { id: 'amount', label: '金额', align: 'r', render: (a) => moneyCell(activityAmount(a)), sort: (a) => activityAmount(a) },
    { id: 'billing', label: '开票状态', render: billingCell, sort: (a) => activityBillingState(a) },
  ];

  const table = dataTable({
    caption: '工时与费用',
    columns,
    columnsKey: 'activities',
    sort: rememberSort('activities', { id: 'date', dir: 'desc' }),
    onSort: (v) => saveSort('activities', v),
    selectable: true,
    onSelectionChange: drawBulk,
    mobile: (a) =>
      h(
        'button.list-item.list-btn',
        { type: 'button', onClick: () => openActivityDialog({ activity: a }) },
        h('span.kind-icon', { 'data-kind': a.kind }, icon(KIND_ICON[a.kind], 15)),
        h(
          'span.grow',
          h('span.title.truncate', a.description || KIND_LABEL[a.kind]),
          h('span.sub', [formatDate(a.date), a.kind === 'time' ? `${formatHoursDecimal(a.minutes, 1)} 小时` : '', lookup.matter(a.matterId)?.displayNumber || ''].filter(Boolean).join(' · ')),
        ),
        h('span.num.strong', formatMoney(activityAmount(a))),
      ),
    empty: () =>
      store.all('activities').length
        ? emptyState({ compact: true, icon: 'search', title: '没有匹配的记录', text: '请尝试调整日期范围或筛选条件。', headingLevel: 3 })
        : emptyState({
            icon: 'clock',
            title: '暂无记录',
            text: '追踪每一分钟的工时与每一笔代垫费用。您可使用顶部计时器或点击按钮手动添加。',
            actions: [h('button.btn.primary', { type: 'button', onClick: () => openActivityDialog({ kind: 'time' }) }, icon('plus', 16), '添加工时记录')],
            headingLevel: 3,
          }),
    footer: (rows) => {
      const t = activityTotals(rows);
      return [
        h('span', '共 ', h('strong', String(t.count)), ' 条记录'),
        h('span', '可计费 ', h('strong', `${formatHoursDecimal(t.billableMinutes, 1)} 小时`)),
        h('span', '不可计费 ', h('strong', `${formatHoursDecimal(t.nonBillableMinutes, 1)} 小时`)),
        h('span', '可计费金额 ', h('strong', formatMoney(t.billableAmount))),
      ];
    },
  });
  table.node.classList.add('act-table');
  // Clicking anywhere on a row opens the entry.
  table.node.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn) return edit(btn.dataset.act);
    if (e.target.closest('a, button, input, label, select')) return;
    const tr = e.target.closest('tbody tr');
    const id = tr?.querySelector('[data-act]')?.dataset.act;
    if (id) edit(id);
  });
  function edit(id) {
    const a = store.get('activities', id);
    if (a) openActivityDialog({ activity: a });
  }

  function billingCell(a) {
    const st = activityBillingState(a);
    if (st === 'nonbillable') return pill('不可计费', 'neutral');
    if (st === 'unbilled') return pill('未开票', 'warning');
    const b = store.get('bills', a.billId);
    return b ? h('a.pill.success.pill-link', { href: `#/bills/${b.id}` }, b.status === 'draft' ? `草稿 #${b.number}` : `账单 #${b.number}`) : pill('已开票', 'success');
  }

  function rows() {
    const me = meId();
    return filterActivities(store.all('activities'), {
      kind: state.kind,
      from: state.from,
      to: state.to,
      userId: state.user === 'me' ? me || '__none' : state.user,
      billed: state.billed,
      matterId: state.matterId,
      q: state.q,
      textOf: (a) => `${a.description || ''} ${categoryName(s(), a.categoryId)} ${lookup.matter(a.matterId)?.displayNumber || ''}`,
    });
  }

  function drawBulk(sel) {
    bulk.hidden = !sel.size;
    if (!sel.size) return;
    const chosen = [...sel].map((id) => store.get('activities', id)).filter(Boolean);
    // Redrawn on every refresh, so keep keyboard focus on the same button.
    const focused = bulk.contains(document.activeElement) ? document.activeElement.textContent : null;
    bulk.replaceChildren(
      h('span', `已选择 ${sel.size} 项`),
      h('div.spacer'),
      h('button.btn.sm', { type: 'button', onClick: () => setBillable(chosen, true) }, '设为可计费'),
      h('button.btn.sm', { type: 'button', onClick: () => setBillable(chosen, false) }, '设为不可计费'),
      h('button.btn.sm', { type: 'button', onClick: () => changeMatter(chosen) }, icon('briefcase', 15), '更改案件'),
      h('button.btn.sm', { type: 'button', onClick: () => exportCsv(chosen) }, icon('download', 15), '导出'),
      h('button.btn.sm.danger-text', { type: 'button', onClick: () => bulkDelete(chosen) }, icon('trash', 15), '删除'),
      h('button.btn.sm.ghost', { type: 'button', onClick: () => table.clearSelection() }, '清除'),
    );
    if (focused !== null) ([...bulk.querySelectorAll('button')].find((x) => x.textContent === focused) || bulk.querySelector('button'))?.focus();
  }

  /** Current copies of the entries, split into unbilled and billed. */
  function splitBilled(list) {
    const cur = list.map((a) => store.get('activities', a.id)).filter(Boolean);
    const free = cur.filter((a) => !a.billId);
    return { free, billed: cur.length - free.length };
  }

  function setBillable(list, billable) {
    const { free, billed } = splitBilled(list);
    for (const a of free) store.patch('activities', a.id, { billable });
    toast(
      `已将 ${free.length} 条记录设为${billable ? '可计费' : '不可计费'}${billed ? `。另有 ${billed} 条已开票记录保持不变。` : ''}`,
    );
    table.clearSelection();
  }

  function changeMatter(list) {
    const { free, billed } = splitBilled(list);
    if (!free.length) return toast('这些记录均已关联账单，请先将其从账单中移除。', { type: 'info' });
    const picker = matterPicker({ value: '', required: true });
    openDialog({
      title: `移动 ${free.length} 条记录`,
      subtitle: billed ? `另有 ${billed} 条已开票记录将保留在原案件中。` : null,
      body: h('div.stack', field('目标案件', picker, { required: true })),
      footer: ({ close }) => [
        h('div.spacer'),
        h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
        h(
          'button.btn.primary',
          {
            type: 'button',
            onClick: () => {
              if (!picker.value) {
                picker.input.setAttribute('aria-invalid', 'true');
                return picker.input.focus();
              }
              // Entries billed while the dialog was open stay where they are.
              for (const a of splitBilled(free).free) store.patch('activities', a.id, { matterId: picker.value });
              toast(`已移至 ${matterLabel(lookup.matter(picker.value))}`);
              table.clearSelection();
              close();
            },
          },
          '移动记录',
        ),
      ],
    });
  }

  async function bulkDelete(list) {
    const { free, billed } = splitBilled(list);
    if (!free.length) return toast('已关联账单的记录无法在此删除，请先将其从账单中移除。', { type: 'info', duration: 6000 });
    const ok = await confirmDialog({
      title: `删除 ${free.length} 条记录？`,
      message: billed ? `将保留 ${billed} 条已开票记录。删除后您可以立即撤销。` : '删除后您可以立即撤销。',
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return;
    // An entry may have been billed while the question was open.
    const { free: now } = splitBilled(free);
    if (!now.length) return;
    store.bulkRemove(
      'activities',
      now.map((a) => a.id),
    );
    table.clearSelection();
    toast(`已删除 ${now.length} 条记录`, { action: { label: '撤销', run: () => now.forEach((a) => store.restore('activities', a)) } });
  }

  function exportCsv(list) {
    const head = ['日期', '类型', '工时（小时）', '描述', '案件', '委托人', '类别', '人员', '费率', '数量', '单价', '金额', '是否可计费', '账单编号'];
    const out = list.map((a) => {
      const m = lookup.matter(a.matterId);
      return [
        a.date,
        KIND_LABEL[a.kind],
        a.kind === 'time' ? formatHoursDecimal(a.minutes) : '',
        a.description || '',
        m?.displayNumber || '',
        m ? lookup.contactName(m.clientId) : '',
        categoryName(s(), a.categoryId),
        lookup.userName(a.userId),
        a.kind === 'time' ? (a.rateCents / 100).toFixed(2) : '',
        a.kind === 'expense' ? (a.qty ?? 1) : '',
        a.kind === 'expense' ? (a.priceCents / 100).toFixed(2) : '',
        (activityAmount(a) / 100).toFixed(2),
        a.billable === false ? '否' : '是',
        store.get('bills', a.billId)?.number ?? '',
      ];
    });
    downloadCsv(`activities-${state.from || 'all'}-${state.to || app.today()}.csv`, [head, ...out]);
  }

  function refresh() {
    table.setRows(rows());
    // Rows a filter hides leave the selection; redraw the bulk bar to match.
    drawBulk(table.selected);
  }
  syncRange();
  refresh();
  ctx.watch(['activities', 'matters', 'bills', 'users', 'settings'], refresh);

  return {
    title: '工时与费用',
    node: h(
      'div.page.fill',
      header,
      h(
        'section.card.list-card',
        { 'aria-label': '工时与费用记录' },
        h('div.toolbar', kindSeg, h('div.range-group', { role: 'group', 'aria-label': '日期范围' }, prevBtn, rangeSel, fromI, h('span.subtle', { 'aria-hidden': 'true' }, '至'), toI, nextBtn)),
        h(
          'div.toolbar',
          search,
          matterF,
          userSel,
          billedSel,
          h('div.spacer'),
          table.columnsButton(),
          h('button.btn', { type: 'button', onClick: () => exportCsv(table.rows) }, icon('download', 16), h('span.hide-sm', '导出')),
        ),
        bulk,
        table.node,
      ),
    ),
  };
}
