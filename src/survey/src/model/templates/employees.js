/** Employee and workplace templates. */
import { single, multi, rating, nps, matrix, long, text, page, dropdown, ranking, slider, note } from './dsl.js';

const DEPARTMENTS = ['研发技术', '销售', '市场营销', '运营', '客户支持', '财务', '人力与行政'];

export default [
  {
    id: 'employee-engagement',
    name: '员工敬业度调研',
    category: 'employees',
    summary: '年度员工脉搏调研，涵盖工作动力、成长空间、认可度与归属感。',
    theme: 'forest',
    intro: '本调研完全匿名，我们仅汇总分析整体数据，绝不公开个人回答。请如实填写，大约需要 3 分钟。',
    thankYou: { title: '感谢您的坦诚分享', message: '我们将在一个月内同步调研发现及后续改进行动计划。' },
    pages: [
      page('关于您', [
        dropdown('您所属的团队是？', DEPARTMENTS, { other: { enabled: true, label: '其他团队' } }),
        single('您在公司工作多长时间了？', ['不足 6 个月', '6 至 12 个月', '1 至 3 年', '3 至 5 年', '5 年以上']),
      ]),
      page('您的工作', [
        matrix('您对以下各项说法的同意程度：', [
          '我觉得自己的工作很有意义',
          '我拥有做好工作所需的工具和资源',
          '我清楚公司对我的工作期望',
          '我的工作量在可承受范围内',
          '在工作中我可以做真实的自己',
        ], 'agree5', { required: true }),
        matrix('以及以下方面：', [
          '我能定期获得有价值的反馈',
          '我的工作成果得到了认可',
          '我在这里看到了清晰的成长路径',
          '我信任公司的管理团队',
        ], 'agree5'),
      ]),
      page('未来展望', [
        nps('您有多大可能向朋友推荐本公司作为工作场所？', { required: true }),
        single('两年后您是否仍愿意在这里工作？', ['愿意', '不确定', '不愿意']),
        long('哪一项改进最能让这里成为更好的工作场所？'),
      ]),
    ],
  },
  {
    id: 'onboarding-checkin',
    name: '新员工入职回访',
    category: 'employees',
    summary: '在新同事入职最初几周后了解适应情况与入职体验。',
    theme: 'meadow',
    intro: '欢迎加入大家庭！请告诉我们您入职最初几周的感受，帮助我们为您和未来的新同事打造更好的入职体验。',
    thankYou: { title: '感谢反馈，再次欢迎加入', message: '您的直属主管和人力资源团队将认真阅读您的建议。' },
    pages: [
      page('', [
        single('您入职至今有多长时间了？', ['1 至 2 周', '3 至 4 周', '1 至 2 个月', '2 个月以上']),
        rating('到目前为止，您对入职引导流程打几分？', { scale: 5, required: true }),
        matrix('您在以下方面的准备程度如何？', [
          '理解自身岗位职责',
          '知道遇到问题该向谁求助',
          '熟练使用公司工具和系统',
          '了解团队目标',
        ], ['完全没准备好', '有一定准备', '准备较充分', '准备非常充分']),
        single('入职第一天所需设备和资料是否都已准备妥当？', ['是的', '没有'], { key: 'ready' }),
        long('当时缺少哪些物品或信息？', { showIf: ['ready', 'is', '没有'] }),
        long('入职过程中对您帮助最大的环节是什么？'),
        long('针对下一批新员工，您建议我们做出哪些改进？'),
      ]),
    ],
  },
  {
    id: 'exit-interview',
    name: '员工离职访谈',
    category: 'employees',
    summary: '了解员工离职原因以及公司本可以做得更好的方面。',
    theme: 'slate',
    intro: '感谢您这段时间以来为团队付出的努力。您的坦诚反馈将帮助我们为留任的同事持续改进工作环境，所有内容严格保密。',
    thankYou: { title: '感谢您的付出，祝前程似锦', message: '祝愿您在人生的下一阶段一切顺利！' },
    pages: [
      page('离职决定', [
        multi('促使您决定离职的主要原因有哪些？（最多选 3 项）', [
          '职业发展空间',
          '薪酬或福利待遇',
          '与直属主管的关系',
          '工作量或工作压力',
          '公司发展方向',
          '搬迁或个人原因',
        ], { other: { enabled: true, label: '其他原因' }, required: true, maxSelect: 3 }),
        single('是否有任何举措本可以改变您的离职决定？', ['有', '也许有', '没有'], { key: 'stay' }),
        long('我们本可以采取哪些措施？', { showIf: ['stay', 'isNot', '没有'] }),
      ]),
      page('在职体验', [
        matrix('请对以下各项进行评价：', ['您的直属主管', '您的团队氛围', '学习与成长机会', '薪酬与福利', '工作与生活平衡'], 'quality5'),
        single('未来您是否会考虑再次回到本公司工作？', 'yesnomaybe'),
        long('您还有其他想留给公司的建议吗？'),
      ]),
    ],
  },
  {
    id: 'remote-work',
    name: '远程与混合办公调研',
    category: 'employees',
    summary: '了解员工对办公地点及工作方式的偏好与实际体验。',
    theme: 'teal',
    intro: '我们希望打造更适合团队的工作方式，欢迎分享目前哪些做法对您有效、哪些仍有待优化。',
    thankYou: { title: '感谢您的宝贵意见', message: '我们将结合调研结果优化办公政策。' },
    pages: [
      page('', [
        single('您目前主要在哪里办公？', ['完全远程', '以远程为主', '远程与到岗各半', '以办公室为主', '完全在办公室'], { required: true }),
        slider('理想情况下，您每周希望去办公室工作几天？', { min: 0, max: 5, step: 1, minLabel: '0 天', maxLabel: '5 天' }),
        matrix('您对以下说法的同意程度：', [
          '我在当前办公环境中能高度专注',
          '我与团队保持着紧密联系',
          '会议对我的工作很有价值',
          '下班后我能顺利切换到休息状态',
        ], 'agree5'),
        ranking('请按重要程度排序，您最看重办公室的哪些价值？', ['与同事面对面交流', '安静专注的办公环境', '更完善的办公设备', '区分工作与生活界限', '向身边同事学习']),
        long('哪一项改变最能提升您每周的工作体验？'),
      ]),
    ],
  },
  {
    id: 'manager-feedback',
    name: '管理者向上反馈',
    category: 'employees',
    summary: '为管理者提供匿名且具可操作性的向上反馈。',
    theme: 'plum',
    intro: '您的回答完全匿名，将在汇总整个团队的意见后再反馈给您的管理者。',
    thankYou: { title: '感谢您的反馈', message: '坦诚的反馈能帮助优秀的管理者更进一步。' },
    pages: [
      page('', [
        matrix('我的直属主管……', [
          '为我设定了清晰的目标',
          '能给出有帮助的反馈',
          '支持我的个人成长',
          '公平对待每一位成员',
          '及时同步重要信息',
          '在我需要帮助时随时给予支持',
        ], 'agree5', { required: true }),
        rating('总体而言，您认为主管的管理效能如何？', { scale: 5, required: true }),
        long('您的主管有哪些做得好、值得继续保持的地方？'),
        long('您希望主管开始做或停止做哪些事情？'),
      ]),
    ],
  },
  {
    id: 'training-evaluation',
    name: '培训效果评估',
    category: 'employees',
    summary: '了解培训课程是否实用、组织是否顺畅。',
    theme: 'sand',
    intro: '感谢您参加本次培训，请分享您对本次课程的评价与建议。',
    thankYou: { title: '感谢您的反馈', message: '您的意见将帮助我们为大家策划更优质的培训。' },
    pages: [
      page('', [
        text('您参加的是哪一场培训？', { required: true }),
        rating('总体而言，您给本次培训打几分？', { scale: 5, required: true }),
        matrix('您对以下说法的同意程度：', [
          '培训内容与我的工作高度相关',
          '讲师讲解清晰透彻',
          '课程节奏安排合理',
          '我能将所学应用到实际工作中',
        ], 'agree5'),
        single('培训时长安排是否合适？', ['太短', '刚好合适', '太长']),
        long('本次培训中您收获最大的是什么？'),
        long('您希望未来的培训涵盖哪些主题？'),
        note('', '感谢您抽出时间帮助我们持续改进。'),
      ]),
    ],
  },
];
