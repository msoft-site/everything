/** Payments received, and the "record payment" dialog used everywhere. */
import { h, keepFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, stat, searchBox, dataTable, emptyState, field, textInput, select, moneyInput, textarea, moreButton } from '../ui/components.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { clientName, matches, pluralize } from '../core/format.js';
import { formatDate, startOfMonth, addMonths, endOfMonth, addDays } from '../core/dates.js';
import { PAYMENT_METHODS } from '../core/settings.js';
import { invoiceBalance, invoiceStatus } from '../core/status.js';
import { recordPayment } from '../core/workflow.js';
import { money, clientPicker, rememberSort, saveSort } from './common.js';
import { downloadText, toCSV } from '../core/csv.js';
import { parseMoney } from '../core/money.js';

const methodLabel = (id) => PAYMENT_METHODS.find((m) => m.id === id)?.label || '其他';

export function render(ctx) {
  const store = app.store;
  const paging = {};
  const state = { q: ctx.query.q || '', range: ['all', 'month', 'last', 'd30'].includes(ctx.query.range) ? ctx.query.range : 'all', sort: rememberSort('payments', { id: 'date', dir: 'desc' }) };
  const statsNode = h('div');
  const tableNode = h('div');
  // Built once: redrawing them while someone types or picks would drop focus.
  const toolbar = h(
    'div.toolbar',
    searchBox({ value: state.q, placeholder: '搜索客户、参考号或发票', label: '搜索收款记录', onInput: (v) => ((state.q = v), draw()) }),
    h('div.grow'),
    select({
      value: state.range,
      cls: 'sm',
      'aria-label': '日期范围',
      style: { width: 'auto' },
      options: [
        { value: 'all', label: '全部时间' },
        { value: 'month', label: '本月' },
        { value: 'last', label: '上月' },
        { value: 'd30', label: '近 30 天' },
      ],
      onChange: (e) => ((state.range = e.target.value), draw()),
    }),
  );
  const body = h('div', statsNode, h('section.card.list-card', { 'aria-label': '收款列表' }, toolbar, tableNode));

  const draw = () => {
    const today = app.today();
    const all = store.all('payments').filter((p) => !p.voided);
    const sum = (list) => list.reduce((s, p) => s + (p.amount || 0), 0);
    const monthStart = startOfMonth(today);
    const lastStart = startOfMonth(addMonths(today, -1));
    const thisMonth = all.filter((p) => p.date >= monthStart);
    const lastMonth = all.filter((p) => p.date >= lastStart && p.date <= endOfMonth(lastStart));
    const last30 = all.filter((p) => p.date >= addDays(today, -30));
    const payments = store.all('payments');
    const owed = store.all('invoices').reduce((s, i) => (['awaiting_payment', 'past_due'].includes(invoiceStatus(i, today, payments)) ? s + Math.max(0, invoiceBalance(i, payments)) : s), 0);

    const ranges = { all: () => true, month: (p) => p.date >= monthStart, last: (p) => p.date >= lastStart && p.date <= endOfMonth(lastStart), d30: (p) => p.date >= addDays(today, -30) };
    const rows = all.filter((p) => ranges[state.range](p) && (!state.q || matches(`${clientName(lookup.client(p.clientId))} ${p.reference || ''} ${methodLabel(p.method)} #${store.get('invoices', p.invoiceId)?.number || ''}`, state.q)));

    keepFocus(statsNode, () =>
      statsNode.replaceChildren(
        h(
          'div.stats.list-stats',
          stat({ label: '本月', value: money(sum(thisMonth)), sub: pluralize(thisMonth.length, '笔收款') }),
          stat({ label: '上月', value: money(sum(lastMonth)), sub: pluralize(lastMonth.length, '笔收款') }),
          stat({ label: '近 30 天', value: money(sum(last30)), sub: '已实收' }),
          stat({ label: '待收余额', value: money(owed), sub: '未结发票', href: '#/invoices?status=open', tone: owed ? 'warning' : null }),
        ),
      ),
    );
    keepFocus(tableNode, () =>
      tableNode.replaceChildren(
        dataTable({
          caption: '收款记录',
          rows,
          paging,
          pagingKey: JSON.stringify([state.q, state.range, state.sort]),
          sort: state.sort,
          onSort: (s) => ((state.sort = s), saveSort('payments', s), draw()),
          columns: [
            { id: 'date', label: '日期', sort: (p) => p.date, render: (p) => h('span.nowrap', formatDate(p.date)) },
            { id: 'client', label: '客户', sort: (p) => clientName(lookup.client(p.clientId)), cls: 'primary-cell', render: (p) => h('a', { href: `#/clients/${p.clientId}` }, clientName(lookup.client(p.clientId))) },
            { id: 'invoice', label: '关联发票', render: (p) => (p.invoiceId && store.get('invoices', p.invoiceId) ? h('a', { href: `#/invoices/${p.invoiceId}` }, `#${store.get('invoices', p.invoiceId).number}`) : h('span.subtle', '未核销')) },
            { id: 'method', label: '收款方式', sort: (p) => methodLabel(p.method), render: (p) => h('span', methodLabel(p.method), p.reference ? h('span.sub', { style: { display: 'block' } }, p.reference) : null) },
            { id: 'amount', label: '金额', align: 'r', sort: (p) => p.amount, render: (p) => h('span.money', { style: { fontWeight: '600' } }, money(p.amount)) },
            { id: 'actions', label: '', srLabel: '操作', align: 'r', render: (p) => moreButton((btn) => paymentMenu(btn, p), '收款操作') },
          ],
          mobile: (p) =>
            h(
              'div.mobile-row',
              h('div.grow', { style: { minWidth: '0' } }, h('div.m-title', clientName(lookup.client(p.clientId))), h('div.m-sub', `${formatDate(p.date)} · ${methodLabel(p.method)}`)),
              h('div.m-end', h('span.money', { style: { fontWeight: '700' } }, money(p.amount)), moreButton((btn) => paymentMenu(btn, p), '收款操作')),
            ),
          empty: all.length
            ? emptyState({ compact: true, icon: 'search', title: '没有匹配的收款记录', headingLevel: 3 })
            : emptyState({ icon: 'wallet', title: '暂无收款记录', text: '为发票记录收款，随时掌握已收金额与应收余额。', actions: [h('button.btn.primary', { type: 'button', onClick: () => recordPaymentDialog() }, icon('plus', 16), '记录收款')], headingLevel: 3 }),
        }),
      ),
    );
  };
  draw();
  ctx.onDispose(store.subscribe((c) => (c.has('payments') || c.has('invoices') || c.has('clients')) && draw()));

  const exportCSV = () => {
    const rows = [['日期', '客户', '关联发票', '收款方式', '参考号', '金额']];
    for (const p of store.all('payments').filter((x) => !x.voided)) rows.push([p.date, clientName(lookup.client(p.clientId)), store.get('invoices', p.invoiceId)?.number || '', methodLabel(p.method), p.reference || '', (p.amount / 100).toFixed(2)]);
    downloadText(`payments-${app.today()}.csv`, toCSV(rows));
  };

  return {
    node: h(
      'div.page',
      pageHeader({
        title: '收款',
        actions: [moreButton((btn) => openMenu(btn, [{ label: '导出收款为 CSV', icon: 'file-down', run: exportCSV }])), h('button.btn.primary', { type: 'button', onClick: () => recordPaymentDialog() }, icon('plus', 16), '记录收款')],
      }),
      body,
    ),
    title: '收款',
  };
}

