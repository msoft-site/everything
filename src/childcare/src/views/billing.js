/**
 * Billing: tuition plans, statements (one per child per period), payments,
 * and balances. Directors run billing for a week or month in one step.
 * Families see their own statements and balance.
 */
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { pageHeader, tabs, stat, dataTable, emptyState, field, textInput, textarea, select, moneyInput, pill, chips, searchBox, card, segmented } from '../ui/components.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { navigate } from '../ui/router.js';
import { app, isFamily, isManager, myStudents } from '../app.js';
import { personName, pluralize, matches } from '../core/format.js';
import { sortByName } from '../core/people.js';
import { account, allAccounts, aging, invoiceTotal, planBillingRun, periodFor, STATUS_META, collectedByMonth } from '../core/billing.js';
import { PAYMENT_METHODS, BILLING_FREQUENCIES } from '../core/settings.js';
import { formatDate, addDays, addMonths, startOfMonth } from '../core/dates.js';
import { newId } from '../core/ids.js';
import { downloadText, toCSV } from '../core/csv.js';
import { columnChart } from '../ui/chart.js';
import { money, childLink, childAvatar } from './common.js';

const TABS = [
  { id: 'overview', label: '概览' },
  { id: 'balances', label: '家庭余额' },
  { id: 'statements', label: '账单明细' },
  { id: 'payments', label: '收款记录' },
  { id: 'plans', label: '收费方案' },
];

