/**
 * V2EX 帖子的结构化解析。
 *
 * 输入是人写的招聘帖，输出是尽量确定的字段。这里是**规则**而不是模型：
 * 酷工作的帖子结构相当模板化（`[城市] 公司 内推：岗位，薪资`），规则能吃掉大半，
 * 而规则的错法是可预期的——抽不到就留空，不会编造。等 LLM 网关接上之后，
 * 这里的产物正好是「需要模型兜底」的判定依据：哪些字段规则没抽到，就送哪几个。
 *
 * 所有函数都是纯函数，输入字符串输出结构，不碰网络也不碰数据库。
 */

import type { EmploymentType, RemoteType } from '../../domain/types'
import {
  collapse,
  decodeBase64Hints,
  findEmails,
  lines,
  normalizeObscuredEmails,
  oneLine,
  sentences,
  truncate,
  unique
} from './text'

// ---------------------------------------------------------------- 城市

/**
 * 城市词表。
 *
 * 用词表而不是「任意 2-4 个汉字」：`[硬件]`、`[内推]` 这类方括号标注很常见，
 * 宽口径会把它们当成城市，后面所有地点判断跟着错。宁可认不出冷门城市。
 */
const CHINA_CITIES = [
  '北京', '上海', '广州', '深圳', '杭州', '南京', '苏州', '成都', '重庆', '武汉',
  '西安', '长沙', '天津', '青岛', '郑州', '合肥', '厦门', '福州', '济南', '大连',
  '沈阳', '哈尔滨', '长春', '昆明', '南宁', '贵阳', '南昌', '太原', '石家庄', '兰州',
  '无锡', '宁波', '东莞', '佛山', '珠海', '中山', '惠州', '常州', '南通', '绍兴',
  '嘉兴', '温州', '金华', '泉州', '烟台', '潍坊', '徐州', '保定', '廊坊', '海口',
  '三亚', '乌鲁木齐', '呼和浩特', '银川', '西宁', '拉萨', '香港', '澳门', '台北'
]

const OVERSEAS_CITIES = ['新加坡', '东京', '首尔', '纽约', '硅谷', '伦敦', '柏林', '迪拜']

const CITIES = [...CHINA_CITIES, ...OVERSEAS_CITIES]

/** 城市归属用来填 country 字段：jobs.country 不能为空，海外城市留空由上层按渠道兜底 */
export function isChineseCity(name: string): boolean {
  return CHINA_CITIES.includes(name)
}

/** 方括号里出现这些词，说明它标注的不是城市而是别的信息 */
const BRACKET_NOISE = /内推|招聘|岗位|更新|急招|远程|全职|兼职|实习|外包|硬件|软件|算法|开发|设计|产品|运营|销售|年薪|月薪|面议/

function containsCity(text: string): string[] {
  return CITIES.filter((city) => text.includes(city))
}

function normalizeCityName(raw: string): string {
  // 「上海张江」「北京五道口」这类带片区的写法，只留城市
  return CITIES.find((city) => raw.startsWith(city)) ?? raw
}

// ---------------------------------------------------------------- 薪资

export interface SalaryHint {
  /** 原文片段，直接展示（「18-35K」「35-45W/年」），不做二次格式化 */
  text: string
  /** 折算成「元 / 月」，便于比较与筛选 */
  min?: number
  max?: number
  currency: string
}

/** 月薪按 21.75 个工作日折算日薪；这是国内招聘通用的粗算口径 */
const WORKDAYS_PER_MONTH = 21.75

/**
 * 从一段文字里找薪资。
 *
 * 顺序有意义：先匹配带单位的区间，再匹配裸区间。「18-35K」不能被当成
 * 「18-35」这种无单位数字，「35-45W/年」也不能被 K 规则先吃掉。
 */
