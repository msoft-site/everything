/**
 * A realistic sample school for the demo: rooms, children and their
 * families, staff, two weeks of attendance and activity logs (today's only
 * up to the current time), tuition plans with statements and payments,
 * conversations, events, and menus. Deterministic for a given day.
 */
import { addDays, addMonths, startOfWeek, startOfMonth, weekday, minutesToTime, pad } from './dates.js';
import { defaultSettings, mergeSettings } from './settings.js';
import { partition } from './keys.js';
import { newPin } from './people.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['沐阳', '知夏', '予安', '星辰', '语桐', '景行', '清欢', '子墨', '念安', '梓轩', '嘉禾', '明朗', '一诺', '承宇', '乐瑶', '致远', '思齐', '云舒', '安然', '书瑶', '锦程', '初夏', '景瑜', '知意', '若溪', '宇航', '恬恬', '果果', '米乐', '可馨', '辰逸', '诗涵', '浩然', '欣怡', '子涵', '沐宸'];
const LAST = ['林', '陈', '周', '吴', '郑', '王', '张', '李', '刘', '杨', '黄', '赵', '徐', '孙', '胡', '朱', '高', '何', '郭', '马'];
const ADULT_F = ['静怡', '雅婷', '婉清', '思敏', '佳宁', '雨晴', '诗雅', '慧敏', '晓彤', '美琳', '文静', '丽娜', '雪梅', '芳华', '心怡'];
const ADULT_M = ['志强', '建华', '明远', '俊杰', '伟杰', '浩宇', '文博', '家豪', '宇峰', '子轩', '凯文', '振华', '鹏飞', '启明', '立新'];

const ROOMS = [
  { key: 'infants', name: '小芽托班', ageRange: '6 周至 12 个月', ratio: 4, capacity: 8, color: '#be185d', months: [3, 11] },
  { key: 'toddlers', name: '蜜蜂幼班', ageRange: '1 至 2 岁', ratio: 6, capacity: 12, color: '#b45309', months: [13, 30] },
  { key: 'preschool', name: '探索小班', ageRange: '3 至 4 岁', ratio: 10, capacity: 18, color: '#0d9488', months: [36, 52] },
  { key: 'prek', name: '启航大班', ageRange: '4 至 5 岁', ratio: 12, capacity: 20, color: '#2563eb', months: [53, 66] },
];
const ROOM_COUNTS = { infants: 6, toddlers: 8, preschool: 10, prek: 9 };

const PLANS = [
  { id: 'plan-infant', name: '乳儿班全日托', amountCents: 485000, frequency: 'monthly', description: '周一至周五，7:00 至 18:00' },
  { id: 'plan-toddler', name: '托小班全日托', amountCents: 425000, frequency: 'monthly', description: '周一至周五，7:00 至 18:00' },
  { id: 'plan-preschool', name: '小班全日托', amountCents: 368000, frequency: 'monthly', description: '周一至周五，7:00 至 18:00' },
  { id: 'plan-prek', name: '大班全日托', amountCents: 326000, frequency: 'monthly', description: '周一至周五，7:00 至 18:00' },
  { id: 'plan-parttime', name: '半日/弹性托（每周3天）', amountCents: 86500, frequency: 'weekly', description: '每周任选三天入园' },
  { id: 'plan-enrichment', name: '音乐与律动特色课', amountCents: 45000, frequency: 'monthly', description: '每周一次特色启蒙课程' },
];
const ROOM_PLAN = { infants: 'plan-infant', toddlers: 'plan-toddler', preschool: 'plan-preschool', prek: 'plan-prek' };

const STAFF = [
  ['婉茹', '沈', '园长', null],
  ['明哲', '周', '副园长', null],
  ['佳慧', '林', '主班老师', 'infants'],
  ['思琪', '陈', '配班老师', 'infants'],
  ['雨薇', '苏', '主班老师', 'toddlers'],
  ['子昂', '许', '配班老师', 'toddlers'],
  ['清雅', '陆', '主班老师', 'preschool'],
  ['宇轩', '唐', '主班老师', 'prek'],
  ['晓敏', '宋', '机动保育老师', null],
];