export function render(ctx) {
  if (isFamily()) return renderFamily(ctx);
  const store = app.store;
  let tab = TABS.some((t) => t.id === ctx.params.tab) ? ctx.params.tab : 'overview';
  let status = 'open';
  let q = '';

  const body = ctx.live(() => {
    const today = app.today();
    const invoices = store.all('invoices');
    const payments = store.all('payments');
    const accounts = allAccounts(invoices, payments, today);
    const student = (id) => store.get('students', id);
    const views = {
      overview() {
        const month = startOfMonth(today);
        const billed = invoices.filter((i) => i.status !== 'void' && (i.dueDate || i.issueDate).slice(0, 7) === month.slice(0, 7)).reduce((s, i) => s + invoiceTotal(i), 0);
        const collected = payments.filter((p) => (p.date || '').slice(0, 7) === month.slice(0, 7) && p.kind !== 'credit').reduce((s, p) => s + p.amountCents, 0);
        let outstanding = 0;
        let overdue = 0;
        for (const a of accounts.values()) {
          if (a.balance > 0) outstanding += a.balance;
          overdue += a.overdue;
        }
        const ag = aging(accounts, today);
        const series = collectedByMonth(payments, addMonths(month, -5), today);
        return [
          h(
            'div.stats',
            stat({ label: '本月应收', value: money(billed) }),
            stat({ label: '本月实收', value: money(collected), tone: 'success' }),
            stat({ label: '待收余额', value: money(outstanding), href: '#/billing/balances' }),
            stat({ label: '逾期未缴', value: money(overdue), tone: overdue ? 'danger' : null, href: '#/billing/balances' }),
          ),
          h(
            'div.home-grid',
            h(
              'div.home-main',
              card({ title: '按月实收趋势', body: columnChart({ title: '按月实收趋势', categories: series.map((x) => ({ label: formatDate(`${x.month}-01`, { month: 'short' }), values: [x.cents] })), series: [{ name: '实收金额', color: 'var(--series-1)' }], format: money, short: (c) => money(c).replace(/\.00$/, '') }) }),
              card({
                title: '应收账龄分布',
                body: h(
                  'div.aging',
                  [
                    ['未逾期', ag.current],
                    ['逾期 1-30 天', ag.d30],
                    ['逾期 31-60 天', ag.d60],
                    ['逾期 61-90 天', ag.d90],
                    ['逾期 90 天以上', ag.older],
                  ].map(([label, c], i) => h(`div.aging-cell${i && c ? '.late' : ''}`, h('span.subtle.small', label), h('strong', money(c)))),
                ),
              }),
            ),
            h(
              'div.home-aside',
              card({
                title: '批量出账',
                body: h('div.stack', h('p.subtle', '按每位幼儿的收费方案一键生成本期账单，本期已出账的幼儿将自动跳过。'), h('button.btn.primary', { type: 'button', onClick: () => openBillingRun() }, icon('repeat', 16), '批量出账')),
              }),
              card({
                title: '近期收款',
                flush: true,
                body: payments.length
                  ? h('ul.mini-list', [...payments].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6).map((p) => h('li', childAvatar(student(p.studentId) || {}, { size: 'sm' }), h('span.grow', h('span.person-name', personName(student(p.studentId))), h('span.person-sub', `${formatDate(p.date)} · ${methodLabel(p)}`)), h('strong.num', money(p.amountCents)))))
                  : h('p.card-pad.subtle', '暂无收款记录。'),
              }),
            ),
          ),
        ];
      },
      balances() {
        const known = new Set(store.all('students').map((s) => s.id));
        // A deleted child's statements still count toward Outstanding, so list them too.
        const gone = [...accounts.keys()].filter((id) => !known.has(id)).map((id) => ({ s: null, a: accounts.get(id) }));
        const rows = [...sortByName(store.all('students').filter((s) => accounts.has(s.id) || s.status === 'active')).map((s) => ({ s, a: accounts.get(s.id) || { balance: 0, overdue: 0, paid: 0, billed: 0 } })), ...gone].filter((r) => matches(personName(r.s), q));
        return [
          h('div.toolbar', h('span.grow'), searchBox({ value: q, placeholder: '搜索幼儿姓名', onInput: (v) => ((q = v), body.redraw()) })),
          dataTable({
            columns: [
              { id: 'name', label: '幼儿', render: (r) => childLink(r.s, { href: r.s && `#/children/${r.s.id}?tab=billing` }), sort: (r) => personName(r.s).toLowerCase() },
              { id: 'billed', label: '累计应收', align: 'r', render: (r) => money(r.a.billed), sort: (r) => r.a.billed },
              { id: 'paid', label: '累计实收', align: 'r', render: (r) => money(r.a.paid), sort: (r) => r.a.paid },
              { id: 'balance', label: '当前余额', align: 'r', render: (r) => (r.a.balance < 0 ? h('span.success-text', `预存 ${money(-r.a.balance)}`) : money(r.a.balance)), sort: (r) => r.a.balance },
              { id: 'overdue', label: '逾期金额', align: 'r', render: (r) => (r.a.overdue ? h('strong.danger-text', money(r.a.overdue)) : h('span.subtle', '-')), sort: (r) => r.a.overdue },
              { id: 'act', label: '', srLabel: '操作', align: 'r', render: (r) => (r.s ? h('button.btn.sm', { type: 'button', onClick: () => openPaymentForm({ studentId: r.s.id }) }, '登记收款') : null) },
            ],
            rows,
            sort: { id: 'balance', dir: 'desc' },
            onSort: null,
            rowHref: (r) => (r.s ? `#/children/${r.s.id}?tab=billing` : null),
            caption: '家庭余额列表',
            mobile: (r) => h(r.s ? 'a.list-item' : 'div.list-item', { href: r.s ? `#/children/${r.s.id}?tab=billing` : null }, childAvatar(r.s), h('span.grow', h('span.title', personName(r.s)), h('span.meta', r.a.overdue ? `逾期 ${money(r.a.overdue)}` : '已结清')), h('strong.num', money(r.a.balance))),
          }),
        ];
      },
      statements() {
        const rows = [];
        for (const a of accounts.values()) for (const r of a.rows) rows.push(r);
        const counts = { open: rows.filter((r) => ['due', 'partial', 'overdue'].includes(r.status)).length, overdue: rows.filter((r) => r.status === 'overdue').length, paid: rows.filter((r) => r.status === 'paid').length, all: rows.length };
        const filtered = rows.filter((r) => (status === 'all' ? true : status === 'open' ? ['due', 'partial', 'overdue'].includes(r.status) : r.status === status) && matches(`${personName(student(r.invoice.studentId))} ${r.invoice.number}`, q));
        return [
          h(
            'div.toolbar',
            chips({ label: '状态筛选', items: [{ id: 'open', label: '待缴', count: counts.open }, { id: 'overdue', label: '已逾期', count: counts.overdue }, { id: 'paid', label: '已缴清', count: counts.paid }, { id: 'all', label: '全部', count: counts.all }], selected: status, onSelect: (v) => ((status = v), body.redraw()) }),
            h('span.grow'),
            searchBox({ value: q, placeholder: '搜索账单编号或幼儿', onInput: (v) => ((q = v), body.redraw()) }),
          ),
          dataTable({
            columns: [
              { id: 'num', label: '账单编号', render: (r) => `#${r.invoice.number}`, sort: (r) => Number(r.invoice.number) },
              { id: 'child', label: '幼儿', render: (r) => personName(student(r.invoice.studentId)), sort: (r) => personName(student(r.invoice.studentId)) },
              { id: 'issued', label: '开具日期', render: (r) => formatDate(r.invoice.issueDate), sort: (r) => r.invoice.issueDate },
              { id: 'due', label: '到期日期', render: (r) => formatDate(r.invoice.dueDate), sort: (r) => r.invoice.dueDate },
              { id: 'total', label: '合计金额', align: 'r', render: (r) => money(r.total), sort: (r) => r.total },
              { id: 'bal', label: '待缴余额', align: 'r', render: (r) => money(r.balance), sort: (r) => r.balance },
              { id: 'status', label: '状态', render: (r) => pill(STATUS_META[r.status].label, STATUS_META[r.status].tone), sort: (r) => r.status },
            ],
            rows: filtered,
            sort: { id: 'due', dir: 'desc' },
            onSort: null,
            rowHref: (r) => `#/statements/${r.invoice.id}`,
            caption: '账单明细列表',
            mobile: (r) => h('a.list-item', { href: `#/statements/${r.invoice.id}` }, h('span.grow', h('span.title', `#${r.invoice.number} · ${personName(student(r.invoice.studentId))}`), h('span.meta', `到期日 ${formatDate(r.invoice.dueDate)}`)), h('span.stack.r', h('strong.num', money(r.total)), pill(STATUS_META[r.status].label, STATUS_META[r.status].tone))),
            empty: emptyState({ icon: 'receipt', title: '暂无账单', text: '可使用“批量出账”按收费方案自动生成账单。', compact: true }),
          }),
        ];
      },
      payments() {
        const rows = [...payments].filter((p) => matches(`${personName(student(p.studentId))} ${p.reference || ''}`, q)).sort((a, b) => b.date.localeCompare(a.date));
        return [
          h(
            'div.toolbar',
            h('button.btn', { type: 'button', onClick: () => downloadText(`payments-${today}.csv`, toCSV([['日期', '幼儿', '金额', '方式', '流水号/参考号', '备注'], ...rows.map((p) => [p.date, personName(student(p.studentId)), (p.amountCents / 100).toFixed(2), methodLabel(p), p.reference || '', p.note || ''])])) }, icon('download', 16), '导出 CSV'),
            h('span.grow'),
            searchBox({ value: q, placeholder: '搜索收款记录', onInput: (v) => ((q = v), body.redraw()) }),
          ),
          dataTable({
            columns: [
              { id: 'date', label: '日期', render: (p) => formatDate(p.date), sort: (p) => p.date },
              { id: 'child', label: '幼儿', render: (p) => childLink(student(p.studentId), { href: `#/children/${p.studentId}?tab=billing` }), sort: (p) => personName(student(p.studentId)) },
              { id: 'method', label: '收款方式', render: (p) => methodLabel(p) },
              { id: 'ref', label: '流水号/参考号', render: (p) => p.reference || h('span.subtle', '-') },
              { id: 'amount', label: '金额', align: 'r', render: (p) => money(p.amountCents), sort: (p) => p.amountCents },
              { id: 'act', label: '', srLabel: '操作', align: 'r', render: (p) => h('button.icon-btn.sm', { type: 'button', 'aria-label': '编辑收款记录', onClick: () => openPaymentForm({ payment: p }) }, icon('pencil', 15)) },
            ],
            rows,
            sort: { id: 'date', dir: 'desc' },
            onSort: null,
            caption: '收款记录列表',
            mobile: (p) => h('button.list-item.plain-btn', { type: 'button', onClick: () => openPaymentForm({ payment: p }) }, h('span.grow', h('span.title', personName(student(p.studentId))), h('span.meta', `${formatDate(p.date)} · ${methodLabel(p)}`)), h('strong.num', money(p.amountCents))),
            empty: emptyState({ icon: 'wallet', title: '暂无收款记录', compact: true }),
          }),
        ];
      },
      plans() {
        const plans = store.all('plans');
        const enrolled = (id) => store.all('students').filter((s) => s.status === 'active' && (s.plans || []).some((p) => p.planId === id)).length;
        return plans.length
          ? h(
              'div.room-grid',
              plans.map((p) =>
                h(
                  'article.room-card.plan-card',
                  h('div.room-card-head', h('h2', p.name), p.description ? h('span.subtle.small', p.description) : null),
                  h('div.plan-price', h('strong', money(p.amountCents)), h('span.subtle', p.frequency === 'weekly' ? ' / 周' : ' / 月')),
                  h('div.room-card-foot', h('span.subtle.small', `${enrolled(p.id)} 名在园幼儿已选`), h('button.btn.sm', { type: 'button', onClick: () => openPlanForm(p) }, '编辑')),
                ),
              ),
            )
          : emptyState({ icon: 'receipt', title: '暂无收费方案', text: '创建诸如“托小班全日制，每月 ¥4,250”等收费方案，然后分配给对应幼儿。', actions: [h('button.btn.primary', { type: 'button', onClick: () => openPlanForm() }, '添加方案')] });
      },
    };
    return [
      tabs({ label: '账单分类', items: TABS, selected: tab, onSelect: (t) => ((tab = t), (q = ''), history.replaceState(null, '', `#/billing${t === 'overview' ? '' : `/${t}`}`), body.redraw()) }),
      h('div.tab-panel', views[tab]()),
    ];
  }, ['invoices', 'payments', 'plans', 'students']);

  return h(
    'div.page',
    pageHeader({
      title: '账单与收费',
      actions: [h('button.btn', { type: 'button', onClick: () => openPlanForm() }, icon('plus', 16), h('span.hide-mobile', '收费方案')), h('button.btn', { type: 'button', onClick: () => openPaymentForm() }, icon('wallet', 16), '登记收款'), h('button.btn.primary', { type: 'button', onClick: () => openInvoiceForm() }, icon('receipt', 16), '新建账单')],
    }),
    body,
  );
}

