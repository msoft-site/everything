import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { formPage } from '../ui/form.js';
import { app, canEdit } from '../app.js';
import { navigate, back } from '../ui/router.js';
import { toast } from '../ui/toast.js';
import { OWNERSHIP } from '../core/status.js';
import { checkVin, cleanVin, vinYear, vehicleName, METER_UNITS } from '../core/format.js';
import { recordMeter } from '../core/actions.js';
import { decodeVin } from '../core/vin.js';
import { options, emptyPage, loadImage, noPermissionPage } from './common.js';
import { saveFile, deleteFile, isImage } from '../files.js';

export function render(ctx) {
  const store = app.store;
  const s = app.settings();
  const id = ctx.params.id;
  const existing = id ? store.get('vehicles', id) : null;
  if (id && !existing) return emptyPage('未找到该车辆', '可能已被删除。');
  if (!canEdit('vehicles')) return noPermissionPage('车辆');
  const rec = existing || {
    status: s.vehicleStatuses[0]?.id || 'active',
    type: s.vehicleTypes[0],
    ownership: 'owned',
    meterUnit: s.units.distance,
    labels: [],
    groupId: ctx.query.group || null,
  };
  let photo = rec.photo || null;
  let meterU = rec.meterUnit || s.units.distance;
  const unit = () => METER_UNITS[meterU]?.short || 'mi';

  // Photo picker: a square preview that uploads on choose.
  const photoBox = h('span.photo-pick-preview', icon('camera', 26));
  if (photo) loadImage(photoBox, photo);
  const photoInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const pickBtn = h('button.photo-pick-btn', { type: 'button', onClick: () => photoInput.click() }, photoBox);
  const pickText = h('div.photo-pick-text');
  // Redrawn when a photo is added or removed, so the buttons match.
  function drawPhotoControls() {
    pickBtn.setAttribute('aria-label', photo ? '更换照片' : '添加照片');
    const add = h('button.btn.sm', { type: 'button', onClick: () => photoInput.click() }, icon('upload', 15), photo ? '更换照片' : '添加照片');
    const remove = () => {
      photo = null;
      photoBox.replaceChildren(icon('camera', 26));
      drawPhotoControls();
      pickText.querySelector('button')?.focus();
    };
    mount(pickText, add, photo ? h('button.link-btn', { type: 'button', onClick: remove }, '移除') : null, h('span.hint', '支持 JPG 或 PNG 格式，上传时自动缩放。'));
  }
  drawPhotoControls();
  const photoField = h('div.photo-pick', pickBtn, pickText, photoInput);
  photoInput.addEventListener('change', async () => {
    const f = photoInput.files?.[0];
    photoInput.value = '';
    if (!f) return;
    if (!isImage(f.type) && !/^image\/hei[cf]$/i.test(f.type)) return toast('请选择图片文件。', { type: 'error' });
    photoBox.replaceChildren(icon('loader', 22, 'spin'));
    try {
      const saved = await saveFile(f, 'files/vehicles');
      // A HEIC photo this browser could not convert would show as a broken image.
      if (!isImage(saved.type)) {
        deleteFile(saved).catch(() => {});
        throw new Error('当前浏览器无法读取 HEIC 照片，请选择 JPG 或 PNG 格式。');
      }
      photo = saved;
      loadImage(photoBox, photo);
      drawPhotoControls();
    } catch (err) {
      photoBox.replaceChildren(icon('camera', 26));
      toast(err.message || '无法上传照片。', { type: 'error' });
    }
  });

  const vinHint = h('span');
  const sections = [
    {
      id: 'details',
      title: '基本信息',
      icon: 'file',
      fields: [
        { id: 'name', label: '车辆名称', required: true, hint: '团队内部使用的简短名称，例如车队编号。', placeholder: '例如：104 或 福特全顺 3号' },
        {
          id: 'vin',
          label: '车架号 (VIN) 或序列号',
          get: (r) => r.vin || '',
          maxlength: 32,
          validate: (v) => {
            const c = cleanVin(v);
            if (!c) return null;
            const res = checkVin(c);
            if (c.length === 17 && res === 'invalid') return '该车架号包含规范中不允许使用的字母（I、O、Q）。';
            // A VIN saved before duplicates were refused may stay as it is.
            const dup = c !== cleanVin(existing?.vin || '') && store.all('vehicles').find((x) => x.id !== existing?.id && x.vin && cleanVin(x.vin) === c);
            if (dup) return `该车架号已被 ${vehicleName(dup)} 使用。`;
            return null;
          },
        },
        { id: 'plate', label: '车牌号' },
        { id: 'registrationState', label: '注册地区/省市' },
        { id: 'type', label: '车辆类型', type: 'select', required: true, options: () => s.vehicleTypes },
        { id: 'fuelType', label: '燃料类型', type: 'select', options: () => s.fuelTypes, placeholder: '未设置' },
        { id: 'year', label: '年份', type: 'number', min: 1900, max: new Date().getFullYear() + 2 },
        { id: 'make', label: '品牌', placeholder: '例如：福特' },
        { id: 'model', label: '型号', placeholder: '例如：全顺 250' },
        { id: 'trim', label: '配置/款型' },
        { id: 'color', label: '颜色' },
        { id: 'labels', label: '标签', type: 'tags', options: () => [...new Set(store.all('vehicles').flatMap((v) => v.labels || []))] },
        { id: 'photo', label: '照片', type: 'custom', span: 2, render: () => Object.defineProperty(photoField, 'value', { get: () => photo, configurable: true }), get: () => photo },
      ],
    },
    {
      id: 'classification',
      title: '状态与分组',
      icon: 'circle-dot',
      fields: [
        { id: 'status', label: '状态', type: 'select', required: true, options: () => s.vehicleStatuses.map((x) => ({ value: x.id, label: x.label })) },
        { id: 'groupId', label: '分组', type: 'picker', options: options.groups(), placeholder: '无分组', hint: s.groups?.length ? null : '可在“系统设置”中添加场站或部门分组。' },
        { id: 'ownership', label: '所有权', type: 'select', required: true, options: () => OWNERSHIP.map((o) => ({ value: o.id, label: o.label })) },
        { id: 'meterUnit', label: '主计量单位', type: 'select', required: true, options: () => Object.entries(METER_UNITS).map(([k, u]) => ({ value: k, label: u.long })) },
        existing ? null : { id: 'startMeter', label: '当前里程读数', type: 'number', min: 0, unit, hint: '将作为首条里程读数记录。' },
      ].filter(Boolean),
    },
    {
      id: 'lifecycle',
      title: '生命周期',
      icon: 'calendar',
      intro: '用于车辆更新换代规划及全生命周期单位里程成本核算。',
      fields: [
        { id: 'inServiceDate', label: '投运日期', type: 'date' },
        { id: 'inServiceMeter', label: '投运时里程', type: 'number', min: 0, unit },
        { id: 'estServiceLifeMonths', label: '预计使用寿命', type: 'number', min: 0, unit: '个月' },
        { id: 'estServiceLifeMeter', label: '预计使用里程上限', type: 'number', min: 0, unit },
        { id: 'estResaleValue', label: '预计残值', type: 'money' },
        { id: 'outOfServiceDate', label: '停运/退役日期', type: 'date', validate: (v, vals) => (v && vals.inServiceDate && v < vals.inServiceDate ? '停运日期不能早于投运日期。' : null) },
        { id: 'outOfServiceMeter', label: '停运时里程', type: 'number', min: 0, unit },
      ],
    },
    {
      id: 'purchase',
      title: '采购与金融',
      icon: 'cash',
      fields: [
        { id: 'purchaseVendor', label: '购车供应商' },
        { id: 'purchaseDate', label: '购车日期', type: 'date', get: (r) => r.purchase?.date || '' },
        { id: 'purchasePrice', label: '购车价格', type: 'money', get: (r) => r.purchase?.price ?? null },
        { id: 'purchaseMeter', label: '购车时里程', type: 'number', min: 0, unit, get: (r) => r.purchase?.meter ?? null },
        { id: 'loanPayment', label: '每月贷款或租赁费用', type: 'money', get: (r) => r.purchase?.monthlyPayment ?? null },
        { id: 'loanEnd', label: '贷款或租赁到期日', type: 'date', get: (r) => r.purchase?.endDate || '' },
        { id: 'purchaseNotes', label: '备注', type: 'textarea', span: 2, get: (r) => r.purchase?.notes || '' },
      ],
    },
    {
      id: 'specs',
      title: '技术规格',
      icon: 'sliders',
      fields: [
        { id: 'fuelCapacity', label: '油箱/电池容量', type: 'number', min: 0, step: '0.1', unit: () => (s.units.volume === 'L' ? 'L' : 'gal'), get: (r) => r.specs?.fuelCapacity ?? null },
        { id: 'engine', label: '发动机', get: (r) => r.specs?.engine || '' },
        { id: 'transmission', label: '变速箱', get: (r) => r.specs?.transmission || '' },
        { id: 'oilCapacity', label: '机油容量', get: (r) => r.specs?.oilCapacity || '' },
        { id: 'tireSize', label: '轮胎规格', get: (r) => r.specs?.tireSize || '' },
        { id: 'curbWeight', label: '整备质量', get: (r) => r.specs?.curbWeight || '' },
        { id: 'gvwr', label: '总质量 (GVWR)', get: (r) => r.specs?.gvwr || '' },
        { id: 'towing', label: '牵引质量', get: (r) => r.specs?.towing || '' },
      ],
    },
    { id: 'notes', title: '备注', icon: 'message', fields: [{ id: 'notes', label: '备注', type: 'textarea', span: 2, rows: 4 }] },
  ];

  const page = formPage({
    title: existing ? `编辑 ${vehicleName(existing)}` : '新增车辆',
    crumbs: [{ label: '车辆列表', href: '#/vehicles' }, existing ? { label: vehicleName(existing), href: `#/vehicles/${existing.id}` } : { label: '新增' }],
    sections,
    record: rec,
    saveLabel: existing ? '保存车辆' : '添加车辆',
    onCancel: () => back(existing ? `/vehicles/${existing.id}` : '/vehicles'),
    onChange: (vals, fid) => {
      if (fid === 'meterUnit') meterU = vals.meterUnit;
      if (fid !== 'vin') return;
      const c = cleanVin(vals.vin);
      const res = c.length === 17 ? checkVin(c) : null;
      vinHint.textContent = res === 'ok' ? `车架号校验通过${vinYear(c) ? `，年款 ${vinYear(c)}` : ''}。` : res === 'checkdigit' ? '校验位不匹配（非北美市场车型常见此情况，若为北美车型请检查是否输入有误）。' : '';
      const yr = res === 'ok' && vinYear(c);
      if (yr && !vals.year) page.form.set('year', yr);
    },
    onSave: (v) => {
      // Build on the stored vehicle, not the one the form opened with:
      // its meter, operator, and files may have changed meanwhile.
      const cur = existing && store.get('vehicles', existing.id);
      if (existing && !cur) {
        toast('该车辆已被删除，更改未保存。', { type: 'error' });
        return false;
      }
      const data = {
        ...(cur || {}),
        name: v.name,
        vin: cleanVin(v.vin),
        plate: v.plate,
        registrationState: v.registrationState,
        type: v.type,
        fuelType: v.fuelType || null,
        year: v.year,
        make: v.make,
        model: v.model,
        trim: v.trim,
        color: v.color,
        labels: v.labels,
        photo,
        status: v.status,
        groupId: v.groupId || null,
        ownership: v.ownership,
        meterUnit: v.meterUnit,
        inServiceDate: v.inServiceDate || null,
        inServiceMeter: v.inServiceMeter,
        estServiceLifeMonths: v.estServiceLifeMonths,
        estServiceLifeMeter: v.estServiceLifeMeter,
        estResaleValue: v.estResaleValue,
        outOfServiceDate: v.outOfServiceDate || null,
        outOfServiceMeter: v.outOfServiceMeter,
        purchase: { vendorName: v.purchaseVendor, date: v.purchaseDate || null, price: v.purchasePrice, meter: v.purchaseMeter, monthlyPayment: v.loanPayment, endDate: v.loanEnd || null, notes: v.purchaseNotes },
        specs: { ...(cur?.specs || {}), fuelCapacity: v.fuelCapacity, engine: v.engine, transmission: v.transmission, oilCapacity: v.oilCapacity, tireSize: v.tireSize, curbWeight: v.curbWeight, gvwr: v.gvwr, towing: v.towing },
        notes: v.notes,
        attachments: cur?.attachments || [],
        archived: cur?.archived || false,
      };
      if (!existing) {
        data.operatorId = null;
        data.meter = null;
        data.meterDate = null;
      }
      const saved = store.put('vehicles', data);
      if (!existing && v.startMeter !== null && v.startMeter !== undefined) recordMeter(store, { vehicleId: saved.id, value: v.startMeter, date: app.today(), note: '初始读数' });
      page.form.markClean();
      toast(existing ? '车辆信息已保存' : '车辆已添加');
      navigate(`/vehicles/${saved.id}`, { replace: !existing });
    },
  });
  // Decode fills the fields that are still empty from the public VIN database.
  const decodeBtn = h('button.btn.sm', { type: 'button', onClick: decode }, icon('scan', 15), '解析车架号');
  async function decode() {
    const vals = page.form.values();
    decodeBtn.disabled = true;
    vinHint.textContent = '正在查询车架号...';
    try {
      const d = await decodeVin(vals.vin);
      const filled = [];
      const fill = (id, value, label) => {
        if (value === undefined || value === null || value === '') return;
        const cur = page.form.values()[id];
        if (cur !== null && cur !== undefined && cur !== '' && !(id === 'type' && !existing && cur === s.vehicleTypes[0])) return;
        if (id === 'type' && !s.vehicleTypes.includes(value)) return;
        if (id === 'fuelType' && !s.fuelTypes.includes(value)) return;
        page.form.set(id, value);
        filled.push(label);
      };
      fill('year', d.year, '年份');
      fill('make', d.make, '品牌');
      fill('model', d.model, '型号');
      fill('trim', d.trim, '款型');
      fill('type', d.type, '类型');
      fill('fuelType', d.fuelType, '燃料类型');
      fill('engine', d.engine, '发动机');
      fill('transmission', d.transmission, '变速箱');
      fill('gvwr', d.gvwr, '总质量');
      if (!page.form.values().name && d.make) page.form.set('name', [d.year, d.make, d.model].filter(Boolean).join(' '));
      vinHint.textContent = filled.length ? `已解析：${[d.year, d.make, d.model, d.trim].filter(Boolean).join(' ')}。已填充 ${filled.join('、')}。` : `已解析：${[d.year, d.make, d.model].filter(Boolean).join(' ')}。已有值的字段保持不变。`;
    } catch (err) {
      vinHint.textContent = err.message;
    } finally {
      decodeBtn.disabled = false;
    }
  }
  page.form.wrapper('vin')?.append(h('div.row.vin-tools', decodeBtn, h('span.hint.grow', { 'aria-live': 'polite' }, vinHint)));
  return { node: page.node, title: existing ? '编辑车辆' : '新增车辆', dirty: () => page.form.dirty() };
}
