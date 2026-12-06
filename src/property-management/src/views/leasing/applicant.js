/** One applicant: contact, unit, income check, screening, decision. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, statusPill, emptyState, moreButton, card } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { navigate } from '../../ui/router.js';
import { money, date, kvList, notesCard, deleteWithUndo } from '../common.js';
import { attachmentsCard } from '../attachments.js';
import { personName, telHref } from '../../core/format.js';
import { incomeRatio, ratioTone, SCREENING_ITEMS, screeningProgress } from './shared.js';
import { applicantRent, applicantUnitLabel, statusActions } from './applicants.js';
import { openCompose } from '../maintenance/shared.js';

const RATIO_TEXT = { good: '符合通常的 3 倍月租收入标准', fair: '略低于通常的 3 倍月租收入标准', low: '明显低于通常的 3 倍月租收入标准' };

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  const body = ctx.live(() => {
    const a = store.get('applicants', id);
    if (!a) return emptyState({ icon: 'contact', title: '未找到该申请人', headingLevel: 1, text: '该记录可能已被删除。', actions: [h('a.btn.primary', { href: '#/applicants' }, '返回申请人列表')] });
    const unit = lookup.unit(a.unitId);
    const rent = applicantRent(a);
    const ratio = incomeRatio(a.income, rent);
    const tone = ratioTone(ratio);
    const lease = a.leaseId ? lookup.lease(a.leaseId) : null;
    const prog = screeningProgress(a);

    const createLease = () => navigate(`/leases/new?applicantId=${a.id}${a.unitId ? `&unitId=${a.unitId}` : ''}`);
    const primary = lease
      ? h('a.btn.primary', { href: `#/leases/${lease.id}` }, icon('file-signature', 16), '查看租约')
      : a.status === 'approved' || a.status === 'converted' // converted, but the lease was deleted
        ? h('button.btn.primary', { type: 'button', onClick: createLease }, icon('file-signature', 16), '创建租约')
        : a.status === 'new'
          ? h('button.btn.primary', { type: 'button', onClick: () => statusActions(a)[0].run() }, icon('clipboard-check', 16), '开始审核')
          : a.status === 'screening'
            ? h('button.btn.primary', { type: 'button', onClick: () => statusActions(a).find((x) => x.label === '批准申请').run() }, icon('check', 16), '批准申请')
            : null;

    const more = moreButton((btn) =>
      openMenu(btn, [
        { label: '编辑', icon: 'pencil', href: `#/applicants/${a.id}/edit` },
        a.email ? { label: '发送邮件', icon: 'mail', run: () => openCompose({ to: [{ name: personName(a), email: a.email }], subject: unit ? `关于您申请 ${lookup.unitLabel(unit.id)} 的进展` : '关于您的租房申请', body: `${a.firstName || personName(a)} 您好：\n\n`, related: { type: 'applicant', id: a.id } }) } : null,
        ...statusActions(a).filter((x) => !(a.status === 'new' && x.label === '开始审核') && !(a.status === 'screening' && x.label === '批准申请')),
        { separator: true },
        { label: '删除', icon: 'trash', danger: true, run: () => deleteWithUndo('applicants', a, { title: '删除此申请人？', message: `${personName(a)} 及其备注将被移除。`, label: '申请人已删除', after: () => navigate('/applicants') }) },
      ]),
    );

    const screening = h(
      'ul.screening',
      SCREENING_ITEMS.map((it) =>
        h(
          'li',
          h(
            'label.check',
            h('input', {
              type: 'checkbox',
              checked: !!a.screening?.[it.id],
              disabled: ['converted'].includes(a.status) || null,
              onChange: (e) => {
                store.patch('applicants', a.id, (x) => ((x.screening = { ...(x.screening || {}), [it.id]: e.target.checked }), x));
                if (e.target.checked && a.status === 'new') store.patch('applicants', a.id, { status: 'screening' });
              },
            }),
            it.label,
          ),
        ),
      ),
    );

    const main = h(
      'div.detail-main',
      card({
        title: '收入核验',
        body: h(
          'div.income-check',
          h('div.income-figures', h('div', h('span.stat-label', '月收入'), h('span.big-num', a.income ? money(a.income) : '未填写')), h('div', h('span.stat-label', '月租金'), h('span.big-num', rent ? money(rent) : '未选单元')), h('div', h('span.stat-label', '收入房租比'), h(`span.big-num.ratio-text-${tone || 'none'}`, ratio === null ? '暂无' : `${ratio}倍`))),
          ratio !== null ? h(`div.ratio-bar.ratio-${tone}`, { role: 'img', 'aria-label': `月收入为月租金的 ${ratio} 倍` }, h('span', { style: { width: `${Math.min(100, (ratio / 4) * 100)}%` } }), h('i', { style: { left: '75%' }, title: '3 倍租金线' })) : null,
          h('p.subtle', ratio === null ? '请填写申请人月收入并选择意向单元以进行对比。' : RATIO_TEXT[tone]),
        ),
      }),
      card({ title: '背景审查', count: `${prog.done}/${prog.total}`, body: h('div.stack', screening, h('p.subtle', { style: { fontSize: '12px' } }, '勾选后自动保存。')) }),
      notesCard('applicants', a),
      attachmentsCard('applicants', a, { title: '申请材料附件' }),
    );
    const aside = h(
      'div.detail-aside',
      card({
        title: '联系方式',
        body: kvList([
          ['电子邮箱', a.email ? h('a', { href: `mailto:${a.email}` }, a.email) : null],
          ['联系电话', a.phone ? h('a', { href: telHref(a.phone) }, a.phone) : null],
          ['工作单位', a.employer || null],
          ['获知渠道', a.source || null],
        ]),
      }),
      card({
        title: '申请详情',
        body: kvList([
          ['状态', statusPill(a.status)],
          ['意向单元', unit ? h('a', { href: `#/units/${unit.id}` }, applicantUnitLabel(a)) : applicantUnitLabel(a)],
          ['申请日期', date(a.appliedOn)],
          ['期望入住日期', a.moveIn ? date(a.moveIn) : '未填写'],
          ['审批日期', a.decidedOn ? date(a.decidedOn) : null],
          ['关联租约', lease ? h('a', { href: `#/leases/${lease.id}` }, `租约 ${lease.number || ''}`.trim()) : null],
        ]),
      }),
    );
    return h(
      'div',
      pageHeader({ title: personName(a), crumbs: [{ label: '租房申请人', href: '#/applicants' }], after: h('div.row.header-pills', statusPill(a.status), unit ? h('span.subtle', applicantUnitLabel(a)) : null), actions: [more, primary] }),
      a.status === 'approved' && !lease ? h('div.notice.accent', icon('check'), h('span.grow', '申请已批准，请创建租约以办理入住。'), h('button.btn.sm.primary', { type: 'button', onClick: createLease }, '创建租约')) : null,
      h('div.detail', main, aside),
    );
  }, ['applicants', 'units', 'leases']);
  return { node: h('div.page', body), title: personName(store.get('applicants', id)) || '租房申请人' };
}