export function parseSalary(input: string): SalaryHint | undefined {
  const text = oneLine(input)
  if (!text) return undefined

  const k = text.match(/(\d+(?:\.\d+)?)\s*[-~—－到至]\s*(\d+(?:\.\d+)?)\s*[kKＫ千]/)
  if (k) {
    const min = Number(k[1]) * 1000
    const max = Number(k[2]) * 1000
    return { text: k[0].replace(/\s+/g, ''), min, max, currency: 'CNY' }
  }

  const wanYear = text.match(/(\d+(?:\.\d+)?)\s*[-~—－到至]\s*(\d+(?:\.\d+)?)\s*[wWＷ万]\s*\/?\s*(?:年|year)/)
  if (wanYear) {
    const min = Math.round((Number(wanYear[1]) * 10000) / 12)
    const max = Math.round((Number(wanYear[2]) * 10000) / 12)
    return { text: wanYear[0].replace(/\s+/g, ''), min, max, currency: 'CNY' }
  }

  const wanMonth = text.match(/(\d+(?:\.\d+)?)\s*[-~—－到至]\s*(\d+(?:\.\d+)?)\s*[wWＷ万]/)
  if (wanMonth) {
    return {
      text: wanMonth[0].replace(/\s+/g, ''),
      min: Number(wanMonth[1]) * 10000,
      max: Number(wanMonth[2]) * 10000,
      currency: 'CNY'
    }
  }

  const day = text.match(/(\d+(?:\.\d+)?)\s*[-~—－]?\s*(\d+(?:\.\d+)?)?\s*元?\s*\/\s*(?:天|日)/)
  if (day) {
    const min = Math.round(Number(day[1]) * WORKDAYS_PER_MONTH)
    const max = day[2] ? Math.round(Number(day[2]) * WORKDAYS_PER_MONTH) : undefined
    return { text: day[0].replace(/\s+/g, ''), min, max, currency: 'CNY' }
  }

  const month = text.match(/(\d{4,6})\s*[-~—－到至]\s*(\d{4,6})\s*(?:元)?\s*\/?\s*月?/)
  if (month) {
    const min = Number(month[1])
    const max = Number(month[2])
    // 裸的四位数区间容易被当成「2024-2026 年」之类的年份，加个可信范围
    if (min >= 2000 && max <= 200000) {
      return { text: month[0].replace(/\s+/g, ''), min, max, currency: 'CNY' }
    }
  }

  return undefined
}

// ---------------------------------------------------------------- 用工类型

export function inferEmployment(input: string): EmploymentType {
  if (/实习|intern/i.test(input)) return 'intern'
  if (/兼职|part[\s-]?time/i.test(input)) return 'parttime'
  if (/外包|驻场|freelanc|contract|合同工|项目制/i.test(input)) return 'contract'
  return 'fulltime'
}

/**
 * 工作方式。
 *
 * 默认 onsite 而不是「未知」：远程岗位一定会写明「远程 / remote」，
 * 不写的基本就是要坐班。反过来默认 remote 会把绝大多数岗位标错。
 * 混合办公在中文帖里常写成「每周 N 天居家」「弹性办公」，单列一条先判。
 */
export function inferRemote(input: string): RemoteType {
  if (/混合办公|混合远程|hybrid|每周[一二三四1-4]\s*天(?:居家|远程|在家)/i.test(input)) return 'hybrid'
  if (/远程|remote|居家办公|在家办公|work\s*from\s*home|wfh|anywhere/i.test(input)) return 'remote'
  return 'onsite'
}

// ---------------------------------------------------------------- 标题

export interface TitleParse {
  company?: string
  jobTitle: string
  cities: string[]
  salary?: SalaryHint
  employmentType: EmploymentType
  remoteType: RemoteType
  tags: string[]
  /** 「62 个在招岗位」这类一帖多岗的写法 */
  multiPosting: boolean
}

const BRACKET_RE = /[[【]([^\]】]{1,40})[\]】]/g

