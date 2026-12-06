/**
 * A matter's workspace: header with quick actions and the timer, and tabs
 * for its dashboard, activities, calendar, communications, notes, documents,
 * tasks, bills, trust transactions, and contacts.
 */
import '../styles/matter.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { navigate, setQuery } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog, openDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { pageHeader, tabs, card, kvList, stat, emptyState, dataTable, meter, pill, avatar, select, segmented } from '../ui/components.js';
import { matterStatusPill, billStatusPill, contactLink, userChip, moneyCell, financialsFor, dueLabel, priorityPill, iconText, contactPicker } from './common.js';
import { openActivityDialog, openTaskDialog, toggleTask, openEventDialog, openNoteDialog, openLogDialog, openConflictCheck, EVENT_KINDS, LOG_KINDS } from './dialogs.js';
import { openPaymentDialog, openTrustDialog, deleteTransaction } from './money-dialogs.js';
import { startTimerOn, getTimer, onTimerChange, updateTimer } from '../ui/timer.js';
import { where } from '../core/derive.js';
import { contactName, primaryEmail, primaryPhone, telHref, colorFor } from '../core/format.js';
import { formatDate, formatTime, formatDayShort } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { formatHoursDecimal } from '../core/duration.js';
import { practiceAreaName, stageName, stagesFor, categoryName, BILLING_METHODS } from '../core/settings.js';
import { activityAmount, billTotals, billBalance, billStatus, ledger, matterAccountBalance } from '../core/finance.js';
import { tasksFromList, solDaysLeft } from '../core/matters.js';
import { newId } from '../core/ids.js';
import { customFieldPairs } from './custom-fields.js';

const TABS = [
  { id: 'dashboard', label: '概览', icon: 'dashboard' },
  { id: 'activities', label: '工时与费用', icon: 'clock' },
  { id: 'calendar', label: '日程', icon: 'calendar' },
  { id: 'communications', label: '沟通记录', icon: 'messages' },
  { id: 'notes', label: '备注', icon: 'sticky-note' },
  { id: 'documents', label: '文档', icon: 'folder' },
  { id: 'tasks', label: '任务', icon: 'list-checks' },
  { id: 'bills', label: '账单', icon: 'receipt-text' },
  { id: 'transactions', label: '托管流水', icon: 'landmark' },
  { id: 'contacts', label: '联系人', icon: 'contact' },
];

const STATUS_LABELS = { open: '在办', pending: '待处理', closed: '已结案' };

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  const m0 = store.get('matters', id);
  if (!m0) {
    return h(
      'div.page',
      emptyState({
        icon: 'search',
        title: '未找到该案件',
        text: '该案件可能已被删除，或您无权访问。',
        headingLevel: 1,
        actions: [h('a.btn.primary', { href: '#/matters' }, '返回案件列表')],
      }),
    );
  }
  const matter = () => store.get('matters', id) || m0;
  let tab = TABS.some((t) => t.id === ctx.query.tab) ? ctx.query.tab : 'dashboard';
  // Choices made inside a tab, kept across the redraws that store changes cause.
  const ui = { kind: 'all', billing: 'all', picked: '', relationship: '' };

  // The header's low trust warning depends on the matter's trust money too.
  const headerSlot = ctx.live(() => header(matter()), ['matters', 'contacts', 'settings', 'users', 'transactions', 'accounts']);
  ctx.onDispose(onTimerChange(() => headerSlot.redraw?.()));
  const counts = () => {
    const by = (c) => where(store, c, 'matterId', id);
    return {
      activities: by('activities').length,
      tasks: by('tasks').filter((t) => !t.done).length,
      bills: by('bills').length,
      documents: by('documents').length,
      notes: by('notes').length,
    };
  };
  const tabBar = ctx.live(() => {
    const c = counts();
    return tabs({
      label: '案件分区',
      cls: 'matter-tabs',
      panelId: 'matter-panel',
      selected: tab,
      items: TABS.map((t) => ({ ...t, icon: null, count: c[t.id] || null })),
      onSelect: (t) => {
        tab = t;
        setQuery({ tab: t === 'dashboard' ? '' : t });
        body.redraw();
      },
    });
  }, ['activities', 'tasks', 'bills', 'documents', 'notes']);
  let panel = null;
  const body = ctx.live(() => {
    refocusAfterRedraw(panel);
    return h('div.tab-panel#matter-panel', { role: 'tabpanel', 'aria-label': TABS.find((t) => t.id === tab)?.label }, renderTab(tab, matter(), ctx, ui));
  }, 'all');
  panel = body;

  if (ctx.query.upload && tab === 'documents') queueMicrotask(() => import('./docs-upload.js').then((mod) => mod.openUploadDocuments({ matterId: id })).catch(() => {}));

  return { title: `${m0.displayNumber} ${m0.description}`, node: h('div.page.matter-page', headerSlot, tabBar, body) };
}

/**
 * The tab panel is rebuilt whenever the store changes, which would drop
 * keyboard focus (changing the stage, completing a task). Put focus back on
 * the same control in the new panel, unless something else took it.
 */
function refocusAfterRedraw(container) {
  const el = document.activeElement;
  if (!container || !el || !container.contains(el)) return;
  const key = (n) => `${n.getAttribute('aria-label') || n.getAttribute('name') || n.textContent.trim()}`;
  const k = key(el);
  const tag = el.tagName;
  queueMicrotask(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    [...container.querySelectorAll(tag)].find((n) => key(n) === k)?.focus();
  });
}

// ---- Header -------------------------------------------------------------------------