const NOTES = [
  '今天上午在积木区和小伙伴们一起搭了一座高塔，玩得非常开心。',
  '一起读了三本关于秋天落叶的绘本，还去户外捡树叶探索自然。',
  '今天练习用安全剪刀剪纸，全程非常专注！',
  '在感官区玩水和量杯玩了很久，探索欲满满。',
  '晨间围坐时大声唱儿歌，动作做得特别到位。',
  '下午主动帮老师给教室里的绿植浇水。',
  '用水彩画了一幅画，完成后非常有成就感。',
  '玩配对卡片游戏时，成功找出了所有配对。',
];
const PHOTO_CAPTIONS = ['积木建构时光', '户外阳光游戏', '创意美术课', '绘本故事会', '感官探索游戏', '快乐加餐时间', '音乐律动课', '小小植物管理员'];
const KUDOS_NOTES = ['主动把红色小卡车分享给小伙伴。', '热心帮好朋友拉上外套拉链。', '自己把美术桌收拾得干干净净。', '在攀爬架上坚持尝试，最终成功爬到了顶端。'];
const OBS = [
  ['语言与阅读', '能够认出自己名字中的汉字', 'developing'],
  ['数学思维', '能够按物点数至 10 以内', 'proficient'],
  ['体能运动', '能够单脚连续跳跃', 'developing'],
  ['社交与情感', '在集体游戏中懂得轮流等待', 'proficient'],
  ['认知发展', '能按颜色和大小对物品分类', 'emerging'],
  ['艺术创造', '能运用多种材料进行手工创作', 'proficient'],
];
const MENU = {
  breakfast: ['香蕉燕麦粥', '全麦华夫饼配蓝莓', '原味酸奶与坚果麦片', '嫩炒鸡蛋配全麦吐司', '牛奶泡麦片配蜜桃丁'],
  amSnack: ['苹果片配奶酪块', '全麦饼干配鹰嘴豆泥', '鲜橙瓣', '香蕉与温牛奶', '黄瓜条配全麦饼'],
  lunch: ['香菇鸡肉焖饭配青豆', '火鸡肉三明治配胡萝卜条', '番茄肉酱意面配西兰花', '芝士蔬菜卷饼', '田园蔬菜汤配烤芝士吐司'],
  pmSnack: ['蝴蝶酥饼干配牛奶', '时令莓果拌酸奶', '芹菜棒配葵花籽酱', '全麦消化饼配牛奶', '哈密瓜果切'],
};

