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
 * `base` 是自由文本，三种形态混在一起：
 * - 纯城市：`深圳` / `杭州` → 直接用
 * - 远程标记：`远程` / `online` / `Remote` → 没有城市
 * - 带地区的远程：`Remote - USA` → 取破折号后面的地区
 * - 整句描述：`Remote (Europe) or hybrid from our Paris office.` → 判不出来，留空
 */
const REMOTE_WORDS = /远程|remote|online|anywhere|全球/i

export function cityOf(topic: DejobTopic): string | undefined {
  const base = oneLine(topic.base)
  if (!base) return undefined

  // 「Remote - USA」这类：破折号后是地区，能当城市/国家用
  const tail = base.match(/remote\s*[-–—]\s*(.+)$/i)
  if (tail) {
    const region = oneLine(tail[1])
    return region && region.length <= 24 ? region : undefined
  }

  if (REMOTE_WORDS.test(base)) return undefined
  // 超过 24 字基本是句子而不是地名，宁可不填
  return base.length <= 24 ? base : undefined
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
