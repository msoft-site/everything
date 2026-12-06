/** Education templates. */
import { single, multi, rating, matrix, long, text, page, dropdown, slider } from './dsl.js';

export default [
  {
    id: 'course-evaluation',
    name: '课程评估问卷',
    category: 'education',
    summary: '学期末收集学生对课程内容、教学质量与学习负荷的反馈。',
    theme: 'sand',
    intro: '本问卷采用匿名方式收集，您的反馈将帮助我们为后续同学持续改进课程质量。',
    thankYou: { title: '感谢您的评价', message: '任课教师将在成绩公布后查看汇总结果。' },
    pages: [
      page('课程本身', [
        text('您正在评估哪一门课程？', { required: true }),
        rating('总体而言，您给这门课程打几分？', { scale: 5, required: true }),
        matrix('您对以下说法的同意程度：', [
          '课程目标清晰明确',
          '课程资料有助于我的学习',
          '作业内容与课堂讲授匹配',
          '评分标准公平合理',
        ], 'agree5'),
        slider('课外时间里，您每周大约在这门课程上花费多少小时？', { min: 0, max: 20, step: 1, minLabel: '0 小时', maxLabel: '20 小时及以上' }),
      ]),
      page('教学质量', [
        matrix('任课教师……', ['讲解清晰易懂', '备课充分', '鼓励提问与讨论', '给出了有帮助的反馈', '课外也能及时答疑'], 'agree5'),
        long('课程中哪一部分对您的学习帮助最大？'),
        long('您认为这门课程有哪些方面可以改进？'),
      ]),
    ],
  },
  {
    id: 'student-wellbeing',
    name: '学生身心状态关怀',
    category: 'education',
    summary: '温和、保密地了解学生近期的学习与心理健康状态。',
    theme: 'meadow',
    options: { format: 'focus' },
    intro: '本次关怀问卷严格保密，答案没有对错之分，您也可以跳过任意题目。',
    thankYou: { title: '感谢您的分享', message: '如果您想找人聊聊，学生心理与支持中心随时欢迎您的到来。' },
    pages: [
      page('', [
        single('这周您的整体状态感觉怎么样？', ['非常好', '不错', '一般', '不太好', '很吃力'], { key: 'mood' }),
        matrix('过去两周里，您有多频繁地有以下感受？', [
          '能够跟上学习进度',
          '与朋友保持良好联系',
          '休息充足、精力充沛',
          '感到焦虑或压力较大',
        ], 'frequency5'),
        single('在学校里，是否有您愿意倾诉的老师或成年人？', ['有', '不确定', '没有']),
        single('您希望学生支持中心的老师主动联系您吗？', ['是的，请联系我', '不用了，谢谢'], { key: 'contact' }),
        text('最方便联系到您的方式是？', { showIf: ['contact', 'is', '是的，请联系我'], placeholder: '电子邮箱或手机号' }),
        long('还有什么想让我们了解的吗？'),
      ]),
    ],
  },
  {
    id: 'parent-feedback',
    name: '家长反馈调查',
    category: 'education',
    summary: '向家长了解家校沟通、学习进展与校园生活体验。',
    theme: 'forest',
    intro: '我们非常重视家校合作，诚邀您分享对本学年以来学校工作的看法与建议。',
    thankYou: { title: '感谢您的配合', message: '我们将在下期家校通讯中分享本次调研的汇总结果。' },
    pages: [
      page('', [
        dropdown('您的孩子目前就读于哪个年级？', ['幼儿园', '一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '七年级', '八年级'], { required: true }),
        matrix('您对以下说法的同意程度：', [
          '孩子在学校感到安全放心',
          '孩子喜欢在学校学习',
          '老师会及时向我反馈学习进展',
          '学校能够及时回应我的关切',
        ], 'agree5', { required: true }),
        multi('您希望通过哪些渠道接收学校通知？', ['电子邮箱', '短信', '家校通应用', '纸质通知单', '线下家长会']),
        single('您对孩子目前的作业量是否满意？', ['太多了', '比较合适', '太少了', '不确定']),
        long('您认为学校最需要改进的一点是什么？'),
      ]),
    ],
  },
];
