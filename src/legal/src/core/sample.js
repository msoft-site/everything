/**
 * A realistic sample firm for the signed-out demo and for "Load sample data"
 * in settings. Deterministic (seeded) and anchored to `today`, so the demo
 * always has fresh time entries, upcoming hearings, and overdue bills.
 * Every person and company here is fictional.
 */
import { defaultSettings } from './settings.js';
import { addDays, startOfWeek, weekday, minutesToTime } from './dates.js';
import { displayNumber } from './matters.js';
import { activityAmount, lineFromActivity, billTotals } from './finance.js';
import { roundUpMinutes } from './duration.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const USERS = [
  ['u-hartley', '林婉清', 'lawyer', 42500, '#2a5bd7', 100, 'linwanqing'],
  ['u-okafor', '陈致远', 'lawyer', 32500, '#0f7b6c', 120, 'chenzhiyuan'],
  ['u-reyes', '苏明月', 'lawyer', 29500, '#7a3fc2', 120, 'sumingyue'],
  ['u-lindqvist', '周子轩', 'paralegal', 14500, '#b4441c', 110, 'zhouzixuan'],
  ['u-chen', '吴思琪', 'paralegal', 13500, '#b0306a', 100, 'wusiqi'],
  ['u-baptiste', '郑浩然', 'assistant', 9500, '#4b6b16', 60, 'zhenghaoran'],
];

const PEOPLE = [
  ['雨晴', '罗', 'luo.yuqing@example.com', '138-0201-4410', '朝阳区建国路 418 号', '北京', '北京市', '100022'],
  ['明哲', '白', 'bai.mingzhe@example.com', '138-0201-8832', '海淀区中关村大街 72 号', '北京', '北京市', '100080'],
  ['静雯', '中村', 'zhongcun.jingwen@example.com', '139-0340-1187', '浦东新区陆家嘴环路 1290 号 4 室', '上海', '上海市', '200120'],
  ['志强', '哈达德', 'hadade.zhiqiang@example.com', '139-0340-7720', '西城区金融大街 55 号', '北京', '北京市', '100033'],
  ['佳宁', '贝内代蒂', 'beineidaidi.jianing@example.com', '137-0410-2251', '徐汇区衡山路 9 号', '上海', '上海市', '200031'],
  ['建军', '格兰特', 'gelante.jianjun@example.com', '137-0410-6619', '静安区南京西路 301 号', '上海', '上海市', '200041'],
  ['欣怡', '欧阳', 'ouyang.xinyi@example.com', '136-0512-3398', '东城区王府井大街 88 号', '北京', '北京市', '100006'],
  ['文博', '何', 'he.wenbo@example.com', '136-0512-9045', '黄浦区淮海中路 640 号', '上海', '上海市', '200020'],
  ['淑芬', '马', 'ma.shufen@example.com', '135-0623-1174', '滨海新区海滨大道 17 号', '天津', '天津市', '300450'],
  ['嘉诚', '卡普尔', 'kapuer.jiacheng@example.com', '135-0623-5530', '朝阳区光华路 2045 号', '北京', '北京市', '100020'],
  ['晓彤', '方', 'fang.xiaotong@example.com', '134-0734-2286', '长宁区虹桥路 5 号', '上海', '上海市', '200336'],
  ['国华', '沈', 'shen.guohua@example.com', '134-0734-8812', '南山区科技园南路 930 号', '深圳', '广东省', '518057'],
  ['雅琴', '裴', 'pei.yaqin@example.com', '133-0845-0193', '朝阳区东三环中路 44 号', '北京', '北京市', '100020'],
  ['德海', '安', 'an.dehai@example.com', '133-0845-6627', '西湖区文三路 1200 号', '杭州', '浙江省', '310012'],
  ['美琳', '田', 'tian.meilin@example.com', '132-0956-3341', '福田区深南大道 77 号', '深圳', '广东省', '518038'],
  ['宇航', '布伦南', 'bulunnan.yuhang@example.com', '132-0956-7708', '海淀区知春路 310 号', '北京', '北京市', '100086'],
];

const COMPANIES = [
  ['北风物流有限公司', 'legal@northwind.example.com', '010-6600-1000', '朝阳区商务中心 1 号', '北京', '北京市', '100020'],
  ['蓝鳍软件股份有限公司', 'counsel@bluefin.example.com', '021-6600-2200', '浦东新区创新大道 480 号', '上海', '上海市', '201203'],
  ['港湾置业有限公司', 'office@harborline.example.com', '022-6600-3300', '滨海新区码头大道 22 号', '天津', '天津市', '300452'],
  ['铜叶烘焙有限公司', 'hello@copperleaf.example.com', '010-6600-4400', '东城区东直门广场 15 号', '北京', '北京市', '100027'],
  ['巅峰互助保险有限公司', 'claims@summitmutual.example.com', '021-6600-5500', '浦东新区银城中路 900 号', '上海', '上海市', '200120'],
  ['灰石派克律师事务所', 'info@greystonepike.example.com', '010-6600-6600', '西城区法院街 400 号 12 室', '北京', '北京市', '100032'],
];

