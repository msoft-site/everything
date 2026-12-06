/** Matters list: status tabs, filters, column chooser, bulk actions, export. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, navTabs, segmented, searchBox, select, dataTable, emptyState } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { matterStatusPill, userChip, contactLink, moneyCell, financialsFor, rememberSort, saveSort } from './common.js';
import { matches } from '../core/format.js';
import { formatDate, diffDays } from '../core/dates.js';
import { practiceAreaName, stageName } from '../core/settings.js';
import { downloadCsv } from '../core/csv.js';
import { formatHoursDecimal } from '../core/duration.js';

export function render(ctx) {
  const store = app.store;
  const s = () => app.settings();
  const state = {
    status: ctx.query.status || 'open',
    q: ctx.query.q || '',
    area: ctx.query.area || '',
    resp: ctx.query.resp || '',
  };

  const header = pageHeader({
    title: '案件卷宗',
    actions: [
      h('button.btn', { type: 'button', 'aria-label': '利益冲突检索', onClick: () => import('./dialogs.js').then((m) => m.openConflictCheck()) }, icon('shield-check', 16), h('span.hide-sm', '利益冲突检索')),
      h('a.btn.primary', { href: '#/matters/new' }, icon('plus', 16), '新建案件'),
    ],
    tabs: navTabs(
      [
        { href: '#/matters', label: '案件列表', current: true },
        { href: '#/matters/stages', label: '阶段看板' },
      ],
      '案件视图',
    ),
  });

  const statusWrap = h('div');
  const bulk = h('div.bulk-bar', { hidden: true });
  const areaSel = select({
    name: 'area',
    value: state.area,
    'aria-label': '业务领域',
    options: [{ value: '', label: '全部业务领域' }, ...s().practiceAreas.map((p) => ({ value: p.id, label: p.name }))],
  });
  areaSel.addEventListener('change', () => {
    state.area = areaSel.value;
    setQuery({ area: state.area });
    refresh();
  });
  const respSel = select({
    name: 'resp',
    value: state.resp,
    'aria-label': '主办律师',
    options: [{ value: '', label: '全部负责人' }, { value: 'me', label: '我负责的' }, ...lookup.activeUsers().map((u) => ({ value: u.id, label: u.name }))],
  });
  respSel.addEventListener('change', () => {
    state.resp = respSel.value;
    setQuery({ resp: state.resp });
    refresh();
  });

  const today = app.today();
  const columns = [
    {
      id: 'matter',
      label: '案件',
      fixed: true,
      width: '30%',
      render: (m) => h('span.matter-cell', h('span.matter-num', m.displayNumber), h('span.truncate', m.description)),
      sort: (m) => m.number,
    },
    { id: 'client', label: '委托人', render: (m) => contactLink(m.clientId), sort: (m) => lookup.contactName(m.clientId) },
    { id: 'responsible', label: '主办律师', render: (m) => userChip(m.responsibleId), sort: (m) => lookup.userName(m.responsibleId) },
    { id: 'originating', label: '案源律师', hidden: true, render: (m) => (m.originatingId ? userChip(m.originatingId) : ''), sort: (m) => lookup.userName(m.originatingId) },
    { id: 'area', label: '业务领域', render: (m) => practiceAreaName(s(), m.practiceAreaId), sort: (m) => practiceAreaName(s(), m.practiceAreaId) },
    { id: 'stage', label: '阶段', render: (m) => stageName(s(), m.practiceAreaId, m.stageId), sort: (m) => stageName(s(), m.practiceAreaId, m.stageId) },
    { id: 'status', label: '状态', render: (m) => matterStatusPill(m.status), sort: (m) => m.status },
    { id: 'open', label: '立案日期', render: (m) => formatDate(m.openDate), sort: (m) => m.openDate },
    {
      id: 'sol',
      label: '诉讼时效',
      hidden: true,
      render: (m) => {
        if (!m.solDate) return '';
        const d = diffDays(today, m.solDate);
        return m.solSatisfied ? h('span.subtle', '已满足') : h(`span${d <= 30 ? '.text-danger' : ''}`, formatDate(m.solDate));
      },
      sort: (m) => (m.solSatisfied ? '' : m.solDate),
    },
    { id: 'wip', label: '未开票金额', align: 'r', render: (m) => moneyCell(financialsFor(m).wip, { muted: true }), sort: (m) => financialsFor(m).wip },
    { id: 'outstanding', label: '未结余额', align: 'r', render: (m) => moneyCell(financialsFor(m).outstanding, { muted: true }), sort: (m) => financialsFor(m).outstanding },
    {
      id: 'trust',
      label: '托管余额',
      align: 'r',
      render: (m) => {
        const f = financialsFor(m);
        return f.trustLow ? h('span.num.text-warning', { title: '低于托管最低余额' }, moneyCell(f.trust)) : moneyCell(f.trust, { muted: true });
      },
      sort: (m) => financialsFor(m).trust,
    },
    {
      id: 'tags',
      label: '标签',
      hidden: true,
      render: (m) =>
        h(
          'span.tags',
          (m.tags || []).map((t) => h('span.tag.static', t)),
        ),
      sort: (m) => (m.tags || []).join(','),
    },
  ];

  const table = dataTable({
    caption: '案件卷宗',
    columns,
    columnsKey: 'matters',
    sort: rememberSort('matters', { id: 'matter', dir: 'desc' }),
    onSort: (v) => saveSort('matters', v),
    rowHref: (m) => `#/matters/${m.id}`,
    selectable: true,
    onSelectionChange: drawBulk,
    mobile: (m) =>
      h(
        'a.list-item',
        { href: `#/matters/${m.id}` },
        h(
          'span.grow',
          h('span.title', h('span.matter-num', m.displayNumber), ' ', m.description),
          h('span.sub', [lookup.contactName(m.clientId), practiceAreaName(s(), m.practiceAreaId)].filter(Boolean).join(' · ')),
        ),
        matterStatusPill(m.status),
      ),
    empty: () =>
      store.all('matters').length
        ? emptyState({ compact: true, icon: 'search', title: '没有匹配的案件', text: '请尝试调整搜索词、状态或筛选条件。', headingLevel: 3 })
        : emptyState({
            icon: 'briefcase',
            title: '暂无案件',
            text: '案件包含委托事项的所有信息：工时、账单、托管资金、任务、日程和文档。',
            actions: [h('a.btn.primary', { href: '#/matters/new' }, icon('plus', 16), '新建案件')],
            headingLevel: 3,
          }),
    footer: (rows) => {
      let wip = 0;
      let out = 0;
      let trust = 0;
      for (const m of rows) {
        const f = financialsFor(m);
        wip += f.wip;
        out += f.outstanding;
        trust += f.trust;
      }
      return [
        h('span', '共 ', h('strong', String(rows.length)), ' 个案件'),
        h('span', '未开票 ', h('strong', moneyCell(wip))),
        h('span', '未结余额 ', h('strong', moneyCell(out))),
        h('span', '托管余额 ', h('strong', moneyCell(trust))),
      ];
    },
  });

  function rows() {
    const me = app.me()?.id;
    return store.all('matters').filter((m) => {
      if (state.status !== 'all' && m.status !== state.status) return false;
      if (state.area && m.practiceAreaId !== state.area) return false;
      if (state.resp && m.responsibleId !== (state.resp === 'me' ? me : state.resp)) return false;
      if (state.q && !matches(`${m.displayNumber} ${m.description} ${lookup.contactName(m.clientId)} ${m.clientRef || ''} ${(m.tags || []).join(' ')}`, state.q)) return false;
      return true;
    });
  }

  function drawStatus() {
    const all = store.all('matters');
    const count = (st) => all.filter((m) => m.status === st).length;
    statusWrap.replaceChildren(
      segmented({
        label: '案件状态',
        value: state.status,
        items: [
          { value: 'all', label: '全部', count: all.length },
          { value: 'open', label: '在办', count: count('open') },
          { value: 'pending', label: '待处理', count: count('pending') },
          { value: 'closed', label: '已结案', count: count('closed') },
        ],
        onChange: (v) => {
          state.status = v;
          setQuery({ status: v === 'open' ? '' : v });
          table.clearSelection();
          showRows();
        },
      }),
    );
  }

  function drawBulk(sel) {
    bulk.hidden = !sel.size;
    if (!sel.size) return;
    const chosen = () => [...sel].map((id) => store.get('matters', id)).filter(Boolean);
    // Redrawn on every refresh, so keep keyboard focus on the same button.
    const focused = bulk.contains(document.activeElement) ? document.activeElement.textContent : null;
    const statusLabels = { open: '在办', pending: '待处理', closed: '已结案' };
    bulk.replaceChildren(
      h('span', `已选择 ${sel.size} 项`),
      h('div.spacer'),
      h('button.btn.sm', { type: 'button', onClick: () => exportCsv(chosen()) }, icon('download', 15), '导出'),
      h(
        'button.btn.sm',
        {
          type: 'button',
          onClick: (e) =>
            openMenu(e.currentTarget, [{ heading: '更改状态' }, ...['open', 'pending', 'closed'].map((st) => ({ label: statusLabels[st], run: () => bulkStatus(chosen(), st) }))]),
        },
        '更改状态',
        icon('chevron-down', 14),
      ),
      h('button.btn.sm.ghost', { type: 'button', onClick: () => table.clearSelection() }, '清除'),
    );
    if (focused !== null) ([...bulk.querySelectorAll('button')].find((x) => x.textContent === focused) || bulk.querySelector('button'))?.focus();
  }

  /** Like closing one matter, say what is still unsettled on the ones being closed. */
  function closeWarning(list) {
    const open = list.filter((m) => m.status !== 'closed');
    const n = (test) => open.filter((m) => test(financialsFor(m))).length;
    const [held, unbilled, owed] = [n((f) => f.trust > 0), n((f) => f.wip > 0), n((f) => f.outstanding > 0)];
    const warn = [
      held ? `有 ${held} 个案件仍持有托管资金` : '',
      unbilled ? `有 ${unbilled} 个案件存在未开票工作` : '',
      owed ? `有 ${owed} 个案件存在未结余额` : '',
    ].filter(Boolean);
    return warn.length ? `${warn.join('，')}。您仍可结案，后续也可随时重新打开。` : '已结案的案件仍可检索，且可随时重新打开。';
  }

  async function bulkStatus(list, status) {
    if (
      status === 'closed' &&
      !(await confirmDialog({
        title: `确定结案这 ${list.length} 个案件吗？`,
        message: closeWarning(list),
        confirmLabel: '结案',
      }))
    )
      return;
    const t = app.today();
    for (const m of list) store.patch('matters', m.id, { status, closedDate: status === 'closed' ? m.closedDate || t : '', pendingDate: status === 'pending' ? m.pendingDate || t : m.pendingDate });
    toast(`已更新 ${list.length} 个案件`);
    table.clearSelection();
  }

  function exportCsv(list) {
    const head = [
      '案件编号',
      '案件描述',
      '委托人',
      '状态',
      '业务领域',
      '阶段',
      '主办律师',
      '案源律师',
      '立案日期',
      '结案日期',
      '计费方式',
      '未开票金额',
      '未开票工时',
      '未结余额',
      '托管余额',
    ];
    const rowsOut = list.map((m) => {
      const f = financialsFor(m);
      return [
        m.displayNumber,
        m.description,
        lookup.contactName(m.clientId),
        m.status === 'closed' ? '已结案' : m.status === 'pending' ? '待处理' : '在办',
        practiceAreaName(s(), m.practiceAreaId),
        stageName(s(), m.practiceAreaId, m.stageId),
        lookup.userName(m.responsibleId),
        lookup.userName(m.originatingId),
        m.openDate,
        m.closedDate || '',
        m.billing?.method === 'flat' ? '固定收费' : m.billing?.method === 'contingency' ? '风险代理' : m.billing?.method === 'hourly' ? '按小时计费' : '',
        (f.wip / 100).toFixed(2),
        formatHoursDecimal(f.wipMinutes),
        (f.outstanding / 100).toFixed(2),
        (f.trust / 100).toFixed(2),
      ];
    });
    downloadCsv(`matters-${app.today()}.csv`, [head, ...rowsOut]);
  }

  const search = searchBox({
    value: state.q,
    placeholder: '搜索案件',
    label: '搜索案件',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      showRows();
    },
  });

  // Rows that leave the list also leave the selection, so redraw the bulk bar.
  function showRows() {
    table.setRows(rows());
    drawBulk(table.selected);
  }

  function refresh() {
    drawStatus();
    showRows();
  }
  refresh();
  ctx.watch(['matters', 'contacts', 'activities', 'bills', 'payments', 'transactions', 'users', 'settings'], refresh);

  const exportBtn = h('button.btn', { type: 'button', 'aria-label': '导出', onClick: () => exportCsv(table.rows) }, icon('download', 16), h('span.hide-sm', '导出'));

  return {
    title: '案件卷宗',
    node: h(
      'div.page.fill',
      header,
      h('section.card.list-card', { 'aria-label': '案件列表' }, h('div.toolbar', statusWrap, search, h('div.spacer'), areaSel, respSel, table.columnsButton(), exportBtn), bulk, table.node),
    ),
  };
}
