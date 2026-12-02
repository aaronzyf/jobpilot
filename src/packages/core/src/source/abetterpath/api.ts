/**
 * abetterpath 官方 Agent API 的最小客户端。
 *
 * 只做「拼 URL → 带 Bearer → 解析 JSON → 把 HTTP 错误翻成可判读的异常」，
 * 不碰归一化、不碰持久化，这样离线测试只需注入一个假 fetch。
 *
 * 站点给 Agent 的接口刻意做了鉴权：读岗位必须带 `abpa_…` 令牌，
 * 连接码 `abpc_…` 只能换一次令牌。这里的任何日志与异常都不带令牌原文。
 */

export const API_BASE = 'https://abetterpath.xyz/v1'
export const AGENT_CLIENT = 'jobpilot'

/** 与 V2EX / DeJob 的注入口保持一致；headers 可选是为了兼容更窄的测试桩 */
export type HttpGet = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<{
  ok: boolean
  status: number
  text(): Promise<string>
  headers?: { get(name: string): string | null }
}>

export interface AbpCompany {
  id: string
  name: string
  website?: string | null
  website_domain?: string | null
  description?: string | null
  [key: string]: unknown
}

export interface AbpJob {
  id: string
  company_id?: string | null
  title: string
  description?: string | null
  categories?: string[] | null
  work_types?: string[] | null
  work_modes?: string[] | null
  locations?: string[] | null
  remote?: boolean | null
  experience?: string | null
  salary_text?: string | null
  salary_min?: number | null
  salary_max?: number | null
  salary_currency?: string | null
  salary_period?: string | null
  benefits?: string | null
  apply?: string | null
  contact_hidden?: boolean
  posted_at?: string | null
  created_at?: string | null
  headhunter?: { name?: string } | null
  [key: string]: unknown
}

export interface AbpBrowseResponse {
  items: AbpJob[]
  companies?: AbpCompany[]
  total?: number
  page?: number
  page_size?: number
  [key: string]: unknown
}

export interface AbpPollResult {
  status: 'pending' | 'authorized' | 'denied' | 'expired' | 'consumed' | 'not_found'
  token?: string
  token_type?: string
  tier?: string
}

export type PollCode = AbpPollResult['status']

/** HTTP 失败要能区分「没连接 / 额度用完 / 限流 / 令牌失效」，否则只能给用户一句「抓取失败」 */
export class AbpHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly reason: string,
    readonly retryAfterSec?: number
  ) {
    super(reason || code || `HTTP ${status}`)
    this.name = 'AbpHttpError'
  }
}

function queryOf(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '' || value === false) continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function request<T>(
  fetchImpl: HttpGet,
  path: string,
  options: {
    token?: string
    params?: Record<string, string | number | boolean | undefined>
    signal?: AbortSignal
  } = {}
): Promise<T> {
  const url = `${API_BASE}${path}${queryOf(options.params ?? {})}`
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Agent-Client': AGENT_CLIENT
  }
  if (options.token) headers.Authorization = `Bearer ${options.token}`

  const res = await fetchImpl(url, { headers, signal: options.signal })
  const text = await res.text()
  let body: Record<string, unknown> = {}
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
    } catch {
      // 错误页也可能回 HTML：保留空对象，由状态码兜底
    }
  }

  if (!res.ok) {
    const rawRetry = res.headers?.get('retry-after')
    const retryAfterSec = rawRetry && Number.isFinite(Number(rawRetry)) ? Number(rawRetry) : undefined
    const code = typeof body.code === 'string' ? body.code : ''
    const error = typeof body.error === 'string' ? body.error : ''
    const message = typeof body.message === 'string' ? body.message : ''
    throw new AbpHttpError(
      res.status,
      code || error,
      message || error || code || `HTTP ${res.status}`,
      retryAfterSec
    )
  }
  return body as T
}

/** 连接码只换一次令牌。pending 要继续轮询，其它状态都是终态 */
export function pollConnection(
  fetchImpl: HttpGet,
  pollToken: string,
  signal?: AbortSignal
): Promise<AbpPollResult> {
  return request<AbpPollResult>(fetchImpl, '/agent/connect/poll', {
    params: { poll_token: pollToken },
    signal
  })
}

export function fetchBrowse(
  fetchImpl: HttpGet,
  token: string,
  params: {
    page?: number
    pageSize?: number
    q?: string
    sinceDays?: number
    location?: string
    sort?: 'new' | 'score' | 'pay'
  },
  signal?: AbortSignal
): Promise<AbpBrowseResponse> {
  return request<AbpBrowseResponse>(fetchImpl, '/jobs/browse', {
    token,
    params: {
      page: params.page ?? 1,
      page_size: params.pageSize ?? 20,
      q: params.q,
      since: params.sinceDays,
      location: params.location,
      // 按发布时间抓增量；sort=score 会让「最新」语义失效
      sort: params.sort ?? 'new'
    },
    signal
  })
}

export function fetchJob(
  fetchImpl: HttpGet,
  token: string,
  id: string,
  signal?: AbortSignal
): Promise<AbpJob> {
  return request<AbpJob>(fetchImpl, `/jobs/${encodeURIComponent(id)}`, { token, signal })
}

/** 详情接口不带公司名，只有列表缓存未命中时才额外查一次 */
export function fetchCompany(
  fetchImpl: HttpGet,
  token: string,
  id: string,
  signal?: AbortSignal
): Promise<AbpCompany> {
  return request<AbpCompany>(fetchImpl, `/companies/${encodeURIComponent(id)}`, { token, signal })
}
