/**
 * abetterpath 渠道。
 *
 * 定位：面向 AI / Web3 / Robotics 的岗位板，官方给 Agent 准备了结构化 REST
 * （不是爬 HTML）。字段比论坛规整，真正的成本在授权与额度：免费账号每天只能读
 * 30 条，连接码换到的令牌只能用一次。所以这里刻意做三件事：
 *
 * 1. 令牌由主进程从安全存储注入 `ctx.config.credentials.accessToken`，适配器不落盘、
 *    不打印；
 * 2. 一轮只翻一页、页面大小默认 20，避免一次把当天额度烧光；
 * 3. 游标用 `posted_at` 而不是页码——带关键词后返回序列会变，页码不是稳定的
 *    「看到哪里」。
 */

import type {
  ListQuery,
  NormalizedJob,
  RawJobDetail,
  RawJobSummary
} from '../../domain/types'
import { sourceConfigSchemaOf } from '../config'
import type { DetailProvider, JobNormalizer, JobSource, ListProvider, SourceContext } from '../types'
import {
  AbpHttpError,
  fetchBrowse,
  fetchCompany,
  fetchJob,
  type AbpCompany,
  type AbpJob,
  type AbpPollResult,
  type HttpGet
} from './api'
import { normalizeJob, salaryOf } from './parse'

const globalFetch: HttpGet = (url, init) =>
  (globalThis.fetch as unknown as (u: string, i?: unknown) => Promise<Response>)(url, init)

interface CachedEntry {
  job: AbpJob
  company?: AbpCompany
  at: number
}

const CACHE_TTL_MS = 10 * 60_000
const CACHE_MAX = 200

/** 站点的 location 参数只收英文规范名；映射不到就不下推，留本地判断 */
const LOCATION_ALIASES: Record<string, string> = {
  北京: 'Beijing',
  上海: 'Shanghai',
  深圳: 'Shenzhen',
  杭州: 'Hangzhou',
  广州: 'Guangzhou',
  成都: 'Chengdu',
  香港: 'Hong Kong',
  新加坡: 'Singapore',
  迪拜: 'Dubai',
  远程: 'Remote'
}

function canonicalLocation(city: string): string | undefined {
  return LOCATION_ALIASES[city.trim()] ?? (city.trim().length >= 3 ? city.trim() : undefined)
}

function tokenOf(ctx: SourceContext): string {
  const token = ctx.config.credentials.accessToken?.trim()
  if (!token) {
    throw new Error('abetterpath 尚未连接：打开设置 → 渠道 → abetterpath，粘贴已授权的连接码')
  }
  return token
}

/** 把 HTTP 码翻译成用户能据此行动的话，而不是「抓取失败」 */
function explain(error: unknown): string {
  if (error instanceof AbpHttpError) {
    if (error.status === 401 || error.code === 'invalid_token') {
      return 'abetterpath 连接已失效，请重新粘贴连接码'
    }
    if (error.status === 402) {
      return error.code === 'connect_required'
        ? 'abetterpath 连接已失效，请重新粘贴连接码'
        : 'abetterpath 今日额度已用完（免费账号 30 条/天），明天再试或升级 Pro'
    }
    if (error.status === 429) {
      return error.retryAfterSec
        ? `abetterpath 站点限流，请等待 ${error.retryAfterSec} 秒后再试`
        : 'abetterpath 站点限流，请稍后再试'
    }
  }
  return error instanceof Error ? error.message : String(error)
}

/** 保留状态码给主进程（401 要清连接、429 要按 Retry-After 冷却），同时给人话 */
function asError(error: unknown): never {
  if (error instanceof AbpHttpError) {
    throw new AbpHttpError(error.status, error.code, explain(error), error.retryAfterSec)
  }
  throw new Error(explain(error))
}

function summaryOf(entry: CachedEntry): RawJobSummary {
  const { job, company } = entry
  return {
    externalId: job.id,
    company: company?.name?.trim() || 'abetterpath',
    title: job.title,
    city: (job.locations ?? [])[0],
    salaryText: salaryOf(job)?.text,
    url: `https://abetterpath.xyz/jobs/${job.id}`,
    postedAt: job.posted_at ? new Date(job.posted_at) : undefined
  }
}

function detailOf(entry: CachedEntry): RawJobDetail {
  const { job, company } = entry
  const submit = (job.apply ?? '').trim()
  return {
    externalId: job.id,
    description: String(job.description ?? ''),
    salaryText: salaryOf(job)?.text,
    applyHints: {
      emails: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submit) ? [submit] : [],
      externalUrl: /^https?:\/\//i.test(submit) ? submit : `https://abetterpath.xyz/jobs/${job.id}`
    },
    // 存整条 JSON：站点改字段时可以在本地重放，不必重新消耗额度抓取
    raw: { job, company, fetchedAt: entry.at }
  }
}

export interface AbetterpathOptions {
  /** 注入 HTTP 实现，测试用 */
  fetchImpl?: HttpGet
  now?: () => number
}