// A credit keeps the form's default method, so name its kind instead.
const methodLabel = (p) => (p.kind === 'credit' ? '减免/抵扣' : PAYMENT_METHODS.find((m) => m.id === p.method)?.label || p.method || '');

// ---- Family view -----------------------------------------------------------------------

function renderFamily(ctx) {
  const store = app.store;
  const body = ctx.live(() => {
    const kids = myStudents();
    const today = app.today();
    const settings = app.settings();
    return [
      settings.billing?.message ? h('p.notice.accent', icon('info', 16), h('span', settings.billing.message)) : null,
      kids.map((s) => {
        const a = account(s.id, store.all('invoices'), store.all('payments'), today);
        return card({
          title: personName(s),
          body: h(
            'div.stack',
            h('div.stats', stat({ label: a.balance < 0 ? '预存余额' : '当前待缴', value: money(Math.abs(a.balance)) }), stat({ label: '逾期金额', value: money(a.overdue), tone: a.overdue ? 'danger' : null }), stat({ label: '累计已缴', value: money(a.paid) })),
            a.rows.length
              ? h('ul.mini-list.card-list', [...a.rows].reverse().map((r) => h('li', h('a.grow.plain-link', { href: `#/statements/${r.invoice.id}` }, h('span.person-name', `账单 #${r.invoice.number}`), h('span.person-sub', `到期日 ${formatDate(r.invoice.dueDate)}`)), h('strong.num', money(r.total)), pill(STATUS_META[r.status].label, STATUS_META[r.status].tone))))
              : h('p.subtle', '暂无账单。'),
          ),
        });
      }),
      h('p.subtle.small.mt', '请直接向园所缴纳费用。如对账单有任何疑问，请联系园所办公室。'),
    ];
  }, ['invoices', 'payments', 'students', 'settings']);
  return h('div.page.narrow', pageHeader({ title: '账单与收费' }), body);
}