function header(m) {
  const s = app.settings();
  const client = lookup.contact(m.clientId);
  const f = financialsFor(m);
  const running = getTimer().running && getTimer().matterId === m.id;
  return pageHeader({
    crumbs: [{ label: '案件卷宗', href: '#/matters' }, { label: m.displayNumber }],
    title: m.description || '未命名案件',
    subtitle: [
      h('span.matter-num', m.displayNumber),
      client ? iconText(client.type === 'company' ? 'building' : 'user', '', '') : null,
      client ? h('a.rec-link', { href: `#/contacts/${client.id}` }, contactName(client)) : null,
      matterStatusPill(m.status),
      practiceAreaName(s, m.practiceAreaId) ? h('span', practiceAreaName(s, m.practiceAreaId)) : null,
      stageName(s, m.practiceAreaId, m.stageId) ? pill(stageName(s, m.practiceAreaId, m.stageId), 'accent') : null,
      f.trustLow ? pill('低于托管最低余额', 'warning') : null,
    ],
    actions: [
      h(
        `button.btn${running ? '.timer-on' : ''}`,
        {
          type: 'button',
          onClick: async () => {
            if (await startTimerOn(m.id)) toast(`已开始为 ${m.displayNumber} 计时`, { type: 'info' });
          },
          disabled: running || null,
        },
        icon(running ? 'timer' : 'play', 16),
        running ? '计时中' : '开始计时',
      ),
      h('button.btn', { type: 'button', onClick: (e) => openNewMenu(e.currentTarget, m) }, icon('plus', 16), '新建', icon('chevron-down', 14)),
      h('a.btn', { href: `#/matters/${m.id}/edit`, 'aria-label': '编辑' }, icon('pencil', 16), h('span.hide-sm', '编辑')),
      h('button.icon-btn.bordered', { type: 'button', 'aria-label': '更多案件操作', title: '更多', onClick: (e) => openMoreMenu(e.currentTarget, m) }, icon('more')),
    ],
  });
}

function openNewMenu(anchor, m) {
  openMenu(
    anchor,
    [
      { label: '工时记录', icon: 'clock', run: () => openActivityDialog({ kind: 'time', matterId: m.id }) },
      { label: '费用支出', icon: 'receipt', run: () => openActivityDialog({ kind: 'expense', matterId: m.id }) },
      { label: '固定收费', icon: 'dollar', run: () => openActivityDialog({ kind: 'flat', matterId: m.id }) },
      { separator: true },
      { label: '任务', icon: 'square-check', run: () => openTaskDialog({ matterId: m.id }) },
      { label: '日程事件', icon: 'calendar-plus', run: () => openEventDialog({ matterId: m.id }) },
      { label: '备注', icon: 'sticky-note', run: () => openNoteDialog({ matterId: m.id }) },
      ...LOG_KINDS.map((k) => ({ label: k.label, icon: k.icon, run: () => openLogDialog({ kind: k.id, matterId: m.id, contactId: m.clientId }) })),
      { separator: true },
      { label: '上传文档', icon: 'file-up', run: () => import('./docs-upload.js').then((mod) => mod.openUploadDocuments({ matterId: m.id })) },
      { label: '从模板生成文档', icon: 'wand', run: () => import('./docs-generate.js').then((mod) => mod.openGenerateDocument({ matterId: m.id })) },
      { separator: true },
      { label: '账单', icon: 'receipt-text', run: () => navigate(`/billing/new?matter=${m.id}`) },
      { label: '收款记录', icon: 'hand-coins', run: () => openPaymentDialog({ matterId: m.id }) },
      { label: '托管存入', icon: 'vault', run: () => openTrustDialog({ type: 'deposit', matterId: m.id }) },
    ],
    { label: '为此案件新建' },
  );
}

function openMoreMenu(anchor, m) {
  const store = app.store;
  const s = app.settings();
  openMenu(
    anchor,
    [
      { heading: '案件状态' },
      ...['open', 'pending', 'closed'].map((st) => ({ label: STATUS_LABELS[st] || st, checked: m.status === st, run: () => setStatus(m, st) })),
      { separator: true },
      { label: '更改阶段', icon: 'kanban', run: () => changeStage(m, anchor) },
      { label: '应用任务清单', icon: 'list-todo', run: () => applyTaskList(m), disabled: !store.all('taskLists').length },
      { label: '利益冲突检索', icon: 'shield-check', run: () => openConflictCheck(contactName(lookup.contact(m.clientId)), { matterId: m.id }) },
      { label: '复制案件', icon: 'copy', run: () => duplicate(m) },
      { separator: true },
      { label: '删除案件', icon: 'trash', danger: true, run: () => deleteMatter(m) },
    ].filter((x) => x && (!x.heading || s)),
    { align: 'end', label: '案件操作' },
  );
}

async function setStatus(m, status) {
  if (status === m.status) return;
  if (status === 'closed') {
    const f = financialsFor(m);
    const warn = [
      f.wip > 0 ? `${formatMoney(f.wip)} 未开票金额` : '',
      f.outstanding > 0 ? `${formatMoney(f.outstanding)} 未结余额` : '',
      f.trust > 0 ? `${formatMoney(f.trust)} 仍在托管账户中` : '',
    ].filter(Boolean);
    const ok = await confirmDialog({
      title: '确定结案吗？',
      message: warn.length ? `此案件仍有${warn.join('、')}。您仍可先结案，后续随时重新开启。` : '已结案的案件仍可检索，且随时可以重新开启。',
      confirmLabel: '确认结案',
    });
    if (!ok) return;
  }
  const t = app.today();
  app.store.patch('matters', m.id, { status, closedDate: status === 'closed' ? t : '', pendingDate: status === 'pending' ? t : m.pendingDate || '' });
  toast(`案件状态已设为“${STATUS_LABELS[status] || status}”`);
}

function changeStage(m, anchor) {
  const s = app.settings();
  const stages = stagesFor(s, m.practiceAreaId);
  openMenu(
    anchor,
    [
      { heading: '切换阶段' },
      ...stages.map((st) => ({
        label: st.name,
        checked: m.stageId === st.id,
        run: () => (app.store.patch('matters', m.id, { stageId: st.id, stageChangedAt: new Date().toISOString() }), toast(`已移至“${st.name}”阶段`)),
      })),
    ],
    { label: '案件阶段' },
  );
}

