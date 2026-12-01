/**
 * DeJob 渠道。
 *
 * 定位：Web3 / 远程岗位的聚合站，接口结构化程度比论坛高一个档次——
 * 公司、岗位名、职责、要求、薪资、币种、办公方式、公司介绍、标签都是独立字段，
 * 不用从一段人写文本里猜。所以它是「结构化接入」的第一个样本，用来反向验证
 * `NormalizedJob` 能不能同时装下论坛与 ATS 两类来源。
 *
 * 两个必须如实写下来的限制：
 *
 * 1. **拿不到联系方式。** 接口把 email / telegram / wechat / phone 全部置空，
 *    `contactRevealed` 恒 false；唯一能给的是 `POST /worker/apply_click/{id}`，
 *    它需要登录，并且会给雇主记一次「申请点击」。抓取阶段调它等于替用户
 *    对每个岗位点了一次申请——污染对方转化数据，也不是用户的意图。
 *    所以这里不调，`contactEmails` 留空，投递通道是 `manual`（跳站点自己投）。
 *    联系方式由 Telegram 频道那侧补：HR 在帖子里自己贴了出来。
 *
 * 2. **详情接口字段比列表少。** 列表带 company / base / salary / tags，
 *    详情只给正文与联系方式。所以详情优先命中列表缓存——真的回源反而丢字段。
 *    缓存未命中时（比如冷启动直接点开一条）退化成「只有正文」，这是已知代价。
 */

import type {
  ListQuery,
  NormalizedJob,
  RawJobDetail,
  RawJobSummary,
  SubmitChannel
} from '../../domain/types'
import { sourceConfigSchemaOf } from '../config'
import type { DetailProvider, JobNormalizer, JobSource, ListProvider, SourceContext } from '../types'
import {
  MAX_PAGE_SIZE,
  PAGE_GAP_MS,
  fetchTopic,
  fetchTopics,
  sleep,
  type DejobTopic,
  type HttpGet
} from './feed'
import {
  bullets,
  cityOf,
  countryOf,
  employmentTypeOf,
  oneLine,
  remoteTypeOf,
  salaryOf,
  summarize,
  truncate
} from './parse'

/** 全局 fetch 适配成最小接口。core 不声明 DOM 类型，这里显式收窄一次 */
const globalFetch: HttpGet = (url, init) =>
  (globalThis.fetch as unknown as (u: string, i?: unknown) => Promise<Response>)(url, init)

/**
 * 整条缓存。
 *
 * 契约里 list 只吐摘要、detail 才给全文，但这个接口列表就把全部字段带回来了。
 * 照字面实现会让每条岗位都多一次详情请求，而且详情返回的字段更少。所以 list
 * 顺手把整条放进缓存，detail 命中就不出网。带 TTL 是因为岗位会被编辑与关闭
 * （`status` 变化、薪资调整），不能让缓存变成永久快照。
 */
const CACHE_TTL_MS = 10 * 60_000
const CACHE_MAX = 400

function createCache() {
  const map = new Map<number, { topic: DejobTopic; at: number }>()
  return {
    put(topic: DejobTopic): void {
      map.set(topic.topicId, { topic, at: Date.now() })
      if (map.size > CACHE_MAX) {
        for (const key of [...map.keys()].slice(0, map.size - CACHE_MAX)) map.delete(key)
      }
    },
    get(id: number): DejobTopic | null {
      const hit = map.get(id)
      if (!hit) return null
      if (Date.now() - hit.at > CACHE_TTL_MS) {
        map.delete(id)
        return null
      }
      return hit.topic
    }
  }
}

function urlOf(topic: DejobTopic): string {
  return topic.url || `https://www.dejob.ai/jobDetail?id=${topic.topicId}`
}

/** 接口的 email 是一个字段，可能塞了多个地址；拆开去重 */
function splitEmails(raw: string | undefined): string[] {
  const parts = (raw ?? '').split(/[,;，、\s]+/)
  const seen = new Set<string>()
  for (const part of parts) {
    const value = part.trim()
    // 只留有 @ 且有点的，避免把「面议」这类误填内容当成邮箱
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) seen.add(value)
  }
  return [...seen]
}

function headingOf(topic: DejobTopic): string {
  const title = oneLine(topic.positionName)
  return title || `岗位 #${topic.topicId}`
}

function tagsOf(topic: DejobTopic): string[] {
  const tags = (topic.tags ?? [])
    .map((tag) => oneLine(tag.tagName))
    .filter((name) => name.length > 0)

  // 接口的枚举里有些信息 NormalizedJob 没有对应字段，落到标签上才不丢
  if (oneLine(topic.leverName) === 'Urgent') tags.push('急招')
  if (topic.isTopJob) tags.push('置顶')
  if (oneLine(topic.compensationType) === 'commission_only') tags.push('纯提成')
  const workType = oneLine(topic.workTypeName).toLowerCase()
  if (workType.includes('/')) tags.push('用工方式可选')

  return [...new Set(tags)]
}

