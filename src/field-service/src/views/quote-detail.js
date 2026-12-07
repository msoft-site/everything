/** A single quote: the document, status actions, and conversion to a job. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, statusPill, emptyState, moreButton } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { clientName } from '../core/format.js';
import { quoteStatus } from '../core/status.js';
import { computeTotals } from '../core/totals.js';
import { quoteToJob, duplicateDoc, removeDoc } from '../core/workflow.js';
import { clientCard, notesCard, money } from './common.js';
import { documentSheet, printDocument, sendDialog, timeline } from './docview.js';
import { attachmentsCard } from './attachments.js';
import { deleteAttachments } from '../files.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;

  const body = ctx.live(() => {
    const q = store.get('quotes', id);
    if (!q) return emptyState({ icon: 'file-pen', title: '未找到该报价单', headingLevel: 1, text: '该报价单可能已被删除。', actions: [h('a.btn.primary', { href: '#/quotes' }, '返回报价单列表')] });
    const status = quoteStatus(q);
    const client = lookup.client(q.clientId);
    const t = computeTotals(q);
    const job = q.jobId ? store.get('jobs', q.jobId) : null;

    // Sending again after changes were requested puts the quote back with the client.
    const markSent = () => store.patch('quotes', q.id, { status: !q.status || q.status === 'draft' || q.status === 'changes_requested' ? 'awaiting_response' : q.status, sentAt: q.sentAt || new Date().toISOString() });
    const approve = () => {
      store.patch('quotes', q.id, { status: 'approved', approvedAt: new Date().toISOString() });
      toast('报价单已批准', { action: { label: '转为工单', run: convert } });
    };
    const convert = async () => {
      const j = await quoteToJob(store, q.id);
      // Deleted meanwhile (here or on another device), e.g. from the toast's
      // Convert to job after leaving the page.
      if (!j) return toast('该报价单已不存在', { type: 'error' });
      toast(`已创建工单 #${j.number}，请继续安排日程。`);
      navigate(`/jobs/${j.id}/edit?schedule=1`);
    };

    let primary;
    if (status === 'draft') primary = h('button.btn.primary', { type: 'button', onClick: () => sendDialog('quotes', q, { onSent: () => (markSent(), toast('报价单已标记为已发送')) }) }, icon('send', 16), '发送报价单');
    else if (status === 'awaiting_response' || status === 'changes_requested') primary = h('button.btn.primary', { type: 'button', onClick: approve }, icon('check', 16), '标记已批准');
    else if (status === 'approved') primary = h('button.btn.primary', { type: 'button', onClick: convert }, icon('hammer', 16), '转为工单');
    else if (job) primary = h('a.btn.primary', { href: `#/jobs/${job.id}` }, icon('hammer', 16), `查看工单 #${job.number}`);

    const more = moreButton((btn) =>
      openMenu(
        btn,
        [
          { label: '打印或保存为 PDF', icon: 'printer', run: () => printDocument('quotes', q) },
          status !== 'draft' ? { label: '再次发送', icon: 'send', run: () => sendDialog('quotes', q, { onSent: markSent }) } : null,
          { separator: true },
          { heading: '状态' },
          // Once a job is made from it (archived or not) the quote stays approved.
          { label: '草稿', checked: status === 'draft', run: () => store.patch('quotes', q.id, { status: 'draft' }), disabled: !!q.jobId },
          { label: '待回复', checked: status === 'awaiting_response', run: () => store.patch('quotes', q.id, { status: 'awaiting_response', sentAt: q.sentAt || new Date().toISOString() }), disabled: !!q.jobId },
          { label: '需修改', checked: status === 'changes_requested', run: () => store.patch('quotes', q.id, { status: 'changes_requested' }), disabled: !!q.jobId },
          { label: '已批准', checked: status === 'approved' || !!q.jobId, run: approve, disabled: !!q.jobId },
          { separator: true },
          !q.jobId && status !== 'approved' ? { label: '转为工单', icon: 'hammer', run: convert } : null,
          {
            label: '复制一份',
            icon: 'copy',
            run: async () => {
              const c = await duplicateDoc(store, 'quotes', q.id, app.today());
              toast(`已创建报价单 #${c.number}`);
              navigate(`/quotes/${c.id}/edit`);
            },
          },
          q.archived
            ? { label: '取消归档', icon: 'unarchive', run: () => store.patch('quotes', q.id, { archived: false }) }
            : { label: '归档', icon: 'archive', run: () => (store.patch('quotes', q.id, { archived: true }), toast('报价单已归档', { action: { label: '撤销', run: () => store.patch('quotes', q.id, { archived: false }) } })) },
          {
            label: '删除',
            icon: 'trash',
            danger: true,
            run: async () => {
              if (!(await confirmDialog({ title: `删除报价单 #${q.number}？`, message: '此操作将永久删除该报价单，客户及已转换的工单不受影响。', confirmLabel: '删除报价单', danger: true }))) return;
              const undo = removeDoc(store, 'quotes', q.id);
              navigate('/quotes');
              toast('报价单已删除', { action: { label: '撤销', run: undo }, onDismiss: () => !store.get('quotes', q.id) && deleteAttachments([q]) });
            },
          },
        ],
        { align: 'end' },
      ),
    );

    const header = pageHeader({
      title: h('span.row', { style: { gap: '12px', flexWrap: 'wrap' } }, `报价单 #${q.number}`, statusPill(status)),
      crumbs: [{ label: '报价单', href: '#/quotes' }],
      subtitle: [q.title || '未命名报价单', ' · 客户：', h('a', { href: `#/clients/${q.clientId}` }, clientName(client))],
      actions: [more, h('a.btn', { href: `#/quotes/${q.id}/edit` }, icon('pencil', 16), '编辑'), primary],
    });

    const optionalCount = (q.items || []).filter((i) => i.optional).length;
    return [
      header,
      status === 'changes_requested' ? h('div.notice.danger', { style: { marginBottom: '16px' } }, icon('alert'), h('span', '客户提出了修改意见，请编辑报价单后重新发送。')) : null,
      h(
        'div.detail',
        h(
          'div.detail-main',
          h('section.card.sheet-card', documentSheet('quotes', q)),
          attachmentsCard('quotes', q),
          optionalCount ? h('div.notice', icon('info'), h('span', `包含 ${optionalCount} 个可选项。客户选中某项后请勾选“计入总计”，转为工单时仅会带入已选中的项目。`)) : null,
        ),
        h(
          'div.detail-aside',
          h(
            'section.card',
            h(
              'div.card-body',
              h(
                'div.doc-meta',
                h('div', h('div.meta-label', '合计'), h('div.meta-value.big-number', { style: { fontSize: '22px' } }, money(t.total))),
                h('div', h('div.meta-label', '预估利润'), h('div.meta-value', { style: { fontSize: '18px', color: t.profit >= 0 ? 'var(--success)' : 'var(--danger)' } }, money(t.profit)), h('div.subtle', { style: { fontSize: '12px' } }, t.subtotal ? `利润率 ${Math.round((t.profit / Math.max(1, t.subtotal - t.discount)) * 100)}%` : '')),
              ),
            ),
          ),
          clientCard(client, q.propertyId),
          h(
            'section.card',
            h('div.card-head', h('h2.grow', '动态记录')),
            timeline([
              { at: q.createdAt, label: '创建报价单', icon: 'file-pen' },
              { at: q.sentAt, label: '已发送给客户', icon: 'send', tone: 'accent' },
              ...(q.emails || []).map((e) => ({ at: e.at, label: `已发邮件至 ${(e.to || []).join('、')}`, icon: 'mail', tone: 'accent' })),
              { at: q.approvedAt, label: '已批准', icon: 'check', tone: 'success' },
              job ? { at: job.createdAt, label: `已转为工单 #${job.number}`, icon: 'hammer', tone: 'success' } : null,
            ]),
          ),
          notesCard('quotes', q),
        ),
      ),
    ];
  }, ['quotes', 'clients', 'jobs', 'settings', 'team']);

  const q = store.get('quotes', id);
  return { node: h('div.page', body), title: q ? `报价单 #${q.number}` : '报价单' };
}