function applyTaskList(m) {
  const lists = app.store.all('taskLists');
  let chosen = lists.find((l) => l.practiceAreaId === m.practiceAreaId)?.id || lists[0]?.id;
  const sel = select({ name: 'list', value: chosen, options: lists.map((l) => ({ value: l.id, label: `${l.name}（${(l.items || []).length} 项任务）` })) });
  sel.addEventListener('change', () => (chosen = sel.value));
  openDialog({
    title: '应用任务清单',
    size: 'narrow',
    body: h('div.stack', h('label.field', h('span.small-head', '任务清单'), sel), h('p.subtle', '截止日期从今天起算，任务将按此案件中的角色自动分配。')),
    footer: ({ close }) => [
      h('div.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            const list = lists.find((l) => l.id === chosen);
            const tasks = tasksFromList(list, m, app.today(), (id) => lookup.user(id)?.active !== false);
            app.store.bulkPut('tasks', tasks);
            toast(`已添加 ${tasks.length} 项任务`);
            close();
          },
        },
        '添加任务',
      ),
    ],
  });
}

async function duplicate(m) {
  const store = app.store;
  const number = await store.nextNumber('matters');
  const { displayNumber } = await import('../core/matters.js');
  const copy = { ...structuredClone(m), id: undefined, createdAt: undefined, number, status: 'open', openDate: app.today(), closedDate: '', pendingDate: '', description: `${m.description}（副本）` };
  copy.displayNumber = displayNumber(number, { format: app.settings().numbering.format, client: lookup.contact(m.clientId), openDate: copy.openDate });
  copy.billing = { ...copy.billing, flatFeeBilled: false };
  const out = store.put('matters', copy);
  toast(`已创建案件 ${out.displayNumber}`);
  navigate(`/matters/${out.id}/edit`);
}

async function deleteMatter(m) {
  const store = app.store;
  const linked = ['activities', 'bills', 'payments', 'transactions', 'documents'].reduce((n, c) => n + where(store, c, 'matterId', m.id).length, 0);
  if (linked) {
    toast('该案件已有关联的工时、账单、款项或文档记录，无法删除。建议改为结案以保留历史记录。', { type: 'error', duration: 8000 });
    return;
  }
  const ok = await confirmDialog({
    title: '确定删除此案件吗？',
    message: `将永久删除 ${m.displayNumber} 及其关联的任务、日程、备注和沟通记录，此操作无法撤销。`,
    confirmLabel: '删除案件',
    danger: true,
  });
  if (!ok) return;
  for (const c of ['tasks', 'events', 'notes', 'communications'])
    store.bulkRemove(
      c,
      where(store, c, 'matterId', m.id).map((r) => r.id),
    );
  store.remove('matters', m.id);
  // Keep any time on the clock, but not on a matter that no longer exists.
  if (getTimer().matterId === m.id) updateTimer({ matterId: '' });
  toast('案件已删除');
  navigate('/matters');
}

// ---- Tabs -------------------------------------------------------------------------------

function renderTab(tab, m, ctx, ui) {
  switch (tab) {
    case 'activities':
      return activitiesTab(m, ui);
    case 'calendar':
      return calendarTab(m);
    case 'communications':
      return commsTab(m);
    case 'notes':
      return notesTab(m);
    case 'documents':
      return documentsTab(m, ctx, ui);
    case 'tasks':
      return tasksTab(m);
    case 'bills':
      return billsTab(m);
    case 'transactions':
      return transactionsTab(m);
    case 'contacts':
      return contactsTab(m, ui);
    default:
      return dashboardTab(m);
  }
}

