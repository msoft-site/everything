import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store, contractStats, upcomingRenewals, dueObligations } from '../lib/store.js';
import { renewalInfo, formatDate, needsAttention } from '../lib/dates.js';
import { formatMoney, DOT } from '../lib/util.js';
import { sortedTotals, convertTotals, normalizeCurrency } from '../lib/money.js';
import { openModal } from '../ui/modal.js';
import { contractRow, emptyState, ownerBadge, attentionLine } from '../ui/bits.js';
import { openContractForm } from '../ui/contract-form.js';

const RENEWALS_LINK = { href: '#/renewals', label: '查看全部续约' };
const OBLIGATIONS_LINK = { href: '#/obligations', label: '查看全部履约义务' };

export function dashboardView() {
  const root = el('div.view');
  const body = el('div');

  function render() {
    clear(body);
    const stats = contractStats(store.contracts);
    const renewals = upcomingRenewals(store.contracts.filter((c) => c.status === 'active'));
    const obligations = dueObligations(store.contracts);

    if (!store.contracts.length) {
      body.append(emptyState({
        icon: 'scroll',
        title: '暂无合同',
        sub: '添加您的第一份合同，即可开始追踪续约节点与履约义务。',
        action: el('button.btn.btn-primary', { onclick: () => openContractForm() }, '添加合同'),
      }));
      return;
    }

    /* Stat tiles */
    body.append(el('div.stat-grid', {},
      stat('生效中合同', String(stats.active), 'file-text'),
      stat('60 天内续约', String(stats.expiring60), 'calendar-clock',
        { tone: stats.expiring60 > 0 ? 'warn' : null }),
      stat('待履约义务', String(stats.openObligations), 'checklist'),
      valueTile(stats.annualByCurrency)
    ));

    /* Needs attention: renewals with no decision recorded yet */
    const urgent = store.contracts
      .map((c) => ({ contract: c, info: renewalInfo(c) }))
      .filter(({ contract, info }) => needsAttention(contract, info))
      .sort((a, b) => a.info.daysLeft - b.info.daysLeft);
    if (urgent.length) {
      body.append(section('待处理续约', RENEWALS_LINK,
        urgent.slice(0, 4).map(({ contract, info }) =>
          contractRow(contract, info, { sub: attentionLine(contract, info) }))));
    }

    /* Upcoming renewals */
    body.append(section('近期续约与到期', RENEWALS_LINK,
      renewals.length
        ? renewals.slice(0, 5).map(({ contract, info }) => contractRow(contract, info))
        : el('p.quiet-note', {}, '未来 90 天内暂无即将续约或到期的合同。')));

    /* Obligations due soon */
    body.append(section('近期履约义务', OBLIGATIONS_LINK,
      obligations.length
        ? obligations.slice(0, 6).map(({ contract, obligation, daysLeft }) =>
          el('a.list-row', { href: `#/contracts/${contract.id}` },
            el(`span.due-dot${daysLeft < 0 ? '.overdue' : ''}`, {
              html: icon(daysLeft < 0 ? 'alert' : 'clock', 16, 2),
            }),
            el('div.grow.min0', {},
              el('div.row-title', {}, obligation.text),
              el('div.row-sub', {}, `${contract.title}${DOT}${daysLeft < 0 ? '已逾期，原定' : '截止日期'} ${formatDate(obligation.due)}`)
            ),
            ownerBadge(obligation.owner)
          ))
        : el('p.quiet-note', {}, '未来 30 天内暂无带截止日期的履约义务。')));
  }

  /*
   * Three of these four tiles are figures and the fourth opens a breakdown,
   * and nothing on it said so: it sat in the row looking exactly like the
   * numbers beside it, so the only way to the per-currency detail was to
   * guess that this one could be pressed. It carries the chevron every other
   * row in the app uses to say the same thing.
   */
  function stat(label, value, ic, { tone = null, sub = null, onClick = null } = {}) {
    const spec = `${onClick ? 'button' : 'div'}.stat${tone ? `.stat-${tone}` : ''}${onClick ? '.stat-btn' : ''}`;
    return el(spec, onClick ? { type: 'button', onclick: onClick } : {},
      el('div.stat-top', { html: icon(ic, 16, 2) },
        el('span', {}, label),
        onClick && el('span.stat-chev', { html: icon('chevR', 15, 2.2) })),
      el('div.stat-value', {}, value),
      sub && el('div.stat-sub', {}, sub)
    );
  }

  /**
   * Yearly value, one figure per currency. The tile shows the largest and
   * says plainly that there is more — a single summed number across
   * currencies would be wrong, and wrong numbers end up in budgets.
   */
  function valueTile(byCurrency) {
    const totals = sortedTotals(byCurrency);
    const reporting = normalizeCurrency(store.settings.reportingCurrency, '');
    const converted = reporting
      ? convertTotals(byCurrency, reporting, store.settings.rates)
      : { total: null, missing: [] };

    const headline = totals.length
      ? formatMoney(totals[0].amount, totals[0].currency)
      : formatMoney(0, store.settings.currency);

    let sub = null;
    if (totals.length > 1) {
      if (converted.total !== null) {
        sub = `约合计 ${formatMoney(converted.total, reporting)}`;
      } else {
        const second = formatMoney(totals[1].amount, totals[1].currency);
        sub = totals.length === 2
          ? `另含 ${second}`
          : `另含 ${second} 及其他 ${totals.length - 2} 种币种`;
      }
    }

    return stat('年化合同总额', headline, 'money', {
      sub,
      onClick: totals.length > 1 ? () => openTotalsBreakdown(totals, reporting, converted) : null,
    });
  }

  function openTotalsBreakdown(totals, reporting, converted) {
    const rates = store.settings.rates || {};
    const content = el('div', {},
      el('p.modal-note', {}, '系统默认按各币种独立汇总，仅在您手动配置汇率后才会提供折算估算值。'),
      el('div.list', {}, totals.map(({ currency, amount }) =>
        el('div.list-row', {},
          el('span.badge.badge-muted', {}, currency),
          el('div.grow.min0', {}, el('div.row-title', {}, `${formatMoney(amount, currency)} / 年`)),
          currency !== reporting && rates[currency]?.rate
            ? el('span.row-sub', {}, `1 ${currency} = ${rates[currency].rate} ${reporting}`)
            : null
        ))),
      reporting && converted.total !== null
        ? el('div.callout.callout-ok', { style: { marginTop: '16px' } },
          el('span', { html: icon('money', 18, 2) }),
          el('div', {},
            el('strong', {}, `约 ${formatMoney(converted.total, reporting)} / 年`),
            el('div.callout-sub', {}, ratesProvenance(totals, reporting, rates))
          ))
        : null,
      reporting && converted.missing.length
        ? el('p.quiet-note', { style: { marginTop: '12px' } },
          `尚未设置 ${converted.missing.join('、')} 的折算汇率，因此暂不显示合并总额。`)
        : null,
      !reporting
        ? el('p.quiet-note', { style: { marginTop: '12px' } },
          '需要统一口径对比总额？您可以在“设置”中指定报表币种并录入自定义汇率。')
        : null,
      el('a.btn.btn-ghost.btn-block', {
        href: '#/settings', style: { marginTop: '12px' },
        onclick: () => modal.close(),
      }, reporting ? '前往设置更新汇率' : '前往设置配置币种折算')
    );
    const modal = openModal({ title: '各币种年化合同总额', content });
  }

  /** "按您录入的汇率计算，录入日期 2026年8月6日" — with the oldest date, which is the honest one. */
  function ratesProvenance(totals, reporting, rates) {
    const dates = totals
      .filter(({ currency }) => currency !== reporting)
      .map(({ currency }) => rates[currency]?.at)
      .filter(Boolean)
      .sort();
    if (!dates.length) return '按您录入的自定义汇率计算。';
    const oldest = formatDate(dates[0]);
    return dates.length === 1 || dates[0] === dates[dates.length - 1]
      ? `按您录入的汇率计算（录入于 ${oldest}）。`
      : `按您录入的汇率计算（最早录入于 ${oldest}）。`;
  }

  /*
   * The link carries the name of the page it goes to. On screen the heading
   * beside it says which list "View all" belongs to, but a screen reader
   * reading the links on their own got "View all" three times over, with
   * nothing to tell one from another.
   */
  function section(title, { href, label }, children) {
    return el('section.card', {},
      el('div.card-head', {},
        el('h2.card-title', {}, title),
        href && el('a.card-more', { href, 'aria-label': label }, '查看全部')
      ),
      el('div.list', {}, children)
    );
  }

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '概览'),
        el('p.page-sub', {}, '今日合同履约与续约状态一览')
      ),
      el('button.btn.btn-primary.head-add', {
        html: icon('plus', 16, 2.2),
        onclick: () => openContractForm(),
      }, ' 新建合同')
    ),
    body
  );

  render();
  store.addEventListener('change', render);
  root.destroy = () => store.removeEventListener('change', render);
  return root;
}
