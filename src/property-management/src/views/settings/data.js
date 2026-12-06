/** Settings > Data: backup and restore, CSV exports, sample data, delete all. */
import { h } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { app, lookup } from '../../app.js';
import { field, textInput } from '../../ui/components.js';
import { openDialog, confirmDialog } from '../../ui/dialog.js';
import { toast } from '../../ui/toast.js';
import { navigate } from '../../ui/router.js';
import { COLLECTIONS } from '../../core/store.js';
import { defaultSettings } from '../../core/settings.js';
import { ensureDefaults } from '../../core/bootstrap.js';
import { downloadText } from '../../core/csv.js';
import { exportBackup, importBackup, validateBackup, recordCounts } from '../../core/backup.js';
import { formatAddress, personName, displayName } from '../../core/format.js';
import { kindLabel, txTotal } from '../../core/ledger.js';
import { accountLabel } from '../../core/accounts.js';
import { propertyTypeLabel } from '../../core/settings.js';
import { exportCSV, csvMoney } from '../common.js';

const LABELS = {
  properties: '房产项目',
  units: '房源单元',
  leases: '租约',
  tenants: '租户',
  owners: '房产业主',
  vendors: '供应商',
  applicants: '租房申请人',
  workOrders: '报修工单',
  tasks: '待办任务',
  accounts: '会计科目',
  reconciliations: '银行对账',
  budgets: '财务预算',
  inspections: '房屋巡检',
  messages: '沟通记录',
  events: '日历日程',
  team: '团队成员',
  transactions: '财务流水',
};

export function dataSection() {
  const store = app.store;
  const s = app.settings();
  const counts = recordCounts(store);
  const total = Object.values(counts).reduce((a, n) => a + n, 0);
  const hasSample = COLLECTIONS.some((c) => store.all(c).some((r) => r.sample));

  const downloadBackup = async () => {
    // A backup is a safety net, so it is made even offline, with a warning.
    const current = await upToDate(null);
    const data = exportBackup(store);
    downloadText(`property-management-backup-${app.today()}.json`, JSON.stringify(data), 'application/json');
    if (current) toast('备份已下载');
    else toast('已从当前设备下载备份。由于无法连接到您的账户，其他设备上在本次同步之后所做的更改可能未包含在内。', { type: 'info', duration: 9000 });
  };

  const restore = () => {
    const input = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        toast('该文件不是有效的备份文件。', { type: 'error' });
        return;
      }
      const v = validateBackup(data);
      if (!v.ok) {
        toast(v.error, { type: 'error' });
        return;
      }
      chooseRestoreMode(data, v.count, total);
    });
    document.body.append(input);
    input.click();
  };

  const loadSample = async () => {
    if (total > store.all('accounts').length && !(await confirmDialog({ title: '添加示例物业组合？', message: '示例房产、租户、租约及一年期交易记录将添加到您现有记录旁。之后可随时在此处移除。', confirmLabel: '添加示例物业组合' }))) return;
    const { buildSampleData } = await import('../../core/sample.js');
    const data = buildSampleData(app.today());
    for (const [c, recs] of Object.entries(data.collections)) store.bulkPut(c, recs.map((r) => (c === 'accounts' && store.get('accounts', r.id) ? store.get('accounts', r.id) : { ...r, sample: c !== 'accounts' })));
    store.saveSettings({ sampleData: true, onboarded: true, ...(s.company?.name ? {} : { company: data.settings.company }) });
    toast('已添加示例物业组合');
  };

  const clearSample = async () => {
    if (!(await confirmDialog({ title: '移除示例物业组合？', message: '仅会删除来自示例物业组合的记录，您自己的数据将完整保留。', confirmLabel: '移除示例数据', danger: true }))) return;
    // Sample records are flagged; ledger entries made later on sample
    // leases, properties or vendors (auto-posted rent, payments you tried
    // out) go with them so the books do not keep orphans.
    const gone = new Set();
    for (const c of COLLECTIONS) {
      if (c === 'transactions') continue;
      const ids = store.all(c).filter((r) => r.sample).map((r) => r.id);
      for (const id of ids) gone.add(id);
      if (ids.length) store.bulkRemove(c, ids);
    }
    const txs = store.all('transactions');
    const goneTx = new Set(txs.filter((t) => t.sample).map((t) => t.id));
    const touches = (t) =>
      [t.leaseId, t.propertyId, t.unitId, t.vendorId, t.ownerId].some((id) => id && gone.has(id)) ||
      (t.lines || []).some((l) => [l.leaseId, l.propertyId, l.vendorId, l.ownerId].some((id) => id && gone.has(id)));
    for (const t of txs) if (touches(t)) goneTx.add(t.id);
    // Bill payments for removed bills go too.
    for (const t of txs) if ((t.allocations || []).some((a) => goneTx.has(a.billId))) goneTx.add(t.id);
    if (goneTx.size) store.bulkRemove('transactions', [...goneTx]);
    store.saveSettings({ sampleData: false });
    toast('示例数据已移除');
  };

  const exports = [
    { label: '租户', icon: 'users', run: exportTenants },
    { label: '房产', icon: 'building', run: exportProperties },
    { label: '房源单元', icon: 'door', run: exportUnits },
    { label: '供应商', icon: 'truck', run: exportVendors },
    { label: '财务流水', icon: 'book', run: exportTransactions },
  ];

  return h(
    'div.stack.settings-stack',
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '您的数据')),
      h(
        'div.card-body.stack',
        h('p.muted', app.demo ? '当前为演示模式，数据不会保存到云端。' : '您的记录存储在本地并缓存在此设备上，确保应用秒开并支持离线使用。'),
        total
          ? h(
              'dl.kv.data-counts',
              Object.entries(counts)
                .filter(([, n]) => n)
                .map(([c, n]) => [h('dt', LABELS[c] || c), h('dd.num', n.toLocaleString('zh-CN'))]),
            )
          : h('p.subtle', '暂无记录。'),
      ),
    ),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '备份与恢复')),
      h(
        'div.card-body.stack',
        h('p.subtle', '备份文件包含您的所有设置与全部记录（含完整总账）。建议在进行大批量修改前先下载备份。'),
        h('div.row.wrap', h('button.btn', { type: 'button', onClick: downloadBackup }, icon('download', 16), '下载备份'), h('button.btn', { type: 'button', onClick: restore }, icon('upload', 16), '从备份恢复')),
      ),
    ),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '导出为 CSV')),
      h('div.card-body.stack', h('p.subtle', '适用于电子表格的清单数据。此外，每张统计报表均可在各自页面直接导出。'), h('div.row.wrap', exports.map((e) => h('button.btn', { type: 'button', onClick: e.run }, icon(e.icon, 16), e.label)))),
    ),
    h(
      'section.card',
      h('div.card-head', h('h2.grow', '示例物业组合')),
      h(
        'div.card-body.stack',
        h('p.muted', '加载包含 5 处示例房产、租户及一年期租金记录的演示数据，准备好正式使用时可一键移除。'),
        // Adding it twice would double its ledger, so offer one or the other.
        h('div.row.wrap', hasSample ? h('button.btn', { type: 'button', onClick: clearSample }, icon('trash', 16), '移除示例数据') : h('button.btn', { type: 'button', onClick: loadSample }, icon('sparkles', 16), '添加示例物业组合')),
      ),
    ),
    h(
      'section.card.danger-zone',
      h('div.card-head', h('h2.grow', '危险操作')),
      h('div.card-body.row.wrap', h('p.grow.muted', '永久删除所有记录（包括全部财务总账）并重置系统设置。'), h('button.btn.danger', { type: 'button', onClick: () => deleteAll(total) }, '删除所有数据')),
    ),
  );
}

