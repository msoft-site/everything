/**
 * Sample dataset for "explore with sample data": a small electronics and
 * office-goods stockroom with a few items deliberately low or out of
 * stock so the alerts, filters, and dashboard have something to show.
 * Shaped exactly like the store's collections so store.importAll()
 * installs it — and wipeAll() removes it — through the normal paths.
 */

import { uid } from './util.js';

export function sampleDataset(store) {
  const now = Date.now();
  const h = 3600 * 1000;
  const d = 24 * h;

  const loc = { warehouse: uid(), storefront: uid(), backroom: uid() };
  const sup = { nordic: uid(), apex: uid(), brightline: uid(), paperTrail: uid() };

  const locations = [
    { id: loc.warehouse, name: '中心主仓库', note: '按巷道货位编码，如 A3-12', createdAt: now - 90 * d },
    { id: loc.storefront, name: '前厅门店', note: '门市展柜与货架现货', createdAt: now - 90 * d },
    { id: loc.backroom, name: '后仓备货间', note: '溢流备货与退换货暂存区', createdAt: now - 60 * d },
  ];

  const suppliers = [
    { id: sup.nordic, name: '华信办公家居', contact: '林静怡', email: 'orders@huaxin-office.example', phone: '021-5550-0142', website: 'huaxin-office.example', notes: '月结 30 天，满 500 免运费。', createdAt: now - 90 * d },
    { id: sup.apex, name: '智联数码科技', contact: '陈明轩', email: 'sales@zhilian-tech.example', phone: '0755-5550-0187', website: 'zhilian-tech.example', notes: '每周固定配送，周四前截单。', createdAt: now - 85 * d },
    { id: sup.brightline, name: '明线电子配件', contact: '周子涵', email: 'hello@mingxian-cables.example', phone: '0512-5550-0011', website: '', notes: '', createdAt: now - 70 * d },
    { id: sup.paperTrail, name: '晨光纸品文具行', contact: '王建国', email: 'support@chenpaper.example', phone: '010-5550-0199', website: 'chenpaper.example', notes: '单品满 50 件享批发折扣。', createdAt: now - 40 * d },
  ];

  const P = (name, sku, category, quantity, locationId, supplierId, cost, price, lowStock, notes, ageDays, extra = {}) => ({
    id: uid(), name, sku, category, quantity, locationId, supplierId, cost,
    price, lowStock, notes,
    unit: 'each', packSize: 0, packName: '', archived: false, barcode: '',
    stock: quantity > 0 ? { [locationId]: quantity } : {},
    createdAt: now - ageDays * d, updatedAt: now - Math.min(ageDays, 3) * d,
    ...extra,
  });

  const products = [
    P('无线静音鼠标 M310', 'WM-M310', '外设配件', 42, loc.warehouse, sup.apex, 11.5, 24.99, 10, '', 80,
      { barcode: '5901234123457' }),
    P('机械键盘 K87（茶轴）', 'KB-K87', '外设配件', 18, loc.warehouse, sup.apex, 38, 79, 8, '茶轴手感，87键紧凑布局', 78,
      { barcode: '4006381333931' }),
    P('USB-C 快充数据线 1米', 'CB-UC1M', '线材连接', 6, loc.storefront, sup.brightline, 2.1, 7.99, 15, '尼龙编织外皮', 75,
      { barcode: '0123456789012' }),
    P('USB-C 快充数据线 2米', 'CB-UC2M', '线材连接', 0, loc.storefront, sup.brightline, 2.9, 9.99, 15, '尼龙编织外皮', 75),
    // Split across two places, so the location breakdown has something
    // to show the moment the sample data loads.
    P('HDMI 高清视频线 2米', 'CB-HD2M', '线材连接', 64, loc.warehouse, sup.brightline, 3.4, 12.5, 20, '', 70,
      { stock: { [loc.warehouse]: 46, [loc.storefront]: 18 } }),
    P('27英寸 2K 护眼显示器', 'MN-27Q', '显示设备', 9, loc.warehouse, sup.apex, 148, 259, 4, '', 66),
    P('铝合金笔记本散热支架', 'ST-ALU1', '桌面配件', 23, loc.storefront, sup.nordic, 14.2, 34.9, 6, '', 60),
    P('1080P 高清网络摄像头', 'WC-1080', '外设配件', 3, loc.backroom, sup.apex, 22, 49, 5, '退货质检完好', 58),
    P('主动降噪头戴耳机 H700', 'HS-H700', '音频设备', 12, loc.warehouse, sup.apex, 61, 129, 5, '', 55),
    P('LED 折叠护眼台灯', 'LP-LED2', '办公电器', 31, loc.storefront, sup.nordic, 9.8, 21.5, 8, '暖白光无频闪', 50),
    P('A5 点阵笔记本（3本装）', 'NB-A5D', '文具纸品', 140, loc.storefront, sup.paperTrail, 1.15, 4.5, 40, '3本塑封装', 45),
    P('0.5mm 黑色中性笔', 'PN-G05B', '文具纸品', 60, loc.storefront, sup.paperTrail, 0.3, 0.83, 24, '', 45,
      { packSize: 12, packName: '盒' }),
    P('0.8mm 环保焊锡丝', 'SW-08MM', '工装耗材', 4.25, loc.warehouse, sup.nordic, 18, 0, 2, '按重量计价', 42,
      { unit: 'kg', price: null }),
    P('黑色编织理线套管', 'CS-BLK', '工装耗材', 128.5, loc.warehouse, sup.brightline, 0.4, 1.2, 50, '按米剪裁', 38,
      { unit: 'm', price: null }),
    P('A4 复印纸 80g（500张/包）', 'PP-A450', '文具纸品', 0, loc.backroom, sup.paperTrail, 3.9, 8.5, 12, '80克高白', 40),
    P('人体工学办公椅 Pro', 'CH-ERGP', '办公家具', 7, loc.warehouse, sup.nordic, 189, 399, 3, '', 35),
    P('120cm 智能电动升降桌', 'DK-ST12', '办公家具', 4, loc.warehouse, sup.nordic, 240, 499, 2, '', 35),
    P('桌面理线收纳五件套', 'OR-CBL5', '桌面配件', 2, loc.storefront, sup.brightline, 4.5, 12.9, 10, '5件套装', 30),
    P('六位防雷抗浪涌插线板', 'PW-6WAY', '桌面配件', 26, loc.warehouse, sup.brightline, 6.8, 15.9, 8, '带过载保护开关', 28),
    P('单屏气弹簧显示器支架', 'MA-SGL1', '桌面配件', 11, loc.warehouse, sup.nordic, 19.5, 44.9, 4, '', 20),
  ];

  const byName = (n) => products.find((p) => p.name === n);
  const act = (kind, name, delta, quantity, note, agoH) => ({
    id: uid(), at: now - agoH * h, kind,
    productId: byName(name)?.id || null, name,
    unit: byName(name)?.unit || 'each',
    delta, quantity, note,
  });

  const activity = [
    act('remove', '0.8mm 环保焊锡丝', -0.75, 4.25, '维修台领料', 3),
    act('add', '0.5mm 黑色中性笔', 24, 60, '到货入库 2 盒', 4),
    act('add', '无线静音鼠标 M310', 24, 42, '采购单 #1042 收货', 5),
    act('remove', 'USB-C 快充数据线 1米', -9, 6, '前厅门店补货领用', 8),
    act('remove', 'USB-C 快充数据线 2米', -4, 0, '门店售罄', 26),
    act('recount', 'A5 点阵笔记本（3本装）', -3, 140, '周期循环盘点', 30),
    act('add', 'LED 折叠护眼台灯', 12, 31, '采购单 #1039 收货', 52),
    act('remove', 'A4 复印纸 80g（500张/包）', -12, 0, '行政办公领用', 75),
    act('add', '人体工学办公椅 Pro', 5, 7, '采购单 #1035 收货', 96),
  ];

  return {
    settings: { sampleData: true, onboarded: true, currency: store.settings.currency },
    products,
    locations,
    suppliers,
    activity,
  };
}

/** One-tap wipe from the sample banner. Sample data needs no snapshot. */
export async function wipeSampleData(store) {
  await store.wipeAll({ snapshot: false });
  await store.updateSettings({ onboarded: false });
}
