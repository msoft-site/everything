/** One work order: status, details, vendor, cost, bill, notes and files. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { pageHeader, statusPill, emptyState, moreButton, card } from '../../ui/components.js';
import { confirmDialog } from '../../ui/dialog.js';
import { openMenu } from '../../ui/menu.js';
import { navigate } from '../../ui/router.js';
import { toast } from '../../ui/toast.js';
import { money, date, kvList, notesCard, deleteWithUndo, tenantLink, sectionEmpty } from '../common.js';
import { attachmentsCard } from '../attachments.js';
import { displayName, primaryEmail, primaryPhone, telHref } from '../../core/format.js';
import { billStatus } from '../../core/ledger.js';
import { ACC } from '../../core/accounts.js';
import { isOverdue, statusLabel } from '../../core/status.js';
import { statusMenuItems, setStatus, priorityTag } from './work-orders.js';
import { ENTRY_LABEL, workOrderTotal, openCompose, printNode, printHeader, txDialogs, insuranceState } from './shared.js';

export function render(ctx) {
  const store = app.store;
  const id = ctx.params.id;
  const body = ctx.live(() => {
    const w = store.get('workOrders', id);
    if (!w) return emptyState({ icon: 'wrench', title: '未找到该维修工单', headingLevel: 1, text: '该工单可能已被删除。', actions: [h('a.btn.primary', { href: '#/work-orders' }, '返回维修工单')] });
    const today = app.today();
    const vendor = lookup.vendor(w.vendorId);
    const total = workOrderTotal(w);
    const bills = billsFor(w);
    const done = ['completed', 'closed', 'cancelled'].includes(w.status);
    const task = w.taskId ? store.get('tasks', w.taskId) : null;

    const statusBtn = h(
      'button.btn',
      { type: 'button', 'aria-haspopup': 'menu', onClick: (e) => openMenu(e.currentTarget, statusMenuItems(w), { label: '状态' }) },
      statusLabel(w.status),
      icon('chevron-down', 15),
    );
    const primary = !done
      ? h('button.btn.primary', { type: 'button', onClick: () => setStatus(w, 'completed') }, icon('check', 16), '标记完成')
      : !bills.length && w.vendorId
        ? h('button.btn.primary', { type: 'button', onClick: () => createBill(w) }, icon('receipt', 16), '生成账单')
        : null;
    const more = moreButton((btn) =>
      openMenu(btn, [
        { label: '编辑', icon: 'pencil', href: `#/work-orders/${w.id}/edit` },
        w.vendorId ? { label: '从工单生成账单', icon: 'receipt', run: () => createBill(w) } : null,
        vendor && primaryEmail(vendor) ? { label: '邮件通知供应商', icon: 'mail', run: () => emailVendor(w) } : null,
        { label: '打印工单', icon: 'printer', run: () => printWorkOrder(w) },
        { separator: true },
        { label: '删除', icon: 'trash', danger: true, run: () => deleteWithUndo('workOrders', w, { title: `删除工单 WO-${w.number}？`, message: '将删除该工单、备注及相关文件链接。', label: '已删除工单', after: () => navigate('/work-orders') }) },
      ]),
    );

    const items = w.items || [];
    const main = h(
      'div.detail-main',
      card({
        title: '详情',
        body: h(
          'div.stack',
          w.description ? h('p.pre-wrap', w.description) : h('p.subtle', '暂无描述。'),
          kvList([
            ['单元', w.unitId ? h('a', { href: `#/units/${w.unitId}` }, lookup.unitLabel(w.unitId)) : lookup.property(w.propertyId) ? h('a', { href: `#/properties/${w.propertyId}` }, lookup.property(w.propertyId).name) : null],
            ['报修人', w.requestedBy ? tenantLink(w.requestedBy) : null],
            ['入户权限', h('span', ENTRY_LABEL[w.entry || 'allowed'], w.entryNotes ? h('span.subtle', ` · ${w.entryNotes}`) : null)],
            ['来源任务', task ? h('a', { href: `#/tasks/${task.id}` }, task.title) : null],
          ]),
        ),
      }),
      card({
        title: '配件与人工',
        flush: true,
        actions: h('a.btn.sm.ghost', { href: `#/work-orders/${w.id}/edit` }, icon('pencil', 14), items.length ? '编辑' : '添加明细'),
        body: items.length
          ? h(
              'div.table-wrap',
              h(
                'table.table',
                h('caption.sr-only', '配件与人工'),
                h('thead', h('tr', h('th', '项目说明'), h('th.r', '数量'), h('th.r', '单价'), h('th.r', '小计'))),
                h('tbody', items.map((it) => h('tr', h('td', it.description || '项目'), h('td.r.num', String(it.qty ?? 1)), h('td.r.num', money(it.amount || 0)), h('td.r.num', money(Math.round((Number(it.qty) || 0) * (it.amount || 0))))))),
                h('tfoot', h('tr', h('td', { colspan: 3 }, h('strong', '合计')), h('td.r.num', h('strong', money(total))))),
              ),
            )
          : h('div.card-body', sectionEmpty('暂未记录配件或人工明细。')),
      }),
      card({
        title: '关联账单',
        flush: true,
        actions: w.vendorId ? h('button.btn.sm', { type: 'button', onClick: () => createBill(w) }, icon('plus', 14), '生成账单') : null,
        body: bills.length
          ? h(
              'ul.list',
              bills.map((b) => {
                const info = app.ledger().bill(b.id);
                return h('li', h('a.list-item', { href: `#/bills/${b.id}` }, icon('receipt', 18), h('span.grow', h('span.title', b.ref ? `账单 ${b.ref}` : b.memo || '账单'), h('span.meta', ` ${date(b.date)} · 到期 ${date(b.dueDate)}`)), h('span.num', money(info.total)), statusPill(billStatus(b, info, today))));
              }),
            )
          : h('div.card-body', sectionEmpty(w.vendorId ? '尚未开具账单。收到供应商发票后可在此生成账单。' : '请先指定供应商以生成账单。')),
      }),
      notesCard('workOrders', w),
      attachmentsCard('workOrders', w, { title: '照片与文件' }),
    );

    const ins = insuranceState(vendor, today);
    const aside = h(
      'div.detail-aside',
      card({
        title: '摘要',
        body: kvList([
          ['状态', statusPill(w.status)],
          ['优先级', statusPill(w.priority || 'normal')],
          ['截止日期', w.dueDate ? h(`span${isOverdue(w, today) ? '.overdue' : ''}`, date(w.dueDate)) : '无截止日期'],
          ['负责人', lookup.member(w.assigneeId)?.name || '未指派'],
          ['完成日期', w.completedOn ? date(w.completedOn) : null],
          ['预估费用', total ? money(total) : null],
          ['创建日期', w.createdAt ? date(w.createdAt) : null],
        ]),
      }),
      card({
        title: '供应商',
        body: vendor
          ? h(
              'div.stack',
              h('a.vendor-name', { href: `#/vendors/${vendor.id}` }, displayName(vendor)),
              kvList([
                ['分类', vendor.category || null],
                ['电话', primaryPhone(vendor) ? h('a', { href: telHref(primaryPhone(vendor)) }, primaryPhone(vendor)) : null],
                ['电子邮箱', primaryEmail(vendor) ? h('a', { href: `mailto:${primaryEmail(vendor)}` }, primaryEmail(vendor)) : null],
              ]),
              ins ? h(`div.notice.${ins === 'expired' ? 'danger' : 'warning'}`, icon('shield'), h('span', ins === 'expired' ? '保险凭证已过期。' : `保险将于 ${date(vendor.insuranceExpires)} 到期。`)) : null,
              primaryEmail(vendor) ? h('button.btn.sm', { type: 'button', onClick: () => emailVendor(w) }, icon('mail', 14), '邮件发送工单') : null,
            )
          : h('div.stack', h('p.subtle', '尚未指派供应商。'), h('a.btn.sm', { href: `#/work-orders/${w.id}/edit` }, '选择供应商')),
      }),
    );

    return h(
      'div',
      pageHeader({
        title: w.title || '维修工单',
        crumbs: [{ label: '维修工单', href: '#/work-orders' }],
        after: h('div.row.header-pills', h('span.subtle', `WO-${w.number}`), statusPill(w.status), priorityTag(w.priority)),
        actions: [more, statusBtn, primary],
      }),
      h('div.detail', main, aside),
    );
  }, ['workOrders', 'vendors', 'transactions', 'team']);
  return { node: h('div.page', body), title: store.get('workOrders', id) ? `WO-${store.get('workOrders', id).number}` : '维修工单' };
}

/** Bills already recorded for a work order (not voided). */
function billsFor(w) {
  return app.store.all('transactions').filter((t) => t.kind === 'bill' && !t.voided && (t.workOrderId === w.id || t.id === w.billId));
}

