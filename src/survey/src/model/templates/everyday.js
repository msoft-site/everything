/** Everyday templates: small, quick surveys and forms. */
import { single, multi, rating, long, text, page, contact, date, boxes, dropdown, note } from './dsl.js';

export default [
  {
    id: 'meeting-feedback',
    name: '会议效率反馈',
    category: 'everyday',
    summary: '评估例会是否高效、是否值得大家投入时间。',
    theme: 'slate',
    intro: '帮助我们把会议变得更简短高效，本问卷只需 1 分钟。',
    thankYou: { title: '感谢反馈', message: '我们将在下次会议上回顾大家提出的建议。' },
    pages: [
      page('', [
        rating('本次会议对您有多大帮助？', { scale: 5, required: true, minLabel: '毫无帮助', maxLabel: '非常有帮助' }),
        single('会议时长是否合适？', ['太短', '刚好合适', '太长']),
        single('本次会议的目标和结论是否清晰明确？', ['清晰', '一般', '不清晰']),
        single('本次会议是否可以通过一封邮件或消息替代？', ['可以', '也许可以', '不可以']),
        long('我们该如何改进这类会议？'),
      ]),
    ],
  },
  {
    id: 'quick-poll',
    name: '快速投票',
    category: 'everyday',
    summary: '单题快速表决，适合团队迅速达成共识。',
    theme: 'rose',
    options: { format: 'focus', progressBar: 'off', numbering: false },
    intro: '',
    thankYou: { title: '投票已记录', message: '感谢您的参与。' },
    pages: [
      page('', [
        single('您更倾向于哪个方案？', ['方案 A', '方案 B', '方案 C'], { required: true }),
        long('还有什么补充说明吗？', { placeholder: '选填' }),
      ]),
    ],
  },
  {
    id: 'contact-form',
    name: '联系我们表单',
    category: 'everyday',
    summary: '简洁通用的咨询、需求提交与留言表单。',
    theme: 'paper',
    options: { numbering: false, buttons: { prev: '上一步', next: '下一步', done: '发送留言' } },
    intro: '请给我们留言，我们将在两个工作日内尽快回复您。',
    thankYou: { title: '留言已发送', message: '感谢您与我们联系，我们将尽快回复。' },
    pages: [
      page('', [
        contact('您的联系方式', ['name', 'email', 'phone'], { required: ['name', 'email'] }),
        dropdown('您留言的主题是？', ['一般咨询', '技术支持', '销售与报价', '商务合作', '意见反馈'], {
          other: { enabled: true, label: '其他事项' },
          required: true,
        }),
        long('留言内容', { required: true, placeholder: '请问有什么可以帮您？' }),
        single('您希望我们通过哪种方式回复您？', ['电子邮箱', '电话'], { layout: 'horizontal' }),
      ]),
    ],
  },
  {
    id: 'event-rsvp',
    name: '团队聚餐报名',
    category: 'everyday',
    summary: '统计团队聚餐出席情况、携伴信息及餐品偏好。',
    theme: 'meadow',
    options: { numbering: false },
    intro: '一起来参加团队聚餐吧！请于周五前告知我们您是否能够出席。',
    thankYou: { title: '感谢回复', message: '届时不见不散！' },
    pages: [
      page('', [
        text('您的姓名', { required: true }),
        single('您能来参加吗？', ['可以，我会准时参加', '抱歉，这次无法参加'], {
          required: true,
          key: 'going',
          skip: { '抱歉，这次无法参加': 'end' },
        }),
        single('您会携带一位家属或朋友吗？', ['不携带', '是的，带一位'], { showIf: ['going', 'is', '可以，我会准时参加'], key: 'guest' }),
        boxes('随行人员信息', ['随行人员姓名', '随行人员饮食禁忌'], { showIf: ['guest', 'is', '是的，带一位'] }),
        multi('您更喜欢哪些餐品？', ['披萨', '沙拉', '三明治', '寿司', '素食餐品'], { showIf: ['going', 'is', '可以，我会准时参加'] }),
        date('如果聚餐改期，还有哪一天您方便？', { showIf: ['going', 'is', '可以，我会准时参加'] }),
        note('', '我们将向所有确认参加的同事发送日历邀请。'),
      ]),
    ],
  },
];
