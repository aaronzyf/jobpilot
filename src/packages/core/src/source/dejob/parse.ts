/**
 * DeJob 字段映射。
 *
 * 与 v2ex 那套从人写文本里猜字段不同，这里的输入已经是结构化的，所以
 * 这个文件不做「抽取」只做「翻译」：枚举转成领域枚举、金额折算成月薪、
 * 多行文本拆成条目。猜的成分越少越好，猜错的地方用户会直接看到。
 *
 * 唯一需要判断的是 `base`：同一个字段里混着城市（「深圳」）、办公方式
 * （「远程」「online」）和整句描述（「Remote (Europe) or hybrid from our
 * Paris office.」）。所以城市只在这个字段「像城市」时才取，判断不出来就留空——
 * 把一句英文描述塞进 city 会让筛选和分组全部失效。
 */

import type { EmploymentType, RemoteType } from '../../domain/types'
import type { DejobTopic } from './feed'

// ---------------------------------------------------------------- 文本工具

export function oneLine(input: string | undefined): string {
  return (input ?? '').replace(/\s+/g, ' ').trim()
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).trimEnd()}…`
}

// ---------------------------------------------------------------- 枚举

/**
 * 办公方式。接口给的是自由文本而不是 id，所以按关键词判，
 * 顺序有意义：「Remote/On-site」同时含两个词，要先判混合再判单值。
 */
export function remoteTypeOf(topic: DejobTopic): RemoteType | undefined {
  const raw = oneLine(topic.officeModeName).toLowerCase()
  if (!raw) {
    const base = oneLine(topic.base)
    if (/远程|remote|online|anywhere/i.test(base)) return 'remote'
    return undefined
  }
  if (raw.includes('/') || raw.includes('hybrid') || raw.includes('混合')) return 'hybrid'
  if (raw.includes('remote') || raw.includes('远程')) return 'remote'
  if (raw.includes('on-site') || raw.includes('onsite') || raw.includes('现场')) return 'onsite'
  return undefined
}

/** 用工类型。「Full/Part」是双选，按全职记，另在标签里说明 */
export function employmentTypeOf(topic: DejobTopic): EmploymentType | undefined {
  const raw = oneLine(topic.workTypeName).toLowerCase()
  if (!raw) return undefined
  if (raw.includes('intern') || raw.includes('实习')) return 'intern'
  if (raw.includes('part') && raw.includes('full')) return 'fulltime'
  if (raw.includes('part') || raw.includes('兼职')) return 'parttime'
  if (raw.includes('contract') || raw.includes('freelance') || raw.includes('外包')) {
    return 'contract'
  }
  if (raw.includes('full') || raw.includes('全职')) return 'fulltime'
  return undefined
}

/**
 * 城市。
 *
 * `base` 是自由文本，实测 120 条里混着六种形态，只有前两种能直接当城市：
 * - 纯城市：`深圳` / `杭州` / `San Francisco` → 直接用
 * - 带地区的远程：`Remote - USA` / `Remote (US)` / `Remote/HK` / `远程 / 香港` → 取地区
 * - 远程标记：`远程` / `online` / `线上` / `Remote/HK` 的 HK 之外那种 → 没有城市
 * - 多地区列举：`Germany, SEA, US, EU, MENA, CIS,South Korea,` → 留空，一格放不下
 * - 整句描述：`Remote (Europe) or hybrid from our Paris office.` → 取 Europe
 * - 填错字段：`高级业务安全工程师（（渗透测试 / 代码审计 ）`、`区块链开发工程师` → 留空
 *
 * 最后一种不是猜得出错的个例：表单里 `base` 是必填，有人会把岗位名填进去。
 * 这种值一旦进了 city，按城市分组就会冒出一个以岗位名命名的地方，
 * 而且它会和真实城市一起参与筛选——比留空坏得多。
 */
const REMOTE_WORDS = /远程|remote|online|anywhere|全球|线上/i
/** 地名里不会出现的字符：括号、斜杠、顿号、逗号。多地区列举和填错字段都靠它拦 */
const NOT_A_PLACE = /[（）()\[\]【】，,、/\\]/
/** 斜杠/括号里是办公方式时，那不是地区（如 `Remote/On-site`） */
const OFFICE_WORD = /^(?:remote|on-?site|hybrid|office|anywhere|远程|现场|坐班|混合|全职|兼职)$/i
/** 填成岗位名时，末尾通常是职位词。判错最多丢一个城市，不判会多一个假城市 */
const TITLE_WORD =
  /(工程师|经理|设计师|运营|开发|专员|总监|助理|顾问|主管|架构师|分析师|实习生|负责人|专家|backend|frontend|engineer|manager|designer|developer|specialist|analyst|director|intern|officer|lead)$/i

/** 从「Remote (US)」「Remote/HK」「远程 / 香港」里取出地区；取不到返回 undefined */
function regionOf(base: string): string | undefined {
  const matched =
    base.match(/remote\s*[-–—]\s*(.+)$/i) ||
    base.match(/remote\s*[（(]\s*([^)）]+)\s*[)）]/i) ||
    base.match(/remote\s*\/\s*([^/]+)$/i) ||
    base.match(/^(?:线上|远程)[^/]*\/\s*(.+)$/)
  if (!matched) return undefined

  const region = oneLine(matched[1])
  if (!region || region.length > 24) return undefined
  if (OFFICE_WORD.test(region)) return undefined
  if (NOT_A_PLACE.test(region)) return undefined
  return region
}

export function cityOf(topic: DejobTopic): string | undefined {
  const base = oneLine(topic.base)
  if (!base) return undefined

  const region = regionOf(base)
  if (region) return canonicalCity(region)

  if (REMOTE_WORDS.test(base)) return undefined
  if (NOT_A_PLACE.test(base)) return undefined
  if (TITLE_WORD.test(base)) return undefined
  // 超过 24 字基本是句子而不是地名，宁可不填
  return base.length <= 24 ? canonicalCity(base) : undefined
}

/**
 * 地名的别名折叠。
 *
 * `base` 是发帖人自由填写的，同一个地方会写出不同形状：`HK` 与 `香港`、
 * `US` 与 `USA`、`KR` 与 `South Korea`。不做折叠，按城市筛选时这几组会各算一组，
 * 用户看到「香港 2 条、HK 3 条」会以为漏了。
 *
 * 这张表**不是地理词典**，只收实测里真的出现两种写法的条目。要加新行之前先确认
 * 重复是真实存在的——凭想象往里补地名，等于用一张永远不全的表去猜用户的意图。
 */
const CITY_ALIAS: Record<string, string> = {
  hk: '香港',
  'hong kong': '香港',
  usa: 'US',
  'united states': 'US',
  kr: 'South Korea',
  'korea': 'South Korea',
  sg: '新加坡',
  jp: 'Japan'
}

function canonicalCity(raw: string): string {
  const name = raw.replace(/市$/, '').trim()
  return CITY_ALIAS[name.toLowerCase()] ?? name
}

/**
 * 国别。
 *
 * 不能用「含中文即中国」：`新加坡`、`迪拜`、`越南胡志明` 全是中文，那样会把
 * 海外岗位整批标成国内，用户按国家筛「中国」时就会捞出一堆假岗位。
 *
 * 这里只做单向上确认：命中中国城市白名单才填「中国」，其余一律留空。
 * 留空的代价是少一个筛选维度，填错的代价是让人基于错误信息做决定。
 */
const CN_CITIES = new Set([
  '北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉', '西安', '重庆',
  '天津', '苏州', '长沙', '厦门', '珠海', '南宁', '青岛', '大连', '合肥', '郑州',
  '济南', '福州', '东莞', '佛山', '宁波', '无锡', '南昌', '昆明', '贵阳', '石家庄',
  '太原', '沈阳', '长春', '哈尔滨', '海口', '兰州', '乌鲁木齐', '香港', '澳门', '台北'
])

export function countryOf(city: string | undefined): string | undefined {
  if (!city) return undefined
  return CN_CITIES.has(canonicalCity(city)) ? '中国' : undefined
}

// ---------------------------------------------------------------- 薪资

export interface SalaryHint {
  /** 展示用原文式描述 */
  text: string
  /** 折算成月薪后的数值，便于跨币种比较；项目制不折 */
  min?: number
  max?: number
  currency: string
}

const SYMBOL: Record<string, string> = {
  USD: '$',
  CNY: '¥',
  RMB: '¥',
  EUR: '€',
  USDT: 'USDT ',
  USDC: 'USDC '
}

function money(value: number, currency: string): string {
  const digits = Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${SYMBOL[currency] ?? `${currency} `}${digits}`
}