function summaryOf(topic: DejobTopic): RawJobSummary {
  return {
    externalId: String(topic.topicId),
    company: oneLine(topic.company) || 'DeJob',
    title: headingOf(topic),
    city: cityOf(topic),
    salaryText: salaryOf(topic)?.text,
    url: urlOf(topic),
    postedAt: topic.createTime ? new Date(topic.createTime) : undefined
  }
}

/** 正文按「职责 → 要求 → 福利」三段拼。接口把它们拆成三个字段，展示时需要还原 */
function descriptionOf(topic: DejobTopic): string {
  return [topic.content, topic.content2, topic.content3]
    .map((part) => (part ?? '').trim())
    .filter((part) => part.length > 0)
    .join('\n\n')
}

function detailOf(topic: DejobTopic): RawJobDetail {
  return {
    externalId: String(topic.topicId),
    description: descriptionOf(topic),
    salaryText: salaryOf(topic)?.text,
    applyHints: {
      emails: splitEmails(topic.email),
      // 没有邮箱时跳站点详情页，让用户自己在页面上点投递
      externalUrl: urlOf(topic)
    },
    raw: topic
  }
}

/**
 * 落库归一化。
 *
 * `base` 里可能只是「远程」两个字，这时 city 应为空而不是「远程」——
 * 否则按城市分组会出现一个叫「远程」的假城市。
 */
function normalize(topic: DejobTopic): NormalizedJob {
  const salary = salaryOf(topic)
  const city = cityOf(topic)
  const emails = splitEmails(topic.email)
  const remoteType = remoteTypeOf(topic)

  // 有邮箱走邮件；只有 telegram / wechat 属于站内私信；都没有就只能自己上站点
  const submitChannel: SubmitChannel = emails.length
    ? 'email'
    : oneLine(topic.telegram) || oneLine(topic.wechat)
      ? 'platform-message'
      : 'manual'

  const responsibilities = bullets(topic.content)
  const requirements = bullets(topic.content2)

  return {
    sourceId: 'dejob',
    externalId: String(topic.topicId),
    company: oneLine(topic.company) || 'DeJob',
    title: truncate(headingOf(topic), 140),
    city,
    // 只有命中中国城市白名单才填「中国」，其余留空。含中文不等于在中国——
    // 新加坡、迪拜、越南胡志明都是中文写法，按字符集判会把海外岗位标成国内
    country: countryOf(city),
    remoteType,
    employmentType: employmentTypeOf(topic),
    salaryMin: salary?.min,
    salaryMax: salary?.max,
    salaryCurrency: (salary?.currency ?? oneLine(topic.currency)) || undefined,
    salaryText: salary?.text,
    description: descriptionOf(topic),
    contactEmails: emails.length ? emails : undefined,
    externalUrl: urlOf(topic),
    submitChannel,
    postedAt: topic.createTime ? new Date(topic.createTime) : undefined,
    tags: tagsOf(topic),
    responsibilities: responsibilities.length ? responsibilities : undefined,
    requirements: requirements.length ? requirements : undefined,
    jdSummary: summarize(topic, 120) || truncate(headingOf(topic), 140)
  }
}

export interface DejobOptions {
  /** 注入 HTTP 实现，测试用 */
  fetchImpl?: HttpGet
  /** 翻页间隔，测试传 0 */
  pageGapMs?: number
}

