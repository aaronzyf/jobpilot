/**
 * V2EX 适配器的冻结样本。
 *
 * 全部按真实帖子的结构手写，**联系方式已替换成示例值**：这些 fixture 会进公开仓库，
 * 原帖里的邮箱与微信号是别人公开发布的招聘联系方式，不该被顺手搬过来。
 * 结构与措辞尽量贴近原样，因为要测的正是「规则能不能啃动真实写法」。
 */

export interface FixtureTopic {
  id: number
  title: string
  content: string
  created: number
  replies: number
  author: string
}

/** 多岗位合集 + HTML 实体 + 内推标签。真实样本：某银行每周更新的岗位清单 */
export const MULTI_POSTING: FixtureTopic = {
  id: 1260974,
  title: '[内推]20261130 某某银行 广州 &amp; 天津 | 62 个在招岗位',
  content: [
    '广州 25 个 | 天津 37 个',
    '',
    '社招，5 年以上经验，硕士以上学历可放宽。Work life balance，年假 15-20 天，每周两到三天居家办公。',
    '',
    '简历发我内推（wechat base64）：ZGVtb193ZWNoYXRfMDAx',
    '',
    '📍 广州（25 个岗位）',
    '',
    'Band 4',
    '',
    '岗位 | 部门 | 截止 | 概括',
    '---|---|---|---',
    '[风控平台技术负责人](https://jobs.example.com/job/risk-head/63618) | 风控 | 2027/1/1 | 平台技术负责人，需 15 年以上经验'
  ].join('\n'),
  created: 1796055120,
  replies: 3,
  author: 'referral_bot'
}

/** 城市 + 公司 + 邮箱 + 校招社招标签 */
export const CITY_AND_EMAIL: FixtureTopic = {
  id: 1260945,
  title: '[杭州] 某某实验室 科学数据枢纽研究中心 招 大模型 / 搜索 / 数据平台 工程师（校招+社招+博后）',
  content: [
    '> 某某实验室（省级实验室，智能计算方向）科学数据枢纽研究中心，杭州，20 个岗位在招。',
    '>',
    '> 技术侧想找的人：',
    '> - 大模型训练：分布式训练优化、强化学习训练框架',
    '> - 搜索：检索系统开发、召回排序算法',
    '>',
    '> 要求：熟悉主流深度学习框架，工程实现能力扎实；有顶会论文或大规模集群训练经验优先。',
    '>',
    '> 待遇：市场化薪酬一人一议，可叠加专项人才基金。',
    '',
    '简历投 hr@example-lab.cn，标题写「姓名-意向岗位」。'
  ].join('\n'),
  created: 1796050000,
  replies: 1,
  author: 'lab_hr'
}

/** 竖线分栏 + 方括号小标题 + 括号里的薪资 */
export const BAR_SPLIT: FixtureTopic = {
  id: 1260924,
  title: '某某 AI | Design Engineer 全职',
  content: [
    '我们在做 AI Agent 产品，团队在北京与上海。',
    '',
    '薪资：35-45W/年，另有期权。',
    '',
    '[你将负责什么] 你将作为设计师定义新一代 AI Agent 的产品形态；',
    '全链路参与 C 端与 B 端产品研发，和最前沿的大模型团队一起打磨体验。',
    '',
    '[你需要具备什么]',
    'AI-native 设计师，有一定的编程实践和技术理解。',
    '三年以上复杂系统的界面设计经验。',
    '',
    '联系方式：design@example.ai'
  ].join('\n'),
  created: 1796040000,
  replies: 5,
  author: 'design_lead'
}

/** 地点写在标题尾巴上 + base64 的 TG 联系方式 */
export const LOCATION_SUFFIX: FixtureTopic = {
  id: 1260582,
  title: '具身模型算法研究员-世界模型，地点北京',
  content: [
    '聚焦下一代具身智能模型与技术范式，负责全模态世界模型的架构设计与训练方法迭代。',
    '',
    '岗位职责',
    '',
    '负责多模态统一建模与训练稳定性优化。',
    '负责真机数据闭环与评测体系搭建。',
    '',
    '任职要求',
    '',
    '人工智能、计算机科学、机器人学等相关专业硕士及以上学历，博士优先。',
    '有大模型训练或具身智能方向的落地经验。',
    '',
    'TG: QGpvaW5fcm9ib3RpY3M=  （base64）'
  ].join('\n'),
  created: 1796000000,
  replies: 2,
  author: 'robot_lab'
}

/** 一帖一岗、几乎无结构：只能靠标题兜底 */
export const BARE_TITLE: FixtureTopic = {
  id: 1260368,
  title: 'NVIDIA 招聘｜AI Networking 软件工程师',
  content: '组内直招，负责数据中心网络软件。简历发 hiring@example.com。',
  created: 1795900000,
  replies: 0,
  author: 'nvidian'
}

export const ALL_TOPICS = [
  MULTI_POSTING,
  CITY_AND_EMAIL,
  BAR_SPLIT,
  LOCATION_SUFFIX,
  BARE_TITLE
]

/** v1 JSON 应答：与线上返回结构一致（只保留用到的字段） */
export function v1Payload(topics: FixtureTopic[] = ALL_TOPICS): string {
  return JSON.stringify(
    topics.map((t) => ({
      id: t.id,
      title: t.title,
      url: `https://www.v2ex.com/t/${t.id}`,
      content: t.content,
      content_rendered: `<p>${t.content.split('\n').join('</p>\n<p>')}</p>`,
      created: t.created,
      replies: t.replies,
      member: { username: t.author }
    }))
  )
}

/** RSS 应答：entry 结构与线上一致，content 用 CDATA 包 HTML */
export function rssPayload(topics: FixtureTopic[] = ALL_TOPICS): string {
  const entries = topics
    .map(
      (t, i) => `<entry>
	<title>${t.title}</title>
	<link rel="alternate" type="text/html" href="https://www.v2ex.com/t/${t.id}#reply${t.replies}" />
	<id>tag:www.v2ex.com,2026-11-30:/t/${t.id}</id>
	<published>${new Date((t.created + i) * 1000).toISOString()}</published>
	<author><name>${t.author}</name></author>
	<content type="html"><![CDATA[
	<p>${t.content.split('\n').join('</p>\n<p>')}</p>
]]></content>
</entry>`
    )
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
	<title>酷工作 - V2EX</title>
${entries}
</feed>`
}