// [client index (P = person, C = company), description, practice area, stage, status, responsible, method, extra]
const MATTERS = [
  ['P0', '罗雨晴诉隼鹰汽车产品责任纠纷案', 'pa-pi', 'st-investigation', 'open', 'u-hartley', 'contingency', { contingencyPct: 33, sol: 21 }],
  ['P1', '白明哲遗产规划与可撤销信托设立', 'pa-estate', 'st-active', 'open', 'u-reyes', 'flat', { flatFeeCents: 350000 }],
  ['C0', '北风物流主服务协议（MSA）起草与谈判', 'pa-corp', 'st-negotiation', 'open', 'u-okafor', 'hourly', { budgetCents: 1800000 }],
  ['P2', '中村静雯离婚及财产分割案', 'pa-family', 'st-active', 'open', 'u-reyes', 'hourly', { trustMin: 250000 }],
  ['C1', '蓝鳍软件商标组合注册与维权', 'pa-ip', 'st-active', 'open', 'u-okafor', 'hourly', {}],
  ['P3', '哈达德违法解除劳动合同争议案', 'pa-emp', 'st-investigation', 'open', 'u-hartley', 'hourly', { sol: 74, trustMin: 300000 }],
  ['C2', '港湾置业码头商业租赁合同纠纷案', 'pa-lit', 'st-active', 'open', 'u-hartley', 'hourly', { budgetCents: 2500000 }],
  ['P4', '贝内代蒂衡山路 9 号住宅购置法律服务', 'pa-re', 'st-closing', 'open', 'u-okafor', 'flat', { flatFeeCents: 180000 }],
  ['P5', '格兰特危险驾驶罪刑事辩护', 'pa-crim', 'st-active', 'open', 'u-hartley', 'flat', { flatFeeCents: 450000 }],
  ['P6', '欧阳欣怡亲属团聚签证申请', 'pa-imm', 'st-intake', 'pending', 'u-reyes', 'flat', { flatFeeCents: 220000 }],
  ['C3', '铜叶烘焙商用厨房租赁协议审阅', 'pa-re', 'st-active', 'open', 'u-okafor', 'hourly', {}],
  ['P7', '何文博诉巅峰保险理赔违约纠纷案', 'pa-lit', 'st-intake', 'open', 'u-hartley', 'contingency', { contingencyPct: 30, sol: 12 }],
  ['P8', '马淑芬监护权指定申请案', 'pa-family', 'st-active', 'open', 'u-reyes', 'hourly', {}],
  ['P9', '卡普尔有限责任公司设立及章程起草', 'pa-corp', 'st-closing', 'open', 'u-okafor', 'flat', { flatFeeCents: 150000 }],
  ['P10', '方晓彤湖畔购物中心滑倒人身损害赔偿案', 'pa-pi', 'st-negotiation', 'open', 'u-hartley', 'contingency', { contingencyPct: 33, sol: 140 }],
  ['P11', '沈国华工伤认定行政复议与申诉案', 'pa-emp', 'st-active', 'open', 'u-reyes', 'hourly', {}],
  ['P12', '裴雅琴遗嘱及授权委托书起草', 'pa-estate', 'st-closing', 'closed', 'u-reyes', 'flat', { flatFeeCents: 120000 }],
  ['P13', '安德海不动产相邻权与地界纠纷案', 'pa-re', 'st-active', 'open', 'u-okafor', 'hourly', { trustMin: 200000 }],
  ['P14', '田美琳工作签证（H-1B）雇主转换申请', 'pa-imm', 'st-active', 'open', 'u-reyes', 'flat', { flatFeeCents: 280000 }],
  ['C1', '蓝鳍软件员工股权激励计划设计', 'pa-corp', 'st-intake', 'pending', 'u-okafor', 'hourly', {}],
  ['P15', '布伦南房屋租赁纠纷应诉代理', 'pa-lit', 'st-active', 'open', 'u-hartley', 'hourly', {}],
  ['C0', '北风物流仓库工伤事故应诉抗辩', 'pa-pi', 'st-investigation', 'open', 'u-hartley', 'hourly', { trustMin: 500000 }],
];