/** 标题清洗：去掉方括号标注、日期、内推前缀，留下能当岗位名的那段 */
export function cleanTitle(title: string): string {
  // 先单行化，替掉方括号后**再**单行化一次：替换会留下前导空格，
  // 而下面的日期剥离用的是 ^ 锚点，前导空格会让它整条失效
  let out = oneLine(oneLine(title).replace(BRACKET_RE, ' '))
  // 「[内推]20261130 渣打银行」里前置的日期戳
  out = out.replace(/^[（(]?\d{6,8}[)）]?\s*/, '')
  out = out.replace(/^(内推|招聘|急招|转发|帮转)\s*[:：]?\s*/i, '')
  // 「…-世界模型，地点北京」这类把地点写在尾巴上的写法，城市已单独抽出，这里去掉
  out = out.replace(
    /[，,、;；]\s*(?:地点|坐标|工作地点|办公地点|base)\s*[:：]?\s*[\u4e00-\u9fa5]{2,12}\s*$/i,
    ''
  )
  out = out.replace(/\s*[|｜]\s*$/, '').replace(/^[|｜]\s*/, '')
  return oneLine(out)
}

/**
 * 小标题规范化。
 *
 * 正文里的小标题有五种写法都表达同一个意思：「岗位职责」「一、岗位职责」
 * 「[你将负责什么]」「> 岗位职责」「**岗位职责**」。要全部认出来，先剥掉这些
 * 装饰再匹配，否则同一份规则在不同帖子里时灵时不灵。
 */
function sectionHead(line: string): string {
  return line
    .replace(/^[\s>·*#_\-—]+/, '')
    .replace(/^[[【]([^\]】]{1,24})[\]】]\s*/, '$1')
    .replace(/^[一二三四五六七八九十]+[、.．)）]\s*/, '')
    .replace(/^\d{1,2}[、.．)）]\s*/, '')
    .replace(/[*_]+$/g, '')
    .replace(/[:：]\s*$/, '')
    .trim()
}

export function parseTitle(title: string): TitleParse {
  const raw = oneLine(title)
  const tags: string[] = []
  const cities: string[] = []
  let company: string | undefined
  let salary: SalaryHint | undefined

  // 1) 方括号标注：城市 / 薪资 / 公司 / 标签
  for (const match of raw.matchAll(BRACKET_RE)) {
    const inner = collapse(match[1])
    if (!inner) continue

    const money = parseSalary(inner)
    if (money) {
      salary ??= money
      continue
    }

    const found = containsCity(inner)
    if (found.length) {
      cities.push(...found.map(normalizeCityName))
      continue
    }

    if (/内推/.test(inner)) tags.push('内推')
    if (/急招|急聘/.test(inner)) tags.push('急招')
    if (BRACKET_NOISE.test(inner)) continue

    // 「[MoeGo]」「[地瓜机器人]」「[Microsoft]」这类就是公司名
    if (!company && /^[\w\u4e00-\u9fa5.&\s-]{2,24}$/.test(inner)) company = inner
  }

  const body = cleanTitle(raw)

  // 2) 「公司 | 岗位」是酷工作最常见的标题形态
  const bar = body.split(/\s*[|｜]\s*/)
  if (bar.length >= 2) {
    const left = bar[0].trim()
    if (!company && left.length >= 2 && left.length <= 24 && !/^(招聘|招人|急招)/.test(left)) {
      // 「NVIDIA 招聘｜岗位」里的「招聘」是动作不是名字，留着会让所有这类帖子
      // 的公司名都带个尾巴
      company = left.replace(/\s*(内推|招聘|招人|诚聘|直招)$/, '').trim()
    }
  }

  // 3) 「X 内推」把 X 当公司
  const referral = body.match(/^(.{2,24}?)\s*内推(?![渠])/)
  if (!company && referral) company = referral[1].trim()

  // 4) 「公司 招 xxx」
  if (!company) {
    const hire = body.match(/^(.{2,24}?)\s*(?:招聘|招人|招)\s/)
    if (hire && !/^(我们|团队|本公司)$/.test(hire[1])) company = hire[1].trim()
  }

  // 岗位名：优先「|」右侧，其次「招」之后，最后整段兜底
  let jobTitle = body
  if (bar.length >= 2) {
    jobTitle = bar.slice(1).join(' | ').trim() || bar[0].trim()
  }
  const hireCut = jobTitle.match(/(?:招聘|招人|招)\s*[:：]?\s*(.+)$/)
  if (hireCut && hireCut[1].length >= 2) jobTitle = hireCut[1].trim()
  jobTitle = jobTitle
    .replace(/\s*(全职|兼职|实习|远程|外包)\s*$/g, '')
    .replace(/^[：:、\s]+/, '')
    .trim()

  if (!jobTitle) jobTitle = body

  // 5) 标题里直接写城市：「地点北京」「Base 常州」「西安、宝鸡」
  //    对原文而不是清洗后的串匹配：cleanTitle 会把「，地点北京」这种尾巴剥掉
  if (!cities.length) {
    const loc = raw.match(/(?:地点|坐标|base|Base|BASE|工作地(?:点)?|办公地(?:点)?)\s*[:：]?\s*([\u4e00-\u9fa5、,，/\s]{2,20})/)
    if (loc) cities.push(...containsCity(loc[1]).map(normalizeCityName))
  }
  if (!cities.length) {
    // 兜底扫一遍全文，命中即收；一段标题里出现多个城市时按出现顺序保留
    const inBody = containsCity(body)
    if (inBody.length) cities.push(...inBody.map(normalizeCityName))
  }

  const multiPosting = /\d+\s*个.{0,6}(?:岗位|职位|HC)/i.test(raw)
  if (multiPosting) tags.push('多岗位')
  if (/内推/.test(raw) && !tags.includes('内推')) tags.push('内推')
  if (/校招/.test(raw)) tags.push('校招')
  if (/社招/.test(raw)) tags.push('社招')
  if (/实习/.test(raw)) tags.push('实习')

  // 城市已单独抽出，公司名里再留着就是噪音（「某某银行 广州 & 天津」）
  const cleanCompany = company
    ? oneLine(cities.reduce((acc, city) => acc.split(city).join(' '), company))
        .replace(/^[\s&、,，|｜/]+/, '')
        .replace(/[\s&、,，|｜/]+$/, '')
        .trim()
    : undefined

  return {
    company: cleanCompany || undefined,
    jobTitle,
    cities: unique(cities),
    salary: salary ?? parseSalary(raw),
    employmentType: inferEmployment(raw),
    remoteType: inferRemote(raw),
    tags: unique(tags),
    multiPosting
  }
}