function chooseRestoreMode(data, count, current) {
  openDialog({
    title: '恢复此备份？',
    size: 'narrow',
    body: h(
      'div.stack',
      h('p', `该备份包含 ${count.toLocaleString('zh-CN')} 条记录${data.exportedAt ? `，保存于 ${new Date(data.exportedAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}。`),
      h('p.subtle', `“全部替换”将清空您当前的 ${current.toLocaleString('zh-CN')} 条记录；“合并导入”将保留现有记录，并添加或更新备份中的记录。`),
    ),
    footer: ({ close }) => [
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h('div.spacer'),
      h('button.btn', { type: 'button', onClick: () => (close(), run('merge')) }, '合并导入'),
      h('button.btn.danger', { type: 'button', onClick: () => (close(), run('replace')) }, '全部替换'),
    ],
  });
  const run = (mode) => restoreBackup(data, mode);
}

/**
 * Bring this device up to date with the account before acting on all of
 * it, so a restore, a delete or a backup covers records added on other
 * devices too. Says so and returns false when it cannot.
 */
async function upToDate(notDone) {
  const store = app.store;
  if (app.demo) return true;
  await store.sync();
  if (store.state.synced && store.state.online) return true;
  if (notDone) toast(`无法加载最新数据，${notDone}。请检查网络连接后重试。`, { type: 'error' });
  return false;
}

export async function restoreBackup(data, mode) {
  if (mode === 'replace' && !(await upToDate('未恢复任何数据'))) return false;
  try {
    const { count: n } = importBackup(app.store, data, { mode });
    ensureDefaults(app.store);
    toast(`已恢复 ${n.toLocaleString('zh-CN')} 条记录`);
    return true;
  } catch (err) {
    toast(err.message || '无法恢复该备份文件。', { type: 'error' });
    return false;
  }
}

export async function deleteEverything() {
  if (!(await upToDate('未删除任何数据'))) return false;
  const store = app.store;
  for (const c of COLLECTIONS) {
    const ids = store.all(c).map((r) => r.id);
    if (ids.length) store.bulkRemove(c, ids);
  }
  store.saveSettings({ ...defaultSettings(), onboarded: true });
  ensureDefaults(store);
  toast('已删除所有数据');
  navigate('/');
  return true;
}

function deleteAll(total) {
  const input = textInput({ name: 'confirm', autocomplete: 'off', placeholder: '确认删除' });
  openDialog({
    title: '删除所有数据？',
    size: 'narrow',
    body: h(
      'div.stack',
      h('p', `此操作将永久删除全部 ${total.toLocaleString('zh-CN')} 条记录并重置系统设置。如有需要，请先下载备份。`),
      field('请输入“确认删除”以确认操作', input),
    ),
    footer: ({ close }) => {
      const btn = h(
        'button.btn.danger',
        {
          type: 'button',
          disabled: true,
          onClick: () => {
            if (input.value.trim() !== '确认删除') return;
            close();
            deleteEverything();
          },
        },
        '彻底删除全部数据',
      );
      input.addEventListener('input', () => (btn.disabled = input.value.trim() !== '确认删除'));
      return [h('button.btn', { type: 'button', onClick: () => close() }, '取消'), btn];
    },
  });
}

// ---- CSV exports ---------------------------------------------------------------------

const join = (list) => (list || []).filter(Boolean).join('; ');

function exportTenants() {
  const rows = app.store.all('tenants');
  exportCSV(`tenants-${app.today()}`, [
    { label: '姓', value: (t) => t.firstName || '' },
    { label: '名', value: (t) => t.lastName || '' },
    { label: '公司', value: (t) => t.company || '' },
    { label: '电子邮箱', value: (t) => join(t.emails) },
    { label: '联系电话', value: (t) => join(t.phones) },
    { label: '紧急联系人', value: (t) => [t.emergency?.name, t.emergency?.relation, t.emergency?.phone].filter(Boolean).join(', ') },
  ], rows);
}

function exportProperties() {
  exportCSV(`properties-${app.today()}`, [
    { label: '房产名称', value: (p) => p.name },
    { label: '类型', value: (p) => propertyTypeLabel(p.type) },
    { label: '地址', value: (p) => formatAddress(p.address) },
    { label: '单元数', value: (p) => app.store.all('units').filter((u) => u.propertyId === p.id).length },
    { label: '业主', value: (p) => (p.owners || []).map((o) => `${displayName(lookup.owner(o.ownerId))} (${o.pct}%)`).join('; ') },
    { label: '建成年份', value: (p) => p.yearBuilt || '' },
    { label: '启用状态', value: (p) => (p.active === false ? '否' : '是') },
  ], app.store.all('properties'));
}

function exportUnits() {
  exportCSV(`units-${app.today()}`, [
    { label: '所属房产', value: (u) => lookup.property(u.propertyId)?.name || '' },
    { label: '单元名称', value: (u) => u.name },
    { label: '卧室数', value: (u) => u.beds ?? '' },
    { label: '卫生间数', value: (u) => u.baths ?? '' },
    { label: '面积（平方英尺）', value: (u) => u.sqft ?? '' },
    { label: '市场租金', value: (u) => csvMoney(u.marketRent) },
    { label: '是否招租中', value: (u) => (u.listing?.listed ? '是' : '否') },
  ], app.store.all('units'));
}

function exportVendors() {
  exportCSV(`vendors-${app.today()}`, [
    { label: '名称', value: (v) => displayName(v) },
    { label: '联系人', value: (v) => (v.company ? [v.firstName, v.lastName].filter(Boolean).join(' ') : personName(v)) },
    { label: '类别', value: (v) => v.category || '' },
    { label: '电子邮箱', value: (v) => join(v.emails) },
    { label: '联系电话', value: (v) => join(v.phones) },
    { label: '保险到期日', value: (v) => v.insuranceExpires || '' },
    { label: '启用状态', value: (v) => (v.active === false ? '否' : '是') },
  ], app.store.all('vendors'));
}

/** One row per transaction line, so the export balances in a spreadsheet. */
function exportTransactions() {
  const rows = [];
  const txs = [...app.store.all('transactions')].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const tx of txs) for (const line of tx.lines) rows.push({ tx, line });
  exportCSV(`transactions-${app.today()}`, [
    { label: '日期', value: (r) => r.tx.date },
    { label: '类型', value: (r) => kindLabel(r.tx.kind) },
    { label: '交易编号', value: (r) => r.tx.id },
    { label: '参考号', value: (r) => r.tx.ref || '' },
    { label: '摘要', value: (r) => r.line.memo || r.tx.memo || '' },
    { label: '会计科目', value: (r) => accountLabel(lookup.account(r.line.accountId)) },
    { label: '房产', value: (r) => lookup.property(r.line.propertyId)?.name || '' },
    { label: '单元', value: (r) => lookup.unit(r.line.unitId)?.name || '' },
    { label: '借方', value: (r) => (r.line.amount > 0 ? csvMoney(r.line.amount) : '') },
    { label: '贷方', value: (r) => (r.line.amount < 0 ? csvMoney(-r.line.amount) : '') },
    { label: '交易总额', value: (r) => csvMoney(txTotal(r.tx)) },
    { label: '已作废', value: (r) => (r.tx.voided ? '是' : '') },
  ], rows);
}