const WORK = {
  'pa-pi': [
    '审阅病历资料及医疗费用清单',
    '起草致保险公司的索赔函',
    '与委托人面谈核实事故经过时间线',
    '调取事故认定书及证人证言',
    '分析涉案产品召回公告与技术报告',
    '与主治医师电话沟通伤情评估',
  ],
  'pa-estate': [
    '起草可撤销生前信托协议草案',
    '拟定补充遗嘱及资产归集条款',
    '与委托人会谈核对资产清单',
    '编制账户资金注入与过户指引',
    '修订持久授权委托书条款',
  ],
  'pa-corp': [
    '修订赔偿条款及责任上限约定',
    '与对方律师电话沟通付款条件',
    '起草主服务协议（MSA）修订稿',
    '审阅数据处理与隐私保护附录',
    '编制交割清单及签字文件包',
  ],
  'pa-family': [
    '编制夫妻共同财产申报表',
    '起草子女抚养与探望方案',
    '准备婚家调解会议陈述材料',
    '就抚养费标准与对方律师往来函件',
    '核查双方纳税记录及工资流水',
  ],
  'pa-ip': ['商标近似检索与可注册性分析', '起草商标审查意见答复书', '登记续展期限与监测节点', '起草知识产权侵权警告函'],
  'pa-emp': ['审阅员工人事档案与解除通知书', '起草劳动仲裁申请书', '检索违法解除及赔偿金司法判例', '辅导委托人准备庭审质证与陈述'],
  'pa-lit': [
    '起草答辩状及抗辩意见',
    '编制证据目录与调查取证申请',
    '审阅对方提交的证据材料',
    '就租赁合同条款解释开展法律检索',
    '起草简易判决/驳回起诉申请书',
    '出席庭前会议及案件管理会',
  ],
  'pa-re': ['审阅产权核查报告及权利负担清单', '起草租赁合同补充协议', '协调资金监管方推进交割手续', '核查测绘报告及地役权约定'],
  'pa-crim': ['审阅卷宗、侦查笔录及执法记录仪视频', '研究非法证据排除申请要点', '出席提讯及程序听证会', '与公诉机关沟通量刑建议'],
  'pa-imm': ['准备签证申请表格及支持性证明材料', '核对公证文件及翻译件准确性', '与委托人面谈核实申请资格条件'],
};

const EXPENSES = [
  ['ac-filing', '法院案件受理费', 43500],
  ['ac-courier', '寄送对方律师法律文书快递费', 4500],
  ['ac-copies', '证据卷宗复印与装订费', 6800],
  ['ac-mileage', '前往法院差旅交通费', 3900],
  ['ac-expert', '病历资料调取与专家咨询费', 12500],
];

const TASKS = [
  ['登记答辩及举证截止日期', 'high'],
  ['发送委托代理协议供客户签署', 'normal'],
  ['收集已签署的病历调取授权书', 'normal'],
  ['整理证人名单及出庭申请', 'high'],
  ['跟进尚未回复的证据交换请求', 'normal'],
  ['与委托人讨论对方和解方案', 'high'],
  ['申请调取房产登记核证副本', 'low'],
  ['向委托人发送案件进展周报邮件', 'normal'],
  ['与各方确认调解会议时间', 'normal'],
  ['提交送达回证至法院立案庭', 'high'],
  ['向医院索取最新医疗费用账单', 'normal'],
  ['整理归档结案交割卷宗', 'low'],
];