function dashboardTab(m) {
  const store = app.store;
  const s = app.settings();
  const f = financialsFor(m);
  const today = app.today();
  const b = m.billing || {};
  const solLeft = solDaysLeft(m, today);
  const tiles = h(
    'div.stats',
    stat({ label: '未开票金额', icon: 'clock', value: formatMoney(f.wip), sub: `${formatHoursDecimal(f.wipMinutes)} 小时未开票`, href: `#/matters/${m.id}?tab=activities` }),
    stat({
      label: '未结余额',
      icon: 'receipt-text',
      value: formatMoney(f.outstanding),
      sub: `累计已开票 ${formatMoney(f.billed)}`,
      tone: f.outstanding > 0 ? 'warning' : null,
      href: `#/matters/${m.id}?tab=bills`,
    }),
    stat({
      label: '托管余额',
      icon: 'vault',
      value: formatMoney(f.trust),
      sub: m.trustMinimumCents ? `最低限额 ${formatMoney(m.trustMinimumCents)}` : '未设置最低限额',
      tone: f.trustLow ? 'warning' : null,
      href: `#/matters/${m.id}?tab=transactions`,
    }),
    stat({ label: '累计已收款', icon: 'hand-coins', value: formatMoney(f.paid), sub: `累计工时 ${formatHoursDecimal(f.workedMinutes)} 小时` }),
  );
  const budget = f.budget
    ? card({
        title: '预算',
        body: h(
          'div.stack-sm',
          h('div.row', h('strong', `已使用 ${f.budgetUsedPct}%`), h('div.spacer'), h('span.subtle', `${formatMoney(f.workedAmount)} / ${formatMoney(f.budget)}`)),
          meter(f.budgetUsedPct, { label: '预算使用率' }),
          f.budgetUsedPct > 100 ? h('p.text-danger.small', '已记录的工作量已超出此案件预算。') : null,
        ),
      })
    : null;

  const method = BILLING_METHODS.find((x) => x.id === b.method)?.label || '按小时计费';
  const billingText =
    b.billable === false
      ? '不可计费'
      : b.method === 'flat'
        ? `${method}，${formatMoney(b.flatFeeCents)}`
        : b.method === 'contingency'
          ? `${method}，${b.contingencyPct || 0}%`
          : b.rateCents
            ? `${method}，${formatMoney(b.rateCents)}/小时`
            : `${method}，按人员默认费率`;
  const stages = stagesFor(s, m.practiceAreaId);
  const stageSel = select({
    name: 'stage',
    value: m.stageId || '',
    'aria-label': '案件阶段',
    cls: 'sm',
    options: [{ value: '', label: '未设置阶段' }, ...stages.map((x) => ({ value: x.id, label: x.name }))],
  });
  stageSel.addEventListener('change', () => {
    app.store.patch('matters', m.id, { stageId: stageSel.value || null, stageChangedAt: new Date().toISOString() });
    toast('阶段已更新');
  });
  const details = card({
    title: '案件详情',
    actions: h('a.btn.sm.ghost', { href: `#/matters/${m.id}/edit` }, icon('pencil', 14), '编辑'),
    body: kvList([
      ['委托人', m.clientId ? contactLink(m.clientId) : ''],
      ['主办律师', m.responsibleId ? userChip(m.responsibleId) : ''],
      ['案源律师', m.originatingId ? userChip(m.originatingId) : ''],
      ['经办助理', m.staffId ? userChip(m.staffId) : ''],
      ['业务领域', practiceAreaName(s, m.practiceAreaId)],
      ['阶段', stageSel],
      ['立案日期', formatDate(m.openDate)],
      m.status === 'pending' ? ['待处理日期', formatDate(m.pendingDate)] : null,
      m.status === 'closed' ? ['结案日期', formatDate(m.closedDate)] : null,
      [
        '诉讼时效',
        m.solDate
          ? h(
              `span${solLeft !== null && solLeft <= 30 ? '.text-danger.strong' : ''}`,
              formatDate(m.solDate),
              m.solSatisfied ? h('span.subtle', '（已满足）') : solLeft !== null ? h('span.subtle', solLeft < 0 ? `（已超期 ${-solLeft} 天）` : `（剩余 ${solLeft} 天）`) : null,
            )
          : '',
      ],
      ['计费方式', billingText],
      ['客户参考号', m.clientRef || ''],
      ['地点', m.location || ''],
      [
        '标签',
        m.tags?.length
          ? h(
              'span.tags',
              m.tags.map((t) => h('span.tag.static', t)),
            )
          : '',
      ],
      ...customFieldPairs('matter', m.custom),
      ['备注', m.notes ? h('span.pre', m.notes) : ''],
    ]),
  });

  const tasks = where(store, 'tasks', 'matterId', m.id)
    .filter((t) => !t.done)
    .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))
    .slice(0, 6);
  const events = where(store, 'events', 'matterId', m.id)
    .filter((e) => e.date >= today)
    .sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`))
    .slice(0, 5);
  const upcoming = card({
    title: '近期安排',
    actions: h('button.btn.sm.ghost', { type: 'button', onClick: () => openTaskDialog({ matterId: m.id }) }, icon('plus', 14), '新建任务'),
    flush: true,
    body:
      tasks.length || events.length
        ? h(
            'ul.list.compact-list',
            events.map((e) =>
              h(
                'li',
                h(
                  'button.list-item.as-btn',
                  { type: 'button', onClick: () => openEventDialog({ event: e }) },
                  h('span.date-chip', h('span', formatDate(e.date, { month: 'short' })), h('strong', e.date.slice(8))),
                  h('span.grow', h('span.title', e.title), h('span.sub', e.allDay ? '全天' : `${formatTime(e.start)}${e.location ? ` · ${e.location}` : ''}`)),
                ),
              ),
            ),
            tasks.map((t) => h('li', taskRow(t, today))),
          )
        : emptyState({ compact: true, icon: 'calendar-check', title: '暂无待办安排', text: '此案件的待办任务和近期日程将显示在这里。', headingLevel: 3 }),
  });

  const recent = where(store, 'activities', 'matterId', m.id)
    .slice()
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 6);
  const activity = card({
    title: '近期工时与费用',
    actions: h('a.btn.sm.ghost', { href: `#/matters/${m.id}?tab=activities` }, '查看全部'),
    flush: true,
    body: recent.length
      ? h(
          'ul.list.compact-list',
          recent.map((a) =>
            h(
              'li',
              h(
                'button.list-item.as-btn',
                { type: 'button', onClick: () => openActivityDialog({ activity: a }) },
                h('span.act-kind', icon(a.kind === 'time' ? 'clock' : a.kind === 'expense' ? 'receipt' : 'dollar', 15)),
                h(
                  'span.grow',
                  h('span.title.truncate', a.description || categoryName(s, a.categoryId) || '记录'),
                  h('span.sub', `${formatDate(a.date)} · ${lookup.userName(a.userId) || '未分配'}${a.kind === 'time' ? ` · ${formatHoursDecimal(a.minutes)} 小时` : ''}`),
                ),
                h('span.num', formatMoney(activityAmount(a))),
              ),
            ),
          ),
        )
      : emptyState({
          compact: true,
          icon: 'clock',
          title: '暂无工时记录',
          actions: [h('button.btn.sm.primary', { type: 'button', onClick: () => openActivityDialog({ kind: 'time', matterId: m.id }) }, '记录工时')],
          headingLevel: 3,
        }),
  });

  const parties = card({ title: '相关联系人', actions: h('a.btn.sm.ghost', { href: `#/matters/${m.id}?tab=contacts` }, '管理'), flush: true, body: partiesList(m, true) });

  return h('div.split', h('div.stack', tiles, budget, upcoming, activity), h('div.stack', details, parties));
}

function taskRow(t, today) {
  return h(
    'div.list-item.task-line',
    h('button.task-check', { type: 'button', role: 'checkbox', 'aria-checked': String(!!t.done), 'aria-label': `完成任务 ${t.name}`, onClick: () => toggleTask(t) }, t.done ? icon('check', 14) : null),
    h(
      'button.grow.link-row',
      { type: 'button', onClick: () => openTaskDialog({ task: t }) },
      h('span.title', t.name),
      h('span.sub', dueLabel(t, today), t.assigneeId ? ` · ${lookup.userName(t.assigneeId)}` : ''),
    ),
    priorityPill(t.priority),
  );
}

