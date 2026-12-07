/** A single job: visits, line items, invoicing and job costing. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, statusPill, emptyState, moreButton } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { clientName, formatHours } from '../core/format.js';
import { jobStatus, invoiceStatus } from '../core/status.js';
import { computeTotals } from '../core/totals.js';
import { describeSchedule } from '../core/recurrence.js';
import { formatDate, formatDayShort, formatTimeRange, relativeDay } from '../core/dates.js';
import { jobToInvoice, setVisitComplete, closeJob, reopenJob, duplicateDoc, removeDoc } from '../core/workflow.js';
import { clientCard, notesCard, money, lineItemsTable, totalsBlock, teamAvatars, teamNames, checklistCard } from './common.js';
import { timeline } from './docview.js';
import { visitDialog } from './visit-dialog.js';
import { entryMinutes } from './timesheets-core.js';
import { attachmentsCard } from './attachments.js';
import { deleteAttachments } from '../files.js';

function visitLabel(date, today) {
  const rel = relativeDay(date, today);
  const day = formatDayShort(date);
  return rel === formatDate(date) ? day : `${rel}, ${formatDate(date, { month: 'short', day: 'numeric' })}`;
}

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let showAllDone = false;
  let showAllOpen = false;
  let refocus = null;

  const body = ctx.live(() => {
    // A redraw replaces the visit rows: keep keyboard focus on the same one
    // (data-focus names it), or on the row Show all brought into view.
    const keep = refocus || document.activeElement?.dataset?.focus;
    refocus = null;
    if (keep) queueMicrotask(() => document.querySelector(`[data-focus="${keep}"]`)?.focus());
    const job = store.get('jobs', id);
    if (!job) return emptyState({ icon: 'hammer', title: '未找到该工单', headingLevel: 1, text: '该工单可能已被删除。', actions: [h('a.btn.primary', { href: '#/jobs' }, '返回工单列表')] });
    const today = app.today();
    const invoices = store.all('invoices');
    const status = jobStatus(job, today, invoices);
    const client = lookup.client(job.clientId);
    const linkedInvoices = invoices.filter((i) => (i.jobIds || []).includes(job.id));
    const quote = job.quoteId ? store.get('quotes', job.quoteId) : null;
    const visits = job.visits || [];
    const done = visits.filter((v) => v.completedAt);
    const uninvoicedDone = done.filter((v) => !v.invoiceId);

    const createInvoice = async (visitIds = null) => {
      if (!visitIds && linkedInvoices.length) {
        const ok = await confirmDialog({
          title: '再次为此工单开票？',
          message: `该工单已有 ${linkedInvoices.length === 1 ? `发票 #${linkedInvoices[0].number}` : `${linkedInvoices.length} 张发票`}。新建发票将再次对整个工单计费。`,
          confirmLabel: '继续创建发票',
        });
        if (!ok) return;
      }
      const inv = await jobToInvoice(store, job.id, { visitIds, today });
      if (!inv) {
        toast('这些上门记录均已开具发票。', { type: 'info' });
        return;
      }
      toast(`已草拟发票 #${inv.number}`);
      navigate(`/invoices/${inv.id}/edit`);
    };
    // Per-visit jobs bill the completed visits not billed yet.
    const invoiceJob = () => (job.billing === 'per_visit' && uninvoicedDone.length ? createInvoice(uninvoicedDone.map((v) => v.id)) : createInvoice());

    let primary = null;
    if (job.billing === 'per_visit' && uninvoicedDone.length) {
      primary = h('button.btn.primary', { type: 'button', onClick: () => createInvoice(uninvoicedDone.map((v) => v.id)) }, icon('receipt-text', 16), `为 ${uninvoicedDone.length} 次上门开票`);
    } else if (status === 'requires_invoicing') {
      primary = h('button.btn.primary', { type: 'button', onClick: () => createInvoice() }, icon('receipt-text', 16), '创建发票');
    } else if (status === 'completed' && linkedInvoices.length) {
      primary = h('a.btn.primary', { href: `#/invoices/${linkedInvoices[0].id}` }, icon('receipt-text', 16), `查看发票 #${linkedInvoices[0].number}`);
    } else if (status === 'unscheduled') {
      primary = h('a.btn.primary', { href: `#/jobs/${job.id}/edit?schedule=1` }, icon('calendar-plus', 16), '安排排班');
    } else if (status !== 'archived') {
      primary = h('button.btn.primary', { type: 'button', onClick: () => visitDialog(job.id) }, icon('calendar-plus', 16), '添加上门');
    }

    const more = moreButton((btn) =>
      openMenu(
        btn,
        [
          { label: '添加上门', icon: 'calendar-plus', run: () => visitDialog(job.id) },
          { label: '创建发票', icon: 'receipt-text', run: invoiceJob },
          { separator: true },
          job.closedAt
            ? { label: '重新打开工单', icon: 'undo', run: () => (reopenJob(store, job.id), toast('工单已重新打开')) }
            : {
                label: '关闭工单',
                icon: 'circle-check',
                description: '移除剩余未完成上门并标记为完成',
                run: async () => {
                  const open = visits.filter((v) => !v.completedAt && !v.invoiceId).length;
                  if (open && !(await confirmDialog({ title: '关闭此工单？', message: `将从日程中移除 ${open} 次未完成的上门安排。`, confirmLabel: '关闭工单' }))) return;
                  closeJob(store, job.id);
                  toast('工单已关闭');
                },
              },
          {
            label: '复制一份',
            icon: 'copy',
            run: async () => {
              const c = await duplicateDoc(store, 'jobs', job.id, app.today());
              toast(`已创建工单 #${c.number}`);
              navigate(`/jobs/${c.id}/edit`);
            },
          },
          job.archived
            ? { label: '取消归档', icon: 'unarchive', run: () => store.patch('jobs', job.id, { archived: false }) }
            : { label: '归档', icon: 'archive', run: () => (store.patch('jobs', job.id, { archived: true }), toast('工单已归档', { action: { label: '撤销', run: () => store.patch('jobs', job.id, { archived: false }) } })) },
          {
            label: '删除',
            icon: 'trash',
            danger: true,
            run: async () => {
              if (!(await confirmDialog({ title: `删除工单 #${job.number}？`, message: '此操作将永久删除该工单及其所有上门记录，已创建的发票将保留。', confirmLabel: '删除工单', danger: true }))) return;
              const undo = removeDoc(store, 'jobs', job.id);
              navigate('/jobs');
              // Its files go once Undo is no longer on offer.
              toast('工单已删除', { action: { label: '撤销', run: undo }, onDismiss: () => !store.get('jobs', job.id) && deleteAttachments([job]) });
            },
          },
        ],
        { align: 'end' },
      ),
    );

    const header = pageHeader({
      title: h('span.row', { style: { gap: '12px', flexWrap: 'wrap' } }, `工单 #${job.number}`, statusPill(status)),
      crumbs: [{ label: '工单', href: '#/jobs' }],
      subtitle: [job.title || '未命名工单', ' · 客户：', h('a', { href: `#/clients/${job.clientId}` }, clientName(client))],
      actions: [more, h('a.btn', { href: `#/jobs/${job.id}/edit` }, icon('pencil', 16), '编辑'), primary],
    });

    // ---- Visits --------------------------------------------------------------
    const sorted = [...visits].sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
    const open = sorted.filter((v) => !v.completedAt);
    const completed = sorted.filter((v) => v.completedAt).reverse();
    const visitRow = (v) => {
      const late = !v.completedAt && v.date && v.date < today;
      const inv = v.invoiceId ? store.get('invoices', v.invoiceId) : null;
      return h(
        `div.visit-row${v.completedAt ? '.done' : ''}`,
        h(
          'label.agenda-check-wrap',
          { title: v.completedAt ? '标记为未完成' : '标记为已完成' },
          h('input.agenda-check', {
            type: 'checkbox',
            checked: !!v.completedAt,
            disabled: !v.date || null,
            dataset: { focus: `check-${v.id}` },
            'aria-label': `${v.date ? formatDate(v.date) : '未排班上门'}：标记为${v.completedAt ? '未完成' : '已完成'}`,
            onChange: (e) => setVisitComplete(store, job.id, v.id, e.target.checked),
          }),
        ),
        h(
          'button.link-btn.grow',
          { type: 'button', style: { textAlign: 'left', color: 'inherit', fontWeight: '400', minWidth: '0' }, dataset: { focus: `visit-${v.id}` }, onClick: () => visitDialog(job.id, v.id) },
          h('div.visit-date', v.date ? visitLabel(v.date, today) : '尚未排班'),
          h('div.subtle', { style: { fontSize: '13px' } }, v.date ? formatTimeRange(v.start, v.end) : '选择日期以安排上门', late ? h('span.late', ' · 已逾期') : null, v.notes ? ` · ${v.notes}` : ''),
        ),
        inv ? h('a.pill.success.plain', { href: `#/invoices/${inv.id}` }, `发票 #${inv.number}`) : null,
        teamAvatars(v.assignees || []),
      );
    };
    const visibleDone = showAllDone ? completed : completed.slice(0, 3);
    const visitsCard = h(
      'section.card',
      h('div.card-head', h('h2.grow', '上门记录', h('span.count', ` 已完成 ${done.length} / ${visits.filter((v) => v.date || v.completedAt).length}`)), h('button.btn.sm', { type: 'button', onClick: () => visitDialog(job.id) }, icon('plus', 14), '添加上门')),
      h(
        'div.card-body.flush',
        open.length ? [h('div.menu-label', { style: { padding: '12px 18px 2px' } }, '待执行'), ...(showAllOpen ? open : open.slice(0, 5)).map(visitRow)] : null,
        open.length > 5 && !showAllOpen
          ? h('div.show-more', h('button.btn.sm.ghost', { type: 'button', onClick: () => ((showAllOpen = true), (refocus = `visit-${open[5].id}`), body.redraw()) }, `展开全部 ${open.length} 条待执行记录`))
          : null,
        completed.length ? [h('div.menu-label', { style: { padding: '12px 18px 2px' } }, '已完成'), ...visibleDone.map(visitRow)] : null,
        completed.length > 3 && !showAllDone
          ? h('div.show-more', h('button.btn.sm.ghost', { type: 'button', onClick: () => ((showAllDone = true), (refocus = `visit-${completed[3].id}`), body.redraw()) }, `展开全部 ${completed.length} 条已完成记录`))
          : null,
        !visits.length ? h('div.section-empty', h('span', '暂无上门记录。'), h('button.btn.sm', { type: 'button', onClick: () => visitDialog(job.id) }, '安排上门')) : null,
      ),
    );

    // ---- Costing -------------------------------------------------------------
    const t = computeTotals(job);
    const perVisit = job.billing === 'per_visit';
    const revenue = perVisit ? (t.subtotal - t.discount) * Math.max(1, visits.filter((v) => v.date || v.completedAt).length) : t.subtotal - t.discount;
    const lineCost = perVisit ? t.cost * Math.max(1, done.length) : t.cost;
    const entries = store.all('timeEntries').filter((e) => e.jobId === job.id);
    let labourMin = 0;
    let labourCost = 0;
    for (const e of entries) {
      const m = entryMinutes(e);
      labourMin += m;
      labourCost += Math.round((m / 60) * (lookup.member(e.memberId)?.laborRate || 0));
    }
    const expenses = store.all('expenses').filter((x) => x.jobId === job.id);
    const expenseCost = expenses.reduce((s, x) => s + (x.amount || 0), 0);
    const profit = revenue - lineCost - labourCost - expenseCost;
    const margin = revenue ? Math.round((profit / revenue) * 100) : 0;

    const costingCard = h(
      'section.card',
      h('div.card-head', h('h2.grow', '盈亏分析')),
      h(
        'div.card-body.stack',
        h('div.doc-meta', h('div', h('div.meta-label', perVisit ? '预期营收' : '工单金额'), h('div.meta-value', money(revenue))), h('div', h('div.meta-label', '利润'), h('div.meta-value', { style: { color: profit >= 0 ? 'var(--success)' : 'var(--danger)' } }, money(profit))), h('div', h('div.meta-label', '利润率'), h('div.meta-value', `${margin}%`))),
        h(
          'dl.kv',
          h('dt', '明细项成本'),
          h('dd.money', money(lineCost)),
          h('dt', '人工成本'),
          h('dd', h('span.money', money(labourCost)), h('span.subtle', ` · 已记录 ${formatHours(labourMin)}`)),
          h('dt', '关联费用'),
          h('dd', h('span.money', money(expenseCost)), h('span.subtle', ` · ${expenses.length} 笔`)),
        ),
      ),
    );

    const invoicesCard = h(
      'section.card',
      h('div.card-head', h('h2.grow', '发票', h('span.count', ` ${linkedInvoices.length}`))),
      h(
        'div.card-body.flush',
        linkedInvoices.length
          ? h(
              'ul.list',
              linkedInvoices.map((inv) =>
                h(
                  'li',
                  h(
                    'a.list-item',
                    { href: `#/invoices/${inv.id}` },
                    h('div.grow', h('div.title', `发票 #${inv.number}`), h('div.meta', formatDate(inv.issueDate))),
                    h('div', { style: { textAlign: 'right' } }, statusPill(invoiceStatus(inv, today, store.all('payments'))), h('div.meta.money', { style: { marginTop: '4px' } }, money(computeTotals(inv).total))),
                  ),
                ),
              ),
            )
          : h('div.section-empty', h('span', '尚未开票。'), h('button.btn.sm', { type: 'button', onClick: invoiceJob }, '创建发票')),
      ),
    );

    const summary = h(
      'section.card',
      h(
        'div.card-body',
        h(
          'div.doc-meta',
          h('div', h('div.meta-label', '工单类型'), h('div.meta-value', job.schedule?.repeat && job.schedule.repeat !== 'none' ? '定期工单' : '单次工单'), h('div.subtle', { style: { fontSize: '12px' } }, job.schedule?.start ? describeSchedule(job.schedule) : '待排班')),
          h('div', h('div.meta-label', '服务团队'), h('div.meta-value.row', { style: { gap: '6px' } }, teamAvatars(job.assignees || []), h('span.truncate', teamNames(job.assignees || [])))),
          h('div', h('div.meta-label', '开票方式'), h('div.meta-value', { on_completion: '完工后开票', per_visit: '每次上门后开票', none: '不提醒' }[job.billing] || '完工后开票')),
          h('div', h('div.meta-label', perVisit ? '单次金额' : '合计'), h('div.meta-value', money(t.total))),
        ),
        job.instructions ? h('div.notice', { style: { marginTop: '14px' } }, icon('clipboard'), h('span', { style: { whiteSpace: 'pre-line' } }, job.instructions)) : null,
      ),
    );

    const itemsCard = h('section.card', h('div.card-head', h('h2.grow', '产品与服务')), h('div.card-body.flush', lineItemsTable(job.items, { showCost: true }), h('hr.divider'), totalsBlock(job)));

    return [
      header,
      status === 'late' ? h('div.notice.danger', { style: { marginBottom: '16px' } }, icon('alert'), h('span', '该工单有上门安排已过预定日期且尚未标记完成。')) : null,
      status === 'requires_invoicing' ? h('div.notice.warning', { style: { marginBottom: '16px' } }, icon('receipt-text'), h('span', job.billing === 'per_visit' ? `有 ${uninvoicedDone.length} 次已完成的上门尚未开具发票。` : '所有上门均已完成，请创建发票以向客户收款。')) : null,
      h(
        'div.detail',
        h('div.detail-main', summary, visitsCard, checklistCard('jobs', job), itemsCard, invoicesCard, attachmentsCard('jobs', job, { title: '照片与文件' })),
        h(
          'div.detail-aside',
          clientCard(client, job.propertyId),
          costingCard,
          h(
            'section.card',
            h('div.card-head', h('h2.grow', '动态记录')),
            timeline([
              quote ? { at: quote.createdAt, label: `创建报价单 #${quote.number}`, icon: 'file-pen' } : null,
              quote?.approvedAt ? { at: quote.approvedAt, label: '报价单已批准', icon: 'check', tone: 'success' } : null,
              { at: job.createdAt, label: '创建工单', icon: 'hammer', tone: 'accent' },
              ...linkedInvoices.map((i) => ({ at: i.createdAt, label: `创建发票 #${i.number}`, icon: 'receipt-text' })),
              job.closedAt ? { at: job.closedAt, label: '关闭工单', icon: 'circle-check', tone: 'success' } : null,
            ]),
          ),
          notesCard('jobs', job),
        ),
      ),
    ];
  }, ['jobs', 'clients', 'invoices', 'payments', 'quotes', 'team', 'timeEntries', 'expenses']);

  const j = store.get('jobs', id);
  return { node: h('div.page', body), title: j ? `工单 #${j.number}` : '工单' };
}