export function buildSampleData(today) {
  const r = rng(20261012);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const settings = defaultSettings();
  settings.firm = {
    ...settings.firm,
    name: '林陈苏律师事务所',
    phone: '010-6600-0100',
    email: 'office@lcs-law.example.com',
    website: 'lcs-law.example.com',
    street: '西城区法院街 400 号 300 室',
    city: '北京',
    region: '北京市',
    postal: '100032',
    country: '中国',
    taxId: '91110102MA00000000',
  };
  settings.onboarded = true;
  settings.numbering = { ...settings.numbering, matter: 1, bill: 1 };
  const created = `${addDays(today, -200)}T09:00:00.000Z`;

  const users = USERS.map(([id, name, role, rateCents, color, targetHours, slug]) => ({
    id,
    name,
    role,
    rateCents,
    color,
    targetHours,
    email: `${slug}@lcs-law.example.com`,
    active: true,
    createdAt: created,
  }));

  const contacts = [];
  PEOPLE.forEach(([firstName, lastName, email, phone, street, city, region, postal], i) => {
    contacts.push({
      id: `p-${i}`,
      type: 'person',
      firstName,
      lastName,
      emails: [{ address: email, type: 'personal', primary: true }],
      phones: [{ number: phone, type: 'mobile', primary: true }],
      addresses: [{ street, city, region, postal, country: '中国', type: 'home', primary: true }],
      tags: i % 5 === 0 ? ['客户推荐'] : [],
      createdAt: created,
    });
  });
  COMPANIES.forEach(([companyName, email, phone, street, city, region, postal], i) => {
    contacts.push({
      id: `c-${i}`,
      type: 'company',
      companyName,
      emails: [{ address: email, type: 'work', primary: true }],
      phones: [{ number: phone, type: 'work', primary: true }],
      addresses: [{ street, city, region, postal, country: '中国', type: 'work', primary: true }],
      tags: [],
      website: '',
      createdAt: created,
    });
  });
  // Opposing parties, counsel, and a judge, for related contacts and conflict checks.
  const extra = [
    ['x-kestrel', 'company', '隼鹰汽车制造有限公司'],
    ['x-judge', 'person', '慧敏', '杜', '主审法官', null, 'du.huimin'],
    ['x-oc1', 'person', '维克托', '宋', '灰石派克律所合伙人', 'c-5', 'song.victor'],
    ['x-oc2', 'person', '莉娅', '魏', '灰石派克律所律师', 'c-5', 'wei.leah'],
    ['x-adj', 'person', '凯文', '卢', '保险理赔专员', 'c-4', 'lu.kevin'],
    ['x-spouse', 'person', '建明', '中村', '', null, 'zhongcun.jianming'],
    ['x-expert', 'person', '英格丽', '孙', '骨科主任医师（专家证人）', null, 'sun.ingrid'],
  ];
  for (const [id, type, a, b, title, companyId, slug] of extra) {
    contacts.push(
      type === 'company'
        ? { id, type, companyName: a, emails: [], phones: [], addresses: [], tags: ['对方当事人'], createdAt: created }
        : {
            id,
            type,
            firstName: a,
            lastName: b,
            jobTitle: title || '',
            companyId: companyId || null,
            emails: [{ address: `${slug}@example.com`, type: 'work', primary: true }],
            phones: [],
            addresses: [],
            tags: [],
            createdAt: created,
          },
    );
  }
  const contactById = new Map(contacts.map((c) => [c.id, c]));

  const accounts = [
    { id: 'acct-op', name: '律所运营账户', type: 'operating', institution: '江河商业银行', last4: '4417', openingBalanceCents: 4200000, isDefault: true, createdAt: created },
    { id: 'acct-trust', name: '客户资金托管账户', type: 'trust', institution: '江河商业银行', last4: '9032', openingBalanceCents: 0, isDefault: true, createdAt: created },
  ];

  const matters = [];
  MATTERS.forEach(([ci, description, pa, stage, status, resp, method, x], i) => {
    const clientId = ci[0] === 'P' ? `p-${ci.slice(1)}` : `c-${ci.slice(1)}`;
    const number = i + 1;
    // The longest-running matters reach back about a year.
    const openDate = addDays(today, -Math.round(30 + r() * 320));
    const m = {
      id: `m-${number}`,
      number,
      clientId,
      description,
      practiceAreaId: pa,
      stageId: stage,
      status,
      openDate,
      closedDate: status === 'closed' ? addDays(today, -12) : '',
      pendingDate: status === 'pending' ? addDays(today, -3) : '',
      responsibleId: resp,
      originatingId: i % 4 === 0 ? 'u-hartley' : resp,
      staffId: pick(['u-lindqvist', 'u-chen', '']),
      clientRef: i % 3 === 0 ? `CR-${1000 + i * 7}` : '',
      location: pick(['北京', '上海', '天津', '深圳']),
      solDate: x.sol ? addDays(today, x.sol) : '',
      solSatisfied: false,
      tags: i % 4 === 1 ? ['重点案件'] : [],
      related: [],
      billing: { billable: true, method, rateCents: null, flatFeeCents: x.flatFeeCents || 0, contingencyPct: x.contingencyPct || 0, budgetCents: x.budgetCents || 0 },
      trustMinimumCents: x.trustMin || 0,
      createdAt: `${openDate}T10:00:00.000Z`,
    };
    m.displayNumber = displayNumber(number, { format: settings.numbering.format, client: contactById.get(clientId), openDate });
    matters.push(m);
  });
  matters[0].related = [
    { id: 'rel-1', contactId: 'x-kestrel', relationship: '对方当事人' },
    { id: 'rel-2', contactId: 'x-expert', relationship: '专家证人' },
  ];
  matters[3].related = [{ id: 'rel-3', contactId: 'x-spouse', relationship: '对方当事人' }];
  matters[6].related = [
    { id: 'rel-4', contactId: 'x-oc1', relationship: '对方律师' },
    { id: 'rel-5', contactId: 'x-judge', relationship: '法官' },
  ];
  matters[11].related = [
    { id: 'rel-6', contactId: 'c-4', relationship: '对方当事人' },
    { id: 'rel-7', contactId: 'x-adj', relationship: '保险公司' },
  ];
  settings.numbering.matter = matters.length + 1;

  // ---- Activities: about four months of time and expenses ----
  const activities = [];
  const userById = new Map(users.map((u) => [u.id, u]));
  let aid = 0;
  const workdays = [];
  for (let d = 0; d < 365; d++) {
    const day = addDays(today, -d);
    const wd = weekday(day);
    if (wd !== 0 && wd !== 6) workdays.push(day);
  }
  const active = matters.filter((m) => m.status !== 'closed' || r() < 0.3);
  for (const day of workdays) {
    // Roughly five billable hours a day per lawyer, across the firm.
    const entries = 12 + Math.floor(r() * 8);
    for (let k = 0; k < entries; k++) {
      const m = pick(active);
      if (day < m.openDate) continue;
      const userId = r() < 0.65 ? m.responsibleId : pick(['u-lindqvist', 'u-chen', m.staffId || 'u-lindqvist']);
      const u = userById.get(userId);
      const minutes = roundUpMinutes(12 + Math.floor(r() * 200), 6);
      const a = {
        id: `a-${++aid}`,
        kind: 'time',
        date: day,
        userId,
        matterId: m.id,
        categoryId: pick(['ac-research', 'ac-draft', 'ac-call', 'ac-review', 'ac-corr', 'ac-meeting']),
        description: pick(WORK[m.practiceAreaId] || WORK['pa-lit']),
        minutes,
        rateCents: u.rateCents,
        billable: m.billing.method === 'hourly' ? r() > 0.06 : r() > 0.7,
        billId: null,
        createdAt: `${day}T17:00:00.000Z`,
      };
      a.amountCents = activityAmount(a);
      activities.push(a);
    }
    if (r() < 0.22) {
      const m = pick(active.filter((x) => x.billing.method !== 'flat'));
      if (day >= m.openDate) {
        const [cat, desc, price] = pick(EXPENSES);
        const a = {
          id: `a-${++aid}`,
          kind: 'expense',
          date: day,
          userId: m.responsibleId,
          matterId: m.id,
          categoryId: cat,
          description: desc,
          qty: 1,
          priceCents: price,
          billable: true,
          billId: null,
          createdAt: `${day}T17:00:00.000Z`,
        };
        a.amountCents = activityAmount(a);
        activities.push(a);
      }
    }
  }
  // A little unassigned admin time.
  for (let i = 0; i < 8; i++) {
    const day = workdays[i * 3];
    const a = {
      id: `a-${++aid}`,
      kind: 'time',
      date: day,
      userId: 'u-baptiste',
      matterId: null,
      categoryId: 'ac-corr',
      description: '律所行政事务与客户咨询接听',
      minutes: 60,
      rateCents: 0,
      billable: false,
      billId: null,
      createdAt: `${day}T17:00:00.000Z`,
    };
    a.amountCents = 0;
    activities.push(a);
  }

  // ---- Bills for work older than this month ----
  const bills = [];
  const payments = [];
  const transactions = [];
  let billNo = 0;
  // Monthly billing cycles over the past year; the newest closed 24 days ago.
  const cutoffs = Array.from({ length: 11 }, (_, i) => addDays(today, -((11 - i) * 30 - 6)));
  // Cycles outermost so bill numbers run in date order across the firm.
  for (const [ci, cutoff] of cutoffs.entries()) {
    for (const m of matters) {
      if (m.billing.method === 'contingency') continue;
      const from = ci === 0 ? '' : addDays(cutoffs[ci - 1], 1);
      const acts = activities
        .filter((a) => a.matterId === m.id && !a.billId && a.billable !== false && a.date <= cutoff && (!from || a.date >= from))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      const flatDue = m.billing.method === 'flat' && !m.billing.flatFeeBilled && m.openDate <= cutoff;
      if (m.billing.method === 'flat' ? !flatDue : !acts.length) continue;
      const id = `b-${++billNo}`;
      const issueDate = addDays(cutoff, 2);
      const lines = acts.map((a) => ({ ...lineFromActivity(a), id: `bl-${a.id}` }));
      if (m.billing.method === 'flat') {
        lines.unshift({ id: `bl-${id}`, activityId: null, kind: 'flat', date: issueDate, description: `固定收费：${m.description}`, userId: m.responsibleId, amountCents: m.billing.flatFeeCents });
        m.billing.flatFeeBilled = true;
      }
      for (const a of acts) a.billId = id;
      const bill = {
        id,
        number: billNo,
        matterId: m.id,
        clientId: m.clientId,
        issueDate,
        dueDate: addDays(issueDate, 30),
        status: 'issued',
        lines,
        discount: { type: 'percent', value: 0 },
        taxRate: 0,
        taxName: '税费',
        taxExpenses: false,
        message: settings.billing.message,
        periodFrom: acts[0]?.date || issueDate,
        periodTo: cutoff,
        sentAt: `${issueDate}T12:00:00.000Z`,
        createdAt: `${issueDate}T12:00:00.000Z`,
      };
      bills.push(bill);
      const total = billTotals(bill).total;
      // Older bills are mostly paid; recent ones are mostly open.
      const roll = r();
      const age = cutoffs.length - 1 - ci; // 0 = the newest cycle
      const paidShare = age >= 3 ? (roll < 0.97 ? 1 : 0.5) : age === 2 ? (roll < 0.88 ? 1 : 0.5) : age === 1 ? (roll < 0.7 ? 1 : roll < 0.85 ? 0.5 : 0) : roll < 0.2 ? 1 : 0;
      if (paidShare > 0) {
        const date = addDays(issueDate, 8 + Math.floor(r() * 20));
        if (date <= today) {
          const amountCents = Math.round(total * paidShare);
          const pid = `pay-${id}`;
          payments.push({
            id: pid,
            date,
            billId: id,
            matterId: m.id,
            contactId: m.clientId,
            amountCents,
            method: pick(['check', 'bank', 'card']),
            reference: `${1000 + billNo * 3}`,
            accountId: 'acct-op',
            createdAt: `${date}T15:00:00.000Z`,
          });
          transactions.push({
            id: `tx-${pid}`,
            accountId: 'acct-op',
            type: 'deposit',
            date,
            amountCents,
            matterId: m.id,
            contactId: m.clientId,
            description: `账单 #${billNo} 收款`,
            paymentId: pid,
            billId: id,
            createdAt: `${date}T15:00:00.000Z`,
          });
        }
      }
    }
  }
  // One draft bill awaiting review.
  {
    const m = matters[2];
    const acts = activities.filter((a) => a.matterId === m.id && !a.billId && a.billable !== false && a.date <= addDays(today, -5)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (acts.length) {
      const id = `b-${++billNo}`;
      for (const a of acts) a.billId = id;
      bills.push({
        id,
        number: billNo,
        matterId: m.id,
        clientId: m.clientId,
        issueDate: today,
        dueDate: addDays(today, 30),
        status: 'draft',
        lines: acts.map((a) => ({ ...lineFromActivity(a), id: `bl-${a.id}` })),
        discount: { type: 'percent', value: 5 },
        taxRate: 0,
        taxName: '税费',
        taxExpenses: false,
        message: settings.billing.message,
        periodFrom: acts[0].date,
        periodTo: acts[acts.length - 1].date,
        createdAt: `${today}T09:00:00.000Z`,
      });
    }
  }
  settings.numbering.bill = billNo + 1;

  // ---- Trust: retainers deposited, some applied to bills ----
  const retainers = [
    ['m-4', 500000, 60],
    ['m-6', 750000, 90],
    ['m-14', 300000, 40],
    ['m-18', 400000, 75],
    ['m-22', 1000000, 50],
    ['m-9', 450000, 100],
    ['m-15', 200000, 30],
  ];
  for (const [mid, amount, ago] of retainers) {
    const m = matters.find((x) => x.id === mid);
    if (!m) continue;
    const date = addDays(today, -ago);
    transactions.push({
      id: `tx-ret-${mid}`,
      accountId: 'acct-trust',
      type: 'deposit',
      date,
      amountCents: amount,
      matterId: mid,
      contactId: m.clientId,
      description: '预付托管资金存入',
      method: 'bank',
      reference: `W${Math.floor(r() * 900000 + 100000)}`,
      createdAt: `${date}T11:00:00.000Z`,
    });
  }
  // Pay one open bill from trust.
  {
    const retainerDate = transactions.find((t) => t.id === 'tx-ret-m-6')?.date || today;
    const target = bills.find((b) => b.matterId === 'm-6' && b.status === 'issued' && b.issueDate > retainerDate && !payments.some((p) => p.billId === b.id));
    if (target) {
      const amountCents = Math.min(billTotals(target).total, 300000);
      const date = addDays(target.issueDate, 5);
      const pid = `pay-trust-${target.id}`;
      payments.push({
        id: pid,
        date,
        billId: target.id,
        matterId: 'm-6',
        contactId: target.clientId,
        amountCents,
        method: 'trust',
        reference: '',
        accountId: 'acct-trust',
        createdAt: `${date}T14:00:00.000Z`,
      });
      transactions.push({
        id: `tx-w-${pid}`,
        accountId: 'acct-trust',
        type: 'withdrawal',
        date,
        amountCents,
        matterId: 'm-6',
        contactId: target.clientId,
        description: `支付账单 #${target.number}`,
        paymentId: pid,
        billId: target.id,
        createdAt: `${date}T14:00:00.000Z`,
      });
      transactions.push({
        id: `tx-d-${pid}`,
        accountId: 'acct-op',
        type: 'deposit',
        date,
        amountCents,
        matterId: 'm-6',
        contactId: target.clientId,
        description: `支付账单 #${target.number}`,
        paymentId: pid,
        billId: target.id,
        createdAt: `${date}T14:00:00.000Z`,
      });
    }
  }
  // Firm expenses out of operating.
  for (let i = 0; i < 4; i++) {
    const date = addDays(today, -(i * 30 + 3));
    transactions.push({
      id: `tx-rent-${i}`,
      accountId: 'acct-op',
      type: 'withdrawal',
      date,
      amountCents: 650000,
      matterId: null,
      description: '办公室租金',
      payee: '法院街物业管理公司',
      createdAt: `${date}T09:00:00.000Z`,
    });
  }

  // ---- Tasks ----
  const tasks = [];
  let tid = 0;
  for (const m of matters.filter((x) => x.status !== 'closed')) {
    const n = 1 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const [name, priority] = pick(TASKS);
      const offset = Math.floor(r() * 24) - 6;
      const done = offset < -2 && r() < 0.5;
      tasks.push({
        id: `t-${++tid}`,
        name,
        description: '',
        matterId: m.id,
        assigneeId: r() < 0.6 ? m.responsibleId : pick(['u-lindqvist', 'u-chen']),
        dueDate: addDays(today, offset),
        priority,
        done,
        completedAt: done ? `${addDays(today, offset)}T16:00:00.000Z` : null,
        createdAt: created,
      });
    }
  }
  tasks.push({
    id: `t-${++tid}`,
    name: '续保律师职业责任险',
    description: '保单将于本月底到期续签。',
    matterId: null,
    assigneeId: 'u-hartley',
    dueDate: addDays(today, 9),
    priority: 'normal',
    done: false,
    createdAt: created,
  });
  tasks.push({
    id: `t-${++tid}`,
    name: '月度托管账户对账',
    description: '',
    matterId: null,
    assigneeId: 'u-chen',
    dueDate: addDays(today, 2),
    priority: 'high',
    done: false,
    createdAt: created,
  });

  // ---- Calendar events ----
  const events = [];
  let eid = 0;
  const weekStart = startOfWeek(today, 0);
  const evTemplates = [
    ['客户会谈', 'meeting', 60],
    ['证人询问', 'court', 180],
    ['庭前会议', 'court', 60],
    ['调解会议', 'meeting', 240],
    ['与对方律师通话', 'call', 30],
    ['签约交割', 'meeting', 90],
    ['程序听证会', 'court', 90],
    ['案件策略研讨', 'meeting', 60],
  ];
  for (let d = -7; d < 28; d++) {
    const day = addDays(weekStart, d);
    const wd = weekday(day);
    if (wd === 0 || wd === 6) continue;
    const count = Math.floor(r() * 3);
    for (let k = 0; k < count; k++) {
      const [title, kind, len] = pick(evTemplates);
      const m = pick(matters.filter((x) => x.status !== 'closed'));
      const start = 8 * 60 + Math.floor(r() * 16) * 30;
      events.push({
        id: `e-${++eid}`,
        title: `${title}：${contactById.get(m.clientId)?.lastName || contactById.get(m.clientId)?.companyName?.split(' ')[0] || ''}`.trim(),
        kind,
        date: day,
        allDay: false,
        start: minutesToTime(start),
        end: minutesToTime(Math.min(start + len, 19 * 60)),
        matterId: m.id,
        location: kind === 'court' ? '中级人民法院第三法庭' : kind === 'call' ? '电话会议' : '第一会议室',
        attendeeIds: [m.responsibleId, ...(r() < 0.4 ? [m.staffId || 'u-chen'] : [])],
        description: '',
        reminder: 60,
        createdAt: created,
      });
    }
  }
  events.push({
    id: `e-${++eid}`,
    title: '动议答辩意见提交截止',
    kind: 'deadline',
    date: addDays(today, 3),
    allDay: true,
    start: '',
    end: '',
    matterId: 'm-7',
    location: '',
    attendeeIds: ['u-hartley'],
    description: '',
    createdAt: created,
  });
  events.push({
    id: `e-${++eid}`,
    title: '律所周例会',
    kind: 'meeting',
    date: today,
    allDay: false,
    start: '08:30',
    end: '09:15',
    matterId: null,
    location: '第一会议室',
    attendeeIds: users.map((u) => u.id),
    description: '每周案件进度与排期复盘',
    createdAt: created,
  });

  // ---- Notes and communications ----
  const notes = [
    {
      id: 'n-1',
      matterId: 'm-1',
      subject: '初次接案咨询记录',
      body: '委托人购买的新车在约 50 公里/小时正面碰撞时安全气囊未弹出。需立即封存涉案车辆，并向厂商及拖车场发出证据保全函。',
      date: addDays(today, -40),
      authorId: 'u-hartley',
    },
    {
      id: 'n-2',
      matterId: 'm-4',
      subject: '子女抚养方案意向',
      body: '委托人希望在学期内采用 2-2-3 轮流探望安排，对方提出按周轮换方案，预计需要进入调解程序协商。',
      date: addDays(today, -18),
      authorId: 'u-reyes',
    },
    {
      id: 'n-3',
      matterId: 'm-3',
      subject: '核心谈判要点',
      body: '责任上限设定为 12 个月服务费总额；知识产权侵权实行双向赔偿条款；若取消逾期滞纳金，客户可接受 45 天账期。',
      date: addDays(today, -9),
      authorId: 'u-okafor',
    },
  ].map((n) => ({ ...n, contactId: null, createdAt: `${n.date}T12:00:00.000Z` }));
  const communications = [];
  let cid = 0;
  for (let i = 0; i < 40; i++) {
    const m = pick(matters);
    const kind = pick(['phone', 'phone', 'email', 'email', 'meeting', 'message']);
    const date = addDays(today, -Math.floor(r() * 45));
    const subj = { phone: '关于案件进展的电话沟通', email: '关于补充材料的往来邮件', meeting: '关于下一步策略的会谈', message: '请协助整理证据装订卷宗' }[kind];
    communications.push({
      id: `cm-${++cid}`,
      kind,
      subject: subj,
      date,
      time: minutesToTime(9 * 60 + Math.floor(r() * 16) * 30),
      matterId: m.id,
      contactId: kind === 'message' ? null : m.clientId,
      toUserId: kind === 'message' ? m.staffId || 'u-lindqvist' : null,
      fromUserId: m.responsibleId,
      direction: kind === 'phone' || kind === 'email' ? pick(['in', 'out']) : null,
      minutes: kind === 'message' ? 0 : roundUpMinutes(6 + Math.floor(r() * 40), 6),
      body: '',
      createdAt: `${date}T12:00:00.000Z`,
    });
  }

  // ---- Documents (text only in the demo) ----
  const docs = [
    ['m-1', '致隼鹰汽车证据保全函.txt', '往来函件', '请妥善保全涉案车辆及相关检测记录，勿擅自拆解或销毁。'],
    ['m-1', '病历与诊断证明索引.txt', '证据材料', '截至目前已收到的全部医院病历及费用票据目录。'],
    ['m-2', '信托协议草案第三版.txt', '合同协议', '可撤销生前信托协议修订草案（第三版）。'],
    ['m-3', '主服务协议第二轮修订稿.txt', '合同协议', '北风物流主服务协议（MSA）第二轮批注修订稿。'],
    ['m-7', '民事起诉状.txt', '诉状文书', '关于码头商业租赁合同违约纠纷的民事起诉状。'],
    ['m-7', '民事答辩状及抗辩意见.txt', '诉状文书', '代表港湾置业提交的答辩状及抗辩要点。'],
    ['m-8', '产权核查报告.txt', '法律研究', '标的房产产权核查意见及附表 B 例外事项说明。'],
    ['m-4', '财产申报表.txt', '法院裁定', '夫妻共同财产与负债申报清单。'],
  ];
  const documents = docs.map(([matterId, name, category, text], i) => ({
    id: `d-${i + 1}`,
    matterId,
    name,
    category,
    folder: '',
    description: '',
    authorId: matters.find((m) => m.id === matterId)?.responsibleId || 'u-hartley',
    file: { path: `demo/${i}`, name, type: 'text/plain', size: text.length, demoText: text },
    createdAt: `${addDays(today, -(i * 5 + 3))}T12:00:00.000Z`,
  }));

  const taskLists = [
    {
      id: 'tl-pi',
      name: '人身损害接案清单',
      practiceAreaId: 'pa-pi',
      items: [
        { id: 'tli-1', name: '发送委托代理及风险代理协议', dueOffset: 1, priority: 'high', assignee: 'responsible' },
        { id: 'tli-2', name: '收集病历调取授权委托书', dueOffset: 3, priority: 'normal', assignee: 'staff' },
        { id: 'tli-3', name: '申请调取事故认定书与警方笔录', dueOffset: 5, priority: 'normal', assignee: 'staff' },
        { id: 'tli-4', name: '发出证据保全律师函', dueOffset: 2, priority: 'high', assignee: 'responsible' },
        { id: 'tli-5', name: '登记诉讼时效截止日提醒', dueOffset: 0, priority: 'high', assignee: 'responsible' },
      ],
    },
    {
      id: 'tl-estate',
      name: '遗产规划标准流程',
      practiceAreaId: 'pa-estate',
      items: [
        { id: 'tli-6', name: '发送家庭资产调查问卷', dueOffset: 1, priority: 'normal', assignee: 'staff' },
        { id: 'tli-7', name: '起草生前信托与补充遗嘱', dueOffset: 14, priority: 'normal', assignee: 'responsible' },
        { id: 'tli-8', name: '预约正式签署与见证仪式', dueOffset: 21, priority: 'normal', assignee: 'staff' },
        { id: 'tli-9', name: '编制信托资产注入指引', dueOffset: 28, priority: 'low', assignee: 'responsible' },
      ],
    },
  ].map((t) => ({ ...t, createdAt: created }));

  const templates = [
    {
      id: 'tpl-engagement',
      name: '委托代理确认函',
      category: '往来函件',
      body: `{{today}}

{{client.name}}
{{client.address}}

关于：{{matter.description}}（案号 {{matter.number}}）

尊敬的 {{client.first_name}}：

感谢您委托 {{firm.name}} 提供法律服务。本函旨在确认本所将代表您处理上述法律事务，由 {{matter.responsible_lawyer}} 担任本案主办律师。

本案律师费将按照双方约定标准结算，我们将定期向您提供详细的工作清单与账单。请审阅本函并签字回传，以便我们立即启动相关工作。

此致
敬礼

{{user.name}}
{{firm.name}}
{{firm.address}}
{{firm.phone}}`,
    },
    {
      id: 'tpl-status',
      name: '案件进展通知函',
      category: '往来函件',
      body: `{{today}}

尊敬的 {{client.first_name}}：

特致函向您汇报 {{matter.description}} 的最新进展情况。

【请在此概述近期办理进展及下一步工作安排。】

如您有任何疑问，欢迎随时致电 {{firm.phone}} 与我们联系。

顺颂商祺

{{user.name}}`,
    },
    {
      id: 'tpl-closing',
      name: '结案通知函',
      category: '往来函件',
      body: `{{today}}

尊敬的 {{client.first_name}}：

本所受托办理的 {{matter.description}}（案号 {{matter.number}}）已全部完成，现正式办理结案归档手续。感谢您在此期间对本所的信任与支持。

我们将按照档案管理规定妥善保存本案卷宗。如需调取任何文件副本，请随时与本所联系。

此致
敬礼

{{user.name}}
{{firm.name}}`,
    },
  ].map((t) => ({ ...t, createdAt: created }));

  return {
    settings,
    collections: { users, contacts, matters, activities, bills, payments, transactions, accounts, tasks, events, notes, communications, documents, taskLists, templates },
  };
}