function partiesList(m, compact = false) {
  const rows = [{ contactId: m.clientId, relationship: '委托人' }, ...(m.related || [])].filter((r) => r.contactId);
  if (!rows.length) return emptyState({ compact: true, icon: 'contact', title: '暂无联系人', headingLevel: 3 });
  return h(
    'ul.list.compact-list',
    rows.map((r) => {
      const c = lookup.contact(r.contactId);
      const email = primaryEmail(c);
      const phone = primaryPhone(c);
      return h(
        'li',
        h(
          'div.list-item',
          avatar(contactName(c), { color: colorFor(r.contactId), size: 'sm' }),
          h(
            'span.grow',
            h('a.title', { href: `#/contacts/${r.contactId}` }, contactName(c)),
            h('span.sub', [r.relationship, r.billRecipient ? '账单接收人' : '', compact ? '' : email].filter(Boolean).join(' · ')),
          ),
          email ? h('a.icon-btn.sm', { href: `mailto:${email}`, 'aria-label': `发送邮件给 ${contactName(c)}`, title: email }, icon('mail', 15)) : null,
          phone ? h('a.icon-btn.sm', { href: telHref(phone), 'aria-label': `致电 ${contactName(c)}`, title: phone }, icon('phone', 15)) : null,
        ),
      );
    }),
  );
}

const TABLE_H = 'min(640px, calc(100dvh - 300px))';

function activitiesTab(m, ui) {
  const store = app.store;
  const s = app.settings();
  const list = () => {
    const { kind, billing } = ui;
    return where(store, 'activities', 'matterId', m.id).filter(
      (a) => (kind === 'all' || a.kind === kind) && (billing === 'all' || (billing === 'unbilled' ? a.billable !== false && !a.billId : billing === 'billed' ? !!a.billId : a.billable === false)),
    );
  };
  const table = dataTable({
    caption: '案件工时与费用',
    maxHeight: TABLE_H,
    columns: [
      { id: 'date', label: '日期', width: '110px', render: (a) => formatDate(a.date), sort: (a) => a.date },
      {
        id: 'kind',
        label: '类型',
        render: (a) => iconText(a.kind === 'time' ? 'clock' : a.kind === 'expense' ? 'receipt' : 'dollar', a.kind === 'time' ? '工时' : a.kind === 'expense' ? '费用' : '固定收费'),
        sort: (a) => a.kind,
      },
      {
        id: 'desc',
        label: '说明',
        render: (a) => h('button.link-row.truncate', { type: 'button', onClick: () => openActivityDialog({ activity: a }) }, a.description || categoryName(s, a.categoryId) || '记录'),
        sort: (a) => a.description || '',
      },
      { id: 'user', label: '经办人', render: (a) => userChip(a.userId), sort: (a) => lookup.userName(a.userId) },
      { id: 'hours', label: '工时', align: 'r', render: (a) => (a.kind === 'time' ? h('span.num', formatHoursDecimal(a.minutes)) : ''), sort: (a) => a.minutes || 0 },
      {
        id: 'rate',
        label: '费率/单价',
        align: 'r',
        render: (a) => (a.kind === 'time' ? moneyCell(a.rateCents) : a.kind === 'expense' ? moneyCell(a.priceCents) : ''),
        sort: (a) => a.rateCents || a.priceCents || 0,
      },
      { id: 'amount', label: '金额', align: 'r', render: (a) => moneyCell(activityAmount(a)), sort: (a) => activityAmount(a) },
      { id: 'status', label: '计费状态', render: (a) => activityStatus(a), sort: (a) => (a.billId ? 2 : a.billable === false ? 1 : 0) },
    ],
    sort: { id: 'date', dir: 'desc' },
    onSort: () => {},
    rows: list(),
    empty: emptyState({ compact: true, icon: 'clock', title: '暂无记录', text: '记录工时与费用支出，以便为此案件开具账单。', headingLevel: 3 }),
    mobile: (a) =>
      h(
        'button.list-item.as-btn',
        { type: 'button', onClick: () => openActivityDialog({ activity: a }) },
        h(
          'span.grow',
          h('span.title.truncate', a.description || '记录'),
          h('span.sub', `${formatDate(a.date)} · ${lookup.userName(a.userId)}${a.kind === 'time' ? ` · ${formatHoursDecimal(a.minutes)} 小时` : ''}`),
        ),
        h('span.num', formatMoney(activityAmount(a))),
      ),
    footer: (rows) => {
      let mins = 0;
      let amt = 0;
      for (const a of rows) {
        if (a.kind === 'time') mins += a.minutes || 0;
        if (a.billable !== false) amt += activityAmount(a);
      }
      return [h('span', '共 ', h('strong', String(rows.length)), ' 条记录'), h('span', '工时 ', h('strong', formatHoursDecimal(mins))), h('span', '可计费金额 ', h('strong', formatMoney(amt)))];
    },
  });
  const refresh = () => table.setRows(list());
  return card({
    cls: 'list-card',
    flush: true,
    body: [
      h(
        'div.toolbar',
        segmented({
          label: '记录类型',
          value: ui.kind,
          items: [
            { value: 'all', label: '全部' },
            { value: 'time', label: '工时' },
            { value: 'expense', label: '费用' },
            { value: 'flat', label: '固定收费' },
          ],
          onChange: (v) => ((ui.kind = v), refresh()),
        }),
        segmented({
          label: '计费状态',
          value: ui.billing,
          items: [
            { value: 'all', label: '全部' },
            { value: 'unbilled', label: '未开票' },
            { value: 'billed', label: '已开票' },
            { value: 'nonbillable', label: '不可计费' },
          ],
          onChange: (v) => ((ui.billing = v), refresh()),
        }),
        h('div.spacer'),
        h('a.btn', { href: `#/billing/new?matter=${m.id}` }, icon('receipt-text', 16), '对未开票项开单'),
        h('button.btn.primary', { type: 'button', onClick: () => openActivityDialog({ kind: 'time', matterId: m.id }) }, icon('plus', 16), '新建记录'),
      ),
      table.node,
    ],
  });
}

