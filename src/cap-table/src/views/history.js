import { el } from '../ui/dom.js';
import { field, viewHead } from '../ui/bits.js';
import { openModal } from '../ui/modal.js';
import { store } from '../lib/store.js';
import { auditCSV, auditActionLabel } from '../lib/audit.js';
import { downloadFile } from '../lib/util.js';
import { countLabel, dateLong } from '../lib/format.js';

/* A transaction's outcome in the user's words. The journal's own names
   (compensated, pending) say what the protocol did; the reader wants to know
   whether the change stood. */
const OUTCOMES = {
  completed: '已完成', pending: '进行中', compensating: '正在回滚', compensated: '已回滚', rejected: '已拒绝',
};
const outcomeLabel = (status) => OUTCOMES[status] || OUTCOMES.pending;
const ACTIONS = { create: '新增', update: '更新', delete: '删除' };
const COLLECTIONS = {
  company: '公司信息', classes: '股份类别', stakeholders: '股东', securities: '证券',
  scenarios: '融资方案', exits: '退出方案', hiring: '招聘计划',
};
function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  return `${d.toLocaleString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })} UTC`;
}
const effective = (entry) => (entry.effectiveDate ? dateLong(entry.effectiveDate)
  : entry.effectiveDates?.length ? '涉及多个日期' : '未指定');
const show = (value) => (value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));

function changeTable(change) {
  const before = change.before || {}, after = change.after || {};
  const update = change.action === 'update';
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => !update || JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  if (!keys.length) return el('p.small.muted', {}, '记录字段无实质差异。');
  const record = change.after || change.before;
  return el('div.table-wrap.history-table', {
    tabindex: 0, role: 'region', 'aria-label': `${ACTIONS[change.action] || change.action} ${change.label}：字段明细`,
  }, el('table.data', {},
    el('thead', {}, el('tr', {}, el('th', {}, '字段'),
      update ? [el('th', {}, '变更前'), el('th', {}, '变更后')] : el('th', {}, '取值'))),
    el('tbody', {}, keys.map((key) => el('tr', {}, el('td', {}, key),
      update ? [el('td', {}, show(before[key])), el('td', {}, show(after[key]))] : el('td', {}, show(record[key])))))));
}

