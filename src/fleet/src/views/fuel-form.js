import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { formPage } from '../ui/form.js';
import { app, lookup, myName, canEdit, canDelete } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { vehicleName, formatDecimal, formatEconomy } from '../core/format.js';
import { fuelTotal, unitPrice, fuelWarnings, fuelDerived } from '../core/fuel.js';
import { saveFuel, deleteFuel, meterWarnings } from '../core/actions.js';
import { centsToInput } from '../core/money.js';
import { confirmDialog } from '../ui/dialog.js';
import { options, emptyPage, meterUnitLabel, attachmentsPanel, money } from './common.js';

export function render(ctx) {
  const store = app.store;
  const existing = ctx.params.id ? store.get('fuel', ctx.params.id) : null;
  if (ctx.params.id && !existing) return emptyPage('未找到加油记录', '该记录可能已被删除。');
  const s = app.settings();
  const now = new Date();
  const v0 = lookup.vehicle(existing?.vehicleId || ctx.query.vehicle);
  const isEvFuel = (ft) => ft === 'Electric' || ft === '纯电动';
  const rec = existing || {
    vehicleId: v0?.id || null,
    date: app.today(),
    time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    fuelType: v0?.fuelType || null,
    kind: isEvFuel(v0?.fuelType) ? 'charge' : 'fuel',
    partial: false,
    reset: false,
    by: myName(),
  };
  let veh = v0;
  const volUnit = (k) => (k === 'charge' ? 'kWh' : s.units.volume === 'L' ? 'L' : 'gal');
  const warn = h('div.form-warning', { role: 'status', 'aria-live': 'polite' });
  const calc = h('p.calc-line', { 'aria-live': 'polite' });
  // The two of volume, price, and total edited last decide the third. An
  // existing entry starts from volume and price, so fixing the price
  // recalculates the total rather than the volume.
  let lastEdited = existing ? ['volume', 'price'] : [];

  const page = formPage({
    title: existing ? '加油/充电记录' : '新建加油/充电记录',
    crumbs: [{ label: '燃油与能耗', href: '#/fuel' }, { label: existing ? vehicleName(lookup.vehicle(existing.vehicleId)) : '新建' }],
    record: { ...rec, totalCents: rec.total ?? null },
    saveLabel: existing ? '保存记录' : '添加记录',
    extraActions: existing && canDelete('fuel')
      ? h('button.btn.subtle-danger', {
          type: 'button',
          onClick: async () => {
            if (!(await confirmDialog({ title: '删除加油记录？', message: '关联的里程读数也将一并移除。', confirmLabel: '删除', danger: true }))) return;
            deleteFuel(store, existing.id);
            page.form.markClean();
            toast('加油记录已删除');
            navigate('/fuel');
          },
        }, icon('trash', 15), '删除')
      : null,
    sections: [
      {
        id: 'entry',
        title: '详细信息',
        fields: [
          { id: 'vehicleId', label: '车辆', type: 'picker', required: true, options: options.vehicles({ keep: rec.vehicleId }), span: 2 },
          { id: 'date', label: '日期', type: 'date', required: true, validate: (v) => (v > app.today() ? '日期不能晚于今天。' : null) },
          { id: 'time', label: '时间', type: 'time' },
          { id: 'meter', label: '里程表读数', type: 'number', min: 0, unit: () => meterUnitLabel(veh), hint: '用于计算油耗与单位里程成本。' },
          { id: 'kind', label: '类型', type: 'select', required: true, options: () => [{ value: 'fuel', label: '燃油加注' }, { value: 'charge', label: '电动充电' }] },
          { id: 'volume', label: '加注量', type: 'number', required: true, min: 0, step: '0.001', unit: (vals) => volUnit(vals?.kind || rec.kind) },
          { id: 'price', label: '单价', type: 'number', min: 0, step: '0.001', unit: () => s.currency },
          { id: 'totalCents', label: '总费用', type: 'money', required: true, hint: '输入加注量、单价、总费用中的任意两项即可自动计算第三项。' },
          { id: 'fuelType', label: '燃油类型', type: 'select', options: () => s.fuelTypes, placeholder: '未设置' },
          { id: 'vendorId', label: '供应商', type: 'picker', options: options.vendors('fuel', rec.vendorId), placeholder: '无供应商' },
          { id: 'partial', label: '未加满', type: 'checkbox', checkLabel: '部分加注（油箱未加满）' },
          { id: 'reset', label: '漏记', type: 'checkbox', checkLabel: '上一次加油未记录' },
          { id: 'reference', label: '凭证编号', placeholder: '小票号或加油卡交易流水号' },
          { id: 'by', label: '录入人' },
          { id: 'notes', label: '备注', type: 'textarea', span: 2, rows: 2 },
        ],
        after: h('div', calc, warn),
      },
    ],
    onChange: (vals, fid) => {
      if (fid === 'vehicleId') {
        veh = lookup.vehicle(vals.vehicleId);
        if (veh?.fuelType && !existing) {
          page.form.set('fuelType', veh.fuelType);
          page.form.set('kind', isEvFuel(veh.fuelType) ? 'charge' : 'fuel');
        }
      }
      // Fill the third of volume, price, and total from the two edited last.
      if (['volume', 'price', 'totalCents'].includes(fid)) {
        // A cleared field no longer counts as one of the two given, so the
        // next edit can work it out again.
        const cleared = !Number(vals[fid]);
        lastEdited = cleared ? lastEdited.filter((x) => x !== fid) : [fid, ...lastEdited.filter((x) => x !== fid)].slice(0, 2);
        const vol = Number(vals.volume) || 0;
        const price = Number(vals.price) || 0;
        const total = Number(vals.totalCents) || 0;
        const missing = lastEdited.length === 2 && ['volume', 'price', 'totalCents'].find((x) => !lastEdited.includes(x));
        if (missing === 'totalCents' && vol && price) page.form.set('totalCents', fuelTotal(vol, price));
        else if (missing === 'price' && vol && total) page.form.set('price', unitPrice(total, vol));
        else if (missing === 'volume' && price && total) page.form.set('volume', Math.round((total / 100 / price) * 1000) / 1000);
      }
      refresh();
    },
    onCancel: () => back('/fuel'),
    onSave: (v) => {
      // Build on the stored record, not the one the form opened with: files
      // and other changes may have arrived meanwhile.
      const cur = existing && store.get('fuel', existing.id);
      if (existing && !cur) {
        toast('该加油记录已被删除，更改未保存。', { type: 'error' });
        return false;
      }
      const data = { ...(cur || { attachments: [] }), vehicleId: v.vehicleId, date: v.date, time: v.time, meter: v.meter, kind: v.kind, volume: v.volume, price: v.price ?? unitPrice(v.totalCents, v.volume), total: v.totalCents, fuelType: v.fuelType || null, vendorId: v.vendorId || null, partial: v.partial, reset: v.reset, reference: v.reference, by: v.by, notes: v.notes };
      const saved = saveFuel(store, data);
      page.form.markClean();
      toast(existing ? '加油记录已保存' : '加油记录已添加');
      navigate(existing ? `/fuel/${saved.id}` : '/fuel', { replace: true });
    },
  });

  function refresh() {
    const vals = page.form.values();
    // The meter reading checks cover earlier fill-ups too (each one records
    // a reading), so only the tank check is taken from the fuel warnings.
    const w = [
      ...fuelWarnings({ ...vals, meter: null, id: existing?.id }, veh, [], { volumeUnit: volUnit(vals.kind) }),
      ...meterWarnings(store, { vehicleId: vals.vehicleId, value: vals.meter, date: vals.date, ignoreSource: existing ? { type: 'fuel', id: existing.id } : null }),
    ];
    warn.replaceChildren(...[...new Set(w)].map((t) => h('p', icon('warning', 15), t)));
    // Preview what this fill-up does to economy.
    if (veh && vals.meter != null && vals.volume) {
      const others = store.all('fuel').filter((f) => f.vehicleId === veh.id && f.id !== existing?.id && (f.kind === 'charge') === (vals.kind === 'charge'));
      const tmp = { id: '__new', meter: vals.meter, volume: vals.volume, total: vals.totalCents, date: vals.date, partial: vals.partial, reset: vals.reset };
      const d = fuelDerived([...others, tmp], veh.meterUnit || s.units.distance, volUnit(vals.kind)).get('__new');
      calc.textContent = [d?.usage != null ? `距上次加油行驶 ${formatDecimal(d.usage, 0)} ${meterUnitLabel(veh)}` : '', d?.economy ? formatEconomy(d.economy, veh.meterUnit || s.units.distance, volUnit(vals.kind)) : '', d?.costPerMeter != null ? `${money(d.costPerMeter)} / ${meterUnitLabel(veh)}` : ''].filter(Boolean).join(' · ');
    } else calc.textContent = '';
  }
  refresh();

  const node = existing ? h('div', page.node, h('div.page.form-page.after-form', attachmentsPanel('fuel', existing.id, { title: '票据凭证' }))) : page.node;
  return { node, title: existing ? '加油/充电记录' : '新建加油/充电记录', dirty: () => page.form.dirty() };
}

export { centsToInput };
