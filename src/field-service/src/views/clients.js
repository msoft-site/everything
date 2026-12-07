/** Clients list: stats, search, status and tag filters, sortable table. */
import { h, keepFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app } from '../app.js';
import { pageHeader, stat, searchBox, chips, dataTable, statusPill, emptyState, avatar, moreButton, select } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { setQuery } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { clientName, clientSecondary, formatAddress, matches, primaryEmail, primaryPhone, pluralize } from '../core/format.js';
import { clientStatus } from '../core/status.js';
import { addDays, timeAgo, localDate } from '../core/dates.js';
import { money, rememberSort, saveSort } from './common.js';
import { clientBalance } from '../core/workflow.js';
import { downloadText } from '../core/csv.js';
import { importClientsCSV, exportClientsCSV } from '../core/clients-io.js';

export function render(ctx) {
  const store = app.store;
  const paging = {};
  const state = {
    q: ctx.query.q || '',
    status: ctx.query.status || 'current',
    tag: ctx.query.tag || '',
    sort: rememberSort('clients', { id: 'activity', dir: 'desc' }),
  };

  const header = pageHeader({
    title: '客户',
    actions: [
      moreButton((btn) =>
        openMenu(btn, [
          { label: '从 CSV 导入客户', icon: 'file-up', run: importCSV },
          { label: '导出客户为 CSV', icon: 'file-down', run: exportCSV },
        ]),
      ),
      h('a.btn.primary', { href: '#/clients/new' }, icon('user-plus', 16), '新建客户'),
    ],
  });

  const stats = ctx.live(() => {
    const today = app.today();
    const since = addDays(today, -30);
    const jobs = store.all('jobs');
    const invoices = store.all('invoices');
    const clients = store.all('clients');
    const recent = clients.filter((c) => localDate(c.createdAt) >= since);
    const leads = recent.filter((c) => clientStatus(c, { jobs, invoices }) === 'lead').length;
    const active = clients.filter((c) => clientStatus(c, { jobs, invoices }) === 'client_active').length;
    const owed = clients.reduce((s, c) => s + clientBalance(store, c.id), 0);
    return h(
      'div.stats.list-stats',
      stat({ label: '新增潜在客户', value: String(leads), sub: '近 30 天', onClick: () => setFilter('lead') }),
      stat({ label: '新增客户', value: String(recent.length), sub: '近 30 天' }),
      stat({ label: '活跃客户', value: String(active), sub: '有工单或发票', onClick: () => setFilter('active') }),
      stat({ label: '未结余额', value: money(owed), sub: '所有客户合计', href: '#/invoices?status=open' }),
    );
  }, ['clients', 'jobs', 'invoices', 'payments']);

  const search = searchBox({
    value: state.q,
    placeholder: '搜索姓名、邮箱、电话或地址',
    label: '搜索客户',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      results.draw();
    },
  });

  const filterRow = h('div');
  function setFilter(s) {
    state.status = s;
    setQuery({ status: s === 'current' ? '' : s });
    keepFocus(filterRow, drawFilters);
    results.draw();
  }

  function drawFilters() {
    const jobs = store.all('jobs');
    const invoices = store.all('invoices');
    const counts = { current: 0, lead: 0, active: 0, archived: 0 };
    const tags = new Set();
    for (const c of store.all('clients')) {
      const s = clientStatus(c, { jobs, invoices });
      if (s === 'archived') counts.archived++;
      else {
        counts.current++;
        if (s === 'lead') counts.lead++;
        else counts.active++;
      }
      for (const t of c.tags || []) tags.add(t);
    }
    // A tag from the link that no client has (any more) still filters, so show it.
    if (state.tag) tags.add(state.tag);
    const tagSel = tags.size
      ? select({
          name: 'tag',
          value: state.tag,
          cls: 'sm',
          'aria-label': '按标签筛选',
          options: [{ value: '', label: '全部标签' }, ...[...tags].sort().map((t) => ({ value: t, label: t }))],
          onChange: (e) => {
            state.tag = e.target.value;
            setQuery({ tag: state.tag });
            results.draw();
          },
          style: { width: 'auto', minWidth: '130px' },
        })
      : null;
    filterRow.replaceChildren(
      h(
        'div.row',
        { style: { flexWrap: 'wrap', gap: '10px' } },
        chips({
          label: '客户状态',
          selected: state.status,
          onSelect: setFilter,
          items: [
            { id: 'current', label: '潜在与活跃', count: counts.current },
            { id: 'lead', label: '潜在客户', count: counts.lead },
            { id: 'active', label: '活跃客户', count: counts.active },
            { id: 'archived', label: '已归档', count: counts.archived },
          ],
        }),
        tagSel,
      ),
    );
  }
  drawFilters();

  // One live region for the whole visit: screen readers announce changes to
  // a region already on the page, not a new one swapped in with each redraw.
  const count = h('div.sr-only', { role: 'status' });
  const results = { node: h('div') };
  results.draw = () => {
    const jobs = store.all('jobs');
    const invoices = store.all('invoices');
    const rows = store.all('clients').filter((c) => {
      const s = clientStatus(c, { jobs, invoices });
      if (state.status === 'current' && s === 'archived') return false;
      if (state.status === 'lead' && s !== 'lead') return false;
      if (state.status === 'active' && s !== 'client_active') return false;
      if (state.status === 'archived' && s !== 'archived') return false;
      if (state.tag && !(c.tags || []).includes(state.tag)) return false;
      if (state.q) {
        const hay = [clientName(c), c.company, ...(c.emails || []).map((e) => e.address), ...(c.phones || []).map((p) => p.number), ...(c.properties || []).map((p) => formatAddress(p)), ...(c.tags || [])].join(' ');
        if (!matches(hay, state.q)) return false;
      }
      return true;
    });
    const statusOf = (c) => clientStatus(c, { jobs, invoices });
    const total = store.all('clients').length;
    count.textContent = pluralize(rows.length, '位客户');
    results.node.replaceChildren(
      dataTable({
        caption: '客户',
        rows,
        sort: state.sort,
        onSort: (s) => {
          state.sort = s;
          saveSort('clients', s);
          keepFocus(results.node, results.draw);
        },
        rowHref: (c) => `#/clients/${c.id}`,
        paging,
        pagingKey: JSON.stringify([state.q, state.status, state.tag, state.sort]),
        columns: [
          {
            id: 'name',
            label: '名称',
            sort: (c) => clientName(c).toLowerCase(),
            cls: 'primary-cell',
            render: (c) =>
              h(
                'span.row',
                { style: { gap: '10px' } },
                avatar(clientName(c), { size: 'sm' }),
                h('span', clientName(c), clientSecondary(c) ? h('span.sub', { style: { display: 'block' } }, clientSecondary(c)) : null),
              ),
          },
          { id: 'address', label: '地址', sort: (c) => formatAddress(c.properties?.[0]), render: (c) => h('span.truncate', { style: { display: 'block', maxWidth: '320px' } }, formatAddress(c.properties?.[0]) || h('span.subtle', '无地址')) },
          { id: 'contact', label: '联系方式', render: (c) => h('span.sub', primaryPhone(c) || primaryEmail(c) || '') },
          { id: 'tags', label: '标签', render: (c) => h('span.tags', (c.tags || []).slice(0, 3).map((t) => h('span.tag', t))) },
          { id: 'status', label: '状态', sort: (c) => statusOf(c), render: (c) => statusPill(statusOf(c)) },
          { id: 'activity', label: '最近动态', sort: (c) => c.updatedAt || '', render: (c) => h('span.sub.nowrap', timeAgo(c.updatedAt)) },
        ],
        mobile: (c) =>
          h(
            'a.mobile-row',
            { href: `#/clients/${c.id}` },
            avatar(clientName(c)),
            h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', clientName(c)), h('div.m-sub', formatAddress(c.properties?.[0]) || primaryPhone(c) || primaryEmail(c))),
            h('div.m-end', statusPill(statusOf(c))),
          ),
        empty: total
          ? emptyState({ compact: true, icon: 'search', title: '没有匹配的客户', text: '请尝试更换搜索关键词或筛选条件。', headingLevel: 3 })
          : emptyState({
              icon: 'users',
              title: '添加您的第一位客户',
              text: '客户档案集中保存联系方式、服务地点以及每份报价单、工单和发票的历史记录。',
              actions: [h('a.btn.primary', { href: '#/clients/new' }, icon('user-plus', 16), '新建客户'), h('button.btn', { type: 'button', onClick: importCSV }, icon('file-up', 16), '导入 CSV')],
              headingLevel: 3,
            }),
      }),
    );
  };
  results.draw();
  const unsub = store.subscribe((c) => {
    if (c.has('clients') || c.has('jobs') || c.has('invoices')) {
      keepFocus(filterRow, drawFilters);
      keepFocus(results.node, results.draw);
    }
  });
  ctx.onDispose(unsub);

  function exportCSV() {
    downloadText(`clients-${app.today()}.csv`, exportClientsCSV(store.all('clients')));
  }

  function importCSV() {
    const input = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      const { clients, skipped } = importClientsCSV(await file.text());
      if (!clients.length) {
        toast('该文件中未找到客户数据，请检查是否包含表头行。', { type: 'error' });
        return;
      }
      store.bulkPut('clients', clients);
      toast(`已导入 ${pluralize(clients.length, '位客户')}${skipped ? `，已跳过 ${skipped} 行无姓名或公司的记录` : ''}`);
    });
    document.body.append(input);
    input.click();
  }

  return {
    node: h('div.page', header, stats, h('section.card.list-card', { 'aria-label': '客户列表' }, h('div.toolbar', search, h('div.grow'), filterRow), count, results.node)),
    title: '客户',
  };
}
