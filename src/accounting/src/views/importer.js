/** CSV import of customers, vendors, and products/services: pick, map, preview, import. */
import { el, append, clear, pickFile } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';
import { toast, toastError } from '../ui/toast.js';
import { store } from '../lib/store.js';
import { parseCSV } from '../lib/csv.js';
import { parseMoney } from '../lib/money.js';

const FIELDS = {
  customers: [['displayName', '显示名称', ['display name', 'name', 'customer', 'full name', '显示名称', '名称', '客户']], ['company', '公司名称', ['company', 'company name', 'business', '公司', '公司名称']], ['firstName', '名', ['first name', 'first', '名']], ['lastName', '姓', ['last name', 'last', 'surname', '姓']], ['email', '电子邮箱', ['email', 'e-mail', '邮箱', '电子邮箱']], ['phone', '联系电话', ['phone', 'telephone', '电话', '联系电话']], ['line1', '街道地址', ['street', 'address', 'address line 1', 'billing address', '地址', '街道地址']], ['city', '城市', ['city', 'town', '城市']], ['state', '省/直辖市', ['state', 'province', 'region', '省份', '省']], ['zip', '邮政编码', ['zip', 'postal code', 'postcode', 'zip code', '邮编', '邮政编码']], ['country', '国家/地区', ['country', '国家']], ['notes', '备注', ['notes', 'note', 'memo', '备注']]],
  items: [['name', '名称', ['name', 'product', 'service', 'item', 'product/service', '名称', '商品', '服务']], ['sku', 'SKU 编码', ['sku', 'code', '编码']], ['desc', '说明', ['description', 'sales description', '说明', '描述']], ['price', '销售单价', ['price', 'rate', 'sales price', 'unit price', '单价', '价格', '销售单价']], ['cost', '采购成本', ['cost', 'purchase cost', '成本', '采购成本']], ['kind', '类型', ['type', 'item type', '类型']]],
};
FIELDS.vendors = FIELDS.customers;

export async function openImport(what) {
  const file = await pickFile('.csv,text/csv');
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { toastError('文件大小超过 5 MB 限制。'); return; }
  const rows = parseCSV(await file.text());
  if (rows.length < 2) { toastError('文件中没有可导入的数据行。'); return; }
  const headers = rows[0];
  const fields = FIELDS[what];
  const mapping = {};
  for (const [key, , guesses] of fields) {
    const i = headers.findIndex((h) => guesses.includes(h.toLowerCase().trim()));
    mapping[key] = i;
  }
  const selects = fields.map(([key, label]) => {
    const s = el('select.select', { 'aria-label': `${label} 对应列` },
      el('option', { value: '-1' }, '不导入'),
      headers.map((h, i) => el('option', { value: String(i), selected: mapping[key] === i }, h || `第 ${i + 1} 列`)));
    s.addEventListener('change', () => { mapping[key] = +s.value; preview(); });
    return el('div.field', {}, el('label.field-label', {}, label), s);
  });
  const previewBox = el('div');
  const plan = () => {
    const out = [];
    const skipped = [];
    const seen = new Set();
    const get = (r, k) => (mapping[k] >= 0 ? (r[mapping[k]] || '').trim() : '');
    rows.slice(1).forEach((r, idx) => {
      if (what === 'items') {
        const name = get(r, 'name');
        if (!name) { skipped.push(`第 ${idx + 2} 行：缺少名称`); return; }
        if (seen.has(name.toLowerCase()) || store.itemsList({ includeInactive: true }).some((i) => i.name.toLowerCase() === name.toLowerCase())) { skipped.push(`第 ${idx + 2} 行：“${name}”已存在`); return; }
        seen.add(name.toLowerCase());
        const kindText = get(r, 'kind').toLowerCase();
        out.push({ name, sku: get(r, 'sku'), desc: get(r, 'desc'), price: Math.abs(parseMoney(get(r, 'price'))), cost: Math.abs(parseMoney(get(r, 'cost'))), kind: kindText.includes('non') || kindText.includes('product') || kindText.includes('商品') ? 'nonInventory' : 'service', incomeAccountId: store.roleAccount('sales'), sold: true, purchased: !!get(r, 'cost') });
      } else {
        const name = get(r, 'displayName') || get(r, 'company') || [get(r, 'firstName'), get(r, 'lastName')].filter(Boolean).join(' ');
        if (!name) { skipped.push(`第 ${idx + 2} 行：缺少名称`); return; }
        const kind = what === 'vendors' ? 'vendor' : 'customer';
        if (seen.has(name.toLowerCase()) || store.contactsOf(kind, { includeInactive: true }).some((c) => c.displayName.toLowerCase() === name.toLowerCase())) { skipped.push(`第 ${idx + 2} 行：“${name}”已存在`); return; }
        seen.add(name.toLowerCase());
        out.push({ kind, displayName: name, company: get(r, 'company'), firstName: get(r, 'firstName'), lastName: get(r, 'lastName'), email: get(r, 'email'), phone: get(r, 'phone'), notes: get(r, 'notes'), billAddr: { line1: get(r, 'line1'), city: get(r, 'city'), state: get(r, 'state'), zip: get(r, 'zip'), country: get(r, 'country') }, terms: store.settings.defaultTerms });
      }
    });
    return { out, skipped };
  };
  function preview() {
    const { out, skipped } = plan();
    append(clear(previewBox), [
      el('p', { role: 'status' }, `将导入 ${out.length} 条记录${skipped.length ? `，跳过 ${skipped.length} 条` : ''}。`),
      skipped.length ? el('details', {}, el('summary', {}, '已跳过的行'), el('ul', {}, skipped.slice(0, 50).map((s) => el('li', {}, s)))) : null,
      out.length ? el('div.table-wrap', { style: { marginTop: '10px' } }, el('table.grid', {},
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, '名称'), el('th', { scope: 'col' }, what === 'items' ? '销售单价' : '电子邮箱'))),
        el('tbody', {}, out.slice(0, 8).map((x) => el('tr', {}, el('td', {}, x.displayName || x.name), el('td', {}, what === 'items' ? (x.price / 100).toFixed(2) : x.email || '')))))) : null]);
  }
  preview();
  const label = what === 'items' ? '商品与服务' : what === 'vendors' ? '供应商' : '客户';
  const dlg = openDialog({
    title: `导入${label}`,
    wide: true,
    body: el('div.stack', {}, el('p.field-hint', {}, `${file.name}：共 ${rows.length - 1} 行，请将 CSV 列匹配到对应字段。`), el('div.form-grid', {}, selects), previewBox),
    footer: el('div.end', {}, el('button.btn', { type: 'button', onclick: () => dlg.close() }, '取消'), el('button.btn.btn-primary', {
      type: 'button',
      onclick: () => {
        const { out } = plan();
        if (!out.length) { toastError('没有可导入的数据。'); return; }
        store.batch(({ put }) => { for (const rec of out) put(what === 'items' ? 'items' : 'contacts', { active: true, ...rec }); });
        toast(`已成功导入 ${out.length} 条${label}`);
        dlg.close();
      },
    }, '开始导入')),
  });
}
