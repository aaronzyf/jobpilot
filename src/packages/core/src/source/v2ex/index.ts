/**
 * V2EX 酷工作渠道。
 *
 * 定位：中文技术社区里少见的「非结构化但格式相对稳定」的招聘来源。
 * 它验证的是**抽取管线**而不是结构化接入——这条管线同时服务论坛、IM 与其它
 * 只能拿到一段人写文本的渠道，所以先做它。ATS 那类规整接口留到后面反向验证
 * `NormalizedJob` 能不能同时装下两边。
 *
 * 已知限制（如实写在这里，而不是留到用户发现）：
 * - 一帖多岗的写法（「62 个在招岗位」）只能作为一条记录入库，标题保留原文，
 *   标签记 `多岗位`；要拆成多条需要进详情页逐个解析，超出当前范围。
 * - 公司名靠标题启发式抽取，抽不到时用发帖人用户名兜底并打 `个人发布` 标签——
 *   显示用户名比显示空白或编一个公司名更诚实。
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
import { fetchLatest, fetchRecent, fetchTopic, type HttpGet, type V2exPost } from './feed'
import { isChineseCity, parseBody, parseTitle, summarize } from './parse'
import { htmlToText, oneLine, truncate } from './text'

/** 全局 fetch 适配成最小接口。core 不声明 DOM 类型，这里显式收窄一次 */
const globalFetch: HttpGet = (url, init) =>
  (globalThis.fetch as unknown as (u: string, i?: unknown) => Promise<Response>)(url, init)

/**
 * 整帖缓存。
 *
 * 契约里 list 只吐摘要、detail 才给全文，但 v1 接口一次就带回了全文。
 * 若照字面实现，10 条摘要会跟着 10 次详情请求——对同一个接口重复取同一份数据。
 * 所以 list 顺手把整帖放进缓存，detail 命中就不再出网。带 TTL 是因为
 * 帖子会更新（补充联系方式、关闭岗位），不能让缓存变成永久快照。
 */
const CACHE_TTL_MS = 10 * 60_000
const CACHE_MAX = 200

function createCache() {
  const map = new Map<number, { post: V2exPost; at: number }>()
  return {
    put(post: V2exPost): void {
      map.set(post.id, { post, at: Date.now() })
      // 简单的容量控制：超出就先删最旧的一批，不做 LRU 记账
      if (map.size > CACHE_MAX) {
        for (const key of [...map.keys()].slice(0, map.size - CACHE_MAX)) map.delete(key)
      }
    },
    get(id: number): V2exPost | null {
      const hit = map.get(id)
      if (!hit) return null
      if (Date.now() - hit.at > CACHE_TTL_MS) {
        map.delete(id)
        return null
      }
      return hit.post
    }
  }
}

function summaryOf(post: V2exPost): RawJobSummary {
  const title = parseTitle(post.title)
  const body = parseBody(post.body)
  return {
    externalId: String(post.id),
    company: title.company ?? body.company ?? post.author,
    title: post.title,
    city: title.cities[0] ?? body.cities[0],
    salaryText: title.salary?.text ?? body.salary?.text,
    url: post.url,
    postedAt: post.createdAt
  }
}

function detailOf(post: V2exPost): RawJobDetail {
  const body = parseBody(post.body)
  return {
    externalId: String(post.id),
    description: post.body,
    salaryText: parseTitle(post.title).salary?.text ?? body.salary?.text,
    applyHints: {
      emails: body.emails,
      externalUrl: body.externalUrls[0],
      subjectRuleRaw: extractSubjectRule(post.body)
    },
    raw: post
  }
}

/** JD 里常写「邮件标题：姓名+岗位+工作年限」，抽出来给邮件投递用 */
function extractSubjectRule(body: string): string | undefined {
  const m = body.match(/(?:邮件)?(?:标题|主题)\s*(?:格式|命名|请写明)?\s*[:：]?\s*([^\n。]{4,40}(?:姓名|岗位|应聘)[^\n。]{0,20})/)
  return m ? oneLine(m[1]) : undefined
}