function paymentMenu(anchor, p) {
  const store = app.store;
  openMenu(
    anchor,
    [
      { label: '编辑收款', icon: 'pencil', run: () => recordPaymentDialog({ payment: p }) },
      {
        label: '删除收款',
        icon: 'trash',
        danger: true,
        run: async () => {
          if (!(await confirmDialog({ title: '删除此笔收款？', message: `来自 ${clientName(lookup.client(p.clientId))} 的 ${money(p.amount)} 收款将被移除，对应发票的待付余额将随之恢复。`, confirmLabel: '删除收款', danger: true }))) return;
          const removed = store.remove('payments', p.id);
          toast('收款记录已删除', { action: { label: '撤销', run: () => store.restore('payments', removed) } });
        },
      },
    ],
    { align: 'end' },
  );
}

/**
 * Record (or edit) a payment. Options: { invoiceId, clientId, payment }.
 * With only a client, the payment can be applied to one of their open
 * invoices.
 */
export async function recordPaymentDialog({ invoiceId = null, clientId = null, payment = null } = {}) {
  const store = app.store;
  const today = app.today();
  const payments = store.all('payments');
  let cid = payment?.clientId || clientId || (invoiceId ? store.get('invoices', invoiceId)?.clientId : null);
  let iid = payment?.invoiceId ?? invoiceId;

  const amount = moneyInput({ name: 'amount', cents: payment?.amount || 0, required: true });
  const invSelectWrap = h('div');
  const openInvoicesFor = (c) => store.all('invoices').filter((i) => i.clientId === c && (i.id === iid || ['awaiting_payment', 'past_due', 'draft'].includes(invoiceStatus(i, today, payments))));
  const drawInvoices = () => {
    if (!cid) return invSelectWrap.replaceChildren();
    const list = openInvoicesFor(cid);
    const sel = select({
      name: 'invoice',
      value: iid || '',
      options: [{ value: '', label: '暂不关联发票' }, ...list.map((i) => ({ value: i.id, label: `发票 #${i.number}，待付 ${money(Math.max(0, invoiceBalance(i, payments) + (payment && payment.invoiceId === i.id ? payment.amount : 0)))}` }))],
    });
    sel.addEventListener('change', () => {
      iid = sel.value || null;
      const inv = store.get('invoices', iid);
      if (inv && !payment) amount.cents = Math.max(0, invoiceBalance(inv, payments));
    });
    invSelectWrap.replaceChildren(field('核销至发票', sel));
  };
  if (iid && !payment) {
    const inv = store.get('invoices', iid);
    if (inv) amount.cents = Math.max(0, invoiceBalance(inv, payments));
  }
  drawInvoices();

  const picker = cid
    ? h('div.picked-client', h('div.grow', h('div', { style: { fontWeight: '600' } }, clientName(lookup.client(cid)))))
    : clientPicker({
        value: null,
        onChange: (c) => {
          cid = c?.id || null;
          iid = null;
          drawInvoices();
        },
      });

  const result = await formDialog({
    title: payment ? '编辑收款' : '记录收款',
    submitLabel: payment ? '保存更改' : '记录收款',
    body: h(
      'div.stack',
      h('div.field', h('span.field-label', '客户'), picker),
      invSelectWrap,
      h(
        'div.form-grid',
        field('金额', amount),
        field('日期', textInput({ name: 'date', type: 'date', value: payment?.date || today, required: true })),
        field('收款方式', select({ name: 'method', value: payment?.method || 'card', options: PAYMENT_METHODS.map((m) => ({ value: m.id, label: m.label })) })),
        field('参考号', textInput({ name: 'reference', value: payment?.reference || '', placeholder: '支票号、交易流水号' })),
        field('备注', textarea({ name: 'notes', value: payment?.notes || '', rows: 2 }), { span2: true }),
      ),
    ),
    onSubmit: (fd) => {
      const cents = parseMoney(String(fd.get('amount') || ''));
      if (!cid) {
        toast('请先选择客户', { type: 'error' });
        return false;
      }
      if (!cents || cents <= 0) {
        toast('请输入大于 0 的金额', { type: 'error' });
        return false;
      }
      const data = { invoiceId: iid || null, clientId: cid, amount: cents, method: String(fd.get('method')), date: String(fd.get('date')), reference: String(fd.get('reference') || ''), notes: String(fd.get('notes') || '') };
      if (payment) store.put('payments', { ...payment, ...data });
      else recordPayment(store, data);
      const inv = iid ? store.get('invoices', iid) : null;
      const left = inv ? invoiceBalance(inv, store.all('payments')) : null;
      toast(payment ? '收款记录已更新' : left !== null && left <= 0 ? `已记录收款，发票 #${inv.number} 已全额结清。` : `已记录收款 ${money(cents)}`);
      return true;
    },
  });
  return result;
}
