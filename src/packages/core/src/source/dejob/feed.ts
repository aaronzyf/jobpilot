/**
 * DeJob 取数。
 *
 * 站点是 CRA 单页应用，页面本身只有 3 KB 壳（无 __NEXT_DATA__、无内嵌 JSON），
 * 但接口在同域下公开可读，不需要任何凭据。实测于 2026-12-01：
 *
 * - `GET /api/worker/topics?page=N&limit=M` 岗位列表。`limit` 服务端硬顶 60，
 *   传 100 会被静默截成 60，所以常量写成 60 而不是「让调用方随便传」。
 * - `GET /api/worker/{topicId}` 单条。注意它返回的字段**比列表少**：
 *   列表带 company / base / minSalary / tags / workTypeName 等，详情不带。
 *   所以详情能命中列表缓存就不要单独请求，否则反而丢字段。
 * - `POST /api/worker/apply_click/{topicId}` 解锁联系方式，返回 email / phone /
 *   wechat / telegram。需要登录（未登录回 `errorCode:1 "Error Not Login"`），
 *   而且会给雇主记一次「申请点击」。渠道侧不调它——抓取阶段批量解锁等于
 *   替用户对每个岗位点了一次申请，既污染对方的转化数据也不是用户的意图。
 *   结果是这个渠道拿不到联系方式，界面走跳转，联系方式由 Telegram 频道那侧补。
 *
 * 排序按 topicId 倒序，新发布的在最前，所以增量游标用「已见最大 topicId」即可。
 */

/** 最小 HTTP 接口。core 不声明 DOM 类型，只声明用到的部分，测试里注入假实现 */
export interface HttpResponse {
  ok: boolean
  status: number
  text(): Promise<string>
  /** 真实 fetch 的 Response 有；测试的假实现可以不给 */
  headers?: { get(name: string): string | null }
}

export type HttpGet = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<HttpResponse>

export interface DejobTag {
  tagId: number
  tagName: string
}

export interface DejobUser {
  id: number
  nickname?: string
  score?: number
}

/**
 * 一条岗位。
 *
 * 字段名照抄接口原文，不做驼峰重命名：这个结构要原样进证据层，
 * 改名之后「接口字段与存档对不上」，以后排查要来回对照两套拼写。
 */
export interface DejobTopic {
  topicId: number
  user?: DejobUser
  isTopJob?: boolean
  /** 岗位职责 */
  content?: string
  /** 岗位要求 */
  content2?: string
  /** 福利待遇 */
  content3?: string
  /** 接口预留的第 4 段，实测全空 */
  content5?: string
  email?: string
  phone?: string
  wechat?: string
  telegram?: string
  positionName?: string
  positionId?: number
  viewCount?: number
  applyCount?: number
  saveCount?: number
  /** 未登录恒为 false，登录后才可能有值 */
  contactRevealed?: boolean
  /** 毫秒时间戳 */
  createTime?: number
  url?: string
  workTypeId?: number
  /** Full Time / Part Time / Intern / Full/Part */
  workTypeName?: string
  officeModeId?: number
  /** Remote / On-site / Remote/On-site */
  officeModeName?: string
  company?: string
  companyIntroduction?: string
  companySizeName?: string
  companyLogo?: string
  companyWebsite?: string
  companyId?: number
  minSalary?: number
  maxSalary?: number
  /** negotiable / salary_range */
  compensationMode?: string
  /** USD / CNY / USDT */
  currency?: string
  /** per_month / per_year / per_project */
  payPeriod?: string
  /** salary / salary_bonus / salary_commission / commission_only */
  compensationType?: string
  /** Normal / Urgent */
  leverName?: string
  location?: string
  /** 城市或办公方式的自由文本：「深圳」「远程」「Remote - USA」 */
  base?: string
  tags?: DejobTag[]
  status?: number
}

export interface DejobPage {
  page: number
  limit: number
  total: number
  results: DejobTopic[]
}

interface Envelope<T> {
  errorCode: number
  message: string
  data: T
}

const BASE = 'https://dejob.ai/api'

/** 服务端对 limit 的硬上限，实测传 100 只回 60 */
export const MAX_PAGE_SIZE = 60