// ---- Forms -------------------------------------------------------------------------------

function childSelect(value) {
  const kids = sortByName(app.store.all('students').filter((s) => s.status !== 'inquiry'));
  return select({ options: [{ value: '', label: '请选择幼儿' }, ...kids.map((s) => ({ value: s.id, label: personName(s) }))], value: value || '', required: true });
}

/** New or edited statement with line items. */
export function openInvoiceForm({ studentId = '', invoice = null } = {}) {
  if (!isManager()) return;
  const store = app.store;
  const today = app.today();
  const inv = structuredClone(invoice || { studentId, issueDate: today, dueDate: addDays(today, app.settings().billing?.dueDays ?? 7), items: [], status: 'open', memo: '' });
  const tuition = new Map(); // prefilled line id -> period key
  if (!inv.items.length) {
    const s = store.get('students', inv.studentId);
    for (const sp of s?.plans || []) {
      const p = store.get('plans', sp.planId);
      if (!p) continue;
      const period = periodFor(p.frequency, today, 1);
      const id = newId();
      tuition.set(id, period.key);
      inv.items.push({ id, description: `${p.name}（${period.label}）`, amountCents: Number.isFinite(sp.amountCents) ? sp.amountCents : p.amountCents, qty: 1 });
    }
    if (!inv.items.length) inv.items.push({ id: newId(), description: '', amountCents: 0, qty: 1 });
  }
  const child = childSelect(inv.studentId);
  const issue = textInput({ type: 'date', value: inv.issueDate });
  const due = textInput({ type: 'date', value: inv.dueDate });
  const memo = textarea({ value: inv.memo || '', rows: 2, placeholder: '将显示在账单底部' });
  const items = h('div.line-items');
  const total = h('strong.num');
  const drawItems = () => {
    items.replaceChildren(
      h('div.line-item.line-head', h('span', '收费项目'), h('span.r', '数量'), h('span.r', '单价'), h('span')),
      ...inv.items.map((it, i) => {
        const d = textInput({ value: it.description, placeholder: '托育费、餐费、延迟接送费...', 'aria-label': '收费项目' });
        d.addEventListener('input', () => (it.description = d.value));
        const q = textInput({ type: 'number', min: '0', step: '1', value: it.qty ?? 1, 'aria-label': '数量', cls: 'num' });
        q.addEventListener('input', () => ((it.qty = Number(q.value) || 0), sum()));
        const a = moneyInput({ cents: it.amountCents, 'aria-label': '单价' });
        a.addEventListener('input', () => ((it.amountCents = a.cents), sum()));
        return h('div.line-item', d, q, a, h('button.icon-btn', { type: 'button', 'aria-label': '删除明细行', onClick: () => (inv.items.splice(i, 1), drawItems()) }, icon('trash', 16)));
      }),
      h('div.row', h('button.btn.sm', { type: 'button', onClick: () => (inv.items.push({ id: newId(), description: '', amountCents: 0, qty: 1 }), drawItems()) }, icon('plus', 15), '添加明细行'), h('span.spacer'), h('span.subtle', '合计'), total),
    );
    sum();
  };
  const sum = () => (total.textContent = money(invoiceTotal(inv)));
  drawItems();
  openDialog({
    title: invoice ? `编辑账单 #${invoice.number}` : '新建账单',
    size: 'wide',
    body: h('div.stack', h('div.form-grid.three', field('幼儿', child, { required: true }), field('开具日期', issue), field('到期日期', due)), items, field('账单附言', memo)),
    footer: ({ close }) => [
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: async (e) => {
            const btn = e.currentTarget;
            if (btn.disabled) return;
            if (!child.value) return child.focus();
            const lines = inv.items.filter((it) => it.description.trim() || it.amountCents);
            if (!lines.length) return toast('请至少添加一条收费明细。', { type: 'error' });
            const rec = { ...inv, studentId: child.value, issueDate: issue.value || today, dueDate: due.value || issue.value || today, memo: memo.value.trim(), items: lines.map((it) => ({ ...it, description: it.description.trim() || '收费项目' })) };
            // Kept tuition lines bill their period, so a billing run does not bill it again.
            const periods = new Set(lines.filter((it) => tuition.has(it.id)).map((it) => tuition.get(it.id)));
            if (!rec.period && rec.studentId === inv.studentId && periods.size === 1) rec.period = [...periods][0];
            if (!rec.number) {
              // A second click while the number is being reserved would create a second statement.
              btn.disabled = true;
              try {
                rec.number = await store.nextNumber('invoices');
              } catch (err) {
                return toast(err.message || '无法创建账单。', { type: 'error' });
              } finally {
                btn.disabled = false;
              }
            }
            const saved = store.put('invoices', rec);
            toast(invoice ? '账单已保存' : `已创建账单 #${saved.number}`);
            close();
            if (!invoice) navigate(`/statements/${saved.id}`);
          },
        },
        invoice ? '保存' : '创建账单',
      ),
    ],
  });
}

