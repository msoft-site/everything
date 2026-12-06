/** One statement: printable, with what has been paid and what is left. */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pill, emptyState } from '../ui/components.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { app, isFamily, isManager, myStudents } from '../app.js';
import { personName } from '../core/format.js';
import { guardiansOf } from '../core/people.js';
import { account, invoiceTotal, lineTotal, qtyOf, STATUS_META } from '../core/billing.js';
import { formatDate } from '../core/dates.js';
import { money } from './common.js';

export function render(ctx) {
  const store = app.store;
  const body = ctx.live(() => {
    const inv = store.get('invoices', ctx.params.id);
    if (!inv || (isFamily() && !myStudents().some((s) => s.id === inv.studentId))) return emptyState({ icon: 'receipt', title: '未找到该账单', headingLevel: 1, actions: [h('a.btn', { href: '#/billing' }, '账单与收费')] });
    const s = store.get('students', inv.studentId);
    const acc = account(inv.studentId, store.all('invoices'), store.all('payments'), app.today());
    const row = acc.rows.find((r) => r.invoice.id === inv.id) || { total: invoiceTotal(inv), paid: 0, balance: invoiceTotal(inv), status: 'due' };
    const meta = STATUS_META[row.status];
    const school = app.settings().school;
    const payers = guardiansOf(store.all('guardians'), inv.studentId).filter((g) => g.billing && g.email);
    const mailto = payers.length
      ? `mailto:${payers.map((g) => encodeURIComponent(g.email)).join(',')}?subject=${encodeURIComponent(`${school.name || '园所'} 账单 #${inv.number}`)}&body=${encodeURIComponent(`您好：\n\n这是 ${personName(s)} 的账单 #${inv.number}。\n\n${inv.items.map((i) => `${i.description}：${money(lineTotal(i))}`).join('\n')}\n\n合计：${money(row.total)}\n已缴：${money(row.paid)}\n待缴余额（到期日 ${formatDate(inv.dueDate)}）：${money(row.balance)}\n\n${app.settings().billing?.message || ''}\n\n${school.name || ''}\n${school.phone || ''}`)}`
      : null;
    return [
      h(
        'div.statement-bar.no-print',
        h('a.btn.ghost', { href: isFamily() ? '#/billing' : '#/billing/statements' }, icon('arrow-left', 16), '账单列表'),
        h('span.spacer'),
        isManager() && inv.status !== 'void'
          ? [
              h('button.btn', { type: 'button', onClick: () => import('./billing.js').then((m) => m.openPaymentForm({ studentId: inv.studentId })) }, icon('wallet', 16), '登记收款'),
              h('button.btn', { type: 'button', onClick: () => import('./billing.js').then((m) => m.openInvoiceForm({ invoice: inv })) }, icon('pencil', 16), '编辑'),
              mailto ? h('a.btn', { href: mailto }, icon('mail', 16), '发送邮件') : null,
              h('button.btn.ghost.danger-text', { type: 'button', onClick: async () => (await confirmDialog({ title: `作废账单 #${inv.number}？`, message: '作废后仍会保留记录，但不再计入欠费余额。', confirmLabel: '确认作废', danger: true })) && (store.patch('invoices', inv.id, { status: 'void' }), toast('账单已作废')) }, '作废'),
            ]
          : null,
        isManager() && inv.status === 'void' ? h('button.btn', { type: 'button', onClick: () => restore(inv) }, '恢复') : null,
        h('button.btn', { type: 'button', onClick: () => window.print() }, icon('printer', 16), '打印'),
      ),
      h(
        'article.statement',
        h(
          'header.statement-head',
          h('div', h('h1', school.name || '费用账单'), h('p.subtle', [school.address, school.phone, school.email].filter(Boolean).join(' · '))),
          h('div.statement-num', h('span.subtle', '账单编号'), h('strong', `#${inv.number}`), pill(meta.label, meta.tone)),
        ),
        h(
          'dl.statement-facts',
          h('div', h('dt', '幼儿'), h('dd', personName(s))),
          h('div', h('dt', '开具日期'), h('dd', formatDate(inv.issueDate))),
          h('div', h('dt', '到期日期'), h('dd', formatDate(inv.dueDate))),
          h('div', h('dt', '缴费人'), h('dd', guardiansOf(store.all('guardians'), inv.studentId).filter((g) => g.billing).map((g) => personName(g)).join('、') || '-')),
        ),
        h(
          'table.table.statement-lines',
          h('thead', h('tr', h('th', '收费项目'), h('th.r', '数量'), h('th.r', '金额'))),
          h('tbody', inv.items.map((it) => h('tr', h('td', it.description), h('td.r', String(qtyOf(it))), h('td.r', money(lineTotal(it)))))),
          h('tfoot', h('tr', h('th', { colspan: 2 }, '合计'), h('th.r', money(row.total))), h('tr', h('td', { colspan: 2 }, '已缴'), h('td.r', money(row.paid))), h('tr.balance-row', h('th', { colspan: 2 }, '待缴余额'), h('th.r', money(row.balance)))),
        ),
        inv.memo ? h('p.statement-memo', inv.memo) : app.settings().billing?.message ? h('p.statement-memo', app.settings().billing.message) : null,
      ),
    ];
  }, ['invoices', 'payments', 'students', 'guardians', 'settings']);

  // The period may have been billed again after this statement was voided.
  async function restore(inv) {
    const again = inv.period && store.all('invoices').find((i) => i.id !== inv.id && i.studentId === inv.studentId && i.period === inv.period && i.status !== 'void');
    if (again && !(await confirmDialog({ title: `恢复账单 #${inv.number}？`, message: `账单 #${again.number} 已包含该周期费用，恢复此账单将导致重复计费。`, confirmLabel: '确认恢复' }))) return;
    store.patch('invoices', inv.id, { status: 'open' });
  }
  const inv = store.get('invoices', ctx.params.id);
  const visible = inv && (!isFamily() || myStudents().some((s) => s.id === inv.studentId));
  return { node: h('div.page.narrow', body), title: visible ? (inv.number ? `账单 #${inv.number}` : '账单') : '未找到该账单' };
}
