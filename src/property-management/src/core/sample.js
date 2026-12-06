/**
 * A realistic sample portfolio for the demo and for "Load sample data":
 * five properties, a year of rent history posted through the same logic the
 * app uses, vendor bills, work orders, tasks, applicants and listings. All
 * dates are relative to `today` so the demo always looks current.
 */
import { ACC, defaultAccounts } from './accounts.js';
import { defaultSettings, mergeSettings } from './settings.js';
import { addDays, addMonths, pad } from './dates.js';
import { computeIndex, buildCharge, buildPayment, buildBill, buildBillPayment, buildExpense, buildOwnerTransaction, suggestAllocation } from './ledger.js';
import { computePostings, newRecurring } from './leases.js';

function rng(seed = 7) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SURNAME = ['林', '陈', '张', '李', '王', '刘', '赵', '周', '吴', '徐', '孙', '朱', '马', '胡', '郭', '何', '高', '罗', '郑', '梁', '谢', '宋', '唐', '许'];
const GIVEN = ['晓梅', '子轩', '雅婷', '浩然', '思琪', '俊杰', '欣怡', '宇航', '诗涵', '博宇', '佳琪', '明哲', '雨桐', '文博', '梓涵', '志远', '可馨', '天宇', '若曦', '嘉诚', '语嫣', '建华', '婉清', '晨阳'];

let counter = 0;
const sid = (p) => `s${p}${(++counter).toString(36).padStart(4, '0')}`;