/** Record or edit a payment (or a credit). */
export function openPaymentForm({ studentId = '', payment = null } = {}) {
  if (!isManager()) return;
  const store = app.store;
  const p = structuredClone(payment || { studentId, amountCents: 0, date: app.today(), method: 'card', reference: '', note: '', kind: 'payment' });
  if (!payment && studentId) {
    const a = account(studentId, store.all('invoices'), store.all('payments'), app.today());
    if (a.balance > 0) p.amountCents = a.balance;
  }
  const child = childSelect(p.studentId);
  const amount = moneyInput({ cents: p.amountCents, required: true });
  const date = textInput({ type: 'date', value: p.date });
  const method = select({ options: PAYMENT_METHODS.map((m) => ({ value: m.id, label: m.label })), value: p.method });
  const ref = textInput({ value: p.reference || '', placeholder: '转账流水号、尾号或票据号...' });
  const note = textInput({ value: p.note || '' });
  let kind = p.kind || 'payment';
  openDialog({
    title: payment ? '编辑收款记录' : '登记收款',
    body: h('div.stack', h('div.field', h('span.field-label', '类型'), segmented({ label: '类型', items: [{ value: 'payment', label: '收款' }, { value: 'credit', label: '减免/抵扣' }], value: kind, onChange: (v) => (kind = v) })), h('div.form-grid', field('幼儿', child, { required: true }), field('金额', amount, { required: true }), field('日期', date), field('收款方式', method), field('流水号/参考号', ref), field('备注', note))),
    footer: ({ close }) => [
      payment ? h('button.btn.ghost.danger-text', { type: 'button', onClick: async () => (await confirmDialog({ title: '删除此收款记录？', message: `${formatDate(payment.date)} 收款 ${money(payment.amountCents)}`, confirmLabel: '删除', danger: true })) && (store.remove('payments', payment.id), close()) }, icon('trash', 16), '删除') : null,
      h('span.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: () => {
            if (!child.value) return child.focus();
            if (!(amount.cents > 0)) return amount.focus();
            store.put('payments', { ...p, studentId: child.value, amountCents: amount.cents, date: date.value || app.today(), method: method.value, reference: ref.value.trim(), note: note.value.trim(), kind });
            toast(payment ? '收款记录已保存' : `已登记收款 ${money(amount.cents)}`);
            close();
          },
        },
        payment ? '保存' : '确认登记',
      ),
    ],
  });
}