export function activityStatus(a) {
  if (a.billId) {
    const b = app.store.get('bills', a.billId);
    return b ? h('a', { href: `#/bills/${b.id}` }, pill(`账单 #${b.number}`, b.status === 'draft' ? 'neutral' : 'success')) : pill('已开票', 'success');
  }
  return a.billable === false ? pill('不可计费', 'neutral') : pill('未开票', 'warning');
}

function calendarTab(m) {
  const store = app.store;
  const today = app.today();
  const evs = where(store, 'events', 'matterId', m.id)
    .slice()
    .sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
  const upcoming = evs.filter((e) => e.date >= today);
  const past = evs.filter((e) => e.date < today).reverse();
  const kinds = Object.fromEntries(EVENT_KINDS.map((k) => [k.id, k]));
  const row = (e) =>
    h(
      'li',
      h(
        'button.list-item.as-btn',
        { type: 'button', onClick: () => openEventDialog({ event: e }) },
        h('span.date-chip', h('span', formatDate(e.date, { month: 'short' })), h('strong', e.date.slice(8))),
        h(
          'span.grow',
          h('span.title', e.title),
          h('span.sub', [formatDayShort(e.date), e.allDay ? '全天' : `${formatTime(e.start)} 至 ${formatTime(e.end)}`, e.location].filter(Boolean).join(' · ')),
        ),
        pill(kinds[e.kind]?.label || '日程', kinds[e.kind]?.tone || 'neutral'),
      ),
    );
  const sol = m.solDate && !m.solSatisfied ? h('div.notice.warning', icon('flag', 16), h('span', '诉讼时效：', h('strong', formatDate(m.solDate)))) : null;
  return h(
    'div.stack',
    h(
      'div.row',
      sol,
      h('div.spacer'),
      h('a.btn', { href: `#/calendar?date=${upcoming[0]?.date || today}` }, icon('calendar', 16), '打开日历'),
      h('button.btn.primary', { type: 'button', onClick: () => openEventDialog({ matterId: m.id }) }, icon('plus', 16), '新建日程'),
    ),
    card({
      title: '即将到来',
      count: upcoming.length,
      flush: true,
      body: upcoming.length ? h('ul.list.compact-list', upcoming.map(row)) : emptyState({ compact: true, icon: 'calendar', title: '暂无近期日程', headingLevel: 3 }),
    }),
    past.length ? card({ title: '过往日程', count: past.length, flush: true, body: h('ul.list.compact-list', past.slice(0, 50).map(row)) }) : null,
  );
}

function commsTab(m) {
  const store = app.store;
  const logs = where(store, 'communications', 'matterId', m.id)
    .slice()
    .sort((a, b) => `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`));
  const kinds = Object.fromEntries(LOG_KINDS.map((k) => [k.id, k]));
  return h(
    'div.stack',
    h(
      'div.row',
      h('div.spacer'),
      ...LOG_KINDS.map((k) =>
        h('button.btn', { type: 'button', 'aria-label': `记录${k.label}`, onClick: () => openLogDialog({ kind: k.id, matterId: m.id, contactId: m.clientId }) }, icon(k.icon, 16), h('span.hide-sm', `记录${k.label}`)),
      ),
    ),
    card({
      title: '沟通记录',
      count: logs.length,
      flush: true,
      body: logs.length
        ? h(
            'ul.list.compact-list',
            logs.map((c) =>
              h(
                'li',
                h(
                  'button.list-item.as-btn',
                  { type: 'button', onClick: () => openLogDialog({ log: c }) },
                  h('span.act-kind', icon(kinds[c.kind]?.icon || 'message', 15)),
                  h(
                    'span.grow',
                    h('span.title', c.subject),
                    h(
                      'span.sub',
                      [
                        kinds[c.kind]?.label,
                        c.direction === 'in' ? '来电/收到' : c.direction === 'out' ? '去电/发出' : '',
                        c.contactId ? lookup.contactName(c.contactId) : c.toUserId ? `发送给 ${lookup.userName(c.toUserId)}` : '',
                        `${formatDate(c.date)}${c.time ? ` ${formatTime(c.time)}` : ''}`,
                        c.minutes ? `${formatHoursDecimal(c.minutes)} 小时` : '',
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    ),
                    c.body ? h('span.sub.clamp-2', c.body) : null,
                  ),
                ),
              ),
            ),
          )
        : emptyState({ compact: true, icon: 'messages', title: '暂无沟通记录', text: '记录通话、邮件、会面及内部消息，保持案件往来完整留痕。', headingLevel: 3 }),
    }),
  );
}

function notesTab(m) {
  const store = app.store;
  const notes = where(store, 'notes', 'matterId', m.id)
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return h(
    'div.stack',
    h('div.row', h('div.spacer'), h('button.btn.primary', { type: 'button', onClick: () => openNoteDialog({ matterId: m.id }) }, icon('plus', 16), '新建备注')),
    notes.length
      ? h(
          'div.note-grid',
          notes.map((n) =>
            h(
              'article.card.note-card',
              h(
                'div.note-head',
                h('h3.grow', n.subject || '备注'),
                h('button.icon-btn.sm', { type: 'button', 'aria-label': `编辑备注 ${n.subject || ''}`.trim(), onClick: () => openNoteDialog({ note: n }) }, icon('pencil', 15)),
              ),
              h('p.pre.note-body', n.body),
              h('div.note-meta.subtle.small', `${formatDate(n.date)}${n.authorId ? ` · ${lookup.userName(n.authorId)}` : ''}`),
            ),
          ),
        )
      : card({ body: emptyState({ compact: true, icon: 'sticky-note', title: '暂无备注', text: '在此记录案件笔记、办案策略和沟通纪要。', headingLevel: 3 }) }),
  );
}