// ---------------------------------------------------------------- 正文

export interface BodyParse {
  /** 正文里的公司名（「公司：xxx」） */
  company?: string
  emails: string[]
  /** 解码 base64 得到的联系方式原文，附在摘要里给用户看 */
  decodedContacts: string[]
  /** 正文里出现的非 V2EX 外链，通常是官网或 ATS 投递页 */
  externalUrls: string[]
  responsibilities: string[]
  requirements: string[]
  salary?: SalaryHint
  /** 正文里明写的城市，标题没写时用 */
  cities: string[]
}

const RESP_HEAD = /^(岗位职责|工作职责|职责描述|工作内容|主要职责|职位描述|职位职责|岗位介绍|你将负责|你会做什么|你要做什么|工作范围)/
const REQ_HEAD = /^(任职要求|岗位要求|任职资格|能力要求|技术要求|职位要求|我们希望你|我们希望|要求|加分项|你需要具备|任职条件|requirements?|qualifications?|what you.?ll need|skills?)/i
/** 出现这些行说明职责段结束了，后面是别的内容 */
const SECTION_BREAK = /^(薪资|薪酬|待遇|福利|联系方式|联系|简历|投递|流程|面试|工作地点|坐标|关于我们|公司介绍|团队介绍|关于团队|岗位定位|TG|Telegram|微信|邮箱|邮件)/i

