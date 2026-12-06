/**
 * Record dialogs opened from many places: time and expense entries, tasks,
 * calendar events, notes, communication logs, quick contacts, and the
 * conflict check. Each resolves the saved record (or null when cancelled).
 */
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { app, lookup, meId } from '../app.js';
import { formDialog, openDialog, confirmDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { field, textInput, textarea, select, moneyInput, durationInput, segmented, checkbox, searchBox, emptyState, pill } from '../ui/components.js';
import { matterPicker, contactPicker, userSelect, categorySelect, matterLink, contactLink, removeWithUndo } from './common.js';
import { rateFor, activityAmount, lineFromActivity } from '../core/finance.js';
import { formatMoney } from '../core/money.js';
import { roundUpMinutes, formatHM, parseDuration } from '../core/duration.js';
import { today, nowTime, timeToMinutes, minutesToTime, formatDate } from '../core/dates.js';
import { contactName, matterLabel } from '../core/format.js';
import { PRIORITIES } from '../core/settings.js';
import { conflictSearch, matterDescriptionHits } from '../core/matters.js';
import { looksLikeEmail } from '../core/contacts-io.js';

const store = () => app.store;

// ---- Time, expense, and flat fee entries -------------------------------------------

/**
 * openActivityDialog({ kind, matterId, minutes, description, date, activity })
 * Pass `activity` to edit. Resolves the saved activity or null.
 */
export function openActivityDialog(opts = {}) {
  const existing = opts.activity || null;
  const s = app.settings();
  let kind = existing?.kind || opts.kind || 'time';
  // A bill that hasn't been issued yet (a draft, or one awaiting approval)
  // follows its entries; an issued bill never changes.
  const openBill = (b) => b?.status === 'draft' || b?.status === 'pending';
  const onBill = existing?.billId ? store().get('bills', existing.billId) : null;
  const locked = !!existing?.billId && !openBill(onBill);
  const onBillText = onBill?.status === 'pending' ? `待审批的账单 #${onBill.number}` : '账单草稿';
  const userId = existing?.userId || opts.userId || meId() || '';

  const kindSeg = existing
    ? null
    : segmented({
        label: '条目类型',
        value: kind,
        items: [
          { value: 'time', label: '工时', icon: 'clock' },
          { value: 'expense', label: '费用', icon: 'receipt' },
          { value: 'flat', label: '固定收费', icon: 'dollar' },
        ],
        onChange: (v) => {
          kind = v;
          layout();
        },
      });

  const matter = matterPicker({ value: existing?.matterId || opts.matterId || '', onChange: () => updateRate() });
  const date = textInput({ name: 'date', type: 'date', value: existing?.date || opts.date || today(), required: true });
  const user = userSelect({ name: 'userId', value: userId, allowNone: false, required: true });
  user.addEventListener('change', () => updateRate());
  const desc = textarea({ name: 'description', value: existing?.description ?? opts.description ?? '', rows: 4, placeholder: '请填写具体工作内容或费用说明' });
  const duration = durationInput({ name: 'duration', minutes: existing?.minutes ?? opts.minutes ?? 0, placeholder: '例如 1.0、1:30 或 45m' });
  let rateTouched = !!existing;
  const rate = moneyInput({ name: 'rate', cents: existing?.rateCents ?? 0 });
  rate.addEventListener('input', () => (rateTouched = true));
  const qty = textInput({ name: 'qty', type: 'number', value: String(existing?.qty ?? 1), min: '0', step: 'any', cls: 'num' });
  const price = moneyInput({ name: 'price', cents: existing?.priceCents ?? 0 });
  const flatAmount = moneyInput({ name: 'amount', cents: existing?.kind === 'flat' ? existing.amountCents : 0 });
  const nonBillable = checkbox({ name: 'nonBillable', label: '不计费', checked: existing ? existing.billable === false : false });
  const catWrap = h('div.field-slot');
  const total = h('output.entry-total', { 'aria-live': 'polite' });
  const rateHint = h('span');

  function updateRate() {
    if (rateTouched || kind !== 'time') return;
    const m = lookup.matter(matter.value);
    const u = lookup.user(user.value);
    const c = m?.clientId ? lookup.contact(m.clientId) : null;
    rate.cents = rateFor({ matter: m, user: u, client: c, settings: s });
    rateHint.textContent = m?.billing?.method === 'hourly' && m.billing.rateCents ? '采用案件专属费率' : u?.rateCents ? `采用 ${u.name} 的标准费率` : c?.rateCents ? '采用客户费率' : '采用律所默认费率';
    updateTotal();
  }

  function updateTotal() {
    const a = { kind, minutes: duration.minutes, rateCents: rate.cents, qty: Number(qty.value) || 0, priceCents: price.cents, amountCents: flatAmount.cents };
    if (kind === 'time') a.minutes = roundUpMinutes(a.minutes, s.billing.increment);
    total.textContent = `合计 ${formatMoney(activityAmount(a))}${kind === 'time' && duration.minutes ? ` · 计费时长 ${formatHM(a.minutes)}` : ''}`;
  }
  for (const el of [duration, rate, qty, price, flatAmount]) el.addEventListener('input', updateTotal);
  duration.addEventListener('blur', updateTotal);

  const body = h('div.entry-form');
  function layout() {
    catWrap.replaceChildren(field('活动分类', categorySelect({ kind: kind === 'flat' ? 'time' : kind, value: existing?.categoryId || '' })));
    const left = [];
    const right = [field('关联案件', matter, { required: kind === 'flat' }), field('日期', date, { required: true }), field('经办成员', user, { required: true })];
    if (kind === 'time') {
      left.push(field('时长（小时）', duration, { required: true, hint: `按 ${s.billing.increment} 分钟为最小计费单位向上取整` }), catWrap, field('工作内容', desc));
      right.push(field('小时费率', rate, { hint: rateHint }));
    } else if (kind === 'expense') {
      left.push(h('div.grid-2', field('数量', qty), field('单价', price, { required: true })), catWrap, field('费用说明', desc));
    } else {
      left.push(field('金额', flatAmount, { required: true }), field('费用说明', desc));
    }
    right.push(nonBillable, total);
    mount(
      body,
      locked ? h('div.notice.info', icon('lock', 16), h('span', '该条目已包含在已签发账单中。此处的修改不会影响原账单内容。')) : null,
      existing?.billId && !locked ? h('div.notice.info', icon('info', 16), h('span', `该条目已关联至${onBillText}，保存后将同步更新对应账单明细。`)) : null,
      kindSeg ? h('div.entry-kind', kindSeg) : null,
      h('div.entry-grid', h('div.stack', left), h('div.stack', right)),
    );
    updateRate();
    updateTotal();
  }
  layout();

  const title = existing ? (existing.kind === 'expense' ? '编辑费用记录' : existing.kind === 'flat' ? '编辑固定收费' : '编辑工时记录') : '新增工时/费用';
  return formDialog({
    title,
    size: 'wide',
    body,
    submitLabel: existing ? '保存更改' : '保存记录',
    extraButtons: existing ? [] : [{ label: '保存并继续新增', value: 'again' }],
    extraFooter: existing
      ? ({ close }) =>
          h(
            'button.btn.ghost.danger-text',
            {
              type: 'button',
              onClick: async () => {
                const bill = existing.billId ? store().get('bills', existing.billId) : null;
                const onDraft = openBill(bill);
                if (
                  bill &&
                  !(await confirmDialog({
                    title: '删除已开票条目？',
                    message: onDraft
                      ? `该条目位于${bill.status === 'pending' ? '待审批账单' : '账单草稿'} #${bill.number} 中，删除后也将从该账单移除对应明细。`
                      : '该条目已包含在已签发账单中。删除后仅从活动列表中移除，原账单明细将保持不变。',
                    confirmLabel: '删除条目',
                    danger: true,
                  }))
                )
                  return;
                close();
                // The bill may have been approved and issued while the question was open.
                const now = bill ? store().get('bills', bill.id) : null;
                if (openBill(now)) {
                  const at = now.lines.findIndex((l) => l.activityId === existing.id);
                  const line = now.lines[at];
                  store().patch('bills', bill.id, (cur) => ({ ...cur, lines: cur.lines.filter((l) => l.activityId !== existing.id) }));
                  store().remove('activities', existing.id);
                  const undo = () => {
                    // Put back only this line, keeping edits made since; a bill issued
                    // meanwhile is left alone and the entry comes back unbilled.
                    const cur = store().get('bills', bill.id);
                    if (!line || !openBill(cur)) return store().restore('activities', { ...existing, billId: null });
                    store().restore('activities', existing);
                    store().patch('bills', bill.id, (b) => (b.lines.some((l) => l.activityId === existing.id) ? b : { ...b, lines: [...b.lines.slice(0, at), line, ...b.lines.slice(at)] }));
                  };
                  toast('已删除条目', { action: { label: '撤销', run: undo } });
                } else removeWithUndo('activities', existing, '条目');
              },
            },
            icon('trash', 16),
            '删除',
          )
      : null,
    onSubmit: (fd, form) => {
      const minutes = roundUpMinutes(duration.minutes, s.billing.increment);
      if (kind === 'time' && minutes <= 0) {
        duration.setAttribute('aria-invalid', 'true');
        duration.focus();
        toast('请输入工作时长，例如 1.5 或 1:30。', { type: 'error' });
        return false;
      }
      if (kind === 'time' && rate.cents < 0) {
        rate.setAttribute('aria-invalid', 'true');
        rate.focus();
        toast('小时费率不能为负数。', { type: 'error' });
        return false;
      }
      if (kind === 'expense' && price.cents <= 0) {
        price.setAttribute('aria-invalid', 'true');
        price.focus();
        return false;
      }
      if (kind === 'expense' && !(Number(qty.value) > 0)) {
        qty.setAttribute('aria-invalid', 'true');
        qty.focus();
        return false;
      }
      if (kind === 'flat' && (flatAmount.cents <= 0 || !matter.value)) {
        (flatAmount.cents <= 0 ? flatAmount : matter.input).setAttribute('aria-invalid', 'true');
        return false;
      }
      const rec = {
        ...(existing || {}),
        kind,
        date: fd.get('date'),
        userId: fd.get('userId'),
        matterId: matter.value || null,
        categoryId: fd.get('categoryId') || null,
        description: String(fd.get('description') || '').trim(),
        billable: !fd.get('nonBillable'),
        billId: existing?.billId || null,
      };
      if (kind === 'time') Object.assign(rec, { minutes, rateCents: rate.cents });
      if (kind === 'expense') Object.assign(rec, { qty: Number(qty.value), priceCents: price.cents });
      if (kind === 'flat') rec.amountCents = flatAmount.cents;
      rec.amountCents = activityAmount(rec);
      // Keep a bill that isn't issued yet in step with its entries.
      const bill = rec.billId ? store().get('bills', rec.billId) : null;
      if (openBill(bill)) {
        const stays = rec.billable && rec.matterId === bill.matterId;
        if (!stays) rec.billId = null;
        store().patch('bills', bill.id, (cur) => ({
          ...cur,
          lines: stays ? cur.lines.map((l) => (l.activityId === rec.id ? { ...lineFromActivity(rec), id: l.id } : l)) : cur.lines.filter((l) => l.activityId !== rec.id),
        }));
      }
      const saved = store().put('activities', rec);
      toast(existing ? '记录已更新' : `${kind === 'time' ? '工时' : kind === 'expense' ? '费用' : '固定收费'}记录已保存`);
      if (fd.get('_action') === 'again') {
        queueMicrotask(() => openActivityDialog({ kind, matterId: rec.matterId, date: rec.date }));
      }
      opts.onSaved?.(saved);
      return saved;
    },
  });
}

// ---- Tasks -------------------------------------------------------------------------------

export function openTaskDialog(opts = {}) {
  const t = opts.task || null;
  const matter = matterPicker({ value: t?.matterId || opts.matterId || '', includeClosed: false });
  return formDialog({
    title: t ? '编辑任务' : '新建任务',
    body: h(
      'div.stack',
      field('任务名称', textInput({ name: 'name', value: t?.name || '', autofocus: true }), { required: true }),
      field('任务说明', textarea({ name: 'description', value: t?.description || '', rows: 3 })),
      field('关联案件', matter),
      h(
        'div.grid-2',
        field('负责人', userSelect({ name: 'assigneeId', value: t ? t.assigneeId || '' : (opts.assigneeId ?? meId() ?? '') })),
        field('截止日期', textInput({ name: 'dueDate', type: 'date', value: t?.dueDate || opts.dueDate || '' })),
        field('优先级', select({ name: 'priority', value: t?.priority || 'normal', options: PRIORITIES.map((p) => ({ value: p.id, label: p.label })) })),
      ),
    ),
    submitLabel: t ? '保存更改' : '创建任务',
    extraFooter: t ? ({ close }) => h('button.btn.ghost.danger-text', { type: 'button', onClick: () => (close(), removeWithUndo('tasks', t, '任务')) }, icon('trash', 16), '删除') : null,
    onSubmit: (fd) => {
      const rec = store().put('tasks', {
        ...(t || { done: false }),
        name: String(fd.get('name')).trim(),
        description: String(fd.get('description') || '').trim(),
        matterId: matter.value || null,
        assigneeId: fd.get('assigneeId') || null,
        dueDate: fd.get('dueDate') || '',
        priority: fd.get('priority') || 'normal',
      });
      toast(t ? '任务已更新' : '任务已创建');
      return rec;
    },
  });
}

/** Mark a task done or not done, with undo. */
export function toggleTask(task) {
  const done = !task.done;
  store().patch('tasks', task.id, { done, completedAt: done ? new Date().toISOString() : null, completedBy: done ? meId() : null });
  if (done) toast(`已完成任务「${task.name}」`, { action: { label: '撤销', run: () => store().patch('tasks', task.id, { done: false, completedAt: null, completedBy: null }) } });
}

// ---- Calendar events ----------------------------------------------------------------------

export const EVENT_KINDS = [
  { id: 'meeting', label: '会议', tone: 'accent' },
  { id: 'court', label: '开庭/庭审', tone: 'danger' },
  { id: 'deadline', label: '截止期限', tone: 'warning' },
  { id: 'call', label: '电话', tone: 'info' },
  { id: 'other', label: '其他', tone: 'neutral' },
];

export function openEventDialog(opts = {}) {
  const e = opts.event || null;
  const date = e?.date || opts.date || today();
  const startT = e?.start || opts.start || '09:00';
  const endT = e?.end || opts.end || minutesToTime((timeToMinutes(startT) || 540) + 60);
  const allDay = checkbox({ name: 'allDay', label: '全天日程', checked: e ? !!e.allDay : !!opts.allDay });
  const startI = textInput({ name: 'start', type: 'time', value: startT });
  const endI = textInput({ name: 'end', type: 'time', value: endT });
  const times = h('div.grid-2', field('开始时间', startI), field('结束时间', endI));
  const syncAllDay = () => (times.hidden = allDay.querySelector('input').checked);
  allDay.querySelector('input').addEventListener('change', syncAllDay);
  syncAllDay();
  // Keep the duration when the start moves.
  let lastStart = timeToMinutes(startI.value);
  startI.addEventListener('change', () => {
    const ns = timeToMinutes(startI.value);
    const ne = timeToMinutes(endI.value);
    if (ns !== null && ne !== null && lastStart !== null) endI.value = minutesToTime(Math.min(24 * 60 - 1, ne + (ns - lastStart)));
    lastStart = ns;
  });
  const matter = matterPicker({ value: e?.matterId || opts.matterId || '' });
  const chosen = new Set(e?.attendeeIds || [meId()].filter(Boolean));
  // Attendees who have since been deactivated stay listed (and on the event).
  const active = lookup.activeUsers();
  const former = [...chosen].filter((id) => !active.some((u) => u.id === id)).map((id) => lookup.user(id)).filter(Boolean);
  const attendees = [...active, ...former];
  return formDialog({
    title: e ? '编辑日程' : '新建日程',
    size: 'wide',
    body: h(
      'div.stack',
      field('日程标题', textInput({ name: 'title', value: e?.title || '', autofocus: true }), { required: true }),
      h(
        'div.grid-2',
        field('类型', select({ name: 'kind', value: e?.kind || opts.kind || 'meeting', options: EVENT_KINDS.map((k) => ({ value: k.id, label: k.label })) })),
        field('日期', textInput({ name: 'date', type: 'date', value: date }), { required: true }),
      ),
      allDay,
      times,
      field('关联案件', matter),
      field('地点', textInput({ name: 'location', value: e?.location || '', placeholder: '法庭、会议室或视频会议链接' })),
      h(
        'fieldset.field',
        h('legend', '参与成员'),
        h(
          'div.check-grid',
          attendees.map((u) => checkbox({ name: `att_${u.id}`, label: u.active === false ? `${u.name}（已停用）` : u.name, checked: chosen.has(u.id) })),
        ),
      ),
      field('详细说明', textarea({ name: 'description', value: e?.description || '', rows: 3 })),
      field(
        '提醒',
        select({
          name: 'reminder',
          value: String(e?.reminder ?? ''),
          options: [
            { value: '', label: '无提醒' },
            { value: '15', label: '提前 15 分钟' },
            { value: '60', label: '提前 1 小时' },
            { value: '1440', label: '提前 1 天' },
            { value: '10080', label: '提前 1 周' },
          ],
        }),
      ),
    ),
    submitLabel: e ? '保存更改' : '创建日程',
    extraFooter: e ? ({ close }) => h('button.btn.ghost.danger-text', { type: 'button', onClick: () => (close(), removeWithUndo('events', e, '日程')) }, icon('trash', 16), '删除') : null,
    onSubmit: (fd) => {
      const isAllDay = !!fd.get('allDay');
      const start = String(fd.get('start') || '');
      let end = String(fd.get('end') || '');
      // Ending at midnight means running to the end of the day.
      if (end === '00:00' && start > '00:00') end = '23:59';
      if (!isAllDay && end && start && end <= start) end = minutesToTime((timeToMinutes(start) || 0) + 30);
      const rec = store().put('events', {
        ...(e || {}),
        title: String(fd.get('title')).trim(),
        kind: fd.get('kind') || 'meeting',
        date: fd.get('date'),
        allDay: isAllDay,
        start: isAllDay ? '' : start,
        end: isAllDay ? '' : end,
        matterId: matter.value || null,
        location: String(fd.get('location') || '').trim(),
        description: String(fd.get('description') || '').trim(),
        attendeeIds: attendees.filter((u) => fd.get(`att_${u.id}`)).map((u) => u.id),
        reminder: fd.get('reminder') ? Number(fd.get('reminder')) : null,
      });
      toast(e ? '日程已更新' : '日程已创建');
      return rec;
    },
  });
}

// ---- Notes -------------------------------------------------------------------------------------

export function openNoteDialog(opts = {}) {
  const n = opts.note || null;
  return formDialog({
    title: n ? '编辑备忘录' : '新建备忘录',
    size: 'wide',
    body: h(
      'div.stack',
      h(
        'div.grid-2',
        field('主题', textInput({ name: 'subject', value: n?.subject || '', autofocus: true })),
        field('日期', textInput({ name: 'date', type: 'date', value: n?.date || today() }), { required: true }),
      ),
      field('正文内容', textarea({ name: 'body', value: n?.body || '', rows: 10 }), { required: true }),
    ),
    submitLabel: n ? '保存更改' : '保存备忘录',
    extraFooter: n ? ({ close }) => h('button.btn.ghost.danger-text', { type: 'button', onClick: () => (close(), removeWithUndo('notes', n, '备忘录')) }, icon('trash', 16), '删除') : null,
    onSubmit: (fd) => {
      const rec = store().put('notes', {
        ...(n || {}),
        matterId: n?.matterId ?? opts.matterId ?? null,
        contactId: n?.contactId ?? opts.contactId ?? null,
        subject: String(fd.get('subject') || '').trim(),
        body: String(fd.get('body') || '').trim(),
        date: fd.get('date'),
        authorId: n?.authorId || meId(),
      });
      toast(n ? '备忘录已更新' : '备忘录已保存');
      return rec;
    },
  });
}

// ---- Communication logs -----------------------------------------------------------------------

export const LOG_KINDS = [
  { id: 'phone', label: '电话沟通', icon: 'phone' },
  { id: 'email', label: '电子邮件', icon: 'mail' },
  { id: 'meeting', label: '会面记录', icon: 'users' },
  { id: 'message', label: '内部消息', icon: 'message' },
];

/**
 * Log a phone call, email, meeting, or internal message. Optionally records
 * the time spent as a time entry on the matter in the same step.
 */
export function openLogDialog(opts = {}) {
  const c = opts.log || null;
  let kind = c?.kind || opts.kind || 'phone';
  const matter = matterPicker({ value: c?.matterId || opts.matterId || '' });
  const contact = contactPicker({ name: 'contactId', value: c?.contactId || opts.contactId || '', label: '联系人' });
  const dirSel = select({
    name: 'direction',
    value: c?.direction || 'out',
    options: [
      { value: 'out', label: '发出/去电' },
      { value: 'in', label: '收到/来电' },
    ],
  });
  const duration = durationInput({ name: 'duration', minutes: c?.minutes || 0, placeholder: '0.3' });
  const recipient = userSelect({ name: 'toUserId', value: c?.toUserId || '', noneLabel: '案件全体成员' });
  const addTime = checkbox({ name: 'addTime', label: '同时记为一笔工时记录', checked: false });
  const kindSeg = segmented({
    label: '沟通类型',
    value: kind,
    items: LOG_KINDS.map((k) => ({ value: k.id, label: k.label, icon: k.icon })),
    onChange: (v) => {
      kind = v;
      sync();
    },
  });
  const dirField = field('方向', dirSel);
  const contactField = field('联系人', contact);
  const durField = field('时长（小时）', duration);
  const toField = field('接收成员', recipient);
  function sync() {
    const internal = kind === 'message';
    dirField.hidden = internal || kind === 'meeting';
    contactField.hidden = internal;
    toField.hidden = !internal;
    durField.hidden = internal;
    addTime.hidden = internal || !!c;
  }
  sync();
  return formDialog({
    title: c ? '编辑沟通记录' : '记录沟通',
    size: 'wide',
    body: h(
      'div.stack',
      c ? null : h('div.entry-kind', kindSeg),
      h(
        'div.grid-2',
        field('主题', textInput({ name: 'subject', value: c?.subject || '', autofocus: true }), { required: true }),
        field('日期', textInput({ name: 'date', type: 'date', value: c?.date || today() }), { required: true }),
      ),
      h('div.grid-2', field('关联案件', matter), contactField, toField, dirField, durField, field('时间', textInput({ name: 'time', type: 'time', value: c?.time || nowTime() }))),
      field('详细内容', textarea({ name: 'body', value: c?.body || '', rows: 6 })),
      addTime,
    ),
    submitLabel: c ? '保存更改' : '保存记录',
    extraFooter: c ? ({ close }) => h('button.btn.ghost.danger-text', { type: 'button', onClick: () => (close(), removeWithUndo('communications', c, '沟通记录')) }, icon('trash', 16), '删除') : null,
    onSubmit: (fd) => {
      const timed = kind !== 'message';
      const typed = duration.value.trim();
      const wantsTime = timed && !c && !!fd.get('addTime');
      if (timed && ((typed && parseDuration(typed) === null) || (wantsTime && !(duration.minutes > 0)))) {
        duration.setAttribute('aria-invalid', 'true');
        duration.focus();
        toast(wantsTime && !typed ? '如需同步记录工时，请输入时长（例如 0.3 或 0:20）。' : '请按 0.3、0:20 或 20m 的格式输入时长。', { type: 'error' });
        return false;
      }
      const rec = store().put('communications', {
        ...(c || {}),
        kind,
        subject: String(fd.get('subject')).trim(),
        date: fd.get('date'),
        time: fd.get('time') || '',
        matterId: matter.value || null,
        contactId: kind === 'message' ? null : fd.get('contactId') || null,
        toUserId: kind === 'message' ? fd.get('toUserId') || null : null,
        direction: kind === 'phone' || kind === 'email' ? fd.get('direction') : null,
        minutes: kind === 'message' ? 0 : duration.minutes,
        body: String(fd.get('body') || '').trim(),
        fromUserId: c?.fromUserId || meId(),
      });
      if (wantsTime) {
        const s = app.settings();
        const m = lookup.matter(rec.matterId);
        const u = app.me();
        const minutes = roundUpMinutes(duration.minutes, s.billing.increment);
        const act = {
          kind: 'time',
          date: rec.date,
          userId: u?.id || null,
          matterId: rec.matterId,
          categoryId: kind === 'phone' ? 'ac-call' : kind === 'meeting' ? 'ac-meeting' : 'ac-corr',
          description: rec.subject,
          minutes,
          rateCents: rateFor({ matter: m, user: u, client: m?.clientId ? lookup.contact(m.clientId) : null, settings: s }),
          billable: true,
          billId: null,
        };
        act.amountCents = activityAmount(act);
        const saved = store().put('activities', act);
        store().patch('communications', rec.id, { activityId: saved.id });
        toast(`已保存沟通记录，并同步计入工时 ${formatHM(minutes)}`);
      } else toast(c ? '沟通记录已更新' : '沟通记录已保存');
      return rec;
    },
  });
}

// ---- Contacts --------------------------------------------------------------------------------

/** Minimal contact creation from a picker. Resolves the new contact or null. */
export function quickContactDialog(query = '') {
  let type = 'person';
  const parts = String(query).trim().split(/\s+/);
  const first = textInput({ name: 'firstName', value: parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '' });
  const last = textInput({ name: 'lastName', value: parts.length > 1 ? parts[parts.length - 1] : '' });
  const company = textInput({ name: 'companyName', value: query });
  const personFields = h('div.grid-2', field('名', first), field('姓', last));
  const companyField = field('企业/机构名称', company);
  const sync = () => {
    personFields.hidden = type !== 'person';
    companyField.hidden = type === 'person';
  };
  sync();
  return formDialog({
    title: '快速新建联系人',
    body: h(
      'div.stack',
      segmented({
        label: '联系人类型',
        value: type,
        items: [
          { value: 'person', label: '个人', icon: 'user' },
          { value: 'company', label: '企业/机构', icon: 'building' },
        ],
        onChange: (v) => {
          type = v;
          sync();
        },
      }),
      personFields,
      companyField,
      h('div.grid-2', field('电子邮箱', textInput({ name: 'email', type: 'email' })), field('联系电话', textInput({ name: 'phone', type: 'tel' }))),
    ),
    submitLabel: '创建联系人',
    onSubmit: (fd, form) => {
      const name = type === 'person' ? `${fd.get('firstName')}${fd.get('lastName')}`.trim() : String(fd.get('companyName')).trim();
      if (!name) {
        (type === 'person' ? first : company).setAttribute('aria-invalid', 'true');
        (type === 'person' ? first : company).focus();
        return false;
      }
      const email = String(fd.get('email') || '').trim();
      const phone = String(fd.get('phone') || '').trim();
      if (email && !looksLikeEmail(email)) {
        const input = form.querySelector('[name=email]');
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        toast(`「${email}」不是有效的电子邮箱格式。`, { type: 'error' });
        return false;
      }
      const rec = store().put('contacts', {
        type,
        firstName: type === 'person' ? String(fd.get('firstName')).trim() : '',
        lastName: type === 'person' ? String(fd.get('lastName')).trim() : '',
        companyName: type === 'company' ? String(fd.get('companyName')).trim() : '',
        emails: email ? [{ address: email, type: 'work', primary: true }] : [],
        phones: phone ? [{ number: phone, type: 'work', primary: true }] : [],
        addresses: [],
        tags: [],
      });
      toast(`已将 ${contactName(rec)} 添加至联系人`);
      return rec;
    },
  });
}

// ---- Conflict check -----------------------------------------------------------------------------

/**
 * Search every contact and matter for a name before taking on a client.
 * The result can be saved as a note on a matter (or on the contact the
 * check was run from), where it shows on that record's Notes tab.
 */
export function openConflictCheck(initial = '', { matterId = '', contactId = '' } = {}) {
  const results = h('div.conflict-results', { role: 'region', 'aria-live': 'polite', 'aria-label': '利益冲突检索结果' });
  let query = initial;
  const draw = () => {
    const q = query.trim();
    if (q.length < 2) {
      results.replaceChildren(
        emptyState({
          compact: true,
          icon: 'shield-check',
          title: '输入名称开始检索',
          text: '输入自然人姓名、企业名称、电子邮箱或电话号码，系统将全面检索所有联系人与案件记录。',
          headingLevel: 3,
        }),
      );
      return;
    }
    const all = { contacts: store().all('contacts'), matters: store().all('matters') };
    const hits = conflictSearch(q, all);
    const descHits = matterDescriptionHits(q, all.matters);
    if (!hits.length && !descHits.length) {
      results.replaceChildren(h('div.notice.success', icon('shield-check', 16), h('span', h('strong', '未发现潜在利益冲突'), `（关键词：「${q}」）。`)));
      return;
    }
    mount(
      results,
      h(
        'div.notice.warning',
        icon('warning', 16),
        h('span', h('strong', `发现 ${hits.length + descHits.length} 条潜在匹配`), '，请在接案前逐一核查确认。'),
      ),
      hits.length
        ? h(
            'ul.list.conflict-list',
            hits.map((r) =>
              h(
                'li.conflict-item',
                h('div.row', contactLink(r.contact.id), r.score >= 100 ? pill('完全匹配', 'danger') : pill('相似匹配', 'warning')),
                r.matters.length
                  ? h(
                      'ul.conflict-matters',
                      r.matters.map((x) => h('li', h('span.subtle', `${x.relationship} · `), matterLink(x.matter.id), x.matter.status === 'closed' ? h('span.subtle', '（已结案）') : null)),
                    )
                  : h('div.subtle', '未关联任何案件'),
              ),
            ),
          )
        : null,
      descHits.length
        ? h(
            'div.stack-sm',
            h('h3.small-head', '在案件描述中提及'),
            h(
              'ul.list',
              descHits.map((m) => h('li', matterLink(m.id))),
            ),
          )
        : null,
    );
  };
  const box = searchBox({
    value: initial,
    placeholder: '姓名、企业名称、邮箱或电话',
    label: '待检索名称',
    delay: 150,
    onInput: (v) => {
      query = v;
      draw();
    },
  });
  draw();
  const fileLabel = contactId ? '同时归档至关联案件' : '将检索记录归档至案件';
  const fileTo = matterPicker({ name: 'fileTo', value: matterId, label: fileLabel });
  // Run before any matter exists (intake), the note can go on the prospective client instead.
  const fileContact = contactId ? null : contactPicker({ name: 'fileContact', label: '或归档至联系人', placeholder: '查找或新建联系人' });
  const fileFields = contactId
    ? field(fileLabel, fileTo, { hint: '检索记录将保存至当前联系人备忘录。' })
    : h('div.grid-2', field(fileLabel, fileTo, { hint: '选择本次检索对应的案件。' }), field('或归档至联系人', fileContact, { hint: '例如尚未立案的潜在客户。' }));
  openDialog({
    title: '利益冲突检索',
    subtitle: '在承接新客户或新案件前，全面排查可能存在利益冲突的联系人与历史案件。',
    size: 'wide',
    body: h('div.stack', box, results, fileFields),
    footer: ({ close }) => [
      h('div.spacer'),
      h(
        'button.btn',
        {
          type: 'button',
          onClick: () => {
            const q = query.trim();
            if (q.length < 2) return box.input.focus();
            // A note on neither a matter nor a contact would show nowhere.
            const onContact = contactId || fileContact?.value || '';
            if (!fileTo.value && !onContact) {
              fileTo.input.setAttribute('aria-invalid', 'true');
              fileTo.input.focus();
              toast('请选择要归档此利益冲突检索记录的案件或联系人。', { type: 'error' });
              return;
            }
            const all = { contacts: store().all('contacts'), matters: store().all('matters') };
            const hits = conflictSearch(q, all);
            const descHits = matterDescriptionHits(q, all.matters);
            const lines = hits.map((r) => `- ${contactName(r.contact)}：${r.matters.map((x) => `${x.relationship}（${matterLabel(x.matter)}）`).join('；') || '无关联案件'}`);
            if (descHits.length) lines.push('在案件描述中提及：', ...descHits.map((m) => `- ${matterLabel(m)}`));
            store().put('notes', {
              subject: `利益冲突检索：${q}`,
              body: lines.length ? `${formatDate(today())} 检索发现以下潜在匹配：\n${lines.join('\n')}` : `${formatDate(today())} 检索未发现潜在利益冲突。`,
              date: today(),
              authorId: meId(),
              matterId: fileTo.value || null,
              contactId: onContact || null,
              conflictCheck: true,
            });
            toast(fileTo.value ? `利益冲突检索记录已保存至案件 ${lookup.matter(fileTo.value)?.displayNumber || ''} 的备忘录` : `利益冲突检索记录已保存至联系人 ${lookup.contactName(onContact) || ''} 的备忘录`);
            close();
          },
        },
        icon('save', 16),
        '保存检索结果为备忘录',
      ),
      h('button.btn.primary', { type: 'button', onClick: () => close() }, '完成'),
    ],
    initialFocus: 'input[type=search]',
  });
}
