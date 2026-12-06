/**
 * One bill: a printable document, its workflow (draft, approval, issue,
 * payment, void), payments, and inline editing while it is a draft.
 */
import '../styles/billing.css';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup } from '../app.js';
import { pageHeader, emptyState, card, textInput, textarea, select, moneyInput, durationInput, kvList } from '../ui/components.js';
import { navigate } from '../ui/router.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { matterLink, contactLink, billStatusPill, financialsFor } from './common.js';
import { openPaymentDialog, deletePayment } from './money-dialogs.js';
import { approveBills, issueBills, voidBills, deleteDrafts, releaseActivities } from './billing-actions.js';
import { billTotals, billPaid, billBalance, billStatus, lineAmount } from '../core/finance.js';
import { formatMoney, centsToInput, parseMoney } from '../core/money.js';
import { formatHoursDecimal } from '../core/duration.js';
import { formatDate, isISODate, today as localDate } from '../core/dates.js';
import { contactName, formatAddress, initials, primaryEmail } from '../core/format.js';
import { PAYMENT_METHODS } from '../core/settings.js';
import { downloadCsv } from '../core/csv.js';
import { newId } from '../core/ids.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  let editing = false;
  let draft = null;
  let dateInputs = {};
  const root = h('div.page.bill-page');

  function bill() {
    return store.get('bills', id);
  }

  function draw() {
    const b = bill();
    if (!b) {
      root.replaceChildren(
        emptyState({ icon: 'receipt-text', title: '未找到该账单', text: '该账单可能已被删除。', headingLevel: 1, actions: [h('a.btn.primary', { href: '#/billing' }, '返回账单列表')] }),
      );
      return;
    }
    const doc = editing ? editDoc() : readDoc(b);
    root.replaceChildren(header(b), h('div.split.bill-split', h('div.stack', doc), h('div.stack.no-print', sidePanels(b))));
  }

  // ---- Header and workflow ----------------------------------------------------------

  function header(b) {
    const pays = store.all('payments');
    const st = billStatus(b, pays, app.today());
    const actions = [];
    if (editing) {
      actions.push(h('button.btn', { type: 'button', onClick: cancelEdit }, '取消'), h('button.btn.primary', { type: 'button', onClick: saveEdit }, icon('save', 16), '保存更改'));
    } else {
      if (b.status === 'draft') {
        actions.push(
          h('button.btn', { type: 'button', onClick: startEdit }, icon('pencil', 16), '编辑'),
          h('button.btn', { type: 'button', onClick: () => approveBills([b]) }, '提交审批'),
          h('button.btn.primary', { type: 'button', onClick: () => issueBills([b]) }, icon('check', 16), '审批并签发'),
        );
      } else if (b.status === 'pending') {
        actions.push(
          h('button.btn', { type: 'button', onClick: () => (store.patch('bills', b.id, { status: 'draft' }), toast('账单已退回草稿')) }, '退回草稿'),
          h('button.btn.primary', { type: 'button', onClick: () => issueBills([b]) }, icon('check', 16), '审批签发'),
        );
      } else if (b.status !== 'void' && billBalance(b, pays) > 0) {
        actions.push(
          b.sentAt
            ? null
            : h('button.btn', { type: 'button', onClick: () => (store.patch('bills', b.id, { sentAt: new Date().toISOString() }), toast('已标记为已发送')) }, icon('send', 16), '标记已发送'),
          h('button.btn.primary', { type: 'button', onClick: () => openPaymentDialog({ billId: b.id }) }, icon('hand-coins', 16), '登记收款'),
        );
      }
      actions.push(h('button.btn', { type: 'button', onClick: () => window.print() }, icon('printer', 16), h('span.hide-sm', '打印或导出 PDF')));
      actions.push(h('button.icon-btn.bordered', { type: 'button', 'aria-label': '更多账单操作', title: '更多', onClick: (e) => moreMenu(e.currentTarget, b) }, icon('more', 18)));
    }
    return pageHeader({
      title: `账单 #${b.number}`,
      crumbs: [{ label: '账单与收费', href: '#/billing' }, { label: `账单 #${b.number}` }],
      subtitle: [billStatusPill(st), contactLink(b.clientId), matterLink(b.matterId), b.sentAt ? h('span.subtle', `发送于 ${formatDate(localDate(new Date(b.sentAt)))}`) : null],
      actions,
    });
  }

  function moreMenu(anchor, b) {
    const c = lookup.contact(b.clientId);
    openMenu(
      anchor,
      [
        { label: '导出明细为 CSV', icon: 'download', run: () => exportLines(b) },
        { label: '邮件发送给客户', icon: 'mail', disabled: !primaryEmail(c), run: () => emailBill(b) },
        { label: '查看关联案件', icon: 'briefcase', run: () => navigate(`/matters/${b.matterId}`) },
        { separator: true },
        b.status !== 'void' ? { label: '作废账单', icon: 'x', danger: true, run: () => voidBills([b]) } : null,
        b.status === 'draft' || b.status === 'pending' ? { label: '删除草稿', icon: 'trash', danger: true, run: async () => (await deleteDrafts([b])) && navigate('/billing?status=draft') } : null,
      ].filter(Boolean),
      { align: 'end', label: '账单操作' },
    );
  }

  const kindLabel = (k) => ({ time: '工时', expense: '费用', flat: '固定收费', fee: '附加费', adjustment: '调整项' })[k] || k;

  function exportLines(b) {
    downloadCsv(`账单-${b.number}.csv`, [
      ['日期', '类型', '计费人', '摘要', '工时', '费率', '数量', '单价', '金额'],
      ...b.lines.map((l) => [
        l.date,
        kindLabel(l.kind),
        lookup.userName(l.userId),
        l.description,
        l.kind === 'time' ? formatHoursDecimal(l.minutes) : '',
        l.kind === 'time' ? centsToInput(l.rateCents) : '',
        l.kind === 'expense' ? (l.qty ?? 1) : '',
        l.kind === 'expense' ? centsToInput(l.priceCents) : '',
        centsToInput(lineAmount(l)),
      ]),
    ]);
  }

  function emailBill(b) {
    const c = lookup.contact(b.clientId);
    const firm = app.settings().firm.name || '本所';
    const t = billTotals(b);
    const bal = billBalance(b, store.all('payments'));
    const m = lookup.matter(b.matterId);
    const body = [
      `尊敬的 ${c?.type === 'company' ? c.companyName : c?.firstName || contactName(c)}：`,
      '',
      `现向您发送关于“${m?.description || '您的案件'}”（${m?.displayNumber || ''}）的账单 #${b.number}。`,
      '',
      `账单总额：${formatMoney(t.total)}`,
      `待付余额：${formatMoney(bal)}`,
      `付款截止日：${formatDate(b.dueDate)}`,
      '',
      b.message || '',
      '',
      firm,
    ].join('\n');
    location.href = `mailto:${encodeURIComponent(primaryEmail(c))}?subject=${encodeURIComponent(`${firm} 账单 #${b.number}`)}&body=${encodeURIComponent(body)}`;
    if (!b.sentAt) store.patch('bills', b.id, { sentAt: new Date().toISOString() });
  }

  // ---- Read-only document ---------------------------------------------------------------

  function docHead(b) {
    const s = app.settings();
    const f = s.firm;
    const c = lookup.contact(b.clientId);
    const addr = c?.addresses?.find((a) => a.primary) || c?.addresses?.[0];
    const m = lookup.matter(b.matterId);
    return [
      h(
        'div.doc-head',
        h(
          'div',
          h('div.doc-firm', f.name || '您的律所'),
          h('div.doc-muted.pre', formatAddress({ street: f.street, city: f.city, region: f.region, postal: f.postal, country: f.country }, { multiline: true })),
          h('div.doc-muted', [f.phone, f.email].filter(Boolean).join(' · ')),
        ),
        h(
          'div.doc-title-block',
          h('h2.doc-title', '法律服务账单'),
          h('dl.doc-meta', h('dt', '账单编号'), h('dd', `#${b.number}`), h('dt', '签发日期'), h('dd', formatDate(b.issueDate)), h('dt', '到期日期'), h('dd', formatDate(b.dueDate))),
        ),
      ),
      h(
        'div.doc-parties',
        h('div', h('div.doc-label', '收款客户'), h('div.strong', contactName(c)), addr ? h('div.doc-muted.pre', formatAddress(addr, { multiline: true })) : null),
        h(
          'div',
          h('div.doc-label', '关联案件'),
          h('div.strong', m?.displayNumber || ''),
          h('div', m?.description || ''),
          b.periodFrom ? h('div.doc-muted', `服务周期：${formatDate(b.periodFrom)} 至 ${formatDate(b.periodTo)}`) : null,
        ),
      ),
    ];
  }

  function readDoc(b) {
    const s = app.settings();
    const showTk = s.billing.showTimekeeper !== false;
    const fees = b.lines.filter((l) => l.kind !== 'expense');
    const expenses = b.lines.filter((l) => l.kind === 'expense');
    const t = billTotals(b);
    const pays = store
      .all('payments')
      .filter((p) => p.billId === b.id)
      .sort((a, c) => (a.date < c.date ? -1 : 1));
    const paid = billPaid(b, store.all('payments'));
    const tk = (l) => {
      const u = lookup.user(l.userId);
      return u ? h('abbr', { title: u.name }, initials(u.name)) : '';
    };
    return h(
      'article.card.print-doc.bill-doc',
      { 'aria-label': `账单 #${b.number}` },
      b.status === 'void' ? h('div.doc-void', { role: 'note' }, '已作废') : null,
      docHead(b),
      // Each table scrolls on its own on narrow screens; the card clips overflow (for the void band).
      fees.length
        ? wrapX(
            'table.table-plain.doc-table',
            h('caption', '专业法律服务费'),
            h('thead', h('tr', h('th', '日期'), showTk ? h('th', '经办人') : null, h('th', '工作内容'), h('th.r', '工时'), h('th.r', '费率'), h('th.r', '金额'))),
            h(
              'tbody',
              fees.map((l) =>
                h(
                  'tr',
                  h('td.nowrap', formatDate(l.date)),
                  showTk ? h('td', tk(l)) : null,
                  h('td', l.description || (l.kind === 'flat' ? '固定收费' : '')),
                  h('td.r.num', l.kind === 'time' ? formatHoursDecimal(l.minutes) : ''),
                  h('td.r.num', l.kind === 'time' ? formatMoney(l.rateCents) : ''),
                  h('td.r.num', formatMoney(lineAmount(l))),
                ),
              ),
            ),
            h(
              'tfoot',
              h(
                'tr',
                h('td', { colspan: showTk ? '3' : '2' }, '专业服务费小计'),
                h('td.r.num', formatHoursDecimal(fees.reduce((n, l) => n + (l.kind === 'time' ? Number(l.minutes) || 0 : 0), 0))),
                h('td'),
                h('td.r.num', formatMoney(t.fees)),
              ),
            ),
          )
        : null,
      expenses.length
        ? wrapX(
            'table.table-plain.doc-table',
            h('caption', '代垫费用明细'),
            h('thead', h('tr', h('th', '日期'), h('th', '费用说明'), h('th.r', '数量'), h('th.r', '单价'), h('th.r', '金额'))),
            h(
              'tbody',
              expenses.map((l) =>
                h(
                  'tr',
                  h('td.nowrap', formatDate(l.date)),
                  h('td', l.description),
                  h('td.r.num', String(l.qty ?? 1)),
                  h('td.r.num', formatMoney(l.priceCents)),
                  h('td.r.num', formatMoney(lineAmount(l))),
                ),
              ),
            ),
            h('tfoot', h('tr', h('td', { colspan: '4' }, '代垫费用小计'), h('td.r.num', formatMoney(t.expenses)))),
          )
        : null,
      totalsBlock(b, t, paid),
      pays.length
        ? wrapX(
            'table.table-plain.doc-table.doc-pays',
            h('caption', '已收款项'),
            h(
              'tbody',
              pays.map((p) => h('tr', h('td.nowrap', formatDate(p.date)), h('td', methodLabel(p.method), p.reference ? ` ${p.reference}` : ''), h('td.r.num', formatMoney(-p.amountCents)))),
            ),
          )
        : null,
      b.message ? h('p.doc-message.pre', b.message) : null,
    );
  }

  function totalsBlock(b, t, paid) {
    const balance = b.status === 'void' ? 0 : Math.max(0, t.total - paid);
    const row = (label, value, cls = '') => h(`div.tot-row${cls ? '.' + cls : ''}`, h('span', label), h('span.num', value));
    return h(
      'div.doc-totals',
      row('专业服务费', formatMoney(t.fees)),
      t.expenses ? row('代垫费用', formatMoney(t.expenses)) : null,
      t.discount ? row(b.discount?.type === 'amount' ? '折扣优惠' : `折扣优惠 (${b.discount.value}%)`, formatMoney(-t.discount)) : null,
      t.tax ? row(`${b.taxName || '税费'} (${b.taxRate}%)`, formatMoney(t.tax)) : null,
      row('总计', formatMoney(t.total), 'grand'),
      paid ? row('已收款', formatMoney(-paid)) : null,
      b.status === 'draft' || b.status === 'pending' ? null : row('待付余额', formatMoney(balance), 'due'),
    );
  }

  const wrapX = (...args) => h('div.table-wrap-x', h(...args));

  const methodLabel = (id) => PAYMENT_METHODS.find((m) => m.id === id)?.label || '收款';

  // ---- Side panels -----------------------------------------------------------------------

  function sidePanels(b) {
    const allPays = store.all('payments');
    const pays = allPays.filter((p) => p.billId === b.id).sort((a, c) => (a.date < c.date ? 1 : -1));
    const t = billTotals(b);
    const paid = billPaid(b, allPays);
    const bal = billBalance(b, allPays);
    const m = lookup.matter(b.matterId);
    const trust = m ? financialsFor(m).trust : 0;
    const issued = !['draft', 'pending', 'void'].includes(b.status);
    return [
      card({
        title: '账单摘要',
        body: kvList([
          ['账单总额', h('span.num.strong', formatMoney(t.total))],
          ['已收金额', h('span.num', formatMoney(paid))],
          ['待付余额', h(`span.num.strong${bal && billStatus(b, allPays, app.today()) === 'overdue' ? '.text-danger' : ''}`, issued ? formatMoney(bal) : '未签发')],
          ['到期日期', formatDate(b.dueDate)],
          ['明细条目', String(b.lines.length)],
        ]),
      }),
      issued && trust > 0 && bal > 0
        ? h(
            'div.notice.info',
            icon('vault', 16),
            h(
              'div.grow',
              h('div', '该案件托管账户现有余额 ', h('strong', formatMoney(trust)), '。'),
              h('button.link-btn', { type: 'button', onClick: () => openPaymentDialog({ billId: b.id, method: 'trust' }) }, '从托管账户扣款'),
            ),
          )
        : null,
      card({
        title: '收款记录',
        count: pays.length,
        actions: issued && bal > 0 ? h('button.btn.sm', { type: 'button', onClick: () => openPaymentDialog({ billId: b.id }) }, icon('plus', 14), '登记') : null,
        flush: true,
        body: pays.length
          ? h(
              'ul.list.pay-list',
              pays.map((p) =>
                h(
                  'li.pay-item',
                  h('span.grow', h('span.strong.num', formatMoney(p.amountCents)), h('span.sub', [formatDate(p.date), methodLabel(p.method), p.reference].filter(Boolean).join(' · '))),
                  h(
                    'button.icon-btn.sm',
                    { type: 'button', 'aria-label': `删除 ${formatDate(p.date)} 金额为 ${formatMoney(p.amountCents)} 的收款记录`, title: '删除收款', onClick: () => deletePayment(p) },
                    icon('trash', 15),
                  ),
                ),
              ),
            )
          : h('p.subtle.pad', issued ? '暂无收款记录。' : '账单签发后方可登记收款。'),
      }),
    ];
  }

  // ---- Editing (drafts) ------------------------------------------------------------------

  function startEdit() {
    draft = structuredClone(bill());
    editing = true;
    draw();
  }

  function cancelEdit() {
    editing = false;
    draft = null;
    draw();
  }

  function saveEdit() {
    const cur = bill();
    if (!cur || !draft) return;
    if (cur.status !== 'draft') {
      // Someone approved, issued, or voided it while it was being edited.
      toast('该账单已不再处于草稿状态，更改未保存。', { type: 'error', duration: 7000 });
      cancelEdit();
      return;
    }
    const dateError = !isISODate(draft.issueDate)
      ? ['issue', '请输入签发日期。']
      : !isISODate(draft.dueDate)
        ? ['due', '请输入到期日期。']
        : draft.dueDate < draft.issueDate
          ? ['due', '到期日期不能早于签发日期。']
          : null;
    if (dateError) {
      const el = dateInputs[dateError[0]];
      el?.setAttribute('aria-invalid', 'true');
      el?.focus();
      toast(dateError[1], { type: 'error' });
      return;
    }
    const kept = new Set(draft.lines.map((l) => l.id));
    releaseActivities(cur, (l) => !kept.has(l.id));
    for (const l of draft.lines) l.amountCents = lineAmount(l);
    // Only the fields this editor changes; everything else stays as stored now.
    const { lines, discount, taxRate, issueDate, dueDate, message } = draft;
    // Dates set by hand are kept when the bill is issued.
    const autoDates = !!cur.autoDates && issueDate === cur.issueDate && dueDate === cur.dueDate;
    store.put('bills', { ...cur, lines, discount, taxRate, issueDate, dueDate, message, autoDates });
    editing = false;
    draft = null;
    toast('账单已保存');
    draw();
  }

  function editDoc() {
    const totals = h('div');
    const redrawTotals = () => totals.replaceChildren(totalsBlock(draft, billTotals(draft), 0));
    const linesBody = h('tbody');

    function lineRow(l) {
      const amount = h('output.num');
      const upd = () => (amount.textContent = formatMoney(lineAmount(l)));
      const date = textInput({ type: 'date', value: l.date, 'aria-label': '日期' });
      date.addEventListener('change', () => (l.date = date.value));
      const desc = textInput({ value: l.description || '', 'aria-label': '说明' });
      desc.addEventListener('input', () => (l.description = desc.value));
      let qtyCell = h('td');
      let rateCell = h('td');
      if (l.kind === 'time') {
        const hrs = durationInput({ minutes: l.minutes, 'aria-label': '工时' });
        hrs.addEventListener('input', () => ((l.minutes = hrs.minutes), upd(), redrawTotals()));
        const rate = moneyInput({ cents: l.rateCents, 'aria-label': '小时费率' });
        rate.addEventListener('input', () => ((l.rateCents = rate.cents), upd(), redrawTotals()));
        qtyCell = h('td', hrs);
        rateCell = h('td', rate);
      } else if (l.kind === 'expense') {
        const qty = textInput({ type: 'number', value: String(l.qty ?? 1), min: '0', step: 'any', cls: 'num', 'aria-label': '数量' });
        qty.addEventListener('input', () => ((l.qty = Number(qty.value) || 0), upd(), redrawTotals()));
        const price = moneyInput({ cents: l.priceCents, 'aria-label': '单价' });
        price.addEventListener('input', () => ((l.priceCents = price.cents), upd(), redrawTotals()));
        qtyCell = h('td', qty);
        rateCell = h('td', price);
      } else {
        const amt = h('input.input.num', { inputmode: 'decimal', value: centsToInput(l.amountCents || 0), 'aria-label': '金额' });
        amt.addEventListener('input', () => ((l.amountCents = parseMoney(amt.value) ?? 0), upd(), redrawTotals()));
        rateCell = h('td', amt);
      }
      upd();
      const tr = h(
        'tr',
        h('td', h('span.line-kind', kindLabel(l.kind))),
        h('td', date),
        h('td.wide', desc),
        qtyCell,
        rateCell,
        h('td.r', amount),
        h(
          'td',
          h(
            'button.icon-btn.sm',
            {
              type: 'button',
              'aria-label': `移除明细 ${l.description || ''}`.trim(),
              title: l.activityId ? '移除此行（对应活动将恢复为未开票状态）' : '移除此行',
              onClick: (e) => {
                draft.lines = draft.lines.filter((x) => x !== l);
                // Keep keyboard focus on a neighbouring line (or the add buttons).
                const near = tr.nextElementSibling || tr.previousElementSibling;
                const hadFocus = e.currentTarget === document.activeElement;
                tr.remove();
                redrawTotals();
                if (hadFocus) (near?.querySelector('button[aria-label^="移除明细"]') || addFeeBtn).focus();
              },
            },
            icon('trash', 15),
          ),
        ),
      );
      return tr;
    }
    linesBody.replaceChildren(...draft.lines.map(lineRow));

    const addFeeBtn = h('button.btn.sm', { type: 'button', onClick: () => addLine('fee') }, icon('plus', 14), '添加费用行');
    const addLine = (kind) => {
      const l = { id: newId(), activityId: null, kind, date: app.today(), description: kind === 'adjustment' ? '账单调整项' : '附加服务费', userId: null, amountCents: 0 };
      draft.lines.push(l);
      const row = lineRow(l);
      linesBody.append(row);
      row.querySelector('input:not([type=date])')?.focus();
    };

    const discType = select({
      value: draft.discount?.type || 'percent',
      'aria-label': '折扣方式',
      options: [
        { value: 'percent', label: '百分比' },
        { value: 'amount', label: '固定金额' },
      ],
    });
    const discVal = h('input.input.num', {
      inputmode: 'decimal',
      'aria-label': '折扣值',
      value: draft.discount?.type === 'amount' ? centsToInput(draft.discount.value || 0) : String(draft.discount?.value || 0),
    });
    const syncDisc = () => {
      const type = discType.value;
      // parseFloat so "10%" or "10 %" reads as 10.
      const v = type === 'amount' ? (parseMoney(discVal.value) ?? 0) : Math.max(0, Math.min(100, Number.parseFloat(discVal.value.replace(',', '.')) || 0));
      draft.discount = { type, value: v };
      redrawTotals();
    };
    discType.addEventListener('change', syncDisc);
    discVal.addEventListener('input', syncDisc);
    const tax = h('input.input.num', { type: 'number', min: '0', max: '100', step: 'any', value: String(draft.taxRate || 0), 'aria-label': '税率百分比' });
    tax.addEventListener('input', () => ((draft.taxRate = Math.max(0, Number(tax.value) || 0)), redrawTotals()));
    const issue = textInput({ type: 'date', value: draft.issueDate, required: true });
    const due = textInput({ type: 'date', value: draft.dueDate, required: true });
    issue.addEventListener('change', () => ((draft.issueDate = issue.value), issue.removeAttribute('aria-invalid')));
    due.addEventListener('change', () => ((draft.dueDate = due.value), due.removeAttribute('aria-invalid')));
    dateInputs = { issue, due };
    const msg = textarea({ value: draft.message || '', rows: 3 });
    msg.addEventListener('input', () => (draft.message = msg.value));
    redrawTotals();

    const lab = (text, control) => h('label.edit-field', h('span', text), control);
    return h(
      'article.card.bill-doc.bill-edit',
      { 'aria-label': `编辑账单 #${draft.number}` },
      h('div.notice.info', icon('pencil', 16), h('span', '正在编辑账单草稿。移除明细行后，对应工时或费用记录将恢复为未开票状态。')),
      h('div.edit-grid', lab('签发日期', issue), lab('到期日期', due), lab('折扣优惠', h('div.row.nowrap', discType, discVal)), lab(`${draft.taxName || '税费'}税率 (%)`, tax)),
      h(
        'div.table-wrap-x',
        h(
          'table.table-plain.edit-lines',
          h('caption.sr-only', '账单明细行'),
          h(
            'thead',
            h('tr', h('th', '类型'), h('th', '日期'), h('th', '说明'), h('th', '工时/数量'), h('th', '费率/金额'), h('th.r', '小计'), h('th', h('span.sr-only', '移除'))),
          ),
          linesBody,
        ),
      ),
      h(
        'div.row',
        addFeeBtn,
        h('button.btn.sm', { type: 'button', onClick: () => addLine('adjustment') }, icon('plus', 14), '添加调整项'),
      ),
      totals,
      lab('客户附言', msg),
    );
  }

  draw();
  ctx.watch(['bills', 'payments', 'contacts', 'matters', 'users', 'settings', 'transactions'], () => {
    if (!editing) draw();
  });

  return { node: root, title: bill() ? `账单 #${bill().number}` : '账单', dirty: () => editing };
}
