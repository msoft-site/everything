/**
 * CSV import: pick a file, preview how columns map, then add the rows.
 * Each importer lists its fields with header aliases and a parser.
 */
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openDialog } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { app } from '../app.js';
import { parseCSV, findColumn, toCSV, downloadText } from '../core/csv.js';
import { parseMoney } from '../core/money.js';
import { cleanVin, vehicleName } from '../core/format.js';
import { recordMeter, recomputeVehicleMeter } from '../core/actions.js';
import { fuelTotal } from '../core/fuel.js';

const num = (s) => {
  const n = Number(String(s || '').replace(/[^0-9.-]/g, ''));
  return String(s || '').trim() === '' || !Number.isFinite(n) ? null : n;
};
const text = (s) => String(s || '').trim();
/** Accepts 2026-10-12, 10/12/2026, 12.10.2026 (day first when unambiguous). */
export function parseDate(s) {
  const t = text(s);
  let y;
  let month;
  let day;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) [, y, month, day] = m;
  else {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(t);
    if (!m) return null;
    [, month, day, y] = m;
    if (y.length === 2) y = `20${y}`;
    if (Number(month) > 12) [month, day] = [day, month];
  }
  // Only real calendar dates: no month 13, no February 30.
  const d = new Date(Date.UTC(Number(y), Number(month) - 1, Number(day)));
  if (y.length !== 4 || d.getUTCMonth() !== Number(month) - 1 || d.getUTCDate() !== Number(day)) return null;
  return `${y}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/**
 * Text of a picked file. Excel saves UTF-8 (with a byte order mark),
 * UTF-16 with a byte order mark ("Unicode text"), or, in older versions,
 * Windows-1252, which is not valid UTF-8 once it has accents.
 */
export async function readText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Comma, semicolon (Excel in many locales), or tab: whichever the header row uses most. */
export function sniffDelimiter(text) {
  const head = String(text).replace(/"[^"]*"/g, '').split(/\r?\n/, 1)[0];
  const count = (c) => head.split(c).length - 1;
  return [';', '\t'].reduce((best, c) => (count(c) > count(best) ? c : best), ',');
}

/** Skipped rows shown in the preview; the rest are in the downloadable report. */
const SHOW_SKIPPED = 10;

function importDialog({ title, fields, hint, check = () => () => null, onImport }) {
  const input = h('input', { type: 'file', accept: '.csv,text/csv', id: 'imp-file', class: 'input' });
  const preview = h('div.import-preview', { 'aria-live': 'polite' });
  let parsed = null;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const content = await readText(file);
    const rows = parseCSV(content, sniffDelimiter(content));
    if (rows.length < 2) {
      preview.replaceChildren(h('div.notice.warning', icon('warning'), h('span', '该文件没有数据行。')));
      parsed = null;
      return;
    }
    const headers = rows[0];
    const map = fields.map((f) => ({ f, idx: findColumn(headers, [f.id, f.label, ...(f.aliases || [])].map((a) => a.toLowerCase())) }));
    // One problem per row, or null when the row will be imported. Row
    // numbers count the header as row 1, as a spreadsheet shows them.
    const problemOf = check();
    const valid = [];
    const skipped = [];
    rows.slice(1).forEach((r, i) => {
      const out = {};
      for (const { f, idx } of map) out[f.id] = idx >= 0 ? (f.parse || text)(r[idx]) : null;
      const missing = fields.find((f) => f.required && (out[f.id] === null || out[f.id] === ''));
      const problem = missing ? `缺少或无法读取“${missing.label}”` : problemOf(out, i + 2);
      if (problem) skipped.push({ row: i + 2, problem, cells: r });
      else valid.push(out);
    });
    parsed = valid;
    const total = rows.length - 1;
    const report = () => downloadText(`skipped-rows-${app.today()}.csv`, toCSV([['行号', '原因', ...headers], ...skipped.map((x) => [x.row, x.problem, ...x.cells])]));
    mount(
      preview,
      h('p', '将导入 ', h('strong', `${valid.length} / ${total} 行`), '。'),
      h(
        'ul.import-map',
        map.map(({ f, idx }) => h('li', idx >= 0 ? icon('check', 15) : icon('minus', 15), h('span', f.label), h('span.subtle', idx >= 0 ? `匹配列 “${headers[idx]}”` : f.required ? '缺失（必填）' : '未找到'))),
      ),
      skipped.length
        ? h(
            'div.notice.warning.import-skipped',
            icon('warning'),
            h(
              'div.grow',
              h('p', `将跳过 ${skipped.length} 行：`),
              h('ul.import-map', skipped.slice(0, SHOW_SKIPPED).map((x) => h('li', `第 ${x.row} 行：${x.problem}`))),
              skipped.length > SHOW_SKIPPED ? h('p.subtle', `另有 ${skipped.length - SHOW_SKIPPED} 行未显示。`) : null,
              h('button.btn.sm', { type: 'button', onClick: report }, icon('download', 15), '下载跳过行报告'),
            ),
          )
        : null,
    );
  });
  openDialog({
    title,
    body: h('div.stack', h('p.muted', hint), h('div.field', h('label', { for: 'imp-file' }, 'CSV 文件'), input), preview),
    footer: ({ close }) => [
      h('button.btn', { type: 'button', onClick: () => close() }, '取消'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onClick: async () => {
            if (!parsed?.length) return toast(parsed ? '没有可导入的有效数据行。' : '请先选择包含数据的 CSV 文件。', { type: 'error' });
            const n = await onImport(parsed);
            close();
            toast(`已导入 ${n} 条记录`);
          },
        },
        '导入',
      ),
    ],
  });
}

/** The fleet's own spelling of a listed value ("van" -> "Van"), or the value as written. */
const fromList = (list, value) => list.find((x) => x.toLowerCase() === value.toLowerCase()) || value;

export function importVehicles() {
  const s = app.settings();
  importDialog({
    title: '导入车辆',
    hint: '请使用带表头的 CSV 文件。系统将按列名自动匹配，例如：名称、车架号、车牌号、年份、品牌、型号、类型、里程。',
    fields: [
      { id: 'name', label: '名称', aliases: ['name', 'vehicle', 'unit', 'asset', 'vehicle name'] },
      { id: 'vin', label: '车架号', aliases: ['vin', 'vin/sn', 'serial', 'serial number'], parse: cleanVin },
      { id: 'plate', label: '车牌号', aliases: ['license plate', 'plate', 'license'] },
      { id: 'year', label: '年份', aliases: ['year'], parse: num },
      { id: 'make', label: '品牌', aliases: ['make'] },
      { id: 'model', label: '型号', aliases: ['model'] },
      { id: 'trim', label: '配置/款型', aliases: ['trim'] },
      { id: 'type', label: '类型', aliases: ['type', 'vehicle type'] },
      { id: 'fuelType', label: '燃料类型', aliases: ['fuel type', 'fuel'] },
      { id: 'color', label: '颜色', aliases: ['color'] },
      { id: 'meter', label: '里程', aliases: ['meter', 'odometer', 'current meter', 'mileage'], parse: num },
    ],
    check: () => {
      // A VIN belongs to one vehicle: skip rows that repeat one already in
      // the fleet or earlier in the file (importing the same file twice).
      const fleet = new Map(app.store.all('vehicles').filter((v) => v.vin).map((v) => [cleanVin(v.vin), v]));
      const inFile = new Map();
      return (r, row) => {
        if (!r.name && !r.vin && !r.make) return '需要提供名称、车架号或品牌';
        // The same limits as the vehicle form.
        if (r.year != null && (r.year < 1900 || r.year > new Date().getFullYear() + 2)) return `年份 ${r.year} 不是有效的车型年份`;
        if (r.meter != null && r.meter < 0) return '里程不能为负数';
        if (r.vin) {
          if (fleet.has(r.vin)) return `车架号 ${r.vin} 已被 ${vehicleName(fleet.get(r.vin))} 使用`;
          if (inFile.has(r.vin)) return `与第 ${inFile.get(r.vin)} 行车架号重复`;
          inFile.set(r.vin, row);
        }
        return null;
      };
    },
    onImport: (rows) => {
      const recs = rows.map((r) => ({
        name: r.name || vehicleName(r),
        vin: r.vin || '',
        plate: r.plate || '',
        year: r.year,
        make: r.make || '',
        model: r.model || '',
        trim: r.trim || '',
        type: r.type ? fromList(s.vehicleTypes, r.type) : s.vehicleTypes[0],
        fuelType: r.fuelType ? fromList(s.fuelTypes, r.fuelType) : null,
        color: r.color || '',
        status: s.vehicleStatuses[0]?.id || 'active',
        meterUnit: s.units.distance,
        ownership: 'owned',
        labels: [],
        attachments: [],
        archived: false,
      }));
      const added = app.store.bulkPut('vehicles', recs);
      rows.forEach((r, i) => r.meter != null && added[i] && recordMeter(app.store, { vehicleId: added[i].id, value: r.meter, date: app.today() }));
      return added.length;
    },
  });
}

export function importContacts() {
  importDialog({
    title: '导入联系人',
    hint: '系统将按列名自动匹配：姓、名、姓名、邮箱、电话、职位、工号。',
    fields: [
      { id: 'firstName', label: '姓', aliases: ['first name', 'first', 'given name'] },
      { id: 'lastName', label: '名', aliases: ['last name', 'last', 'surname', 'family name'] },
      { id: 'name', label: '姓名', aliases: ['name', 'full name'] },
      { id: 'email', label: '邮箱', aliases: ['email', 'e-mail', 'email address'] },
      { id: 'phone', label: '电话', aliases: ['phone', 'mobile', 'phone number'] },
      { id: 'jobTitle', label: '职位', aliases: ['job title', 'title', 'position'] },
      { id: 'employeeNumber', label: '工号', aliases: ['employee number', 'employee id', 'employee #'] },
    ],
    check: () => (r) => {
      if (!r.firstName && !r.lastName && !r.name && !r.email) return '需要提供姓名或邮箱';
      // The same check as the contact form.
      if (r.email && !/^\S+@\S+\.\S+$/.test(r.email)) return `邮箱“${r.email}”格式无效`;
      return null;
    },
    onImport: (rows) => {
      const recs = rows.map((r) => {
        let { firstName, lastName } = r;
        if (!firstName && !lastName && r.name) [firstName, ...lastName] = r.name.split(/\s+/);
        return { firstName: firstName || '', lastName: Array.isArray(lastName) ? lastName.join(' ') : lastName || '', email: r.email || '', phone: r.phone || '', jobTitle: r.jobTitle || '', employeeNumber: r.employeeNumber || '', roles: ['employee'], archived: false, attachments: [] };
      });
      return app.store.bulkPut('contacts', recs).length;
    },
  });
}

export function importParts() {
  importDialog({
    title: '导入配件',
    hint: '系统将按列名自动匹配：配件编号、名称/描述、分类、制造商、单价、库存数量。',
    fields: [
      { id: 'number', label: '配件编号', aliases: ['part number', 'part', 'part #', 'sku', 'number'], required: true },
      { id: 'description', label: '描述', aliases: ['description', 'name', '名称'] },
      { id: 'category', label: '分类', aliases: ['category'] },
      { id: 'manufacturer', label: '制造商', aliases: ['manufacturer', 'brand'] },
      { id: 'mpn', label: '原厂件号', aliases: ['manufacturer part number', 'mpn'] },
      { id: 'unitCost', label: '单价', aliases: ['unit cost', 'cost', 'price'], parse: (v) => parseMoney(v) },
      { id: 'qty', label: '数量', aliases: ['quantity', 'qty', 'on hand', 'stock'], parse: num },
    ],
    check: () => {
      const key = (n) => String(n || '').trim().toLowerCase();
      const fleet = new Set(app.store.all('parts').map((p) => key(p.number)));
      const inFile = new Map();
      return (r, row) => {
        const k = key(r.number);
        if (fleet.has(k)) return `配件编号 ${r.number} 已存在`;
        if (inFile.has(k)) return `与第 ${inFile.get(k)} 行配件编号重复`;
        inFile.set(k, row);
        return null;
      };
    },
    onImport: (rows) => {
      const loc = app.settings().partLocations[0] || '主维修车间';
      const recs = rows.map((r) => ({ number: r.number, description: r.description || '', category: r.category || '', manufacturer: r.manufacturer || '', mpn: r.mpn || '', unit: 'each', unitCost: r.unitCost || 0, locations: [{ location: loc, qty: r.qty || 0, aisle: '', reorderPoint: null }], archived: false, attachments: [] }));
      return app.store.bulkPut('parts', recs).length;
    },
  });
}

export function importFuel() {
  const byName = () => new Map(app.store.all('vehicles').flatMap((v) => [[vehicleName(v).toLowerCase(), v], [String(v.vin || '').toLowerCase(), v], [String(v.plate || '').toLowerCase(), v]]));
  importDialog({
    title: '导入油耗记录',
    hint: '每行需包含车辆（名称、车架号或车牌号）、日期、油量/电量，以及总金额或单价，同时支持匹配里程读数。',
    fields: [
      { id: 'vehicle', label: '车辆', aliases: ['vehicle', 'vehicle name', 'unit', 'asset', 'vin', 'plate'], required: true },
      { id: 'date', label: '日期', aliases: ['date'], required: true, parse: parseDate },
      { id: 'meter', label: '里程表读数', aliases: ['odometer', 'meter', 'mileage'], parse: num },
      { id: 'volume', label: '加油/充电量', aliases: ['volume', 'gallons', 'liters', 'quantity'], parse: num },
      { id: 'price', label: '单价', aliases: ['price per unit', 'price', 'unit price', 'ppg'], parse: num },
      { id: 'total', label: '总金额', aliases: ['total', 'cost', 'amount'], parse: (v) => parseMoney(v) },
    ],
    check: () => {
      const vs = byName();
      const today = app.today();
      // The same rules as the fuel form.
      return (r) => {
        if (!vs.has(r.vehicle.toLowerCase())) return `未找到匹配“${r.vehicle}”的车辆`;
        if (r.date > today) return `日期 ${r.date} 不能晚于今天`;
        if (r.volume === null) return '缺少油量/电量';
        if (r.volume < 0 || (r.meter !== null && r.meter < 0)) return '油量/电量和里程不能为负数';
        if (r.total === null && r.price === null) return '需要提供总金额或单价';
        return null;
      };
    },
    onImport: (rows) => {
      const vs = byName();
      const entries = [];
      for (const r of rows) {
        const v = vs.get(r.vehicle.toLowerCase());
        if (!v) continue;
        const total = r.total ?? fuelTotal(r.volume, r.price);
        const price = r.price ?? (r.volume ? Math.round((total / 100 / r.volume) * 1000) / 1000 : null);
        entries.push({ vehicleId: v.id, date: r.date, meter: r.meter, volume: r.volume, price, total, kind: (v.fuelType === 'Electric' || v.fuelType === '纯电动') ? 'charge' : 'fuel', fuelType: v.fuelType, partial: false, reset: false, attachments: [] });
      }
      // Add the entries and their odometer readings in two batches, then
      // settle each vehicle's meter once. Saving them one at a time looks
      // up every existing reading per row, which froze large imports.
      const added = app.store.bulkPut('fuel', entries);
      const readings = added.filter((f) => f.meter !== null).map((f) => ({ vehicleId: f.vehicleId, value: Number(f.meter), date: f.date, source: { type: 'fuel', id: f.id }, note: '', void: false }));
      app.store.bulkPut('meters', readings);
      for (const vid of new Set(readings.map((m) => m.vehicleId))) recomputeVehicleMeter(app.store, vid);
      return added.length;
    },
  });
}
