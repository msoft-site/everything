/**
 * Sample dataset for the "explore first" path. Dates are generated relative
 * to `now`, so the pipeline always has upcoming interviews, a live offer,
 * and a hire mid-onboarding, no matter when it is loaded.
 */
import { buildOnboardingPlan, DEFAULT_TEMPLATE } from './onboard.js';
import { addDays, todayISO } from '../lib/dates.js';

export function buildSeedData(now = new Date()) {
  const today = todayISO(now);
  const day = (offset) => addDays(today, offset);
  const at = (offset, hour = 10) => {
    const d = new Date(now);
    d.setDate(d.getDate() + offset);
    d.setHours(hour, 0, 0, 0);
    return d.toISOString();
  };

  const jobs = [
    {
      id: 'job_frontend',
      title: '高级前端工程师',
      department: '研发部',
      location: '上海',
      type: '全职',
      workMode: '混合办公',
      description:
        '端到端负责面向用户的 Web 应用开发：架构设计、性能优化与体验打磨。\n\n工作职责\n- 与设计团队紧密协作，交付高性能、无障碍的优质界面\n- 提升团队在自动化测试、工程化工具与代码评审方面的标准\n- 指导团队中的中级工程师成长\n\n任职要求\n- 5 年以上生产级 Web 应用开发经验\n- 深入理解浏览器底层原理：DOM、CSS 与性能调优\n- 注重细节，具备良好的用户同理心',
      salaryMin: 360000,
      salaryMax: 480000,
      currency: 'CNY',
      status: 'open',
      createdAt: at(-45),
      closedAt: null,
    },
    {
      id: 'job_designer',
      title: '产品设计师',
      department: '设计部',
      location: '远程 · 中国大陆',
      type: '全职',
      workMode: '远程办公',
      description:
        '从最初的概念草图到最终功能上线，全流程塑造产品体验。\n\n工作职责\n- 将模糊的业务需求转化为清晰、可验证的交互流程\n- 构建并持续维护公司级设计系统\n- 主导可用性测试，并将洞察反馈至产品路线图\n\n任职要求\n- 拥有已上线的完整产品设计作品集\n- 熟练使用现代设计工具与交互原型工具\n- 具备出色的书面沟通与逻辑表达能力',
      salaryMin: 280000,
      salaryMax: 380000,
      currency: 'CNY',
      status: 'open',
      createdAt: at(-38),
      closedAt: null,
    },
    {
      id: 'job_success',
      title: '客户成功经理',
      department: '商业化部',
      location: '北京',
      type: '全职',
      workMode: '线下办公',
      description:
        '成为核心大客户的声音：负责客户上线引导、产品深度使用与续约推进。\n\n工作职责\n- 端到端负责一批企业级大客户的生命周期管理\n- 将客户反馈转化为可落地的产品优先级建议\n- 沉淀可复用的标准化客户运营手册\n\n任职要求\n- 3 年以上客户成功或大客户管理经验\n- 具备数据敏感度：熟悉流失率、活跃度与客户健康度指标\n- 抗压能力强，沟通沉稳有条理',
      salaryMin: 220000,
      salaryMax: 300000,
      currency: 'CNY',
      status: 'open',
      createdAt: at(-30),
      closedAt: null,
    },
    {
      id: 'job_data',
      title: '数据分析师',
      department: '研发部',
      location: '上海',
      type: '兼职',
      workMode: '混合办公',
      description:
        '通过清晰的数据模型与可视化看板，助力各业务团队做出更科学的决策。',
      salaryMin: null,
      salaryMax: null,
      currency: 'CNY',
      status: 'draft',
      createdAt: at(-6),
      closedAt: null,
    },
  ];

  const candidate = (id, name, emailUser, jobId, stage, createdOffset, stageOffset, extra = {}) => ({
    id,
    name,
    email: `${emailUser}@example.com`,
    phone: '',
    jobId,
    stage,
    status: 'active',
    source: '招聘网站',
    link: '',
    notes: '',
    createdAt: at(createdOffset),
    stageChangedAt: at(stageOffset),
    history: [{ at: at(createdOffset), type: 'created', stage: 'applied' }],
    ...extra,
  });

  const candidates = [
    // Frontend pipeline
    candidate('cnd_amara', '林思远', 'siyuan.lin', 'job_frontend', 'offer', -32, -4, {
      source: '内部推荐',
      phone: '138-0013-8001',
      link: 'https://siyuan.dev',
      notes: '由陈琳内推。曾在现公司主导过设计系统重构。',
    }),
    candidate('cnd_jonas', '周明哲', 'mingzhe.zhou', 'job_frontend', 'interview', -20, -6, {
      notes: 'CSS 功底扎实，活跃的开源项目维护者。',
    }),
    candidate('cnd_priya', '王雨桐', 'yutong.wang', 'job_frontend', 'screen', -22, -21, {
      source: '主动寻访',
      notes: '目前就职于金融科技独角兽，接受混合办公。',
    }),
    candidate('cnd_tomas', '张子涵', 'zihan.zhang', 'job_frontend', 'applied', -3, -3),
    candidate('cnd_elif', '刘思琪', 'siqi.liu', 'job_frontend', 'applied', -1, -1, {
      source: '公司官网',
    }),
    // Designer pipeline
    candidate('cnd_marta', '陈雅婷', 'yating.chen', 'job_designer', 'interview', -15, -5, {
      source: '内部推荐',
      link: 'https://yating.design',
      notes: '作品集聚焦 B 端数据看板，具备优秀的系统化思维。',
    }),
    candidate('cnd_david', '吴浩然', 'haoran.wu', 'job_designer', 'screen', -9, -7),
    candidate('cnd_ines', '郑佳怡', 'jiayi.zheng', 'job_designer', 'applied', -2, -2, {
      source: '猎头渠道',
    }),
    // Customer success pipeline
    candidate('cnd_sofia', '孙婉清', 'wanqing.sun', 'job_success', 'hired', -40, -7, {
      source: '内部推荐',
      phone: '139-0013-9002',
      notes: '曾独立管理 40 家企业级大客户，下月入职。',
    }),
    candidate('cnd_lucas', '李宇轩', 'yuxuan.li', 'job_success', 'interview', -12, -2),
    candidate('cnd_hana', '赵心怡', 'xinyi.zhao', 'job_success', 'applied', -5, -5),
    candidate('cnd_erik', '徐志强', 'zhiqiang.xu', 'job_success', 'screen', -18, -1, {
      status: 'rejected',
      notes: '沟通很有活力，但本人倾向完全远程办公的职位。',
    }),
  ];

  // Timeline events that match the stages above.
  const amara = candidates[0];
  amara.history.push(
    { at: at(-25), type: 'stage', from: 'applied', to: 'screen' },
    { at: at(-18), type: 'stage', from: 'screen', to: 'interview' },
    { at: at(-4), type: 'stage', from: 'interview', to: 'offer' },
    // The offer card says "sent 3 days ago"; the timeline must carry the
    // events the real flow would have logged, or the sample profile
    // contradicts itself (the same rule as the stage moves above).
    { at: at(-4), type: 'offer', action: 'created' },
    { at: at(-3), type: 'offer', action: 'sent' }
  );
  const sofia = candidates.find((c) => c.id === 'cnd_sofia');
  sofia.history.push(
    { at: at(-34), type: 'stage', from: 'applied', to: 'screen' },
    { at: at(-27), type: 'stage', from: 'screen', to: 'interview' },
    { at: at(-14), type: 'stage', from: 'interview', to: 'offer' },
    { at: at(-11), type: 'offer', action: 'created' },
    { at: at(-10), type: 'offer', action: 'sent' },
    { at: at(-7), type: 'offer', action: 'signed' },
    { at: at(-7), type: 'stage', from: 'offer', to: 'hired' }
  );
  // Analytics reconstructs stage tenure purely from history, so every
  // candidate sitting past Applied needs the moves that got them there —
  // otherwise the sample Reports contradict the sample board, and the
  // profile timelines read "Applied" under an "Interview" header. The
  // last move lands on each candidate's stageChangedAt offset.
  const moves = {
    cnd_jonas: [[-13, 'screen'], [-6, 'interview']],
    cnd_priya: [[-21, 'screen']],
    cnd_marta: [[-10, 'screen'], [-5, 'interview']],
    cnd_david: [[-7, 'screen']],
    cnd_lucas: [[-8, 'screen'], [-2, 'interview']],
    cnd_erik: [[-10, 'screen']],
  };
  for (const [id, path] of Object.entries(moves)) {
    const c = candidates.find((x) => x.id === id);
    let from = 'applied';
    for (const [offset, to] of path) {
      c.history.push({ at: at(offset), type: 'stage', from, to });
      from = to;
    }
  }
  const erik = candidates.find((c) => c.id === 'cnd_erik');
  erik.history.push({ at: at(-1), type: 'rejected', reason: '希望寻找完全远程办公的岗位。' });

  const interviews = [
    {
      id: 'itv_amara_1',
      candidateId: 'cnd_amara',
      jobId: 'job_frontend',
      date: day(-16),
      start: '10:00',
      end: '11:00',
      type: 'video',
      interviewers: ['陈琳', '马丁'],
      location: '',
      meetingLink: 'https://meet.example.com/amara-tech',
      notes: '技术深度面：渲染性能优化。',
      createdAt: at(-18),
    },
    {
      id: 'itv_amara_2',
      candidateId: 'cnd_amara',
      jobId: 'job_frontend',
      date: day(-9),
      start: '14:00',
      end: '15:00',
      type: 'onsite',
      interviewers: ['何敏'],
      location: '上海办公室 · 图灵会议室',
      meetingLink: '',
      notes: '团队文化契合度与技术领导力面。',
      createdAt: at(-12),
    },
    {
      id: 'itv_jonas',
      candidateId: 'cnd_jonas',
      jobId: 'job_frontend',
      date: day(1),
      start: '11:00',
      end: '12:00',
      type: 'video',
      interviewers: ['陈琳'],
      location: '',
      meetingLink: 'https://meet.example.com/jonas-tech',
      notes: '结对编程：排查一个 UI 疑难缺陷。',
      createdAt: at(-4),
    },
    {
      id: 'itv_marta',
      candidateId: 'cnd_marta',
      jobId: 'job_designer',
      date: day(2),
      start: '13:30',
      end: '14:30',
      type: 'video',
      interviewers: ['何敏', '宋凯'],
      location: '',
      meetingLink: 'https://meet.example.com/marta-portfolio',
      notes: '设计作品集深度讲解。',
      createdAt: at(-6),
    },
    {
      id: 'itv_lucas',
      candidateId: 'cnd_lucas',
      jobId: 'job_success',
      date: day(4),
      start: '09:30',
      end: '10:15',
      type: 'phone',
      interviewers: ['宋凯'],
      location: '',
      meetingLink: '',
      notes: '情景模拟：与有流失风险的客户进行续约沟通。',
      createdAt: at(-2),
    },
  ];

  const scorecards = [
    {
      id: 'sc_amara_1',
      candidateId: 'cnd_amara',
      interviewId: 'itv_amara_1',
      jobId: 'job_frontend',
      author: '陈琳',
      ratings: { skills: 5, experience: 5, communication: 4, collaboration: 4 },
      recommendation: 'strong_yes',
      notes: '该岗位目前遇到过最出色的系统设计回答，权衡取舍思路非常清晰。',
      createdAt: at(-16, 12),
    },
    {
      id: 'sc_amara_2',
      candidateId: 'cnd_amara',
      interviewId: 'itv_amara_2',
      jobId: 'job_frontend',
      author: '何敏',
      ratings: { skills: 4, experience: 4, communication: 5, collaboration: 5 },
      recommendation: 'yes',
      notes: '能显著提升整个团队的技术水准。对带团队的意愿稍有保留，可进一步沟通。',
      createdAt: at(-9, 16),
    },
    {
      id: 'sc_sofia',
      candidateId: 'cnd_sofia',
      interviewId: null,
      jobId: 'job_success',
      author: '宋凯',
      ratings: { skills: 4, experience: 5, communication: 5, collaboration: 4 },
      recommendation: 'strong_yes',
      notes: '续约情景演练表现极佳，仿佛已经在公司工作多年。',
      createdAt: at(-15),
    },
  ];

  const offers = [
    {
      id: 'off_amara',
      candidateId: 'cnd_amara',
      jobId: 'job_frontend',
      salary: 420000,
      currency: 'CNY',
      bonus: 30000,
      equity: '0.08%（4 年归属）',
      startDate: day(35),
      expires: day(4),
      notes: '包含异地搬迁补贴与年度学习基金。',
      status: 'sent',
      sentAt: at(-3),
      signedAt: null,
      signerName: '',
      resolvedAt: null,
      createdAt: at(-4),
    },
    {
      id: 'off_sofia',
      candidateId: 'cnd_sofia',
      jobId: 'job_success',
      salary: 260000,
      currency: 'CNY',
      bonus: null,
      equity: '',
      startDate: day(21),
      expires: null,
      notes: '',
      status: 'signed',
      sentAt: at(-10),
      signedAt: at(-7),
      signerName: '孙婉清',
      resolvedAt: at(-7),
      createdAt: at(-11),
    },
  ];

  let taskSeq = 0;
  // The template first, then the id maker: passing the maker alone left it
  // in the template's place, so it was ignored — the sample plan drew
  // random ids and the counter here never moved. The plan is stored in the
  // shape the app writes one, `templateName` included, or the sample hire
  // is the only checklist on the Onboarding view that cannot say which
  // template it came from.
  const sofiaTasks = buildOnboardingPlan(DEFAULT_TEMPLATE, () => `task_sofia_${taskSeq++}`);
  for (const task of sofiaTasks.slice(0, 4)) task.done = true;

  const onboarding = {
    cnd_sofia: { startedAt: at(-7), templateName: DEFAULT_TEMPLATE.name, tasks: sofiaTasks },
  };

  return {
    jobs,
    candidates,
    interviews,
    scorecards,
    offers,
    onboarding,
    settings: { companyName: '灯塔实验室' },
  };
}
