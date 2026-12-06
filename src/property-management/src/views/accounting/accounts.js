/** Chart of accounts, grouped by type, with balances. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app } from '../../app.js';
import { pageHeader, searchBox, emptyState } from '../../ui/components.js';
import { openMenu } from '../../ui/menu.js';
import { confirmDialog } from '../../ui/dialog.js';
import { toast } from '../../ui/toast.js';
import { setQuery } from '../../ui/router.js';
import { groupAccounts, normalSign, typeLabel } from '../../core/accounts.js';
import { matches } from '../../core/format.js';
import { accountDialog, accountInUse, stmtCell } from './shared.js';

const ROLE_HINT = {
  bank: '银行账户',
  ar: '租户应收余额归集于此',
  ap: '供应商应付账单归集于此',
  deposits: '租户押金归集于此',
  prepaid: '租户预付款项归集于此',
  rent: '租金收入归集于此',
  'late-fees': '逾期滞纳金归集于此',
  contributions: '业主注资归集于此',
  distributions: '业主分红归集于此',
  retained: '年末收支结转留存收益',
};

export function render(ctx) {
  const store = app.store;
  const state = { q: ctx.query.q || '', inactive: ctx.query.inactive === '1' };

  const search = searchBox({
    value: state.q,
    placeholder: '搜索科目',
    label: '搜索科目',
    onInput: (v) => {
      state.q = v;
      setQuery({ q: v });
      body.redraw();
    },
  });
  const inactive = h('input', { type: 'checkbox', checked: state.inactive });
  inactive.addEventListener('change', () => {
    state.inactive = inactive.checked;
    setQuery({ inactive: inactive.checked ? '1' : '' });
    body.redraw();
  });

  const body = ctx.live(() => {
    const ledger = app.ledger();
    const list = store.all('accounts').filter((a) => (state.inactive || a.active !== false) && (!state.q || matches(`${a.number} ${a.name} ${a.description || ''} ${typeLabel(a.type)}`, state.q)));
    const groups = groupAccounts(list);
    if (!groups.length)
      return h(
        'section.card',
        emptyState({ compact: !!store.all('accounts').length, icon: 'list', title: store.all('accounts').length ? '没有匹配的科目' : '暂无会计科目', text: store.all('accounts').length ? '请尝试其他搜索条件。' : '添加科目以分类记录收入、支出与余额。', headingLevel: 2 }),
      );
    return groups.map((g) => {
      const total = g.accounts.reduce((s, a) => s + ledger.account(a.id) * normalSign(a.type), 0);
      return h(
        'section.card.acct-coa',
        { 'aria-labelledby': `coa-${g.type}` },
        h('div.card-head', h('h2.grow', { id: `coa-${g.type}` }, g.label), stmtCell(total, { strong: true })),
        h(
          'div.table-wrap',
          h(
            'table.table.acct-coa-table',
            h('caption.sr-only', g.label),
            h('thead', h('tr', h('th', { scope: 'col' }, '编号'), h('th', { scope: 'col' }, '名称'), h('th.r', { scope: 'col' }, '余额'), h('th', { scope: 'col' }, h('span.sr-only', '操作')))),
            h(
              'tbody',
              g.accounts.map((a) =>
                h(
                  `tr${a.active === false ? '.acct-inactive' : ''}`,
                  h('td.acct-no-cell', a.number || ''),
                  h(
                    'td',
                    h('a.primary-link', { href: a.bank ? `#/banking/${a.id}` : `#/accounts/${a.id}` }, a.name),
                    a.active === false ? h('span.pill.acct-pill-inline', '已停用') : null,
                    a.system ? h('span.acct-lock', { title: '系统内置科目，不可删除。' }, icon('lock', 13), h('span.sr-only', '系统必填科目')) : null,
                    a.description || ROLE_HINT[a.role] ? h('div.acct-memo', a.description || ROLE_HINT[a.role]) : null,
                  ),
                  h('td.r', stmtCell(ledger.account(a.id) * normalSign(a.type))),
                  h(
                    'td.r.acct-act',
                    h('button.icon-btn.sm', { type: 'button', 'aria-label': `${a.name} 的操作`, onClick: (e) => menu(e.currentTarget, a) }, icon('more', 16)),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    });
  }, ['accounts', 'transactions']);

  function menu(anchor, a) {
    openMenu(anchor, [
      { label: '编辑', icon: 'pencil', run: () => accountDialog(a) },
      { label: '查看明细账', icon: 'list', href: `#/accounts/${a.id}` },
      a.system ? null : { label: a.active === false ? '重新启用' : '停用', icon: a.active === false ? 'undo' : 'archive', run: () => setActive(a, a.active === false) },
      a.system ? null : { separator: true },
      a.system ? null : { label: '删除', icon: 'trash', danger: true, run: () => remove(a) },
    ]);
  }

  function setActive(a, on) {
    store.patch('accounts', a.id, { active: on });
    toast(on ? `已重新启用科目「${a.name}」` : `已停用科目「${a.name}」，将不再显示于下拉选择器中。`);
  }

  async function remove(a) {
    if (accountInUse(a.id)) {
      const ok = await confirmDialog({
        title: '该科目正在使用中',
        message: `「${a.name}」已被交易、租约或其他记录引用，无法删除。建议将其停用，以在保留历史记录的同时从选择器中隐藏。`,
        confirmLabel: '停用科目',
      });
      if (ok) setActive(a, false);
      return;
    }
    const ok = await confirmDialog({ title: `删除科目「${a.name}」？`, message: '该科目尚无交易记录，删除后将从会计科目表中移除。', confirmLabel: '删除', danger: true });
    if (!ok) return;
    const removed = store.remove('accounts', a.id);
    toast(`已删除科目「${a.name}」`, { action: { label: '撤销', run: () => store.restore('accounts', removed) } });
  }

  return {
    node: h(
      'div.page.acct-page',
      pageHeader({
        title: '会计科目表',
        subtitle: '账簿中每笔资金的分类体系',
        actions: [h('button.btn.primary', { type: 'button', onClick: () => accountDialog() }, icon('plus', 16), '添加科目')],
      }),
      h('div.toolbar.acct-toolbar', search, h('label.check', inactive, h('span', '显示已停用'))),
      h('div.stack.acct-stack', body),
    ),
    title: '会计科目表',
  };
}