const URL_RE = /https?:\/\/[^\s<>"'）)】]+/g

/**
 * 小标题同一行还带了正文的两种写法：「岗位职责：负责 A。负责 B。」
 * 与「[你将负责什么] 你将作为设计师…」。返回冒号/方括号之后的内容。
 */
function inlineOf(line: string): string | null {
  const colon = line.match(/^.{0,14}?[:：]\s*(.+)$/)
  if (colon && colon[1].trim().length >= 6) return colon[1]
  const bracket = line.match(/^[[【][^\]】]{1,24}[\]】]\s*(.+)$/)
  if (bracket && bracket[1].trim().length >= 6) return bracket[1]
  return null
}

/**
 * 按小标题切出职责与要求。
 *
 * 论坛正文没有列表结构，靠「一行小标题 + 若干段落」组织。所以判定的是**行**：
 * 命中职责小标题后进入职责段，遇到要求小标题切换，遇到薪资/联系方式等小标题退出。
 * 段内的长句再按句末标点拆成条目——一条 bullet 一件事，界面上才读得下去。
 */
function splitSections(body: string): { responsibilities: string[]; requirements: string[] } {
  const responsibilities: string[] = []
  const requirements: string[] = []
  let mode: 'none' | 'resp' | 'req' = 'none'

  for (const line of lines(body)) {
    const head = sectionHead(line)
    const isResp = RESP_HEAD.test(head)
    const isReq = REQ_HEAD.test(head)

    if (isResp || isReq) {
      mode = isResp ? 'resp' : 'req'
      const inline = inlineOf(line)
      if (inline) (isResp ? responsibilities : requirements).push(...sentences(inline))
      continue
    }
    if (SECTION_BREAK.test(head)) {
      mode = 'none'
      continue
    }

    if (mode === 'resp') responsibilities.push(...sentences(line))
    else if (mode === 'req') requirements.push(...sentences(line))
  }

  /** 去重后截断：界面上这两块是折叠区，超过 8 条就没人看了 */
  const tidy = (list: string[]) =>
    unique(list.map((s) => s.trim()).filter((s) => s.length >= 8)).slice(0, 8)

  return { responsibilities: tidy(responsibilities), requirements: tidy(requirements) }
}

export function parseBody(body: string): BodyParse {
  const text = collapse(body)

  // 联系方式：先还原全角与 at/dot 写法，再找邮箱；base64 单独解，解出来的文本也参与匹配
  const normalized = normalizeObscuredEmails(text)
  const decoded = decodeBase64Hints(text)
  const decodedText = decoded.map((d) => d.text).join('\n')
  const emails = unique([...findEmails(normalized), ...findEmails(decodedText)])

  const externalUrls = unique(
    (text.match(URL_RE) ?? [])
      .map((u) => u.replace(/[.,，。]+$/, ''))
      .filter((u) => !/v2ex\.com|cdn\.v2ex|githubusercontent\.com|(?:jpe?g|png|gif|webp)(?:\?|$)/i.test(u))
  )

  const companyLine = text.match(/(?:^|\n)\s*(?:公司|企业|公司名称|团队名称)\s*[:：]\s*(.{2,30})/)
  const salaryLine = text.match(/(?:薪资|薪酬|待遇|salary)\s*(?:标准|范围)?\s*[:：]?\s*([^\n]{2,40})/i)
  const locationLine = text.match(/(?:工作地点|办公地点|坐标|地点)\s*[:：]\s*([^\n]{2,30})/)

  return {
    company: companyLine ? oneLine(companyLine[1]) : undefined,
    emails,
    decodedContacts: decoded.map((d) => `${d.raw} → ${d.text}`),
    externalUrls,
    ...splitSections(text),
    salary: salaryLine ? parseSalary(salaryLine[1]) : undefined,
    cities: locationLine ? containsCity(locationLine[1]).map(normalizeCityName) : []
  }
}

/** 摘要：正文前若干字，去掉小标题行，避免摘要里堆一堆「岗位职责」 */
export function summarize(body: string, maxWidth = 320): string {
  const cleaned = lines(body)
    .filter((l) => {
      const head = sectionHead(l)
      return !RESP_HEAD.test(head) && !REQ_HEAD.test(head) && !SECTION_BREAK.test(head)
    })
    .join(' ')
  return truncate(oneLine(cleaned), maxWidth)
}
