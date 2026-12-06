/** Communication logs across the firm: calls, emails, meetings, internal messages. */
import '../styles/contacts.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, segmented, searchBox, select, dataTable, emptyState } from '../ui/components.js';
import { setQuery } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { rememberSort, saveSort } from './common.js';
import { commColumns, commMobile, KIND_META } from './comms-table.js';
import { matches, matterLabel } from '../core/format.js';
import { namedRange, RANGE_OPTIONS } from '../core/dates.js';
import { formatHoursDecimal } from '../core/duration.js';
import { downloadCsv } from '../core/csv.js';

const KINDS = ['all', 'phone', 'email', 'meeting', 'message'];

export function render(ctx) {
  const store = app.store;
  const state = {
    kind: KINDS.includes(ctx.query.kind) ? ctx.query.kind : 'all',
    range: RANGE_OPTIONS.some((r) => r.value === ctx.query.range) ? ctx.query.range : 'all',
    user: ctx.query.user || '',
    q: ctx.query.q || '',
  };

  const logBtn = h('button.btn.primary', { type: 'button' }, icon('plus', 16), '记录沟通', icon('chevron-down', 14));
  logBtn.addEventListener('click', async () => {
    const { LOG_KINDS, openLogDialog } = await import('./dialogs.js');
    openMenu(
      logBtn,
      LOG_KINDS.map((k) => ({ label: k.label, icon: k.icon, run: () => openLogDialog({ kind: k.id }) })),
      { align: 'end', label: '记录沟通' },
    );
  });

  const header = pageHeader({
    title: '沟通记录',
    subtitle: '关联到案件与联系人的通话、邮件、会谈和内部消息记录。',
    actions: [h('button.btn', { type: 'button', 'aria-label': '导出', onClick: () => exportCsv(table.rows) }, icon('download', 16), h('span.hide-sm', '导出')), logBtn],
  });

  const kindWrap = h('div');
  const rangeSel = select({ name: 'range', value: state.range, 'aria-label': '日期范围', options: RANGE_OPTIONS });
  rangeSel.addEventListener('change', () => {
    state.range = rangeSel.value;
    setQuery({ range: state.range === 'all' ? '' : state.range });
    table.setRows(rows());
  });
  const userSel = select({
    name: 'user',
    value: state.user,
    'aria-label': '律所用户',
    options: [{ value: '', label: '全部人员' }, { value: 'me', label: '我' }, ...lookup.activeUsers().map((u) => ({ value: u.id, label: u.name }))],
  });
  userSel.addEventListener('change', () => {
    state.user = userSel.value;
    setQuery({ user: state.user });
    table.setRows(rows());
  });

  const table = dataTable({
    caption: '沟通记录',
    columns: commColumns(),
    columnsKey: 'communications',
    sort: rememberSort('communications', { id: 'date', dir: 'desc' }),
    onSort: (v) => saveSort('communications', v),
    mobile: commMobile,
    empty: () =>
      store.all('communications').length
        ? emptyState({ compact: true, icon: 'search', title: '没有匹配的记录', text: '请尝试调整类型、日期范围或搜索词。', headingLevel: 3 })
        : emptyState({
            icon: 'messages',
            title: '暂无沟通记录',
            text: '记录与委托人及相关方的电话、邮件和会谈，并发送案件内部消息。通话记录还可在同一步中直接记为可计费工时。',
            actions: [h('button.btn.primary', { type: 'button', onClick: () => logBtn.click() }, icon('plus', 16), '记录沟通')],
            headingLevel: 3,
          }),
    footer: (list) => {
      let minutes = 0;
      for (const c of list) minutes += Number(c.minutes) || 0;
      return [h('span', '共 ', h('strong', String(list.length)), ' 条记录'), minutes ? h('span', '总用时 ', h('strong', `${formatHoursDecimal(minutes, 1)} 小时`)) : null];
    },
  });

  function rows() {
    const range = namedRange(state.range, app.today(), app.settings().weekStart);
    const me = app.me()?.id;
    const user = state.user === 'me' ? me : state.user;
    return store.all('communications').filter((c) => {
      if (state.kind !== 'all' && c.kind !== state.kind) return false;
      if (range && (c.date < range[0] || c.date > range[1])) return false;
      if (user && c.fromUserId !== user && c.toUserId !== user) return false;
      if (state.q) {
        const m = lookup.matter(c.matterId);
        const hay = [c.subject, c.body, m ? matterLabel(m) : '', lookup.contactName(c.contactId), lookup.userName(c.toUserId), lookup.userName(c.fromUserId)].join(' ');
        if (!matches(hay, state.q)) return false;
      }
      return true;
    });
  }

  function drawKinds() {
    const all = store.all('communications');
    const count = (k) => all.filter((c) => c.kind === k).length;
    kindWrap.replaceChildren(
      segmented({
        label: '沟通类型',
        value: state.kind,
        items: [{ value: 'all', label: '全部', count: all.length }, ...KINDS.slice(1).map((k) => ({ value: k, label: KIND_META[k].label, count: count(k) }))],
        onChange: (v) => {
          state.kind = v;
          setQuery({ kind: v === 'all' ? '' : v });
          table.setRows(rows());
        },
      }),
    );
  }

  function exportCsv(list) {
    const head = ['类型', '主题', '日期', '时间', '案件', '联系人', '接收人（内部）', '记录人', '方向', '工时（小时）', '详情'];
    const out = list.map((c) => [
      KIND_META[c.kind]?.label || c.kind,
      c.subject || '',
      c.date || '',
      c.time || '',
      lookup.matter(c.matterId)?.displayNumber || '',
      lookup.contactName(c.contactId),
      lookup.userName(c.toUserId),
      lookup.userName(c.fromUserId),
      c.direction === 'in' ? '呼入/收件' : c.direction === 'out' ? '呼出/发件' : '',
      c.minutes ? formatHoursDecimal(c.minutes) : '',
      c.body || '',
    ]);
    downloadCsv(`communications-${app.today()}.csv`, [head, ...out]);
  }

  const search = searchBox({
    value: state.q,
    placeholder: '搜索沟通记录',
    label: '搜索沟通记录',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      table.setRows(rows());
    },
  });

  function refresh() {
    drawKinds();
    table.setRows(rows());
  }
  refresh();
  ctx.watch(['communications', 'matters', 'contacts', 'users', 'activities'], refresh);

  return {
    title: '沟通记录',
    node: h(
      'div.page.fill',
      header,
      h('section.card.list-card', { 'aria-label': '沟通记录列表' }, h('div.toolbar', kindWrap, search, h('div.spacer'), rangeSel, userSel, table.columnsButton()), table.node),
    ),
  };
}