function normalize(post: V2exPost, fallback?: RawJobSummary): NormalizedJob {
  const title = parseTitle(post.title)
  const body = parseBody(post.body)

  const cities = title.cities.length ? title.cities : body.cities
  const rawCompany = title.company ?? body.company ?? post.author ?? fallback?.company ?? ''
  // 公司名里常混进城市与连接符（「渣打银行 广州 & 天津」），城市已经单独抽出来了
  const company = stripCities(rawCompany, cities) || post.author || rawCompany

  const remoteType = title.remoteType
  const salary = title.salary ?? body.salary

  const city =
    cities.length > 2
      ? `${cities.slice(0, 2).join('/')} 等 ${cities.length} 城`
      : cities.join('/') || (remoteType === 'remote' ? '远程' : '')

  const tags = [...title.tags]
  if (!title.company && !body.company && post.author) tags.push('个人发布')
  if (remoteType === 'remote' && !tags.includes('远程')) tags.push('远程')
  if (title.employmentType === 'contract' && !tags.includes('外包')) tags.push('外包')

  const submitChannel: SubmitChannel = body.emails.length
    ? 'email'
    : body.externalUrls.length
      ? 'ats-form'
      : 'manual'

  // 一帖多岗时「62 个在招岗位」不是岗位名，用它当标题会把公司名挤掉；
  // 这种情况保留清洗后的原标题，用户一眼能看出这是一个合集。
  let heading = title.multiPosting ? oneLine(post.title) : title.jobTitle
  // 标题里已经带了公司名，再单独显示一次就是重复信息
  if (company && heading.includes(company)) {
    heading = oneLine(heading.split(company).join(' '))
  }
  heading = heading
    .replace(/^[\s:：,，|｜\-—]+/, '')
    .replace(/^内推\s*[:：]\s*/, '')
    .trim()
  if (!heading) heading = title.jobTitle || oneLine(post.title)

  return {
    sourceId: 'v2ex',
    externalId: String(post.id),
    company: oneLine(company) || post.author || 'V2EX',
    title: truncate(oneLine(heading), 140),
    city: city || undefined,
    country: cities.length && isChineseCity(cities[0]) ? '中国' : undefined,
    remoteType,
    employmentType: title.employmentType,
    salaryMin: salary?.min,
    salaryMax: salary?.max,
    salaryCurrency: salary?.currency,
    salaryText: salary?.text,
    description: post.body,
    contactEmails: body.emails.length ? body.emails : undefined,
    externalUrl: post.url,
    submitChannel,
    postedAt: post.createdAt,
    tags: [...new Set(tags)],
    responsibilities: body.responsibilities,
    requirements: body.requirements,
    jdSummary: summarize(post.body, 260) || truncate(oneLine(post.title), 140)
  }
}

/** 把城市词与它周围的连接符从公司名里剔掉，留下真正的机构名 */
function stripCities(name: string, cities: string[]): string {
  let out = name
  for (const city of cities) out = out.split(city).join(' ')
  return oneLine(out)
    .replace(/^[\s&、,，|｜/]+/, '')
    .replace(/[\s&、,，|｜/]+$/, '')
    .trim()
}

export interface V2exOptions {
  /** 节点名，默认酷工作。允许改是为了测试与「换个节点也能用」的将来 */
  nodeName?: string
  /** 注入 HTTP 实现，测试用 */
  fetchImpl?: HttpGet
}

/**
 * 增量判定。
 *
 * 只有 10 条的 v1 页面在「一天多帖」时会出现缺口：上次见到 100，这次最新一页
 * 最老的是 96，那 97-99 就漏了。判据是 `cursor + 1 < 本页最小 id`——中间有洞，
 * 就去拉 50 条的 RSS 补，而不是逐条按 id 探。
 */
function needsBackfill(posts: V2exPost[], cursor: number): boolean {
  if (!posts.length) return false
  return Math.min(...posts.map((p) => p.id)) > cursor + 1
}