export function createDejobSource(options: DejobOptions = {}): JobSource {
  const fetchImpl = options.fetchImpl ?? globalFetch
  const pageGapMs = options.pageGapMs ?? PAGE_GAP_MS
  const cache = createCache()

  const list: ListProvider = {
    async *fetchList(ctx: SourceContext, query: ListQuery) {
      const cursor = Number(query.cursor) || 0
      /**
       * 检索词是单值：站点前端也只传一个 `keyword`，传数组无从拼接。
       * 采集器已按每轮一个词投喂，这里取第一个即可。
       */
      const keyword = query.keywords?.[0]?.trim() || undefined
      // 默认只翻一页：站点限流按小时计（429 的 Retry-After 是 4 小时量级），
      // 一次请求就能拿到最新 60 条，够日常增量；首轮铺基线再手动调页数。
      const pages = Math.max(1, Math.min(3, Number(ctx.config.credentials.pages) || 1))
      // 条目上限跟着页数走，两个旋钮各自独立会让人对不上（改了页数却被上限截断）
      const maxItems = pages * MAX_PAGE_SIZE

      ctx.logger.info('DeJob 拉取列表', { cursor, pages, keyword: keyword ?? '(全部)' })

      let yielded = 0
      for (let page = 1; page <= pages; page++) {
        if (ctx.signal.aborted) return
        // 页与页之间留间隔，连续打两下就可能触发限流
        if (page > 1) await sleep(pageGapMs, ctx.signal)

        const result = await fetchTopics(fetchImpl, {
          page,
          limit: MAX_PAGE_SIZE,
          keyword,
          signal: ctx.signal
        })
        const items = result.results ?? []
        if (!items.length) break

        // 结果按 topicId 倒序，一旦出现不比游标新的条目，后面就不用翻了
        let reachedSeen = false
        for (const topic of items) {
          if (topic.topicId <= cursor) {
            reachedSeen = true
            continue
          }
          cache.put(topic)
          yield summaryOf(topic)
          yielded++
          if (yielded >= maxItems) return
        }

        if (reachedSeen) break
        if (items.length < MAX_PAGE_SIZE) break
      }

      ctx.logger.info('DeJob 本轮结束', { yielded, total: 0 })
    },

    /**
     * 游标 = 已见最大 topicId。
     *
     * topicId 是站点自增主键且列表按其倒序，所以「最大值」是稳定的
     * 「看到哪里」表述；不用 createTime 是因为同一秒可能有多条，比较会抖。
     */
    nextCursor(seen: RawJobSummary[], previous?: string): string {
      const ids = seen
        .map((item) => Number(item.externalId))
        .filter((id) => Number.isFinite(id) && id > 0)
      const prev = previous ? Number(previous) : 0
      const max = ids.length ? Math.max(...ids) : 0
      return String(Math.max(max, Number.isFinite(prev) ? prev : 0))
    }
  }

  const detail: DetailProvider = {
    async fetchDetail(ctx: SourceContext, ref: { externalId: string }): Promise<RawJobDetail> {
      const id = Number(ref.externalId)
      if (!Number.isFinite(id) || id <= 0) {
        throw new Error(`DeJob 岗位 id 不合法：${ref.externalId}`)
      }

      const cached = cache.get(id)
      if (cached) return detailOf(cached)

      // 回源能拿到正文，但拿不到公司/薪资/标签（详情接口字段更少）
      const topic = await fetchTopic(fetchImpl, id, ctx.signal)
      cache.put(topic)
      return detailOf(topic)
    }
  }

  const normalizer: JobNormalizer = {
    normalize(raw) {
      const topic = (raw as RawJobDetail).raw as DejobTopic | undefined
      if (topic && typeof topic.topicId === 'number') return normalize(topic)

      // 没有原文时按摘要兜底：至少公司/标题/薪资不乱，正文留空
      const summary = raw as RawJobSummary
      return {
        sourceId: 'dejob',
        externalId: summary.externalId,
        company: summary.company,
        title: summary.title,
        city: summary.city,
        salaryText: summary.salaryText,
        externalUrl: summary.url,
        postedAt: summary.postedAt,
        submitChannel: 'manual',
        tags: []
      }
    }
  }

  return {
    meta: {
      id: 'dejob',
      name: 'DeJob',
      region: 'global',
      homepage: 'https://www.dejob.ai',
      capabilities: { list: true, detail: true, apply: 'manual' },
      // 站点限流很硬：429 的冷却按小时算，所以间隔放长到 2 小时一轮。
      // 上限 180 是给「首轮铺基线」留的（3 页），日常增量一页 60 条就够。
      defaults: {
        refreshIntervalMin: 120,
        maxItemsPerRun: 180,
        /**
         * 一轮只下推一个词。
         *
         * 站点接受 `keyword` 但只认单值，多词只能拆成多次请求；而额度按请求计
         * （429 一次 4 小时），一轮塞三个词等于把仅有的额度摊成三份、每份都浅。
         * 词表侧的轮转负责让所有求职者的词最终都被跑到。
         */
        keywordsPerRun: 1,
        /**
         * DeJob 实测 429 会给 `Retry-After: 14392`（≈4 小时）。
         *
         * 最小间隔给到 3 分钟：它一轮只有 1 页（60 条）+ 1.5 秒翻页间隔，跑完
         * 也就几秒，真正拉开距离靠的是「每轮 1 页」和 2 小时的排期。这里防的是
         * 用户连点「立即刷新」——每点一次都是 60 条详情的机会。
         *
         * 退避从 5 分钟起步、封顶 1 小时：能连撞三次 429 说明不只是手抖。
         */
        throttle: { minIntervalSec: 180, backoffBaseMs: 5 * 60_000, backoffMaxMs: 60 * 60_000 }
      }
    },
    // 列表与详情都不需要凭据；联系方式那一层需要登录，但我们不做，见文件头
    auth: { kind: 'none' },
    list,
    detail,
    normalizer,
    /**
     * 存整个 JSON 而不是解析后的字段：接口以后加字段、改枚举时，
     * 有原始 JSON 就能重放，不必重新抓（岗位会过期下架）。
     */
    evidence(raw) {
      const topic = (raw as RawJobDetail).raw as DejobTopic | undefined
      if (!topic || typeof topic.topicId !== 'number') {
        throw new Error('DeJob 缺少原文，无法写入证据层')
      }
      return {
        sourceId: 'dejob',
        externalId: String(topic.topicId),
        url: urlOf(topic),
        title: headingOf(topic),
        body: JSON.stringify(topic, null, 2),
        fetchedAt: Date.now()
      }
    },
    configSchema: sourceConfigSchemaOf('dejob') ?? undefined
  }
}
