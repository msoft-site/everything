/** Event templates. */
import { single, multi, rating, nps, matrix, long, page, dropdown, contact, date, note } from './dsl.js';

export default [
  {
    id: 'event-feedback',
    name: '活动会后反馈',
    category: 'events',
    summary: '收集参会者对议程、场地和活动组织的评价与建议。',
    theme: 'rose',
    intro: '感谢您的莅临！欢迎分享本次活动的亮点以及我们下次可以做得更好的地方。',
    thankYou: { title: '感谢您的参与', message: '期待在下次活动中再次与您相见。' },
    pages: [
      page('本次活动', [
        rating('总体而言，您给本次活动打几分？', { scale: 5, required: true }),
        matrix('请对以下各项进行评价：', ['演讲嘉宾与议程', '活动场地', '餐饮茶歇', '交流互动机会', '组织安排与日程'], 'quality5'),
        single('参加本次活动是否物有所值？', ['是的', '一般', '不太值']),
      ]),
      page('未来期待', [
        nps('您有多大可能将本活动推荐给同事？'),
        single('下次您还会参加吗？', 'yesnomaybe', { required: true }),
        multi('下次活动您希望看到哪些主题？', ['实操工作坊', '行业趋势洞察', '实战案例解析', '职业发展分享', '圆桌论坛'], {
          other: { enabled: true, label: '其他主题' },
        }),
        long('本次活动最让您印象深刻的亮点是什么？'),
        long('您认为哪些方面可以进一步改进？'),
      ]),
    ],
  },
  {
    id: 'event-registration',
    name: '活动报名表',
    category: 'events',
    summary: '收集参会者信息、场次选择及饮食或无障碍需求。',
    theme: 'ocean',
    intro: '请填写以下表单预留您的席位，大约需要 2 分钟。',
    thankYou: { title: '报名成功', message: '我们很快会将确认函及活动详情发送至您的邮箱。' },
    pages: [
      page('基本信息', [
        contact('您的联系方式', ['name', 'company', 'email', 'phone'], { required: ['name', 'email'] }),
        dropdown('您是通过哪种渠道了解到本次活动的？', ['同事推荐', '邮件订阅', '社交媒体', '搜索引擎', '往期活动'], {
          other: { enabled: true, label: '其他渠道' },
        }),
      ]),
      page('参会安排', [
        single('您计划参加哪几天的活动？', ['仅第一天', '仅第二天', '两天均参加'], { required: true }),
        multi('您对哪些环节感兴趣？', ['开幕主旨演讲', '上午工作坊', '下午圆桌论坛', '晚间交流酒会']),
        multi('您是否有特殊饮食需求？', ['蛋奶素', '纯素', '无麸质', '无乳制品', '清真', '犹太洁食'], {
          none: { enabled: true, label: '无特殊需求' },
          other: { enabled: true, label: '其他（请注明）' },
        }),
        long('为了方便您全程参与，是否需要任何无障碍协助？', { placeholder: '选填' }),
      ]),
    ],
  },
  {
    id: 'webinar-feedback',
    name: '线上研讨会反馈',
    category: 'events',
    summary: '适用于线上分享、直播与网络研讨会的会后简短回访。',
    theme: 'midnight',
    intro: '感谢观看本次分享！抽出 2 分钟分享您的感受，帮助我们打造更优质的线上活动。',
    thankYou: { title: '感谢您的反馈', message: '回放视频与演示文稿将发送给所有已报名的观众。' },
    pages: [
      page('', [
        rating('总体而言，您给本次线上研讨会打几分？', { scale: 5, required: true }),
        single('您是通过哪种方式参与的？', ['观看直播', '观看回放']),
        matrix('您对以下说法的同意程度：', ['分享内容实用有价值', '主讲人表达生动有感染力', '时长安排合适', '音视频清晰流畅'], 'agree5'),
        single('您的疑问是否都得到了解答？', ['是的', '没有完全解答', '我没有提问'], { key: 'answered' }),
        long('还有哪个问题您希望能得到解答？', { showIf: ['answered', 'is', '没有完全解答'] }),
        multi('未来的线上研讨会，您希望涵盖哪些内容？', ['入门基础主题', '进阶深度主题', '现场产品演示', '客户成功案例', '互动答疑专场']),
        date('如果安排后续专题分享，哪一天比较适合您？', { date: true, time: false }),
        note('', '您可以随时退订我们的线上活动邀请通知。'),
      ]),
    ],
  },
];