export function openPlanForm(plan = null) {
  const store = app.store;
  const name = textInput({ value: plan?.name || '', required: true, placeholder: '例如：托小班全日制' });
  const amount = moneyInput({ cents: plan?.amountCents || 0 });
  const freq = select({ options: BILLING_FREQUENCIES.map((f) => ({ value: f.id, label: f.label })), value: plan?.frequency || 'monthly' });
  const desc = textInput({ value: plan?.description || '', placeholder: '例如：周一至周五全日托' });
  openDialog({
    title: plan ? '编辑收费方案' : '添加收费方案',
    size: 'narrow',
    body: h('div.stack', field('方案名称', name, { required: true }), h('div.form-grid', field('标准金额', amount), field('计费周期', freq)), field('说明', desc)),
    footer: ({ close }) => [
      plan ? h('button.btn.ghost.danger-text', { type: 'button', onClick: async () => (await confirmDialog({ title: `删除 ${plan.name}？`, message: '关联该方案的幼儿后续将不再按此方案计费，已生成的历史账单不受影响。', confirmLabel: '删除方案', danger: true })) && (store.remove('plans', plan.id), close()) }, '删除') : null,
      h('span.spacer'),
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h('button.btn.primary', { type: 'button', onClick: () => (name.value.trim() ? (store.put('plans', { ...(plan || {}), name: name.value.trim(), amountCents: amount.cents, frequency: freq.value, description: desc.value.trim() }), toast('收费方案已保存'), close()) : name.focus()) }, plan ? '保存' : '添加方案'),
    ],
  });
}