const HEADERS: Record<string, string> = {
  // 带上可识别的 UA：出问题时对方日志里能看出是谁在请求
  'User-Agent': 'jobpilot/0.1 (+https://github.com/jobpilot)',
  Accept: 'application/json'
}

/**
 * 渠道侧的请求节奏。
 *
 * 站点对频率极敏感：实测连续拉几页之后就会回 429，并且 `Retry-After` 给的是
 * **四个多小时**（14392 秒），不是几十秒。这种量级下重试没有意义——重试只会在
 * 冷却期内再撞一次，可能把窗口推得更远。所以这里的选择是「一开始就别打太快」：
 * 两页之间留出间隔，撞上 429 立刻停下并把冷却时间如实报给用户。
 */
export const PAGE_GAP_MS = 1500

export class DejobHttpError extends Error {
  readonly status: number
  /** 429 时服务端给的冷却秒数；可能长达数小时 */
  readonly retryAfterSec?: number

  constructor(status: number, url: string, retryAfterSec?: number) {
    super(
      status === 429 && retryAfterSec
        ? `DeJob 限流：需要等 ${describeWait(retryAfterSec)}（服务端 Retry-After ${retryAfterSec} 秒）`
        : `DeJob 请求失败：${status} ${url}`
    )
    this.name = 'DejobHttpError'
    this.status = status
    this.retryAfterSec = retryAfterSec
  }
}

/** 秒数转人话：界面上的错误提示要能直接读，而不是让人自己算 14392 秒是多久 */
export function describeWait(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} 秒`
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`
  const hours = seconds / 3600
  return `${hours.toFixed(hours < 10 ? 1 : 0)} 小时`
}

function retryAfterOf(res: HttpResponse): number | undefined {
  const raw = res.headers?.get('Retry-After')
  if (!raw) return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

async function requestJson<T>(
  fetchImpl: HttpGet,
  url: string,
  signal?: AbortSignal
): Promise<T> {
  const res = await fetchImpl(url, { headers: HEADERS, signal })
  if (!res.ok) throw new DejobHttpError(res.status, url, retryAfterOf(res))
  const text = await res.text()
  let body: Envelope<T>
  try {
    body = JSON.parse(text) as Envelope<T>
  } catch {
    throw new Error(`DeJob 返回的不是 JSON：${url}`)
  }
  // 接口用 HTTP 200 + errorCode 表达业务错误，只看状态码会把失败当成功
  if (body.errorCode !== 0) {
    throw new Error(`DeJob 接口报错：${body.message || body.errorCode} (${url})`)
  }
  return body.data
}

export function fetchTopics(
  fetchImpl: HttpGet,
  options: {
    page?: number
    limit?: number
    /**
     * 检索词。站点前端首页那个搜索框打的就是这个参数
     * （`/api/worker/topics?page=1&limit=20&keyword=前端`），
     * 只是按 `page`/`limit` 拉等于「最新 N 条」，与岗位相关度无关。
     */
    keyword?: string
    signal?: AbortSignal
  } = {}
): Promise<DejobPage> {
  const page = Math.max(1, options.page ?? 1)
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, options.limit ?? MAX_PAGE_SIZE))
  const params = new URLSearchParams({ page: String(page), limit: String(limit) })
  // 空串不能拼：`keyword=` 与不传不是一回事，前者等于搜空词，可能返回全站
  const keyword = options.keyword?.trim()
  if (keyword) params.set('keyword', keyword)
  return requestJson<DejobPage>(fetchImpl, `${BASE}/worker/topics?${params.toString()}`, options.signal)
}

/**
 * 翻页间隔。
 *
 * 抽成独立函数是为了让测试传 0——真等 1.5 秒不会让人更相信这段逻辑，
 * 只会让测试慢到没人愿意跑。
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort(): void {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function fetchTopic(
  fetchImpl: HttpGet,
  topicId: number,
  signal?: AbortSignal
): Promise<DejobTopic> {
  return requestJson<DejobTopic>(fetchImpl, `${BASE}/worker/${topicId}`, signal)
}