/**
 * 薪资。
 *
 * `compensationMode: negotiable` 时 min/max 都是 0，这不是「0 块钱」而是「面议」，
 * 两者的区别必须在文本上体现出来，否则列表里会出现一排 0。
 *
 * 折算口径：只有 per_month 能直接当比较基准；per_year 除以 12；
 * per_project 无法折算（一个项目多久说不准），所以只保留文本，数值留空。
 */
export function salaryOf(topic: DejobTopic): SalaryHint | undefined {
  const currency = (oneLine(topic.currency) || 'USD').toUpperCase()
  const min = Number(topic.minSalary) || 0
  const max = Number(topic.maxSalary) || 0
  const period = oneLine(topic.payPeriod) || 'per_month'

  if (topic.compensationMode === 'negotiable' || (!min && !max)) {
    return { text: '面议', currency }
  }

  const range =
    min && max && min !== max
      ? `${money(min, currency)}–${money(max, currency)}`
      : money(max || min, currency)

  const unit = period === 'per_year' ? ' / 年' : period === 'per_project' ? ' / 项目' : ' / 月'

  if (period === 'per_year') {
    return {
      text: `${range}${unit}`,
      min: min ? Math.round(min / 12) : undefined,
      max: max ? Math.round(max / 12) : undefined,
      currency
    }
  }
  if (period === 'per_project') {
    // 项目制不能折月，数值留空而不是硬除一个猜出来的工期
    return { text: `${range}${unit}`, currency }
  }
  return {
    text: `${range}${unit}`,
    min: min || undefined,
    max: max || undefined,
    currency
  }
}

// ---------------------------------------------------------------- 正文

const BULLET_PREFIX = /^\s*(?:\d{1,2}\s*[.、)）]\s*|[①②③④⑤⑥⑦⑧⑨⑩]\s*|[-•·*]\s+|[1-9]️⃣\s*)/

/**
 * 把一段多行文本拆成条目。
 *
 * 帖子里有人用「1. 」有人用「1、」有人用 emoji 序号，接口不规整，所以拆完
 * 只去掉前缀，不要求格式统一。拆不出多行（整段没有换行）就整体作为一条，
 * 这比强行按句号切更接近原文。
 */
export function bullets(input: string | undefined): string[] {
  const text = (input ?? '').trim()
  if (!text) return []
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(BULLET_PREFIX, '').trim())
    .filter((line) => line.length > 0)
}

/** 一句话摘要：取职责的第一条，取不到就用要求的第一条 */
export function summarize(topic: DejobTopic, max = 120): string {
  const first = bullets(topic.content)[0] ?? bullets(topic.content2)[0] ?? ''
  return truncate(oneLine(first), max)
}