export function historyView() {
  const companyId = store.activeCompanyId;
  const query = new URLSearchParams((location.hash.split('?')[1] || ''));
  const list = el('div');
  const status = el('p.small.muted', { role: 'status' });
  const record = el('input.input', { value: query.get('record') || '', placeholder: '记录 ID 或股东 ID' });
  const actor = el('input.input', { placeholder: '操作人姓名或账号 ID' });
  const operation = el('input.input', { placeholder: '操作类型，例如 exercise' });
  const transaction = el('input.input', { value: query.get('transaction') || '', placeholder: '事务 ID' });
  const from = el('input.input', { type: 'date' }), to = el('input.input', { type: 'date' });
  let cursor, generation = 0, busy = false;
  const active = () => store.activeCompanyId === companyId && root.isConnected;
  const filtered = () => [record, actor, operation, transaction, from, to].some((input) => input.value.trim());
  const more = el('button.btn.btn-ghost', { type: 'button', hidden: true, onclick: () => load(false) }, '加载更多');
  const showError = (err) => { status.textContent = err.message || '无法加载变更历史，请检查网络连接后重试。'; };

  async function detail(entry) {
    try {
      const event = await store.auditDetail(entry.id);
      if (!active()) return;
      const content = el('div', {},
        el('p', {}, `${outcomeLabel(entry.outcome?.status)} · 记录时间 ${when(entry.recordedAt)} · ${entry.actor?.name || '未知操作人'}`),
        el('p.small.muted', {}, '事务编号 ', el('span.history-id', {}, entry.id)),
        el('p', {}, entry.explanation || '未填写变更说明。'),
        entry.operation === 'baseline' ? el('p', {}, '这是系统观测到的初始基线状态，此前的操作人与历史变更不可追溯。') : null,
        event.legacyActivity?.length ? el('details.card.history-change', {},
          el('summary', {}, '早期活动记录（不完整）'),
          event.legacyActivity.map((line) => el('p.small', {}, `${when(line.at)} · ${line.text}`))) : null,
        event.sourceArchive ? el('div.card.history-change', {},
          el('p', {}, `本次导入附带了来自公司 ${show(event.sourceArchive.companyId)} 的 ${countLabel(event.sourceArchive.events.length, '条历史事件')}，仅供溯源参考，并非本公司新验证的操作记录。`),
          el('button.btn.btn-ghost', { type: 'button', onclick: () => downloadFile(`source-history-${entry.id}.json`,
            JSON.stringify(event.sourceArchive, null, 2), 'application/json') }, '下载源历史档案')) : null,
        event.changes.map((change) => el('details.card.history-change', { open: event.changes.length <= 3 },
          el('summary', {}, `${ACTIONS[change.action] || change.action} ${change.label} `,
            el('span.kind-pill', {}, COLLECTIONS[change.field] || change.field)),
          el('p.small.muted', {}, `记录编号 ${change.recordId} · 生效日期 ${change.effectiveDate ? dateLong(change.effectiveDate) : '未指定'}`),
          changeTable(change),
          el('details.history-json', {},
            el('summary.small.muted', {}, '查看完整 JSON 记录'),
            el('div.form-grid', {},
              el('div', {}, el('h3', {}, '变更前'), el('pre', {}, JSON.stringify(change.before, null, 2))),
              el('div', {}, el('h3', {}, '变更后'), el('pre', {}, JSON.stringify(change.after, null, 2))))))));
      openModal({ title: auditActionLabel(entry.operation), content, wide: true });
    } catch (err) { if (active()) showError(err); }
  }
  async function load(reset = true) {
    if (busy && !reset) return;
    const request = ++generation;
    busy = true; more.disabled = true;
    if (reset) { cursor = undefined; list.replaceChildren(); }
    status.textContent = '正在加载变更历史…';
    try {
      const result = await store.auditPage({ cursor, record: record.value.trim(), actor: actor.value.trim(),
        operation: operation.value.trim(), transaction: transaction.value.trim(), from: from.value, to: to.value });
      if (!active() || request !== generation) return;
      for (const entry of result.entries) {
        const label = auditActionLabel(entry.operation);
        list.append(el('article.card.history-entry', {},
          el('div.row.history-entry-head', {},
            el('strong', {}, label), el('span.kind-pill', {}, outcomeLabel(entry.outcome?.status))),
          el('p.small.muted', {}, `记录时间 ${when(entry.recordedAt)} · ${entry.actor?.name || '未知操作人'} · 涉及 ${countLabel(entry.changeCount, '条变更记录')}`),
          el('p.small', {}, `生效日期：${effective(entry)}`),
          entry.explanation ? el('p', {}, entry.explanation) : null,
          el('div.row.history-entry-foot', {},
            el('button.btn.btn-ghost', {
              type: 'button', 'aria-label': `查看变更明细：${label}，${when(entry.recordedAt)}`, onclick: () => detail(entry),
            }, '查看变更明细'),
            el('span.small.muted.history-id', {}, entry.id))));
      }
      cursor = result.cursor;
      more.hidden = !cursor;
      if (!list.childElementCount) {
        status.textContent = cursor ? '本页暂无匹配项，请点击“加载更多”继续检索。'
          : filtered() ? '没有符合当前筛选条件的变更记录。'
            : '暂无变更记录，对该公司的首次修改将开启完整审计历史。';
      } else {
        status.textContent = cursor ? '还有更早的历史记录。' : '已显示全部审计历史记录。';
      }
    } catch (err) { if (active() && request === generation) showError(err); }
    finally { if (request === generation) { busy = false; more.disabled = false; } }
  }
  async function exportHistory(format, button) {
    button.disabled = true;
    status.textContent = '正在准备完整审计历史…';
    try {
      const archive = await store.exportAudit({
        onProgress: ({ read, loaded, total }) => {
          if (active()) status.textContent = loaded ? `正在导出第 ${loaded} / ${total} 条记录…` : `正在读取索引：${read} / ${total} 条…`;
        },
      });
      if (!active()) return;
      downloadFile(`cap-table-audit-${companyId}.${format}`, format === 'json' ? JSON.stringify(archive, null, 2) : auditCSV(archive),
        format === 'json' ? 'application/json' : 'text/csv');
      status.textContent = '完整审计历史已导出（含变更结果与原始字段值）。';
    } catch (err) { if (active()) showError(err); }
    finally { button.disabled = false; }
  }
  const exports = ['json', 'csv'].map((format) => el('button.btn.btn-ghost', {
    type: 'button', onclick: (e) => exportHistory(format, e.currentTarget),
  }, `导出 ${format.toUpperCase()}`));
  const root = el('div', {}, viewHead('变更历史', '完整审计流水：记录每次修改的操作人、原始值与事务结果。'),
    el('p.small.muted', {}, '初始基线标志着完整审计历史的起点，此前活动记录可能不完整。导出文件始终包含完整历史，不受当前筛选条件限制。'),
    el('form.card.history-filters', { onsubmit: (e) => { e.preventDefault(); load(); } },
      el('div.form-grid', {}, field('记录编号', record), field('操作人', actor), field('操作类型', operation), field('事务编号', transaction),
        field('起始日期（UTC）', from), field('截止日期（UTC）', to)),
      el('div.row', { style: { flexWrap: 'wrap' } }, el('button.btn.btn-primary', { type: 'submit' }, '应用筛选'), exports)),
    list, status, more);
  load();
  return root;
}
