/** Banking: bank accounts with balances and reconciliation status. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { pageHeader, stat, dataTable, emptyState, statusPill } from '../../ui/components.js';
import { bankAccounts } from '../../core/accounts.js';
import { unreconciledLines, lastReconciliation } from '../../core/financials.js';
import { money, date } from '../common.js';
import { accountDialog, stmtCell, runTx } from './shared.js';
import { navigate } from '../../ui/router.js';

export function render(ctx) {
  const store = app.store;

  const body = ctx.live(() => {
    const ledger = app.ledger();
    const today = app.today();
    const banks = bankAccounts(store.all('accounts'));
    const rows = banks.map((a) => {
      const open = store.all('reconciliations').find((r) => r.accountId === a.id && r.status === 'open');
      return { a, balance: ledger.account(a.id), pending: unreconciledLines(store, a.id, today).length, last: lastReconciliation(store, a.id), open };
    });
    const total = rows.reduce((s, r) => s + r.balance, 0);
    const pending = rows.reduce((s, r) => s + r.pending, 0);
    return [
      h(
        'div.stats',
        stat({ label: '现金总额', value: money(total), sub: `共 ${rows.length} 个银行账户` }),
        stat({ label: '待对账笔数', value: pending.toLocaleString(), sub: '待与银行对账单核对的交易', tone: pending ? 'warning' : null }),
      ),
      h(
        'section.card.list-card',
        { 'aria-label': '银行账户列表' },
        dataTable({
          caption: '银行账户',
          rows,
          rowHref: (r) => `#/banking/${r.a.id}`,
          columns: [
            { id: 'name', label: '账户名称', render: (r) => h('span.acct-desc', h('span.primary-link', r.a.name), r.a.description ? h('span.acct-memo', r.a.description) : null) },
            { id: 'no', label: '账号尾号', render: (r) => (r.a.last4 ? h('span.subtle.nowrap', `•••• ${r.a.last4}`) : h('span.subtle', '未设置')) },
            {
              id: 'rec',
              label: '最近对账',
              render: (r) => (r.open ? statusPill('open') : r.last ? h('span.nowrap', date(r.last.statementDate)) : h('span.subtle', '从未对账')),
            },
            { id: 'pending', label: '未对账', align: 'r', render: (r) => (r.pending ? h('span.num', r.pending.toLocaleString()) : h('span.subtle', '无')) },
            { id: 'balance', label: '余额', align: 'r', render: (r) => stmtCell(r.balance, { strong: true }) },
          ],
          mobile: (r) =>
            h(
              'a.mobile-row',
              { href: `#/banking/${r.a.id}` },
              h('span.acct-bank-icon', icon('landmark', 18)),
              h('div.grow', { style: { minWidth: 0 } }, h('div.m-title', r.a.name), h('div.m-sub', [r.a.last4 ? `••${r.a.last4}` : '', r.pending ? `${r.pending} 笔未对账` : '已全部对账'].filter(Boolean).join(' · '))),
              h('div.m-end', stmtCell(r.balance, { strong: true })),
            ),
          empty: emptyState({
            icon: 'landmark',
            title: '暂无银行账户',
            text: '添加用于收取租金和支付账单的银行账户。',
            headingLevel: 3,
            actions: [h('button.btn.primary', { type: 'button', onClick: addAccount }, icon('plus', 16), '添加银行账户')],
          }),
        }),
      ),
    ];
  }, ['accounts', 'transactions', 'reconciliations']);

  async function addAccount() {
    const a = await accountDialog(null, { type: 'asset', bank: true });
    if (a) navigate(`/banking/${a.id}`);
  }

  return {
    node: h(
      'div.page.acct-page',
      pageHeader({
        title: '银行账户',
        subtitle: '账户余额、交易流水与银行对账',
        actions: [h('button.btn', { type: 'button', onClick: () => runTx('transferDialog') }, icon('transfer', 16), '内部转账'), h('button.btn.primary', { type: 'button', onClick: addAccount }, icon('plus', 16), '添加银行账户')],
      }),
      body,
    ),
    title: '银行账户',
  };
}
