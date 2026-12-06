/** Health and community templates. */
import { single, multi, rating, nps, matrix, long, page, dropdown, ranking, text, contact } from './dsl.js';

export default [
  {
    id: 'patient-experience',
    name: '就医体验调查',
    category: 'community',
    summary: '了解患者从预约挂号到诊后随访的完整就医体验。',
    theme: 'teal',
    intro: '感谢您选择本诊所。您的回答将严格保密，并将帮助我们为每位患者提供更优质的医疗服务。',
    thankYou: { title: '感谢您的反馈', message: '如您对诊疗有任何紧急疑问，请直接致电诊所。' },
    pages: [
      page('您的就诊过程', [
        single('您是通过哪种方式预约挂号的？', ['在线预约', '电话预约', '现场挂号', '他人代为预约']),
        single('在需要就诊时，预约挂号是否方便？', 'easy5'),
        matrix('请对以下各项进行评价：', ['候诊时间', '工作人员态度', '环境整洁度', '医生问诊时间', '后续诊疗说明的清晰度'], 'quality5', { required: true }),
      ]),
      page('整体评价', [
        nps('您有多大可能将本诊所推荐给亲友？', { required: true }),
        single('您是否感到自己的诉求得到了充分倾听？', ['完全是的', '在一定程度上是的', '没有']),
        long('我们在哪些方面还可以做得更好？'),
      ]),
    ],
  },
  {
    id: 'volunteer-feedback',
    name: '志愿者反馈调查',
    category: 'community',
    summary: '了解志愿者的参与动力以及如何更好地为他们提供支持。',
    theme: 'meadow',
    intro: '正是因为有志愿者的无私奉献，我们的公益行动才得以顺利开展。欢迎分享您的志愿服务体验。',
    thankYou: { title: '衷心感谢您的付出', message: '我们会认真阅读每一份反馈，并向大家分享后续的改进举措。' },
    pages: [
      page('', [
        single('您参与我们的志愿服务有多长时间了？', ['不足 3 个月', '3 至 12 个月', '1 至 3 年', '3 年以上']),
        rating('您对自己的志愿服务体验有多满意？', { scale: 5, shape: 'heart', required: true }),
        matrix('您对以下说法的同意程度：', ['我获得了充分的培训', '我感受到了认可与尊重', '我的时间得到了合理利用', '遇到问题时我知道该联系谁'], 'agree5'),
        ranking('最能激励您参与志愿服务的因素是？（请排序）', ['回馈社区', '结识新朋友', '学习新技能', '认同公益事业', '积累职业经验']),
        single('明年您有多大可能继续参与志愿服务？', 'likely5'),
        long('哪些改进能让您的志愿服务体验更好？'),
      ]),
    ],
  },
  {
    id: 'community-needs',
    name: '社区需求调研',
    category: 'community',
    summary: '了解居民最关心的本地公共服务与社区改善方向。',
    theme: 'sand',
    intro: '帮助我们制定来年的社区规划，告诉我们您所在社区最需要关注和改善的事项。',
    thankYou: { title: '感谢您的参与', message: '调研结果将在下次社区公开会议上公布。' },
    pages: [
      page('您所在的社区', [
        text('您居住在哪个社区或片区？'),
        single('您在该区域居住了多长时间？', ['不足 1 年', '1 至 5 年', '6 至 10 年', '10 年以上']),
        matrix('您对以下本地公共服务的满意度如何？', ['公园与绿地', '公共交通', '街道安全与照明', '图书馆与社区中心', '垃圾处理与回收'], 'satisfied5'),
      ]),
      page('优先事项', [
        ranking('请按重要程度对以下改善项目进行排序：', ['保障性住房', '青少年活动项目', '道路修缮', '扶持本地商户', '医疗健康服务']),
        multi('您有兴趣参加哪些社区活动？', ['农夫市集', '社区清洁日', '文化节庆', '体育联赛', '居民议事会']),
        long('哪一项改变最能提升您所在社区的生活品质？'),
        dropdown('您的年龄段是？', 'age'),
        single('您是否希望接收社区项目的最新动态？', ['是', '否'], { key: 'updates' }),
        contact('请留下您的联系方式以便接收通知：', ['name', 'email'], { required: ['email'], showIf: ['updates', 'is', '是'] }),
      ]),
    ],
  },
];