/** Create a period's statements from tuition plans, with a preview first. */
export function openBillingRun() {
  const store = app.store;
  let frequency = 'monthly';
  let day = app.today();
  const preview = h('div');
  const dateIn = textInput({ type: 'date', value: day });
  const draw = () => {
    const { period, drafts } = planBillingRun({ students: store.all('students'), plans: store.all('plans'), invoices: store.all('invoices') }, { frequency, day, dueDays: app.settings().billing?.dueDays ?? 7, weekStart: 1 });
    const total = drafts.reduce((s, d) => s + invoiceTotal(d), 0);
    preview.replaceChildren(
      h('p', h('strong', period.label), ` · 共 ${drafts.length} 张账单 · 合计 ${money(total)}`),
      drafts.length
        ? h('ul.mini-list.card-list.run-list', drafts.map((d) => h('li', childAvatar(store.get('students', d.studentId)), h('span.grow', h('span.person-name', personName(store.get('students', d.studentId))), h('span.person-sub', d.items.map((i) => i.description).join('、'))), h('strong.num', money(invoiceTotal(d))))))
        : h('p.subtle', '无需生成：所有匹配该周期的幼儿均已出账。'),
    );
    preview.drafts = drafts;
  };
  dateIn.addEventListener('change', () => ((day = dateIn.value || app.today()), draw()));
  draw();
  openDialog({
    title: '批量出账',
    size: 'wide',
    body: h('div.stack', h('div.form-grid', h('div.field', h('span.field-label', '计费周期'), segmented({ label: '计费周期', items: BILLING_FREQUENCIES.map((f) => ({ value: f.id, label: f.label })), value: frequency, onChange: (v) => ((frequency = v), draw()) })), field('账期所在日期', dateIn)), preview),
    footer: ({ close }) => [
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: async (e) => {
            // A second click while the first is still checking would bill everyone twice.
            const btn = e.currentTarget;
            if (btn.disabled) return;
            btn.disabled = true;
            try {
              // Another admin may have billed this period meanwhile: check again.
              await store.sync({ only: ['invoices'] });
              draw();
              const drafts = preview.drafts || [];
              if (!drafts.length) return close();
              let n = await store.nextNumber('invoices', drafts.length);
              const recs = drafts.map((d) => ({ ...d, id: newId(), number: n++ }));
              store.bulkPut('invoices', recs);
              toast(`已生成 ${recs.length} 张账单`);
              close();
              navigate('/billing/statements');
            } catch (err) {
              toast(err.message || '批量生成账单失败。', { type: 'error' });
            } finally {
              btn.disabled = false;
            }
          },
        },
        '生成账单',
      ),
    ],
  });
}
