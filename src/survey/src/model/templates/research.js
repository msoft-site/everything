/** Market research templates. */
import { single, multi, rating, matrix, long, page, dropdown, ranking, slider, note, text } from './dsl.js';

export default [
  {
    id: 'concept-test',
    name: '产品概念测试',
    category: 'research',
    summary: '在正式研发前，向目标受众验证新产品构想的吸引力。',
    theme: 'plum',
    intro: '我们正在探索一个全新的产品构想，非常希望能听到您的真实看法，本问卷大约需要 2 分钟。',
    thankYou: { title: '感谢您的参与', message: '您的反馈将直接影响我们下一步的产品决策。' },
    pages: [
      page('关于您', [
        single('以下哪项最符合您目前的身份？', ['小微企业主', '大型企业员工', '自由职业者', '在校学生', '以上都不是'], {
          required: true,
          skip: { '以上都不是': 'disqualify' },
        }),
        dropdown('您的年龄段是？', 'age'),
      ]),
      page('产品构想', [
        note('设想这样一个产品', '请将此处替换为您的产品构想简介：它是什么、面向哪些用户，以及主要解决什么痛点。'),
        single('这个构想对您有多大吸引力？', ['完全没有吸引力', '略有吸引力', '有一定吸引力', '非常有吸引力', '极具吸引力'], { required: true }),
        single('您有多大可能愿意试用它？', 'likely5', { required: true }),
        single('与您目前使用的工具相比，这个构想给您的新颖程度如何？', ['完全不新颖', '略有新意', '比较新颖', '非常新颖']),
        long('这个构想中最吸引您的是什么？'),
        long('有哪些顾虑可能会阻止您去尝试它？'),
      ]),
    ],
  },
  {
    id: 'pricing-research',
    name: '定价调研',
    category: 'research',
    summary: '评估用户的付费意愿，了解哪些套餐权益最具价值。',
    theme: 'paper',
    intro: '帮助我们制定更合理的产品定价。答案没有对错，我们只希望了解您的真实想法。',
    thankYou: { title: '感谢您的宝贵意见', message: '感谢您帮助我们打造更贴合客户需求的定价方案。' },
    pages: [
      page('', [
        single('您更倾向于哪种软件付费方式？', ['按月订阅', '按年订阅', '一次性买断', '按用量计费'], { required: true }),
        slider('月费在多少元时，您会觉得这款产品非常划算？', { min: 0, max: 100, step: 5, minLabel: '¥0', maxLabel: '¥100' }),
        slider('月费达到多少元时，您会觉得太贵而不再考虑？', { min: 0, max: 200, step: 5, minLabel: '¥0', maxLabel: '¥200' }),
        ranking('请按对您的重要程度对以下套餐权益排序：', ['更大存储空间', '优先客服支持', '团队协作账号', '高级统计报表', '第三方集成']),
        multi('以下哪些措施会让您更放心地付费？', ['免费试用期', '无理由退款保障', '提供有限额度的免费版', '学生或非营利组织折扣'], {
          none: { enabled: true, label: '以上都不是' },
        }),
        long('关于产品定价，您还有其他建议吗？'),
      ]),
    ],
  },
  {
    id: 'brand-awareness',
    name: '品牌认知度调研',
    category: 'research',
    summary: '衡量受众对自身品牌与竞品的认知度及品牌形象印象。',
    theme: 'graphite',
    intro: '这是一份关于该品类品牌的简短调研，大约需要 2 分钟。',
    thankYou: { title: '感谢您的参与', message: '您的回答完全匿名，仅用于市场研究分析。' },
    pages: [
      page('', [
        text('提起这一领域的企业或品牌时，您脑海中第一个想到的是哪一个？', { required: true }),
        multi('以下品牌中，您听说过哪些？', ['品牌 A', '品牌 B', '品牌 C', '品牌 D'], {
          none: { enabled: true, label: '以上都没有' },
          required: true,
          key: 'heard',
        }),
        single('过去一年中，您使用过品牌 A 吗？', ['使用过', '没有使用过'], { showIf: ['heard', 'is', '品牌 A'], key: 'used' }),
        rating('您对品牌 A 的使用体验打几分？', { scale: 5, showIf: ['used', 'is', '使用过'] }),
        matrix('以下词语在多大程度上符合您对品牌 A 的印象？', ['值得信赖', '富有创新', '性价比高', '亲切友好'], ['完全不符合', '略微符合', '比较符合', '非常符合'], {
          showIf: ['heard', 'is', '品牌 A'],
        }),
        multi('最近您在哪些渠道看到或听说过品牌 A？', ['线上广告', '社交媒体', '电视或广播', '亲友推荐', '线下门店'], {
          none: { enabled: true, label: '最近没见过' },
          showIf: ['heard', 'is', '品牌 A'],
        }),
      ]),
    ],
  },
];