export function createAbetterpathSource(options: AbetterpathOptions = {}): JobSource {
  const fetchImpl = options.fetchImpl ?? globalFetch
  const now = options.now ?? Date.now
  const cache = new Map<string, CachedEntry>()

  const put = (job: AbpJob, company?: AbpCompany): CachedEntry => {
    const entry: CachedEntry = { job, company, at: now() }
    cache.set(job.id, entry)
    if (cache.size > CACHE_MAX) {
      for (const key of [...cache.keys()].slice(0, cache.size - CACHE_MAX)) cache.delete(key)
    }
    return entry
  }

  const list: ListProvider = {
    async *fetchList(ctx: SourceContext, query: ListQuery) {
      const token = tokenOf(ctx)
      const pageSize = Math.max(1, Math.min(20, Number(ctx.config.credentials.pageSize) || 20))
      const rawKeyword = query.keywords?.[0]?.trim()
      // 站点要求 q 至少 2 个字符；短词宁可不下推，也不拿一次 400 换空气
      const keyword = rawKeyword && rawKeyword.length >= 2 ? rawKeyword : undefined
      const sinceDays = query.since
        ? Math.max(1, Math.ceil((now() - query.since.getTime()) / 86_400_000))
        : undefined
      const cities = (query.cities ?? []).map(canonicalLocation).filter((c): c is string => Boolean(c))
      const location =
        cities.length && cities.length === query.cities?.length ? cities.join(',') : undefined
      const cursor = query.cursor?.trim()

      ctx.logger.info('abetterpath 拉取列表', {
        pageSize,
        keyword: keyword ?? '(全部)',
        cursor: cursor ? cursor.slice(0, 19) : '(首次)'
      })

      try {
        // 一轮只请求一页：免费账号一天 30 条，翻页是把额度摊薄而不是把数据抓全
        const result = await fetchBrowse(
          fetchImpl,
          token,
          { page: 1, pageSize, q: keyword, sinceDays, sort: 'new', ...(location ? { location } : {}) },
          ctx.signal
        )
        const companies = new Map((result.companies ?? []).map((c) => [c.id, c]))
        for (const job of result.items ?? []) {
          if (ctx.signal.aborted) return
          const posted = job.posted_at ? new Date(job.posted_at).getTime() : 0
          // ISO 字符串可直接按字典序比；同秒岗位会当作「已见过」，这是游标粒度的已知边界
          if (cursor && posted && new Date(cursor).getTime() >= posted) continue
          const company = job.company_id ? companies.get(job.company_id) : undefined
          const entry = put(job, company)
          yield summaryOf(entry)
        }
        ctx.logger.info('abetterpath 本轮结束', { yielded: result.items?.length ?? 0 })
      } catch (error) {
        asError(error)
      }
    },

    nextCursor(seen: RawJobSummary[], previous?: string): string {
      const values = seen
        .map((item) => item.postedAt?.getTime())
        .filter((value): value is number => typeof value === 'number' && value > 0)
      const latest = values.length ? new Date(Math.max(...values)).toISOString() : ''
      const prev = previous && !Number.isNaN(new Date(previous).getTime()) ? previous : ''
      return latest && prev ? (latest > prev ? latest : prev) : latest || prev
    }
  }

  const detail: DetailProvider = {
    async fetchDetail(ctx: SourceContext, ref: { externalId: string }): Promise<RawJobDetail> {
      const token = tokenOf(ctx)
      const hit = cache.get(ref.externalId)
      if (hit && now() - hit.at <= CACHE_TTL_MS) return detailOf(hit)

      try {
        const job = await fetchJob(fetchImpl, token, ref.externalId, ctx.signal)
        // 详情接口不含公司名。列表命中时不额外请求；冷启动才补这一下
        let company: AbpCompany | undefined
        if (job.company_id) {
          try {
            company = await fetchCompany(fetchImpl, token, job.company_id, ctx.signal)
          } catch {
            // 公司名缺失只是显示降级，不该让整条岗位丢掉
          }
        }
        return detailOf(put(job, company))
      } catch (error) {
        asError(error)
      }
    }
  }

  const normalizer: JobNormalizer = {
    normalize(raw) {
      const detail = raw as RawJobDetail
      const payload = detail.raw as { job?: AbpJob; company?: AbpCompany } | undefined
      if (payload?.job) return normalizeJob(payload.job, payload.company)
      const summary = raw as RawJobSummary
      return {
        sourceId: 'abetterpath',
        externalId: summary.externalId,
        company: summary.company,
        title: summary.title,
        city: summary.city,
        salaryText: summary.salaryText,
        externalUrl: summary.url,
        postedAt: summary.postedAt,
        submitChannel: 'manual',
        tags: []
      } as NormalizedJob
    }
  }

  return {
    meta: {
      id: 'abetterpath',
      name: 'abetterpath',
      region: 'global',
      homepage: 'https://abetterpath.xyz',
      capabilities: { list: true, detail: true, apply: 'manual' },
      defaults: {
        // 免费账号一天 30 条，一轮 20 条；12 小时一轮最多两轮，留出余量
        refreshIntervalMin: 720,
        maxItemsPerRun: 20,
        keywordsPerRun: 1,
        throttle: { minIntervalSec: 300, backoffBaseMs: 15 * 60_000, backoffMaxMs: 4 * 3_600_000 }
      }
    },
    auth: { kind: 'external-connection' },
    list,
    detail,
    normalizer,
    evidence(raw) {
      const payload = (raw as RawJobDetail).raw as { job?: AbpJob } | undefined
      if (!payload?.job) throw new Error('abetterpath 缺少原文，无法写入证据层')
      return {
        sourceId: 'abetterpath',
        externalId: payload.job.id,
        url: `https://abetterpath.xyz/jobs/${payload.job.id}`,
        title: payload.job.title,
        body: JSON.stringify(payload, null, 2),
        fetchedAt: now()
      }
    },
    configSchema: sourceConfigSchemaOf('abetterpath') ?? undefined
  }
}

/** 主进程连接流程复用同一套解析，避免 UI 与主进程各写一次状态码判断 */
export function interpretPoll(result: AbpPollResult):
  | { ok: true; token: string; tier?: string }
  | { ok: false; code: string } {
  if (result.status === 'authorized' && result.token) {
    return { ok: true, token: result.token, tier: result.tier }
  }
  return { ok: false, code: result.status }
}