/** A simple, flat illustration standing in for a classroom photo. */
function demoPhotoSVG(r, caption) {
  const palettes = [
    ['#f4e3c1', '#e07a5f', '#3d405b', '#81b29a', '#f2cc8f'],
    ['#dbeafe', '#2563eb', '#f59e0b', '#10b981', '#ef4444'],
    ['#fce7f3', '#db2777', '#7c3aed', '#facc15', '#14b8a6'],
    ['#ecfccb', '#65a30d', '#0ea5e9', '#f97316', '#a855f7'],
  ];
  const p = palettes[Math.floor(r() * palettes.length)];
  const shapes = [];
  for (let i = 0; i < 9; i++) {
    const x = Math.round(r() * 560 + 20);
    const y = Math.round(r() * 300 + 60);
    const s = Math.round(r() * 70 + 30);
    const c = p[1 + Math.floor(r() * 4)];
    const kind = Math.floor(r() * 3);
    if (kind === 0) shapes.push(`<circle cx="${x}" cy="${y}" r="${s / 2}" fill="${c}"/>`);
    else if (kind === 1) shapes.push(`<rect x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" rx="8" fill="${c}" transform="rotate(${Math.round(r() * 40 - 20)} ${x} ${y})"/>`);
    else shapes.push(`<path d="M${x} ${y - s / 2} L${x + s / 2} ${y + s / 2} L${x - s / 2} ${y + s / 2} Z" fill="${c}"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 440" width="640" height="440"><rect width="640" height="440" fill="${p[0]}"/><rect y="360" width="640" height="80" fill="${p[3]}" opacity=".35"/>${shapes.join('')}<text x="24" y="416" font-family="system-ui, sans-serif" font-size="26" font-weight="700" fill="${p[2]}">${caption}</text></svg>`;
}

/** A local wall-clock time on a day, as a UTC ISO timestamp. */
const iso = (day, hhmm) => {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).toISOString();
};

const personLabel = (g) => `${g.lastName}${g.firstName}`;

export function buildSampleData(today, { now = new Date() } = {}) {
  const r = rng(Number(today.replace(/-/g, '')) % 100000);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const between = (a, b) => a + Math.floor(r() * (b - a + 1));
  const nowMin = today === `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` ? now.getHours() * 60 + now.getMinutes() : 24 * 60;
  let seq = 0;
  const id = (p) => `${p}${(++seq).toString(36).padStart(4, '0')}`;

  const settings = mergeSettings(defaultSettings(), {
    school: { name: '青禾托育园', phone: '0571-8855-0142', email: '0571@qinghe.cn', website: 'qinghe.cn', address: '杭州市西湖区文三路 418 号', licenseNumber: 'TY-204517' },
    currency: 'CNY',
    weekStart: 1,
    hours: { open: '07:00', close: '18:00' },
    onboarded: true,
    kioskPinHash: '',
  });

  const rooms = ROOMS.map((rm, i) => ({ id: `room-${rm.key}`, name: rm.name, ageRange: rm.ageRange, ratio: rm.ratio, capacity: rm.capacity, color: rm.color, order: i }));
  const roomByKey = Object.fromEntries(ROOMS.map((rm) => [rm.key, `room-${rm.key}`]));

  const pins = [];
  const staff = STAFF.map(([firstName, lastName, title, roomKey], i) => {
    const pin = newPin(pins);
    pins.push(pin);
    const certExp = i === 5 ? addDays(today, 12) : i === 7 ? addDays(today, -4) : addMonths(today, between(3, 20));
    return {
      id: `staff-${i + 1}`,
      firstName,
      lastName,
      title,
      email: `10${i + 1}@qinghe.cn`,
      phone: `138-0571-0${100 + i * 7}`,
      roomIds: roomKey ? [roomByKey[roomKey]] : [],
      hireDate: addMonths(today, -between(4, 60)),
      certifications: [
        { name: '婴幼儿心肺复苏与急救证书', expires: certExp },
        ...(i < 3 ? [{ name: '学前教育/保育师资格证', expires: addMonths(today, between(8, 30)) }] : []),
      ],
      pin,
      active: true,
    };
  });

  // Children, with families. A few sibling pairs share parents.
  const students = [];
  const guardians = [];
  const usedNames = new Set();
  let fi = 0;
  let mailSeq = 2001;
  const families = [];
  for (const rm of ROOMS) {
    for (let k = 0; k < ROOM_COUNTS[rm.key]; k++) {
      let first;
      do first = FIRST[fi++ % FIRST.length];
      while (usedNames.has(first) && fi < 200);
      usedNames.add(first);
      const months = between(rm.months[0], rm.months[1]);
      const bdate = addDays(addMonths(today, -months), -between(0, 27));
      const sibling = families.length > 4 && r() < 0.12 ? pick(families.slice(0, families.length - 1)) : null;
      const lastName = sibling ? sibling.lastName : pick(LAST);
      const sid = id('stu');
      const allergy = r() < 0.18 ? pick(['花生', '坚果', '乳制品', '鸡蛋', '草莓']) : '';
      students.push({
        id: sid,
        firstName: first,
        lastName,
        preferredName: '',
        birthday: bdate,
        gender: r() < 0.5 ? '女' : '男',
        status: 'active',
        roomId: roomByKey[rm.key],
        startDate: (() => {
          // Not before the room's youngest age (six weeks old).
          const start = addMonths(today, -between(2, 18));
          return start < addDays(bdate, 42) ? addDays(bdate, 42) : start;
        })(),
        allergies: allergy,
        medications: allergy === '花生' ? '园所医务室备有儿童抗过敏药' : '',
        dietary: r() < 0.08 ? '素食偏好' : '',
        conditions: r() < 0.06 ? '轻度哮喘，按需使用吸入剂' : '',
        doctor: { name: `${pick(LAST)}医生`, phone: `0571-8855-0${between(300, 399)}` },
        address: `杭州市西湖区${pick(['文一路', '文二路', '学院路', '古墩路', '西溪路', '紫荆花路'])}${between(10, 299)}号`,
        staffNotes: r() < 0.2 ? pick(['午睡时轻拍背部更容易入睡。', '环节过渡时需要提前两分钟提醒。', '特别喜欢小卡车，早上入园时很管用。']) : '',
        plans: [{ planId: r() < 0.15 ? 'plan-parttime' : ROOM_PLAN[rm.key] }, ...(rm.key === 'preschool' || rm.key === 'prek' ? (r() < 0.4 ? [{ planId: 'plan-enrichment' }] : []) : [])],
        schedule: [1, 2, 3, 4, 5],
        immunizations: rm.key === 'infants' ? [{ vaccine: '乙肝疫苗', date: bdate }, { vaccine: '百白破 (DTaP)', date: addMonths(bdate, 2) }] : [{ vaccine: '麻腮风疫苗 (MMR)', date: addMonths(bdate, 12) }, { vaccine: '百白破 (DTaP)', date: addMonths(bdate, 2) }],
        photo: null,
      });
      if (sibling) {
        for (const g of guardians.filter((g) => g.familyKey === sibling.key)) g.studentIds.push(sid);
        sibling.studentIds.push(sid);
        continue;
      }
      const key = `fam${families.length}`;
      const fam = { key, lastName, studentIds: [sid] };
      families.push(fam);
      const two = r() < 0.8;
      const motherFirst = pick(ADULT_F);
      const fatherFirst = pick(ADULT_M);
      const mk = (firstName, relation, primary) => ({
        id: id('gdn'),
        familyKey: key,
        firstName,
        lastName,
        relation,
        email: `${mailSeq++}@qinghe.cn`,
        phone: `139-0571-0${between(400, 899)}`,
        studentIds: [sid],
        canPickup: true,
        emergency: true,
        primary,
        billing: primary,
        pin: newPin([...pins, ...guardians.map((g) => g.pin)]),
      });
      guardians.push(mk(motherFirst, two ? '母亲' : pick(['母亲', '家长']), true));
      if (two) guardians.push(mk(fatherFirst, '父亲', false));
      if (r() < 0.35) guardians.push({ ...mk(pick([...ADULT_F, ...ADULT_M]), '祖父母/外祖父母', false), lastName: pick(LAST), billing: false, emergency: true });
    }
  }
  for (const g of guardians) delete g.familyKey;

  // Waitlist and inquiries.
  for (const [first, months, status] of [['糖糖', 8, 'waitlist'], ['豆豆', 20, 'waitlist'], ['朵朵', 40, 'inquiry']]) {
    const lastName = pick(LAST);
    const sid = id('stu');
    students.push({
      id: sid,
      firstName: first,
      lastName,
      birthday: addMonths(today, -months),
      status,
      roomId: months < 12 ? roomByKey.infants : months < 31 ? roomByKey.toddlers : roomByKey.preschool,
      inquiry: { firstContact: addDays(today, -between(10, 60)), toured: status === 'waitlist' ? addDays(today, -between(3, 9)) : '', desiredStart: addMonths(today, between(1, 4)), source: pick(['朋友推荐', '官网咨询', '路过到访']), notes: '' },
      plans: [],
      schedule: [1, 2, 3, 4, 5],
    });
    guardians.push({ id: id('gdn'), firstName: pick(ADULT_F), lastName, relation: '母亲', email: `${mailSeq++}@qinghe.cn`, phone: `139-0571-0${between(400, 899)}`, studentIds: [sid], canPickup: true, emergency: true, primary: true, billing: true });
  }

  const active = students.filter((s) => s.status === 'active');
  const guardiansOf = (sid) => guardians.filter((g) => g.studentIds.includes(sid));

  // School days: the last two weeks of weekdays plus today.
  const days = [];
  for (let d = addDays(today, -15); d <= today; d = addDays(d, 1)) if (weekday(d) !== 0 && weekday(d) !== 6) days.push(d);

  const collections = {
    rooms,
    staff,
    students,
    guardians,
    plans: PLANS,
    events: [],
    menus: [],
    invoices: [],
    payments: [],
    announcements: [],
    threads: [],
  };
  const files = [];
  const put = (name, rec) => (collections[name] ||= []).push(rec);

  // ---- Attendance and activities -----------------------------------------
  const roomStaff = Object.fromEntries(rooms.map((rm) => [rm.id, staff.filter((s) => s.roomIds.includes(rm.id))]));
  for (const day of days) {
    const isToday = day === today;
    const att = partition('attendance', day);
    const act = partition('activities', day);
    // Staff clock in first.
    for (const m of staff) {
      if (r() < 0.06 && !isToday) continue;
      const inMin = between(6 * 60 + 40, 8 * 60 + 30);
      if (isToday && inMin > nowMin) continue;
      const outMin = between(15 * 60, 18 * 60 + 5);
      const roomId = m.roomIds[0] || pick(rooms).id;
      const events = [{ type: 'in', at: minutesToTime(inMin), roomId, by: '签到终端' }];
      if (!isToday || outMin <= nowMin) events.push({ type: 'out', at: minutesToTime(outMin), roomId, by: '签到终端' });
      put(att, { id: `t-${m.id}`, kind: 'staff', staffId: m.id, roomId, events, createdAt: iso(day, '07:00'), updatedAt: iso(day, '07:00') });
    }
    for (const s of active) {
      const rr = r();
      const fam = guardiansOf(s.id);
      if (rr < 0.07) {
        put(att, { id: `s-${s.id}`, kind: 'student', studentId: s.id, roomId: s.roomId, events: [], absent: { reason: pick(['生病', '休假/出行', '就医/预约']), by: fam[0] ? personLabel(fam[0]) : '', at: '07:10', byFamily: true }, createdAt: iso(day, '07:10'), updatedAt: iso(day, '07:10') });
        continue;
      }
      const inMin = between(7 * 60 + 5, 9 * 60 + 15);
      if (isToday && inMin > nowMin) continue;
      const outMin = between(15 * 60 + 15, 17 * 60 + 50);
      const dropper = pick(fam) || null;
      const events = [{ type: 'in', at: minutesToTime(inMin), roomId: s.roomId, by: personLabel(pick(roomStaff[s.roomId] || staff)), person: dropper ? personLabel(dropper) : '' }];
      if (!isToday || outMin <= nowMin) events.push({ type: 'out', at: minutesToTime(outMin), roomId: s.roomId, by: personLabel(pick(roomStaff[s.roomId] || staff)), person: dropper ? personLabel(pick(fam)) : '' });
      put(att, { id: `s-${s.id}`, kind: 'student', studentId: s.id, roomId: s.roomId, events, absent: null, createdAt: iso(day, minutesToTime(inMin)), updatedAt: iso(day, minutesToTime(inMin)) });

      // Activities through the day.
      const teacher = pick(roomStaff[s.roomId]?.length ? roomStaff[s.roomId] : staff);
      const by = personLabel(teacher);
      const room = rooms.find((x) => x.id === s.roomId);
      const infant = room.id === roomByKey.infants;
      const small = infant || room.id === roomByKey.toddlers;
      const log = (atMin, type, details = {}, extra = {}) => {
        if (atMin < inMin || atMin > outMin || (isToday && atMin > nowMin)) return;
        const at = minutesToTime(atMin);
        put(act, { id: id('act'), type, studentId: s.id, roomId: s.roomId, day, at, details, by, byId: teacher.id, ...extra, createdAt: iso(day, at), updatedAt: iso(day, at) });
      };
      if (infant) {
        for (const t of [8 * 60 + 30, 11 * 60, 13 * 60 + 30, 16 * 60]) log(t + between(-15, 15), 'meal', { kind: 'bottle', amount: String(between(100, 180)), unit: 'ml', contents: pick(['配方奶', '母乳']) });
        // A nap that ends after now today is still going.
        const nap = (atMin, start, endMin) => log(atMin, 'nap', isToday && endMin > nowMin ? { start } : { start, end: minutesToTime(endMin) });
        nap(between(9 * 60 + 30, 10 * 60), '09:40', (10 + between(0, 1)) * 60 + between(10, 50));
        nap(between(13 * 60, 13 * 60 + 20), '13:00', 14 * 60 + between(10, 55));
      } else {
        log(between(8 * 60, 8 * 60 + 25), 'meal', { kind: 'food', meal: '早餐', amount: pick(['all', 'most', 'some']), items: pick(MENU.breakfast) });
        log(between(11 * 60 + 30, 11 * 60 + 50), 'meal', { kind: 'food', meal: '午餐', amount: pick(['all', 'most', 'most', 'some', 'none']), items: pick(MENU.lunch) });
        log(between(15 * 60, 15 * 60 + 20), 'meal', { kind: 'food', meal: '下午加餐', amount: pick(['all', 'most']), items: pick(MENU.pmSnack) });
        const napStart = between(12 * 60 + 25, 12 * 60 + 45);
        const napEnd = napStart + between(50, 120);
        if (!isToday || napEnd <= nowMin) log(napStart, 'nap', { start: minutesToTime(napStart), end: minutesToTime(napEnd) });
        else log(napStart, 'nap', { start: minutesToTime(napStart) });
      }
      if (small) for (const t of [9 * 60 + 45, 12 * 60 + 15, 15 * 60 + 30]) log(t + between(-10, 10), 'toilet', { kind: infant || r() < 0.6 ? 'diaper' : 'potty', wet: true, bm: r() < 0.3 || undefined });
      else if (r() < 0.4) log(between(10 * 60, 14 * 60), 'toilet', { kind: 'potty', wet: true });
      if (r() < 0.5) log(between(9 * 60 + 45, 10 * 60 + 45), 'note', {}, { note: pick(NOTES) });
      if (r() < 0.22) log(between(10 * 60, 16 * 60), 'kudos', { category: pick(['友善待人', '乐于分享', '热心助人', '坚持不懈']) }, { note: pick(KUDOS_NOTES) });
      if (!infant && r() < 0.18) {
        const [domain, skill, level] = pick(OBS);
        log(between(9 * 60 + 30, 15 * 60), 'observation', { domain, skill, level }, { note: '区域活动期间观察记录。', staffOnly: r() < 0.3 || undefined });
      }
      if (r() < 0.12) log(between(8 * 60 + 15, 16 * 60), 'mood', { mood: pick(['happy', 'calm', 'energetic', 'tired']) });
    }

    // Group photos: one or two per room per day, shared by several children.
    for (const room of rooms) {
      const count = between(0, 2);
      for (let k = 0; k < count; k++) {
        const atMin = between(9 * 60 + 30, 15 * 60 + 40);
        if (isToday && atMin > nowMin) continue;
        const kids = active.filter((s) => s.roomId === room.id && r() < 0.45).slice(0, 5);
        if (!kids.length) continue;
        const caption = pick(PHOTO_CAPTIONS);
        const fileId = id('img');
        const path = `media/${day.slice(0, 7)}/${fileId}-photo.svg`;
        files.push({ path, svg: demoPhotoSVG(r, caption) });
        const media = [{ id: fileId, name: `${caption}.svg`, type: 'image/svg+xml', size: 4000, path, w: 640, h: 440 }];
        const at = minutesToTime(atMin);
        const teacher = pick(roomStaff[room.id]?.length ? roomStaff[room.id] : staff);
        const groupId = id('grp');
        for (const s of kids) put(partition('activities', day), { id: id('act'), type: 'photo', studentId: s.id, roomId: room.id, day, at, note: `${room.name} · ${caption}`, media, by: personLabel(teacher), byId: teacher.id, groupId, createdAt: iso(day, at), updatedAt: iso(day, at) });
      }
    }
  }

  // A small incident earlier this week, shared with the family.
  const incidentKid = active.find((s) => s.roomId === roomByKey.toddlers);
  if (incidentKid && days.length > 2) {
    const day = days[days.length - 3];
    put(partition('activities', day), { id: id('act'), type: 'incident', studentId: incidentKid.id, roomId: incidentKid.roomId, day, at: '10:20', details: { kind: '磕碰/淤青', location: '户外操场', action: '已冰敷 5 分钟，安抚后情绪稳定并恢复正常玩耍。', notified: '已致电家长告知' }, note: '在滑梯旁不小心滑倒蹭到了膝盖，未破皮。', by: '苏雨薇', byId: 'staff-5', createdAt: iso(day, '10:20'), updatedAt: iso(day, '10:20') });
  }

  // ---- Billing: two months of statements ---------------------------------
  let invNo = 1001;
  const months = [startOfMonth(addMonths(today, -1)), startOfMonth(today)];
  for (const s of active) {
    for (const m of months) {
      const items = s.plans
        .map((sp) => PLANS.find((p) => p.id === sp.planId))
        .filter(Boolean)
        .map((p) => ({ id: id('li'), description: `${p.name}（${new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleString('zh-CN', { month: 'long', year: 'numeric' })}）`, amountCents: p.frequency === 'weekly' ? p.amountCents * 4 : p.amountCents, qty: 1 }));
      if (!items.length) continue;
      const due = addDays(m, 5);
      const inv = { id: id('inv'), number: invNo++, studentId: s.id, issueDate: addDays(m, -3), dueDate: due, period: `monthly:${m.slice(0, 7)}`, items, status: 'open', createdAt: iso(m, '09:00'), updatedAt: iso(m, '09:00') };
      collections.invoices.push(inv);
      const total = items.reduce((a, it) => a + it.amountCents, 0);
      const current = m === months[1];
      const roll = r();
      // Most families pay on time; a few are late or partial.
      if (!current || (due <= today && roll < 0.92)) {
        if (roll < 0.04 && !current) continue;
        const amount = roll > 0.92 ? Math.round(total / 2) : total;
        collections.payments.push({ id: id('pay'), studentId: s.id, amountCents: amount, date: addDays(due, -between(0, 6)), method: pick(['card', 'bank', 'bank', 'check']), reference: roll > 0.5 ? `#${between(1000, 9999)}` : '', kind: 'payment', createdAt: iso(due, '12:00'), updatedAt: iso(due, '12:00') });
      }
    }
  }
  const subsidyKid = active[3];
  if (subsidyKid) collections.payments.push({ id: id('pay'), studentId: subsidyKid.id, amountCents: 40000, date: addDays(today, -9), method: 'subsidy', reference: '普惠托育补贴', kind: 'payment', createdAt: iso(addDays(today, -9), '12:00'), updatedAt: iso(addDays(today, -9), '12:00') });
  settings.numbering.invoice = invNo;

  // ---- Calendar, menus, announcements ------------------------------------
  const ev = (title, date, extra = {}) => collections.events.push({ id: id('evt'), title, date, allDay: true, kind: 'event', roomIds: [], ...extra });
  ev('园所拍照日', addDays(today, 3), { description: '上午进行个人写真拍摄，10:30 拍摄班级合影。' });
  ev('秋日农场采摘活动', addDays(today, 9), { roomIds: [roomByKey.preschool, roomByKey.prek], allDay: false, start: '09:30', end: '12:00', description: '请于周五前提交活动同意书，并为孩子准备防滑运动鞋。' });
  ev('一对一家长面谈日', addDays(today, 16), { description: '请与主班老师预约 20 分钟成长沟通时段。' });
  ev('闭园：教职工教研培训日', addDays(today, 23), { kind: 'closure' });
  ev('消防安全疏散演练', addDays(today, -2), { allDay: false, start: '10:00', end: '10:15', description: '全园各班级联合疏散演练。' });
  // 元旦或法定节假日示例
  const newYear = (year) => `${year + 1}-01-01`;
  const year = Number(today.slice(0, 4));
  ev('闭园：元旦假期', newYear(year), { kind: 'closure' });

  for (const w of [startOfWeek(today, 1), addDays(startOfWeek(today, 1), 7)]) {
    const daysOut = {};
    for (let i = 0; i < 5; i++) daysOut[i + 1] = { breakfast: MENU.breakfast[(i + (w > today ? 2 : 0)) % 5], amSnack: MENU.amSnack[(i + 1) % 5], lunch: MENU.lunch[(i + (w > today ? 3 : 0)) % 5], pmSnack: MENU.pmSnack[(i + 2) % 5] };
    collections.menus.push({ id: w, weekStart: w, days: daysOut, notes: '每餐均提供温热饮品或牛奶；对特定食材过敏的幼儿将提供专属替代餐点。' });
  }

  collections.announcements.push(
    { id: id('ann'), title: '本周三为全园拍照日', body: '专业摄影师将于本周三来园拍摄。个人写真于 8:30 开始，请家长尽量按时送园。选片通知单已放入幼儿个人储物柜中。', roomIds: [], author: '沈婉茹', at: iso(addDays(today, -1), '16:05'), pinned: true },
    { id: id('ann'), title: '降温添衣温馨提示', body: '近期早晚温差较大，只要天气适宜我们仍会安排户外活动，请为孩子准备保暖外套、帽子，并在衣物上写好姓名。', roomIds: [], author: '沈婉茹', at: iso(addDays(today, -4), '15:30') },
    { id: id('ann'), title: '探索小班：请带一片树叶', body: '下周我们将开展落叶拼贴画手工课，请家长周末带孩子散步时一起收集一片形状有趣的树叶带到幼儿园。', roomIds: [roomByKey.preschool], author: '陆清雅', at: iso(addDays(today, -2), '14:10') },
  );

  // ---- Conversations ----------------------------------------------------
  const convos = [
    [['family', '老师早安！昨晚孩子睡得不太踏实，今天上午可能会有点犯困。'], ['staff', '收到，谢谢家长告知！如果上午看到孩子有困意，我们会提前安排小睡。'], ['staff', '今天午睡了快两个小时，醒来精神很好，也很开心。']],
    [['staff', '家长您好，孩子储物柜里的纸尿裤快用完啦，明天方便带一包过来吗？'], ['family', '好的没问题，明天早上带过去，谢谢老师提醒！']],
    [['family', '今天下午四点半左右由外婆来接孩子。'], ['staff', '好的，外婆已经在授权接送名单里了，我们做好交接准备。']],
    [['staff', '今天孩子画了一幅特别棒的水彩画，正在作品墙上晾干，接园时可以一起欣赏哦。']],
    [['family', '请问秋游活动同意书是这周交吗？'], ['staff', '是的，周五前交给主班老师即可。签到台旁边也备有空白表格。'], ['family', '好的，今天接娃时顺便拿一张。']],
  ];
  convos.forEach((msgs, i) => {
    const s = active[(i * 7 + 2) % active.length];
    const fam = guardiansOf(s.id)[0];
    const teacher = roomStaff[s.roomId]?.[0] || staff[0];
    let at = null;
    const name = partition('messages', s.id);
    msgs.forEach(([from, text], k) => {
      const day = addDays(today, -(msgs.length - k) + (i % 2 ? 0 : -1));
      const t = `${pad(8 + k * 2 + (i % 3))}:${pad((i * 13 + k * 7) % 60)}`;
      at = iso(day, t);
      put(name, { id: id('msg'), studentId: s.id, at, from, author: from === 'staff' ? personLabel(teacher) : personLabel(fam), text, createdAt: at, updatedAt: at });
    });
    const last = msgs[msgs.length - 1];
    collections.threads.push({ id: s.id, lastAt: at, lastText: last[1].slice(0, 140), lastFrom: last[0], lastAuthor: last[0] === 'staff' ? personLabel(teacher) : personLabel(fam), staffReadAt: i === 4 ? null : at, familyReadAt: {} });
  });

  // The family the demo previews: one with a conversation and a photo-rich day.
  const demoFamily = guardians.find((g) => g.studentIds.includes(active[(4 * 7 + 2) % active.length].id) && g.primary) || guardians[0];

  return { settings, collections, files, demoFamily: { guardianId: demoFamily.id, studentIds: demoFamily.studentIds } };
}