async function createBill(w) {
  const vendor = lookup.vendor(w.vendorId);
  const accountId = vendor?.accountId || ACC.repairs;
  const where = { propertyId: w.propertyId, unitId: w.unitId || null };
  const total = workOrderTotal(w);
  const billed = billsFor(w).reduce((s, b) => s + app.ledger().bill(b.id).total, 0);
  // A second bill is sometimes right (a second invoice), but never by accident.
  if (billed > 0) {
    const ok = await confirmDialog({
      title: `工单 WO-${w.number} 已有账单`,
      message: `该工单已开具 ${money(billed)} 账单${total > billed ? `，总额 ${money(total)} 中尚有 ${money(total - billed)} 未开单` : ''}。是否再创建一笔账单？`,
      confirmLabel: '再创建一笔账单',
    });
    if (!ok) return;
  }
  const lines = (w.items || []).map((it) => ({ accountId, amount: Math.round((Number(it.qty) || 0) * (it.amount || 0)), memo: it.description || w.title, ...where }));
  // Bills take positive lines only, so a discount is netted into one line.
  const discounted = lines.some((it) => it.amount < 0);
  const items =
    billed > 0
      ? [{ accountId, amount: Math.max(0, total - billed), memo: `${w.title}（剩余部分）`, ...where }]
      : discounted
        ? [{ accountId, amount: Math.max(0, total), memo: `${w.title}（配件与人工，已扣减折扣）`, ...where }]
        : lines.length
          ? lines.filter((it) => it.amount > 0)
          : [{ accountId, amount: 0, memo: w.title, ...where }];
  const m = await txDialogs();
  const bill = await m.billDialog({ vendorId: w.vendorId, propertyId: w.propertyId, unitId: w.unitId || null, workOrderId: w.id, items });
  if (bill?.id) {
    app.store.patch('workOrders', w.id, { billId: bill.id });
    toast(`已为工单 WO-${w.number} 录入账单`);
  }
}