export function createV2exSource(options: V2exOptions = {}): JobSource {
  const nodeName = options.nodeName ?? 'jobs'
  const fetchImpl = options.fetchImpl ?? globalFetch
  const cache = createCache()

  const list: ListProvider = {
    async *fetchList(ctx: SourceContext, query: ListQuery) {
      const cursor = query.cursor ? Number(query.cursor) : 0
      // 节点名允许在设置里改：默认酷工作，换成别的节点也能抓（抽取规则仍按招聘帖调）
      const node = ctx.config.credentials.node?.trim() || nodeName
      ctx.logger.info('V2EX 拉取列表', { node, cursor })

      let posts: V2exPost[]
      if (!cursor) {
        // 首次没有游标：直接拉 RSS 的 50 条作为基线，比反复翻 10 条更省请求
        posts = await fetchRecent(fetchImpl, htmlToText, { nodeName: node, signal: ctx.signal })
      } else {
        const latest = await fetchLatest(fetchImpl, htmlToText, { nodeName: node, signal: ctx.signal })
        posts = needsBackfill(latest, cursor)
          ? await fetchRecent(fetchImpl, htmlToText, { nodeName: node, signal: ctx.signal })
          : latest
      }

      const fresh = posts.filter((p) => p.id > cursor).sort((a, b) => b.id - a.id)

      ctx.logger.info('V2EX 命中新帖', { total: posts.length, fresh: fresh.length })

      for (const post of fresh) {
        if (ctx.signal.aborted) return
        cache.put(post)
        yield summaryOf(post)
      }
    },

    /**
     * 游标 = 本轮见到的最大帖子 id。
     *
     * 用「最大」而不是「最后一条」：翻页顺序与排序都可能变，取最大 id 才是
     * 「已经看到哪里」的稳定表述，网络乱序返回也不会让游标回退。
     */
    nextCursor(seen: RawJobSummary[], previous?: string): string {
      const ids = seen
        .map((s) => Number(s.externalId))
        .filter((n) => Number.isFinite(n) && n > 0)
      const prev = previous ? Number(previous) : 0
      const max = ids.length ? Math.max(...ids) : 0
      return String(Math.max(max, Number.isFinite(prev) ? prev : 0))
    }
  }

  const detail: DetailProvider = {
    async fetchDetail(ctx: SourceContext, ref: { externalId: string }): Promise<RawJobDetail> {
      const id = Number(ref.externalId)
      const cached = cache.get(id)
      if (cached) return detailOf(cached)

      const post = await fetchTopic(fetchImpl, htmlToText, id, ctx.signal)
      if (!post) throw new Error(`V2EX 帖子不存在或已删除：${ref.externalId}`)
      cache.put(post)
      return detailOf(post)
    }
  }

  const normalizer: JobNormalizer = {
    normalize(raw) {
      const post = (raw as RawJobDetail).raw as V2exPost | undefined
      if (post && typeof post.id === 'number') return normalize(post)
      // 没有原文时按摘要兜底：至少公司/标题/薪资不乱，正文留空
      const summary = raw as RawJobSummary
      return {
        sourceId: 'v2ex',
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
      id: 'v2ex',
      name: 'V2EX 酷工作',
      region: 'cn',
      homepage: 'https://www.v2ex.com/go/jobs',
      capabilities: { list: true, detail: true, apply: 'manual' },
      // 节点日均 1-3 帖，一小时一轮已经足够密；再快只是白烧请求
      defaults: {
        refreshIntervalMin: 60,
        maxItemsPerRun: 50,
        /**
         * V2EX 对普通请求比较宽容，但它的 `/go/jobs` 是整页 HTML，一条帖还要
         * 再取一次详情。30 秒硬下限足够防手抖，退避封顶 10 分钟——它不像 DeJob
         * 会把账号锁几小时，没必要把用户挡太久。
         */
        throttle: { minIntervalSec: 30, backoffBaseMs: 60_000, backoffMaxMs: 10 * 60_000 }
        // 不声明 keywordsPerRun：`/go/jobs` 是节点列表，没有任何检索参数，
        // 只能整节点拉。这类渠道抓回来的岗位没有检索溯源，读取侧会退回按
        // 标题/标签判断相关度，而不是把它们直接藏起来。
      }
    },    // 公开接口，不需要任何登录凭据
    auth: { kind: 'none' },
    list,
    detail,
    normalizer,
    /**
     * 存 HTML 而不是解析后的纯文本：HTML 是站方给的原始形态，换行、链接、
     * 加粗都还在，以后想改抽取方式（比如改成读 markdown 结构）不用重抓。
     */
    evidence(raw) {
      const post = (raw as RawJobDetail).raw as V2exPost | undefined
      if (!post || typeof post.id !== 'number') {
        throw new Error('V2EX 缺少原文，无法写入证据层')
      }
      return {
        sourceId: 'v2ex',
        externalId: String(post.id),
        url: post.url,
        title: post.title,
        body: post.bodyHtml || post.body,
        fetchedAt: Date.now()
      }
    },
    // 表单声明放在 config.ts 的集中表里：设置页只认那一处，渠道侧若另存一份
    // 两边迟早不一致（改了一边忘了另一边）
    configSchema: sourceConfigSchemaOf('v2ex') ?? undefined
  }
}
