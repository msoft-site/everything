/** Customer feedback templates. */
import { single, multi, rating, nps, matrix, long, text, page, dropdown, ranking, contact, note } from './dsl.js';

export default [
  {
    id: 'customer-satisfaction',
    name: '客户满意度调查',
    category: 'customer',
    summary: '评估客户对近期购买体验的满意度，发掘可优化环节。',
    theme: 'ocean',
    intro: '感谢您选择我们！这份简短的问卷将帮助我们了解哪些地方做得不错，以及哪些地方有待改进，大约需要 3 分钟。',
    thankYou: { title: '感谢您的宝贵反馈', message: '我们的团队会认真阅读每一份回复，持续为您优化体验。' },
    pages: [
      page('您的体验', [
        single('总体而言，您对近期的购买体验有多满意？', 'satisfied5', { required: true, key: 'overall' }),
        matrix(
          '请对以下各项进行评价：',
          ['产品质量', '性价比', '下单便捷度', '配送速度', '沟通服务'],
          'quality5',
        ),
        single('产品是否符合您的预期？', 'expect3'),
        long('有哪些地方让您感到失望，或者我们本可以做得更好的？', {
          showIf: ['overall', 'isNot', '非常满意'],
        }),
      ]),
      page('未来展望', [
        single('您有多大可能再次向我们购买？', 'likely5', { required: true }),
        multi('以下哪些改进会提高您再次购买的意愿？', [
          '更优惠的价格',
          '更快的配送速度',
          '更丰富的商品选择',
          '更详尽的产品说明',
          '会员积分与回馈计划',
        ], { other: { enabled: true, label: '其他建议' } }),
        long('还有其他想告诉我们的吗？'),
      ]),
    ],
  },
  {
    id: 'recommend-score',
    name: '净推荐值 (NPS) 调查',
    category: 'customer',
    summary: '经典的 0 至 10 分推荐意愿调研，并追问评分原因。',
    theme: 'paper',
    intro: '仅需几个简短问题，您的回答将帮助我们了解对您而言最重要的体验。',
    thankYou: { title: '感谢您抽出宝贵时间', message: '感谢您帮助我们不断进步。' },
    pages: [
      page('', [
        nps('您有多大可能向朋友或同事推荐我们？', { required: true }),
        long('您给出这个分数的主要原因是什么？', { placeholder: '请用一两句话简要说明' }),
        single('我们可以就您的反馈进一步联系您吗？', ['可以', '不需要'], { key: 'followup' }),
        text('方便联系您的电子邮箱是？', {
          showIf: ['followup', 'is', '可以'],
          validation: { kind: 'email', min: '', max: '', message: '' },
        }),
      ]),
    ],
  },
  {
    id: 'product-feedback',
    name: '产品反馈调查',
    category: 'customer',
    summary: '了解用户如何使用产品、最看重哪些功能以及尚缺哪些能力。',
    theme: 'plum',
    intro: '我们一直在努力打磨产品，欢迎告诉我们您目前的使用感受。',
    thankYou: { title: '感谢您助力产品成长', message: '您的想法将直接传达给我们的产品团队。' },
    pages: [
      page('使用情况', [
        single('您多久使用一次本产品？', ['每天', '每周几次', '每月几次', '每月少于一次'], { required: true }),
        multi('您主要用本产品来做什么？', ['日常工作', '个人项目', '学习研究', '团队协作'], {
          other: { enabled: true, label: '其他（请注明）' },
        }),
        ranking('请按对您的重要程度对以下特性排序：', ['运行速度', '简单易用', '生态集成', '稳定可靠', '价格实惠']),
      ]),
      page('改进建议', [
        rating('总体而言，您给本产品打几分？', { scale: 5, required: true }),
        long('您最希望我们新增或改进哪一项功能？'),
        single('如果今后无法再使用本产品，您会有什么感受？', ['非常失望', '有些失望', '不会失望']),
      ]),
    ],
  },
  {
    id: 'website-usability',
    name: '网站易用性调查',
    category: 'customer',
    summary: '了解访客能否顺利找到所需信息，以及在哪些环节遇到阻碍。',
    theme: 'slate',
    intro: '帮助我们把网站做得更好用，本问卷大约需要 3 分钟。',
    thankYou: { title: '感谢您的反馈', message: '您的意见将帮助我们为所有访客打造更出色的网站体验。' },
    pages: [
      page('', [
        single('您今天访问本网站的主要目的是什么？', [
          '了解产品或服务',
          '购买商品',
          '寻求帮助或技术支持',
          '查询订单或账户信息',
        ], { other: { enabled: true, label: '其他目的' }, required: true }),
        single('您是否顺利完成了此次访问的目标？', ['是的', '部分完成', '没有'], { required: true, key: 'done' }),
        long('是什么阻碍了您完成目标？', { showIf: ['done', 'isNot', '是的'] }),
        single('在网站上查找所需内容是否容易？', 'easy5'),
        matrix('您对以下描述的同意程度：', [
          '页面加载速度快',
          '文字清晰易读',
          '页面布局合理清晰',
          '在手机上浏览体验良好',
        ], 'agree5'),
        long('对我们的网站还有其他建议吗？'),
      ]),
    ],
  },
  {
    id: 'support-experience',
    name: '客服支持体验调查',
    category: 'customer',
    summary: '在客服工单结束后进行回访，确认问题是否已妥善解决。',
    theme: 'teal',
    intro: '您近期联系过我们的客服支持团队，我们非常想了解本次服务的体验如何。',
    thankYou: { title: '感谢您的反馈', message: '我们将根据您的反馈持续培训团队并解决常见问题。' },
    pages: [
      page('', [
        single('您的问题得到解决了吗？', ['完全解决了', '部分解决', '尚未解决'], { required: true, key: 'resolved' }),
        dropdown('您是通过哪种渠道联系我们的？', ['电子邮箱', '在线客服', '电话', '帮助中心表单', '社交媒体']),
        rating('您对本次获得的客服支持打几分？', { scale: 5, required: true, minLabel: '非常差', maxLabel: '非常棒' }),
        matrix('请对客服人员在以下方面的表现进行评价：', ['友好耐心', '专业知识', '响应速度', '解答清晰度'], 'quality5'),
        long('目前还有哪些问题尚未解决？我们该如何进一步协助您？', { showIf: ['resolved', 'isNot', '完全解决了'] }),
        note('需要我们回访您吗？', '如有需要，请在下方留下您的联系方式，我们的团队成员将主动与您联系（选填）。'),
        contact('您的联系方式', ['name', 'email']),
      ]),
    ],
  },
];