export function buildSampleData(today) {
  counter = 0;
  const rand = rng(11);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const monthStart = `${today.slice(0, 7)}-01`;

  const settings = mergeSettings(defaultSettings(), {
    company: { name: '晨光物业管理有限公司', phone: '010-5550-0142', email: 'office@brightside.example', website: 'brightside.example', address: '朝阳区建国路88号 300室\n北京市 100022' },
    onboarded: true,
  });
  const accounts = defaultAccounts();

  const team = [
    { id: 'tm-1', name: '李明远', role: '物业经理', email: 'jordan@brightside.example', phone: '138-0000-0170', color: '#1f5bd0' },
    { id: 'tm-2', name: '陈思雨', role: '租赁专员', email: 'casey@brightside.example', phone: '138-0000-0171', color: '#0f7b6c' },
    { id: 'tm-3', name: '王建国', role: '维修主管', email: 'morgan@brightside.example', phone: '138-0000-0172', color: '#b4441c' },
  ];

  const owners = [
    { id: 'ow-1', kind: 'person', firstName: '周', lastName: '婉晴', emails: ['elena.marsh@example.com'], phones: ['139-0000-0110'], address: { street: '西城区金融大街88号', city: '北京市', state: '北京', zip: '100033' }, managementFee: 8, agreementStart: addMonths(today, -30) },
    { id: 'ow-2', kind: 'company', company: '北门控股有限公司', firstName: '张', lastName: '维德', emails: ['accounts@northgate.example'], phones: ['139-0000-0111'], address: { street: '朝阳区东三环中路1200号', city: '北京市', state: '北京', zip: '100020' }, managementFee: 7, agreementStart: addMonths(today, -40) },
    { id: 'ow-3', kind: 'person', firstName: '刘', lastName: '志强', emails: ['samir.o@example.com'], phones: ['139-0000-0112'], address: { street: '海淀区花园路15号', city: '北京市', state: '北京', zip: '100088' }, managementFee: 10, agreementStart: addMonths(today, -18) },
  ];

  const P = (id, name, type, street, city, zip, ownerIds, extra = {}) => ({
    id,
    name,
    type,
    address: { street, city, state: '北京', zip },
    owners: ownerIds.map(([ownerId, pct]) => ({ ownerId, pct })),
    managerId: 'tm-1',
    bankAccountId: ACC.operating,
    reserve: 100000,
    active: true,
    yearBuilt: 1990 + Math.floor(rand() * 30),
    ...extra,
  });

  const properties = [
    P('pr-maple', '枫庭花园公寓', 'multi-family', '朝阳区枫林南街2215号', '北京市', '100024', [['ow-2', 100]], { description: '围绕共享庭院而建的两层花园公寓，配备公共洗衣房及室内自行车停放区。', amenities: ['公共洗衣房', '自行车库', '中心庭院', '地面停车位'] }),
    P('pr-harbor', '海景双拼别墅', 'multi-family', '通州区滨河北路730号', '北京市', '101100', [['ow-1', 100]], { description: '临河双拼住宅，视野开阔，带独立私家庭院。', amenities: ['私家庭院', '独立车库'] }),
    P('pr-linden', '林荫巷14号', 'single-family', '海淀区林荫巷14号', '北京市', '100085', [['ow-3', 100]], { singleUnit: true, description: '位于安静街区的三居室独栋住宅，毗邻公园与学校。', amenities: ['围栏庭院', '洗碗机', '壁炉'] }),
    P('pr-cedar', '雪松排屋别墅', 'townhome', '顺义区雪松路501号', '北京市', '101300', [['ow-1', 60], ['ow-3', 40]], { description: '四套现代联排别墅，均配带连体车库。', amenities: ['连体车库', '洗烘一体机', '观景露台'] }),
    P('pr-river', '滨江商业中心', 'retail', '朝阳区水岸大道1840号', '北京市', '100025', [['ow-2', 100]], { description: '位于繁华滨水商圈的临街商业铺面。', amenities: ['临街招牌位', '专用装卸区'] }),
  ];

  const units = [];
  const U = (propertyId, name, beds, baths, sqft, marketRent, extra = {}) => {
    const u = { id: sid('u'), propertyId, name, beds, baths, sqft, marketRent, ...extra };
    units.push(u);
    return u;
  };
  for (const [floor, letters] of [['1', 'ABCD'], ['2', 'ABCD']]) for (const l of letters) U('pr-maple', `${floor}${l}`, l === 'A' || l === 'D' ? 2 : 1, 1, l === 'A' || l === 'D' ? 860 : 640, l === 'A' || l === 'D' ? 165000 : 129500);
  U('pr-harbor', '北侧单元', 2, 1.5, 1050, 189500);
  U('pr-harbor', '南侧单元', 2, 1.5, 1050, 189500);
  U('pr-linden', '整栋', 3, 2, 1620, 245000);
  for (const n of ['501', '503', '505', '507']) U('pr-cedar', n, 3, 2.5, 1480, 235000);
  U('pr-river', '100室', 0, 1, 1800, 360000);
  U('pr-river', '110室', 0, 1, 1200, 255000);
  U('pr-river', '120室', 0, 1, 950, 210000);

  const tenants = [];
  const usedNames = new Set();
  let emailSeq = 1;
  const person = () => {
    let surname;
    let given;
    do {
      surname = pick(SURNAME);
      given = pick(GIVEN);
    } while (usedNames.has(surname + given));
    usedNames.add(surname + given);
    const t = {
      id: sid('t'),
      firstName: surname,
      lastName: given,
      emails: [`tenant${emailSeq++}@example.com`],
      phones: [`136-${String(1000 + Math.floor(rand() * 8999))}-${String(1000 + Math.floor(rand() * 8999))}`],
      emergency: { name: `${pick(SURNAME)}${pick(GIVEN)}`, phone: `137-${String(1000 + Math.floor(rand() * 8999))}-${String(1000 + Math.floor(rand() * 8999))}`, relation: pick(['父母', '兄弟姐妹', '配偶', '朋友']) },
    };
    tenants.push(t);
    return t;
  };

  // Which units are vacant (with a listing), and lease shapes for the rest.
  const vacant = new Set([units[3].id, units[7].id, units[17].id]);
  const leases = [];
  let leaseNo = 1000;
  const late = new Set(); // leases that pay late or not at all recently
  units.forEach((u, i) => {
    if (vacant.has(u.id)) return;
    const commercial = u.propertyId === 'pr-river';
    const monthsAgo = 2 + Math.floor(rand() * 20);
    const start = addMonths(monthStart, -monthsAgo);
    const term = commercial ? 36 : 12;
    const end = addDays(addMonths(start, term), -1);
    const rent = Math.round((u.marketRent * (0.92 + rand() * 0.08)) / 500) * 500;
    const people = commercial ? [person()] : rand() < 0.4 ? [person(), person()] : [person()];
    if (commercial) {
      const t = people[0];
      t.company = pick(['北风精品咖啡烘焙坊', '青蕨与原野花艺工作室']);
    }
    const type = commercial ? 'fixed' : rand() < 0.15 ? 'at-will' : 'fixed-rollover';
    const lease = {
      id: sid('l'),
      number: ++leaseNo,
      propertyId: u.propertyId,
      unitId: u.id,
      tenantIds: people.map((p) => p.id),
      type,
      start,
      end: type === 'at-will' ? null : end,
      deposit: commercial ? rent * 2 : rent,
      recurring: [newRecurring({ accountId: ACC.rent, amount: rent, day: 1, start })],
      lateFee: { enabled: false },
      signedOn: addDays(start, -12),
    };
    if (u.propertyId === 'pr-maple' && i % 3 === 0) lease.recurring.push(newRecurring({ accountId: 'acc-parking', amount: 7500, day: 1, start, memo: '车位费' }));
    if (u.propertyId === 'pr-cedar' && i % 2 === 0) lease.recurring.push(newRecurring({ accountId: 'acc-pet-fees', amount: 3500, day: 1, start, memo: '宠物管理费' }));
    if (i === 1 || i === 9 || i === 13) late.add(lease.id);
    leases.push(lease);
  });
  // One future lease (signed, moves in next month) on a vacant Maple unit.
  {
    const u = units[7];
    const start = addMonths(monthStart, 1);
    const t = person();
    leases.push({
      id: sid('l'),
      number: ++leaseNo,
      propertyId: u.propertyId,
      unitId: u.id,
      tenantIds: [t.id],
      type: 'fixed-rollover',
      start,
      end: addDays(addMonths(start, 12), -1),
      deposit: 129500,
      recurring: [newRecurring({ accountId: ACC.rent, amount: 129500, day: 1, start })],
      lateFee: { enabled: false },
      signedOn: addDays(today, -6),
    });
    vacant.delete(u.id);
  }
  // A past lease, to show history on a currently vacant unit.
  {
    const u = units[3];
    const start = addMonths(monthStart, -14);
    const t = person();
    leases.push({
      id: sid('l'),
      number: ++leaseNo,
      propertyId: u.propertyId,
      unitId: u.id,
      tenantIds: [t.id],
      type: 'fixed',
      start,
      end: addDays(addMonths(start, 12), -1),
      deposit: 125000,
      recurring: [newRecurring({ accountId: ACC.rent, amount: 125000, day: 1, start })],
      lateFee: { enabled: false },
      moveOut: { date: addDays(addMonths(start, 12), -1), noticeDate: addMonths(start, 10), reason: '因工作调动搬迁' },
    });
  }
  // Renewal pipeline: a few leases ending soon with different statuses.
  const expiring = leases.filter((l) => l.type === 'fixed-rollover').slice(0, 4);
  expiring.forEach((l, i) => {
    l.start = addMonths(monthStart, -11 + i * 0);
    l.end = addDays(addMonths(l.start, 12), 15 + i * 20);
    l.recurring[0].start = l.start;
    for (const r of l.recurring) r.start = l.start;
    l.renewal = [{ status: 'not-started' }, { status: 'offered', offerRent: Math.round(l.recurring[0].amount * 1.03), offerEnd: addMonths(l.end, 12), offeredOn: addDays(today, -9) }, { status: 'accepted', offerRent: Math.round(l.recurring[0].amount * 1.025), offerEnd: addMonths(l.end, 12) }, { status: 'declined', notes: '已购置新房' }][i];
  });

  // ---- Ledger --------------------------------------------------------------
  const txs = [];
  const add = (t) => (txs.push(t), t);
  const accountsById = new Map(accounts.map((a) => [a.id, a]));

  // Security deposits charged and paid at move-in.
  for (const l of leases) {
    if (l.start > today) continue;
    const date = l.signedOn || l.start;
    add(buildCharge({ lease: l, date, memo: '履约押金', items: [{ accountId: ACC.depositsHeld, amount: l.deposit }] }));
    add(buildPayment({ lease: l, date, amount: l.deposit, method: 'check', ref: String(2000 + Math.floor(rand() * 7000)), bankAccountId: ACC.depositsBank, allocations: [{ accountId: ACC.depositsHeld, amount: l.deposit }], memo: '履约押金' }));
  }

  // Monthly charges through today, using the real posting logic.
  const base = computePostings({ leases, index: computeIndex([]), settings: { ...settings, lateFee: { enabled: false } }, today, accountsById });
  for (const t of base.transactions) add(t);
  for (const [id, ch] of base.leasePatches) Object.assign(leases.find((l) => l.id === id), ch);

  // Payments: most pay in the first days of the month; a few are behind.
  for (const l of leases) {
    const charges = txs.filter((t) => t.leaseId === l.id && t.kind === 'charge' && t.auto).sort((a, b) => (a.date < b.date ? -1 : 1));
    const byMonth = new Map();
    const owedByMonth = new Map(); // month -> Map(accountId -> cents)
    for (const c of charges) {
      const m = c.date.slice(0, 7);
      byMonth.set(m, (byMonth.get(m) || 0) + c.lines[0].amount);
      if (!owedByMonth.has(m)) owedByMonth.set(m, new Map());
      const owed = owedByMonth.get(m);
      owed.set(c.lines[0].forAccountId, (owed.get(c.lines[0].forAccountId) || 0) + c.lines[0].amount);
    }
    const months = [...byMonth.keys()];
    months.forEach((m, idx) => {
      const isLast = idx === months.length - 1;
      const isPrev = idx === months.length - 2;
      if (late.has(l.id) && (isLast || (isPrev && l.id === [...late][0]))) return; // unpaid
      let amount = byMonth.get(m);
      if (late.has(l.id) && idx === months.length - 3) amount = Math.round(amount * 0.6);
      const day = late.has(l.id) ? 6 + Math.floor(rand() * 8) : 1 + Math.floor(rand() * 4);
      const date = `${m}-${pad(day)}`;
      if (date > today) return;
      // Pay that month's charges (not later ones), as a tenant would.
      const owed = owedByMonth.get(m);
      add(
        buildPayment({
          lease: l,
          date,
          amount,
          method: pick(['check', 'ach', 'ach', 'online', 'money-order']),
          ref: String(1000 + Math.floor(rand() * 9000)),
          allocations: suggestAllocation(owed, amount, accountsById),
          memo: '租金付款',
        }),
      );
    });
  }

  // Late fees where rent was late, computed from the history above.
  const lateLeases = leases.map((l) => (late.has(l.id) ? { ...l, lateFee: { enabled: true } } : l));
  const fees = computePostings({ leases: lateLeases, index: computeIndex(txs), settings, today, accountsById });
  for (const t of fees.transactions) if (t.id.startsWith('lf-')) add(t);
  for (const [id, ch] of fees.leasePatches) if (ch.lateFeesThrough) leases.find((l) => l.id === id).lateFeesThrough = ch.lateFeesThrough;
  for (const l of leases) l.lateFee = late.has(l.id) ? { enabled: true } : {};

  // ---- Vendors, bills, expenses ------------------------------------------------
  const V = (id, company, category, accountId, first, last, emailPrefix) => ({
    id,
    company,
    firstName: first,
    lastName: last,
    category,
    accountId,
    emails: [`${emailPrefix}@vendors.example`],
    phones: [`010-5550-${String(2000 + Math.floor(rand() * 7000))}`],
    insuranceExpires: addMonths(today, Math.floor(rand() * 14) - 2),
    active: true,
  });
  const vendors = [
    V('vn-flow', '顺通管道工程', '水暖管道', ACC.repairs, '罗', '明辉', 'flowright'),
    V('vn-volt', '伏特线电气工程', '电气维修', ACC.repairs, '夏', '志远', 'voltline'),
    V('vn-green', '绿叶园林养护', '园林绿化', 'acc-landscaping', '雷', '保罗', 'greenleaf'),
    V('vn-shine', '净亮退房保洁', '保洁服务', 'acc-cleaning', '周', '米娜', 'shine'),
    V('vn-cascade', '瀑布互助保险', '保险服务', 'acc-insurance', '客服', '专员', 'cascade'),
    V('vn-pdx', '市政水务公司', '水电燃气', 'acc-utilities', null, null, 'city'),
    V('vn-cool', '清风暖通空调', '暖通空调', ACC.repairs, '本', '阿里', 'coolbreeze'),
    V('vn-fix', '巧手综合维修', '综合工程', ACC.repairs, '高', '路易', 'handy'),
  ];

  const bills = [];
  const B = (vendorId, date, dueDate, items, memo, ref) => {
    const b = add(buildBill({ vendorId, date, dueDate, items, memo, ref }));
    bills.push(b);
    return b;
  };
  for (let m = -5; m <= 0; m++) {
    const d = addMonths(monthStart, m);
    B('vn-green', addDays(d, 2), addDays(d, 32), [{ accountId: 'acc-landscaping', amount: 42000, propertyId: 'pr-maple' }, { accountId: 'acc-landscaping', amount: 18000, propertyId: 'pr-cedar' }], '月度园林绿化服务', `GL-${4100 + m + 10}`);
    B('vn-pdx', addDays(d, 9), addDays(d, 30), [{ accountId: 'acc-utilities', amount: 61000 + Math.floor(rand() * 9000), propertyId: 'pr-maple' }, { accountId: 'acc-utilities', amount: 14000 + Math.floor(rand() * 4000), propertyId: 'pr-harbor' }], '水费及排污费', `WS-${88200 + m + 10}`);
  }
  B('vn-cascade', addMonths(monthStart, -3), addDays(today, 18), [{ accountId: 'acc-insurance', amount: 284000, propertyId: 'pr-maple' }, { accountId: 'acc-insurance', amount: 96000, propertyId: 'pr-linden' }], '年度房产保险', 'POL-77120');
  B('vn-flow', addDays(today, -26), addDays(today, -6), [{ accountId: ACC.repairs, amount: 38500, propertyId: 'pr-maple', unitId: units[1].id, memo: '更换厨房水龙头阀芯' }], '厨房水龙头维修', 'FR-2291');
  B('vn-shine', addDays(today, -12), addDays(today, 3), [{ accountId: 'acc-cleaning', amount: 32500, propertyId: 'pr-maple', unitId: units[3].id, memo: '退房深度保洁' }], '单元退房保洁', 'ST-551');
  B('vn-cool', addDays(today, -4), addDays(today, 26), [{ accountId: ACC.repairs, amount: 74000, propertyId: 'pr-cedar', unitId: units[13].id }], '更换采暖炉点火器', 'CB-1180');

  // Pay the older bills.
  for (const b of bills) {
    if (b.dueDate > addDays(today, -10) || b.ref === 'FR-2291') continue;
    const total = -b.lines.filter((l) => l.accountId === ACC.ap).reduce((s, l) => s + l.amount, 0);
    add(buildBillPayment({ vendorId: b.vendorId, date: addDays(b.dueDate, -3), method: 'check', ref: String(5100 + bills.indexOf(b)), allocations: [{ billId: b.id, amount: total }], bills: new Map([[b.id, b]]) }));
  }
  add(buildExpense({ payee: '五金建材超市', date: addDays(today, -15), method: 'card', items: [{ accountId: 'acc-supplies', amount: 8750, propertyId: 'pr-maple', memo: '灯泡及滤网' }], memo: '维修耗材采购' }));
  // Monthly owner draws: most of each month's rent goes to the owners on the
  // 10th of the next month, split by ownership, keeping a cushion in the bank.
  for (let m = -24; m <= -1; m++) {
    const month = addMonths(monthStart, m).slice(0, 7);
    const payDate = `${addMonths(monthStart, m + 1).slice(0, 7)}-10`;
    if (payDate > today) continue;
    for (const p of properties) {
      let rent = 0;
      for (const t of txs) if (t.kind === 'charge' && t.auto && t.propertyId === p.id && t.date.startsWith(month)) rent += t.lines[0].amount;
      const draw = Math.round((rent * 0.75) / 10000) * 10000;
      if (!draw) continue;
      for (const o of p.owners) add(buildOwnerTransaction({ kind: 'distribution', ownerId: o.ownerId, propertyId: p.id, date: payDate, amount: Math.round((draw * o.pct) / 100), method: 'ach', memo: `${month} 业主收益分配` }));
    }
  }
  add(buildOwnerTransaction({ kind: 'contribution', ownerId: 'ow-3', propertyId: 'pr-linden', date: addMonths(monthStart, -4), amount: 150000, method: 'check', memo: '备用金补足' }));

  // ---- Maintenance and tasks -------------------------------------------------------
  const occupied = (unitId) => leases.find((l) => l.unitId === unitId && l.start <= today && !l.moveOut);
  const tenantOf = (unitId) => occupied(unitId)?.tenantIds?.[0] || null;
  let woNo = 0;
  const WO = (title, unit, vendorId, status, priority, dueOffset, description, extra = {}) => ({
    id: sid('w'),
    number: ++woNo,
    title,
    description,
    propertyId: unit.propertyId,
    unitId: unit.id,
    vendorId,
    assigneeId: 'tm-3',
    status,
    priority,
    dueDate: addDays(today, dueOffset),
    entry: 'allowed',
    requestedBy: tenantOf(unit.id),
    ...extra,
  });
  const workOrders = [
    WO('厨房水龙头漏水', units[1], 'vn-flow', 'completed', 'normal', -20, '厨房水龙头持续滴水，租户反馈上周开始出现该情况。', { completedOn: addDays(today, -21), cost: 38500 }),
    WO('采暖炉无法点火', units[13], 'vn-cool', 'in-progress', 'urgent', 1, '今早起无暖气供应，点火器无法持续点亮。'),
    WO('卫生间排风扇异响', units[5], 'vn-volt', 'assigned', 'low', 9, '排风扇运转时发出较大共振噪音。'),
    WO('退房翻新：粉刷与修补', units[3], 'vn-fix', 'in-progress', 'normal', 4, '修补墙面钉孔，粉刷客厅和卧室墙面，更换两副百叶窗。'),
    WO('屋檐排水沟清理', units[11], 'vn-green', 'new', 'normal', 14, '为四套联排别墅进行季节性排水沟清理。', { unitId: null }),
    WO('商铺大门闭门器故障', units[16], 'vn-fix', 'new', 'high', 2, '大门关闭时撞击声大，需调节或更换闭门器拉杆。'),
  ];

  let taskNo = 0;
  const T = (title, kind, status, priority, dueOffset, extra = {}) => ({ id: sid('k'), number: ++taskNo, title, kind, status, priority, dueDate: dueOffset === null ? null : addDays(today, dueOffset), assigneeId: 'tm-1', category: '常规事项', ...extra });
  const tasks = [
    T('2C单元门外走廊照明灯损坏', 'resident', 'new', 'normal', 3, { propertyId: 'pr-maple', unitId: units[6].id, tenantId: tenantOf(units[6].id), category: '维修保养', description: '2C门外的走廊吸顶灯已熄灭两天。' }),
    T('关于车位更换的咨询', 'resident', 'new', 'low', 5, { propertyId: 'pr-maple', unitId: units[0].id, tenantId: tenantOf(units[0].id), category: '租约咨询', description: '请问可以更换为带顶棚的停车位吗？' }),
    T('向即将到期租约发送续租邀约', 'todo', 'in-progress', 'high', 2, { category: '常规事项' }),
    T('审核第三季度业主结算单', 'owner', 'new', 'normal', 7, { ownerId: 'ow-2', category: '常规事项' }),
    T('安排年度烟雾报警器例行检查', 'todo', 'new', 'normal', 21, { propertyId: 'pr-cedar', category: '房屋巡检' }),
    T('跟进逾期未缴租金', 'todo', 'new', 'high', -1, { leaseId: [...late][0], category: '付款咨询' }),
    T('更新伏特线电气工程的保险凭证', 'todo', 'completed', 'low', -10, { category: '常规事项' }),
  ];

  const applicants = [
    { id: sid('a'), firstName: '苏', lastName: '雨荷', email: 'iris.calloway@example.com', phone: '135-0000-3301', unitId: units[3].id, propertyId: 'pr-maple', status: 'new', appliedOn: addDays(today, -1), moveIn: addDays(today, 20), income: 620000, employer: '河畔医疗诊所', source: '房源平台' },
    { id: sid('a'), firstName: '陆', lastName: '子昂', email: 'mateo.f@example.com', phone: '135-0000-3302', unitId: units[3].id, propertyId: 'pr-maple', status: 'screening', appliedOn: addDays(today, -4), moveIn: addDays(today, 14), income: 540000, employer: '松林街设计工作室', source: '官网' },
    { id: sid('a'), firstName: '方', lastName: '雅静', email: 'ruth.a@example.com', phone: '135-0000-3303', unitId: units[17].id, propertyId: 'pr-river', status: 'approved', appliedOn: addDays(today, -9), moveIn: addDays(today, 30), income: 1500000, employer: '雅静高级定制', source: '招租招牌' },
    { id: sid('a'), firstName: '沈', lastName: '浩宇', email: 'colin.b@example.com', phone: '135-0000-3304', unitId: units[3].id, propertyId: 'pr-maple', status: 'rejected', appliedOn: addDays(today, -15), moveIn: addDays(today, 5), income: 210000, source: '直接到访' },
  ];

  // Listings on vacant units.
  for (const u of units) {
    if (u.id === units[3].id) u.listing = { listed: true, rent: u.marketRent, available: addDays(today, 7), description: '一楼采光一居室，全新粉刷，推门即达中心庭院。', listedOn: addDays(today, -10) };
    if (u.id === units[17].id) u.listing = { listed: true, rent: u.marketRent, available: today, description: '转角临街商业铺面，配有大面积落地橱窗及后部装卸通道。', listedOn: addDays(today, -30) };
  }

  const events = [
    { id: sid('e'), title: '年度消防安全巡检', date: addDays(today, 6), start: '10:00', end: '12:00', propertyId: 'pr-maple', notes: '消防人员对公共区域进行全面排查。' },
    { id: sid('e'), title: '与北门控股业主例会', date: addDays(today, 3), start: '14:00', end: '15:00', propertyId: null },
  ];

  const inspections = [
    { id: sid('i'), propertyId: 'pr-maple', unitId: units[3].id, type: 'move-out', date: addDays(today, -13), inspectorId: 'tm-3', status: 'completed', areas: [{ name: '客厅', condition: 'fair', notes: '有钉孔，门旁墙面有轻微擦痕' }, { name: '厨房', condition: 'good', notes: '' }, { name: '卧室', condition: 'fair', notes: '百叶窗有损坏' }, { name: '卫生间', condition: 'good', notes: '' }] },
  ];

  const budgets = [
    {
      id: `bg-pr-maple-${today.slice(0, 4)}`,
      propertyId: 'pr-maple',
      year: Number(today.slice(0, 4)),
      lines: [
        { accountId: ACC.rent, monthly: 1100000 },
        { accountId: 'acc-parking', monthly: 22500 },
        { accountId: ACC.repairs, monthly: 60000 },
        { accountId: 'acc-utilities', monthly: 70000 },
        { accountId: 'acc-landscaping', monthly: 42000 },
        { accountId: 'acc-insurance', monthly: 24000 },
      ],
    },
  ];

  const messages = [
    { id: sid('m'), kind: 'announcement', subject: '周四上午临时停水通知', body: '因更换主水阀，本周四上午 9:00 至 11:00 将暂停供水，感谢您的理解与配合。', to: [{ name: '枫庭花园公寓全体住户', email: '' }], propertyId: 'pr-maple', at: `${addDays(today, -8)}T16:20:00.000Z`, status: 'logged' },
  ];

  const stamp = `${addDays(today, -400)}T12:00:00.000Z`;
  // Requests and work orders were opened about a week before they are due.
  const recent = (due) => `${due && addDays(due, -7) < today ? addDays(due, -7) : addDays(today, -2)}T15:00:00.000Z`;
  const withStamps = (list) => list.map((r) => ({ createdAt: stamp, updatedAt: stamp, ...r }));

  return {
    settings,
    collections: {
      accounts: withStamps(accounts),
      team: withStamps(team),
      owners: withStamps(owners),
      properties: withStamps(properties),
      units: withStamps(units),
      tenants: withStamps(tenants),
      leases: withStamps(leases),
      vendors: withStamps(vendors),
      workOrders: withStamps(workOrders.map((w) => ({ createdAt: recent(w.dueDate), ...w }))),
      tasks: withStamps(tasks.map((t) => ({ createdAt: recent(t.dueDate), ...t }))),
      applicants: withStamps(applicants),
      events: withStamps(events),
      inspections: withStamps(inspections),
      budgets: withStamps(budgets),
      messages: withStamps(messages),
      transactions: withStamps(txs),
    },
  };
}
