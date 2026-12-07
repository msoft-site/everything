/** A single request and its assessment, with conversion to a quote or job. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, statusPill, emptyState, moreButton } from '../ui/components.js';
import { openMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { navigate } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { clientName } from '../core/format.js';
import { requestStatus } from '../core/status.js';
import { formatDate, formatTimeRange } from '../core/dates.js';
import { requestToQuote, requestToJob } from '../core/workflow.js';
import { clientCard, notesCard, teamAvatars, teamNames } from './common.js';
import { timeline } from './docview.js';
import { attachmentsCard } from './attachments.js';
import { deleteAttachments } from '../files.js';

const TIME_LABEL = { any: '任意时间', morning: '上午', afternoon: '下午', evening: '晚上' };

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  const body = ctx.live(() => {
    const r = store.get('requests', id);
    if (!r) return emptyState({ icon: 'inbox', title: '未找到该服务请求', headingLevel: 1, text: '该服务请求可能已被删除。', actions: [h('a.btn.primary', { href: '#/requests' }, '返回服务请求列表')] });
    const today = app.today();
    const status = requestStatus(r, today);
    const client = lookup.client(r.clientId);
    const target = r.convertedTo ? store.get(r.convertedTo.type === 'quote' ? 'quotes' : 'jobs', r.convertedTo.id) : null;
    const targetTypeLabel = r.convertedTo?.type === 'quote' ? '报价单' : '工单';

    const toQuote = async () => {
      const q = await requestToQuote(store, r.id);
      // Already being turned into a job by an earlier click: that one leads on.
      if (!q || !store.get('quotes', q.id)) return;
      toast(`已创建报价单 #${q.number}`);
      navigate(`/quotes/${q.id}/edit`);
    };
    const toJob = async () => {
      const j = await requestToJob(store, r.id);
      if (!j || !store.get('jobs', j.id)) return;
      toast(`已创建工单 #${j.number}`);
      navigate(`/jobs/${j.id}/edit?schedule=1`);
    };
    const setAssessmentDone = (done) => store.patch('requests', r.id, (x) => ((x.assessment = { ...x.assessment, completedAt: done ? new Date().toISOString() : null }), x));

    const primary = target
      ? h('a.btn.primary', { href: `#/${r.convertedTo.type === 'quote' ? 'quotes' : 'jobs'}/${target.id}` }, icon(r.convertedTo.type === 'quote' ? 'file-pen' : 'hammer', 16), `查看${targetTypeLabel} #${target.number}`)
      : h('button.btn.primary', { type: 'button', onClick: toQuote }, icon('file-pen', 16), '转为报价单');

    const more = moreButton((btn) =>
      openMenu(
        btn,
        [
          !target ? { label: '转为工单', icon: 'hammer', run: toJob } : null,
          r.assessment && !r.assessment.completedAt ? { label: '标记勘查完成', icon: 'check', run: () => (setAssessmentDone(true), toast('现场勘查已完成')) } : null,
          r.assessment?.completedAt ? { label: '标记勘查未完成', icon: 'undo', run: () => setAssessmentDone(false) } : null,
          { separator: true },
          r.archived
            ? { label: '取消归档', icon: 'unarchive', run: () => store.patch('requests', r.id, { archived: false }) }
            : { label: '归档', icon: 'archive', run: () => (store.patch('requests', r.id, { archived: true }), toast('服务请求已归档', { action: { label: '撤销', run: () => store.patch('requests', r.id, { archived: false }) } })) },
          {
            label: '删除',
            icon: 'trash',
            danger: true,
            run: async () => {
              if (!(await confirmDialog({ title: `删除服务请求 #${r.number}？`, message: '此操作将永久删除该服务请求及其勘查记录。', confirmLabel: '删除请求', danger: true }))) return;
              const removed = store.remove('requests', r.id);
              navigate('/requests');
              toast('服务请求已删除', { action: { label: '撤销', run: () => store.restore('requests', removed) }, onDismiss: () => !store.get('requests', r.id) && deleteAttachments([removed]) });
            },
          },
        ],
        { align: 'end' },
      ),
    );

    const a = r.assessment;
    const assessmentCard = h(
      'section.card',
      h('div.card-head', h('h2.grow', '现场勘查'), a?.completedAt || a?.date ? statusPill(a.completedAt ? 'assessment_complete' : a.date < today ? 'assessment_overdue' : 'assessment_scheduled') : null),
      h(
        'div.card-body',
        a
          ? h(
              'div.stack',
              h(
                'div.doc-meta',
                h('div', h('div.meta-label', '日期'), h('div.meta-value', a.date ? formatDate(a.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '未设置')),
                h('div', h('div.meta-label', '时间'), h('div.meta-value', formatTimeRange(a.start, a.end))),
                h('div', h('div.meta-label', '团队'), h('div.meta-value.row', { style: { gap: '6px' } }, teamAvatars(a.assignees || []), h('span', teamNames(a.assignees || [])))),
              ),
              a.instructions ? h('p.message-block', a.instructions) : null,
              h(
                'div.row',
                a.completedAt
                  ? h('span.subtle', `完成于 ${formatDate(a.completedAt)}`)
                  : h('button.btn', { type: 'button', onClick: () => (setAssessmentDone(true), toast('现场勘查已完成')) }, icon('check', 16), '标记完成'),
                h('a.btn.ghost', { href: `#/requests/${r.id}/edit` }, '重新安排'),
              ),
            )
          : h('div.section-empty', { style: { padding: '0' } }, h('span', '尚未安排现场勘查。'), h('a.btn.sm', { href: `#/requests/${r.id}/edit` }, icon('calendar-plus', 14), '安排勘查')),
      ),
    );

    return [
      pageHeader({
        title: h('span.row', { style: { gap: '12px', flexWrap: 'wrap' } }, `服务请求 #${r.number || ''}`, statusPill(status)),
        crumbs: [{ label: '服务请求', href: '#/requests' }],
        subtitle: [r.title || '未命名服务请求', ' · 来自 ', h('a', { href: `#/clients/${r.clientId}` }, clientName(client))],
        actions: [more, h('a.btn', { href: `#/requests/${r.id}/edit` }, icon('pencil', 16), '编辑'), primary],
      }),
      h(
        'div.detail',
        h(
          'div.detail-main',
          h(
            'section.card',
            h('div.card-head', h('h2.grow', '服务需求详情')),
            h(
              'div.card-body.stack',
              h('p.message-block', { style: { color: 'var(--text)' } }, r.details || '未填写详情。'),
              h(
                'dl.kv',
                h('dt', '接收日期'),
                h('dd', formatDate(r.createdAt)),
                h('dt', '来源'),
                h('dd', r.source || '未指定'),
                h('dt', '期望日期'),
                h('dd', r.availability?.dates?.length ? r.availability.dates.map((d) => formatDate(d, { weekday: 'short', month: 'short', day: 'numeric' })).join('、') : '时间灵活'),
                h('dt', '期望时段'),
                h('dd', r.availability?.times?.length ? r.availability.times.map((t) => TIME_LABEL[t] || t).join('、') : '时间灵活'),
              ),
            ),
          ),
          assessmentCard,
          attachmentsCard('requests', r, { title: '客户提供的照片' }),
        ),
        h(
          'div.detail-aside',
          clientCard(client, r.propertyId),
          h(
            'section.card',
            h('div.card-head', h('h2.grow', '动态记录')),
            timeline([
              { at: r.createdAt, label: '收到服务请求', icon: 'inbox' },
              a?.completedAt ? { at: a.completedAt, label: '现场勘查已完成', icon: 'check', tone: 'success' } : null,
              target ? { at: target.createdAt, label: `已转为${targetTypeLabel} #${target.number}`, icon: r.convertedTo.type === 'quote' ? 'file-pen' : 'hammer', tone: 'accent' } : null,
            ]),
          ),
          notesCard('requests', r),
        ),
      ),
    ];
  }, ['requests', 'clients', 'quotes', 'jobs', 'team']);
  const r = store.get('requests', id);
  return { node: h('div.page', body), title: r ? `服务请求 #${r.number}` : '服务请求' };
}