function summaryText(w) {
  const lines = [`维修工单 WO-${w.number}：${w.title}`, '', `位置：${w.unitId ? lookup.unitLabel(w.unitId) : lookup.property(w.propertyId)?.name || ''}`];
  const p = lookup.property(w.propertyId);
  const a = p?.address;
  if (a) lines.push(`地址：${[a.street, a.city, a.state, a.zip].filter(Boolean).join(', ')}`);
  lines.push(`优先级：${statusLabel(w.priority || 'normal')}`);
  if (w.dueDate) lines.push(`截止日期：${date(w.dueDate)}`);
  lines.push(`入户权限：${ENTRY_LABEL[w.entry || 'allowed']}${w.entryNotes ? `（${w.entryNotes}）` : ''}`);
  if (w.description) lines.push('', w.description);
  if ((w.items || []).length) {
    lines.push('', '配件与人工：');
    for (const it of w.items) lines.push(`  ${it.description || '项目'} × ${it.qty ?? 1}：${money(Math.round((Number(it.qty) || 0) * (it.amount || 0)))}`);
  }
  return lines.join('\n');
}

function emailVendor(w) {
  const v = lookup.vendor(w.vendorId);
  const c = app.settings().company || {};
  openCompose({
    to: [{ name: displayName(v), email: primaryEmail(v) }],
    subject: `维修工单 WO-${w.number}：${w.title}`,
    body: `您好：\n\n请查阅以下维修工单详情。\n\n${summaryText(w)}\n\n感谢配合，\n${c.name || ''}`.trim(),
    related: { type: 'workOrder', id: w.id },
  });
}

function printWorkOrder(w) {
  const v = lookup.vendor(w.vendorId);
  const items = w.items || [];
  printNode(
    h(
      'div.print-sheet',
      printHeader(`维修工单 WO-${w.number}`, w.title),
      h(
        'dl.print-kv',
        [
          ['位置', w.unitId ? lookup.unitLabel(w.unitId) : lookup.property(w.propertyId)?.name || ''],
          ['优先级', statusLabel(w.priority || 'normal')],
          ['截止日期', w.dueDate ? date(w.dueDate) : '未设置'],
          ['供应商', v ? displayName(v) : '未指派'],
          ['入户权限', `${ENTRY_LABEL[w.entry || 'allowed']}${w.entryNotes ? `（${w.entryNotes}）` : ''}`],
          ['状态', statusLabel(w.status)],
        ].map(([k, val]) => [h('dt', k), h('dd', val)]),
      ),
      w.description ? h('section', h('h2', '维修描述'), h('p.pre-wrap', w.description)) : null,
      items.length
        ? h(
            'table.table',
            h('thead', h('tr', h('th', '项目说明'), h('th.r', '数量'), h('th.r', '单价'), h('th.r', '小计'))),
            h('tbody', items.map((it) => h('tr', h('td', it.description || '项目'), h('td.r', String(it.qty ?? 1)), h('td.r', money(it.amount || 0)), h('td.r', money(Math.round((Number(it.qty) || 0) * (it.amount || 0))))))),
            h('tfoot', h('tr', h('td', { colspan: 3 }, '合计'), h('td.r', money(workOrderTotal(w))))),
          )
        : null,
      h('section.print-sign', h('div', '维修完成人'), h('div', '日期')),
    ),
    `WO-${w.number} ${w.title}`,
  );
}
