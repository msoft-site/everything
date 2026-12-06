/** Offers: every offer across jobs, with its lifecycle actions. */
import { el } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { avatar, badge, emptyState, offerStatusBadge, segmented } from '../components.js';
import { openOfferEditor } from '../editors/offer.js';
import { offerActions } from './candidate.js';
import { isOpenOffer } from '../../core/offers.js';
import { isActive } from '../../core/pipeline.js';
import { daysBetween, formatDate, formatTimestamp, todayISO } from '../../lib/dates.js';
import { formatMoney, plural } from '../../lib/format.js';

export function renderOffers(ctx) {
  const { store, ui } = ctx;
  const { offers, candidates, jobs } = store.state;
  const tab = ui.offerTab ?? 'open';
  const today = todayISO();

  const shown = offers
    .filter((o) => (tab === 'open' ? isOpenOffer(o) : !isOpenOffer(o)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const header = el(
    'div',
    { class: 'view-header' },
    el(
      'div',
      {},
      el('h1', {}, '录用 Offer'),
      el('p', { class: 'subtitle' }, `${offers.filter(isOpenOffer).length} 份进行中的 Offer`)
    ),
    el(
      'div',
      { class: 'view-actions' },
      segmented(
        [
          { value: 'open', label: '进行中' },
          { value: 'closed', label: '已结束' },
        ],
        tab,
        (v) => {
          ui.offerTab = v;
          ctx.refresh();
        },
        'Offer 状态'
      ),
      el('button', { class: 'btn btn-primary', onClick: () => openOfferEditor(ctx) }, icon('plus', 15), '新建 Offer')
    )
  );

  if (shown.length === 0) {
    return [
      header,
      emptyState({
        iconName: 'signature',
        title: tab === 'open' ? '暂无进行中的 Offer' : '暂无已结束的 Offer',
        message:
          tab === 'open'
            ? '在此起草、发送 Offer 并记录电子签名，系统将自动为您生成录用函。'
            : '已签署、已拒绝或已撤回的 Offer 将归档保存在此处。',
        actions: tab === 'open' ? [el('button', { class: 'btn btn-primary', onClick: () => openOfferEditor(ctx) }, icon('plus', 15), '新建 Offer')] : [],
      }),
    ];
  }

  return [
    header,
    el(
      'div',
      { class: 'offer-list' },
      shown.map((offer) => {
        const candidate = candidates.find((c) => c.id === offer.candidateId);
        const job = jobs.find((j) => j.id === offer.jobId);
        const expiresIn = offer.expires && offer.status === 'sent' ? daysBetween(today, offer.expires) : null;
        // Archiving keeps an open offer on the books but takes Send and
        // "Record signature" off it; without a flag the row looks exactly
        // like a live one, missing its main action for no visible reason.
        // Same rule the Interviews view applies to its own kept records.
        const archived = candidate && !isActive(candidate);
        return el(
          'div',
          { class: 'card card-pad offer-card' },
          el(
            'div',
            { class: 'offer-card-head' },
            avatar(candidate?.name),
            el(
              'div',
              { class: 'item-main' },
              el(
                'button',
                { class: 'link-button item-title', onClick: () => ctx.navigate(`candidates/${offer.candidateId}`) },
                candidate?.name ?? '未知候选人'
              ),
              el('div', { class: 'item-sub' }, job?.title ?? '已删除的职位')
            ),
            archived ? badge(candidate.status === 'rejected' ? '已拒绝' : '已撤回', candidate.status === 'rejected' ? 'danger' : '') : null,
            offerStatusBadge(offer.status)
          ),
          el(
            'div',
            { class: 'offer-card-terms' },
            el('span', { class: 'offer-salary tnum' }, `${formatMoney(offer.salary, offer.currency)} / 年`),
            el(
              'span',
              { class: 'muted small' },
              [
                offer.bonus ? `奖金 ${formatMoney(offer.bonus, offer.currency)}` : null,
                offer.equity || null,
                `${formatDate(offer.startDate)} 入职`,
                offer.signedAt ? `${formatTimestamp(offer.signedAt)} 签署` : null,
              ]
                .filter(Boolean)
                .join(' · ')
            )
          ),
          expiresIn !== null
            ? el(
                'div',
                { class: `offer-expiry${expiresIn <= 3 ? ' is-urgent' : ''}` },
                icon('hourglass', 13),
                expiresIn < 0 ? '已过期，请跟进或撤回' : expiresIn === 0 ? '今日到期' : `${expiresIn} 天后过期`
              )
            : null,
          offerActions(ctx, offer)
        );
      })
    ),
  ];
}