function documentsTab(m, ctx, ui) {
  // The documents table watches the store itself, so build it once and keep
  // it (with its search and filters) across this panel's redraws.
  if (ui.docs) return ui.docs;
  const slot = (ui.docs = h('div', h('div.subtle', '正在加载文档...')));
  import('./docs-table.js')
    .then((mod) => slot.replaceChildren(mod.documentsTable({ ctx, matterId: m.id })))
    .catch((err) => {
      console.error(err);
      // Offline, say: the next time the panel is drawn tries again.
      if (ui.docs === slot) ui.docs = null;
      slot.replaceChildren(emptyState({ compact: true, icon: 'alert', title: '无法加载文档', headingLevel: 3 }));
    });
  return slot;
}

function tasksTab(m) {
  const store = app.store;
  const today = app.today();
  const all = where(store, 'tasks', 'matterId', m.id);
  const open = all.filter((t) => !t.done).sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
  const done = all.filter((t) => t.done).sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
  return h(
    'div.stack',
    h(
      'div.row',
      h('div.spacer'),
      store.all('taskLists').length ? h('button.btn', { type: 'button', onClick: () => applyTaskList(m) }, icon('list-todo', 16), '应用任务清单') : null,
      h('button.btn.primary', { type: 'button', onClick: () => openTaskDialog({ matterId: m.id }) }, icon('plus', 16), '新建任务'),
    ),
    card({
      title: '待办任务',
      count: open.length,
      flush: true,
      body: open.length
        ? h(
            'ul.list.compact-list',
            open.map((t) => h('li', taskRow(t, today))),
          )
        : emptyState({ compact: true, icon: 'circle-check', title: '暂无待办任务', headingLevel: 3 }),
    }),
    done.length
      ? card({
          title: '已完成',
          count: done.length,
          flush: true,
          body: h(
            'ul.list.compact-list.done-list',
            done.slice(0, 50).map((t) => h('li', taskRow(t, today))),
          ),
        })
      : null,
  );
}

function billsTab(m) {
  const store = app.store;
  const today = app.today();
  const payments = store.all('payments');
  const bills = where(store, 'bills', 'matterId', m.id);
  const f = financialsFor(m);
  const table = dataTable({
    caption: '案件账单',
    maxHeight: TABLE_H,
    rows: bills,
    sort: { id: 'number', dir: 'desc' },
    onSort: () => {},
    rowHref: (b) => `#/bills/${b.id}`,
    columns: [
      { id: 'number', label: '账单编号', render: (b) => `#${b.number}`, sort: (b) => b.number },
      { id: 'issue', label: '开具日期', render: (b) => formatDate(b.issueDate), sort: (b) => b.issueDate },
      { id: 'due', label: '到期日期', render: (b) => formatDate(b.dueDate), sort: (b) => b.dueDate },
      { id: 'total', label: '总额', align: 'r', render: (b) => moneyCell(billTotals(b).total), sort: (b) => billTotals(b).total },
      { id: 'balance', label: '未结余额', align: 'r', render: (b) => moneyCell(billBalance(b, payments), { muted: true }), sort: (b) => billBalance(b, payments) },
      { id: 'status', label: '状态', render: (b) => billStatusPill(billStatus(b, payments, today)), sort: (b) => billStatus(b, payments, today) },
    ],
    empty: emptyState({
      compact: true,
      icon: 'receipt-text',
      title: '暂无账单',
      text: f.wip ? `当前有 ${formatMoney(f.wip)} 未开票金额可开具账单。` : '为此案件生成的账单将显示在这里。',
      headingLevel: 3,
    }),
    mobile: (b) =>
      h(
        'a.list-item',
        { href: `#/bills/${b.id}` },
        h('span.grow', h('span.title', `账单 #${b.number}`), h('span.sub', formatDate(b.issueDate))),
        h('span.num', formatMoney(billTotals(b).total)),
        billStatusPill(billStatus(b, payments, today)),
      ),
  });
  return h(
    'div.stack',
    h(
      'div.stats',
      stat({ label: '未开票', value: formatMoney(f.wip) }),
      stat({ label: '已开票', value: formatMoney(f.billed) }),
      stat({ label: '未结余额', value: formatMoney(f.outstanding), tone: f.outstanding ? 'warning' : null }),
      stat({ label: '托管余额', value: formatMoney(f.trust) }),
    ),
    card({
      cls: 'list-card',
      flush: true,
      body: [
        h(
          'div.toolbar',
          h('div.spacer'),
          h('button.btn', { type: 'button', onClick: () => openPaymentDialog({ matterId: m.id }), disabled: !f.outstanding || null }, icon('hand-coins', 16), '记录收款'),
          h('a.btn.primary', { href: `#/billing/new?matter=${m.id}` }, icon('plus', 16), '新建账单'),
        ),
        table.node,
      ],
    }),
  );
}

function transactionsTab(m) {
  const store = app.store;
  const accounts = store.all('accounts').filter((a) => a.type === 'trust');
  const tx = where(store, 'transactions', 'matterId', m.id);
  const trustIds = new Set(accounts.map((a) => a.id));
  const rows = ledger(tx.filter((t) => trustIds.has(t.accountId))).reverse();
  const f = financialsFor(m);
  const table = dataTable({
    caption: '托管台账',
    maxHeight: TABLE_H,
    rows,
    columns: [
      { id: 'date', label: '日期', width: '110px', render: (t) => formatDate(t.date) },
      { id: 'desc', label: '说明', render: (t) => h('span.truncate', t.description || (t.type === 'deposit' ? '存入' : '支取')) },
      { id: 'account', label: '账户', render: (t) => store.get('accounts', t.accountId)?.name || '' },
      { id: 'ref', label: '凭证号', render: (t) => t.reference || '' },
      { id: 'in', label: '存入', align: 'r', render: (t) => (t.type === 'deposit' ? moneyCell(t.amountCents) : '') },
      { id: 'out', label: '支取', align: 'r', render: (t) => (t.type === 'withdrawal' ? moneyCell(t.amountCents) : '') },
      { id: 'bal', label: '余额', align: 'r', render: (t) => h('strong.num', formatMoney(t.balance)) },
      {
        id: 'act',
        label: '',
        srLabel: '操作',
        render: (t) =>
          t.paymentId
            ? h('span.subtle.small', '账单支付')
            : h('button.icon-btn.sm', { type: 'button', 'aria-label': '删除交易记录', onClick: () => deleteTransaction(t) }, icon('trash', 15)),
      },
    ],
    empty: emptyState({ compact: true, icon: 'vault', title: '暂无托管流水', text: '记录为此案件托管的预付款及其他客户资金。', headingLevel: 3 }),
    mobile: (t) =>
      h(
        'div.list-item',
        h('span.grow', h('span.title', t.description || (t.type === 'deposit' ? '存入' : '支取')), h('span.sub', `${formatDate(t.date)} · 余额 ${formatMoney(t.balance)}`)),
        h(`span.num${t.type === 'withdrawal' ? '.text-danger' : '.text-success'}`, `${t.type === 'withdrawal' ? '-' : '+'}${formatMoney(t.amountCents)}`),
      ),
  });
  const perAccount = accounts.length > 1 ? h('div.subtle.small', accounts.map((a) => `${a.name}：${formatMoney(matterAccountBalance(m.id, a.id, tx))}`).join(' · ')) : null;
  return h(
    'div.stack',
    h(
      'div.stats',
      stat({
        label: '托管余额',
        icon: 'vault',
        value: formatMoney(f.trust),
        tone: f.trustLow ? 'warning' : null,
        sub: perAccount ? perAccount.textContent : m.trustMinimumCents ? `最低限额 ${formatMoney(m.trustMinimumCents)}` : null,
      }),
      stat({ label: '未结账单', value: formatMoney(f.outstanding) }),
    ),
    f.trustLow
      ? h('div.notice.warning', icon('warning', 16), h('span', `当前托管资金低于此案件设定的最低限额（${formatMoney(m.trustMinimumCents)}），建议提醒客户补充托管金。`))
      : null,
    card({
      cls: 'list-card',
      flush: true,
      body: [
        h(
          'div.toolbar',
          h('h2.grow.toolbar-title', '托管台账'),
          h('button.btn', { type: 'button', onClick: () => openTrustDialog({ type: 'withdrawal', matterId: m.id }), disabled: f.trust <= 0 || null }, '支取'),
          h('button.btn', { type: 'button', onClick: () => openTrustDialog({ type: 'transfer', matterId: m.id }), disabled: f.trust <= 0 || null }, '转入运营账户'),
          h('button.btn', { type: 'button', onClick: () => openPaymentDialog({ matterId: m.id, method: 'trust' }), disabled: f.trust <= 0 || !f.outstanding || null }, '从托管账户支付账单'),
          h('button.btn.primary', { type: 'button', onClick: () => openTrustDialog({ type: 'deposit', matterId: m.id }) }, icon('plus', 16), '存入'),
        ),
        table.node,
      ],
    }),
  );
}

function contactsTab(m, ui) {
  const s = app.settings();
  // A quick-created contact redraws this tab, so the choice lives in `ui`.
  if (ui.picked && !lookup.contact(ui.picked)) ui.picked = '';
  const picker = contactPicker({ name: 'newRelated', value: ui.picked, label: '添加关联联系人', placeholder: '查找或新建联系人', onChange: (v) => (ui.picked = v) });
  const rel = select({ name: 'relationship', value: ui.relationship, 'aria-label': '关系类型', options: [{ value: '', label: '关系类型' }, ...s.relationships.map((x) => ({ value: x, label: x }))] });
  rel.addEventListener('change', () => (ui.relationship = rel.value));
  const add = () => {
    const picked = ui.picked;
    if (!picked) return picker.input.focus();
    if (picked === m.clientId || (m.related || []).some((r) => r.contactId === picked)) {
      toast('该联系人已在此案件中。', { type: 'info' });
      return;
    }
    app.store.patch('matters', m.id, (cur) => ({ ...cur, related: [...(cur.related || []), { id: newId(), contactId: picked, relationship: rel.value || '其他' }] }));
    ui.picked = '';
    ui.relationship = '';
    toast('已将联系人添加到此案件');
  };
  const rows = (m.related || []).filter((r) => r.contactId);
  return h(
    'div.stack',
    card({
      title: '添加关联联系人',
      body: h('div.related-add', h('div.grow', picker), rel, h('button.btn.primary', { type: 'button', onClick: add }, '添加')),
    }),
    card({ title: '委托人', flush: true, body: partiesList({ ...m, related: [] }) }),
    card({
      title: '关联联系人',
      count: rows.length,
      flush: true,
      body: rows.length
        ? h(
            'ul.list.compact-list',
            rows.map((r) =>
              h(
                'li',
                h(
                  'div.list-item',
                  avatar(lookup.contactName(r.contactId), { color: colorFor(r.contactId), size: 'sm' }),
                  h(
                    'span.grow',
                    h('a.title', { href: `#/contacts/${r.contactId}` }, lookup.contactName(r.contactId)),
                    h('span.sub', [r.relationship, r.billRecipient ? '账单接收人' : ''].filter(Boolean).join(' · ')),
                  ),
                  h(
                    'button.icon-btn.sm',
                    {
                      type: 'button',
                      'aria-label': `从案件中移除 ${lookup.contactName(r.contactId)}`,
                      onClick: () => {
                        app.store.patch('matters', m.id, (cur) => ({ ...cur, related: (cur.related || []).filter((x) => x.id !== r.id) }));
                        toast('已从案件中移除', { action: { label: '撤销', run: () => app.store.patch('matters', m.id, (cur) => ({ ...cur, related: [...(cur.related || []), r] })) } });
                      },
                    },
                    icon('x', 15),
                  ),
                ),
              ),
            ),
          )
        : emptyState({
            compact: true,
            icon: 'users',
            title: '暂无关联联系人',
            text: '添加对方当事人、代理律师、法官和证人，以便纳入利益冲突检索范围。',
            headingLevel: 3,
          }),
    }),
  );
}
