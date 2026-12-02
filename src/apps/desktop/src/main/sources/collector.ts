import type {
  NormalizedJob,
  RawJobSummary,
  RawSourcePost,
  SourceConfigValues,
  SourceContext,
  ThrottleReason,
  ThrottleState
} from '@core'
import { describeWait, decideThrottle, failureThrottle, resolveThrottle, retryAfterOf, sourceOf, countTitleHits } from '@core'
import { localHandle, store } from '../data'
import {
  markSourceFailed,
  markSourceRunning,
  markSourceSucceeded,
  readSourceThrottle
} from '../data/local/services/ingest.service'
import { planWords } from '../keywords/service'
import { crawlFetch } from '../network/proxy'
import { clearConnectionOnAuthError, connectionCredentialsFor } from './connections'

/**
 * 渠道采集器。
 *
 * 只做编排：取游标 → 拉列表 → 逐条取详情 → 归一化 → 整轮写库 → 前移游标。
 * 抓取、解析、落库都各自有归属（适配器 / normalizer / 存储端口），这里不掺业务规则。
 * 这样将来换任何一个渠道，采集器一行都不用改。
 */

export interface CollectOutcome {
  sourceId: string
  ok: boolean
  inserted: number
  updated: number
  unchanged: number
  /** 本轮之后的新游标，失败时为空 */
  cursor: string | null
  error?: string
  /** 被节流拦下、没有出网。与 ok=false 不是一回事：那个是试了没成 */
  skipped?: boolean
  /** 跳过时要等多久 */
  retryAfterMs?: number
  reason?: ThrottleReason
}

/** 同一渠道不并发跑：两次抓取同时前移游标会互相覆盖，游标就失去意义了 */
const running = new Set<string>()

export function isCollecting(sourceId?: string): boolean {
  return sourceId ? running.has(sourceId) : running.size > 0
}

function createContext(
  sourceId: string,
  credentials: SourceConfigValues,
  signal: AbortSignal
): SourceContext {
  const prefix = `[${sourceId}]`
  return {
    config: {
      sourceId,
      enabled: true,
      refreshIntervalMin: 60,
      // 配置值统一收敛成字符串，适配器不必关心它是数字还是布尔
      credentials: Object.fromEntries(
        Object.entries(credentials).map(([k, v]) => [k, String(v)])
      )
    },
    logger: {
      info: (message, meta) => console.log(`${prefix} ${message}`, meta ?? ''),
      warn: (message, meta) => console.warn(`${prefix} ${message}`, meta ?? ''),
      error: (message, meta) => console.error(`${prefix} ${message}`, meta ?? '')
    },
    signal
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

/**
 * 跑一个渠道。
 *
 * 失败不改 lastRunAt，只把状态标成 error：界面上「上次成功」比「上次尝试」
 * 更有信息量——连续失败时前者能告诉你数据到底有多旧。
 */
export async function collectSource(sourceId: string): Promise<CollectOutcome> {
  const empty = { sourceId, inserted: 0, updated: 0, unchanged: 0, cursor: null }

  if (running.has(sourceId)) {
    return { ...empty, ok: false, error: '这个渠道正在抓取，请稍候' }
  }

  const source = sourceOf(sourceId, crawlFetch)
  if (!source) return { ...empty, ok: false, error: `未注册的渠道：${sourceId}` }
  if (!source.list) return { ...empty, ok: false, error: '这个渠道不支持列表抓取' }
  if (store().mode !== 'local') {
    return { ...empty, ok: false, error: '云端存储模式下暂不支持渠道采集，请先切回本地存储' }
  }

  running.add(sourceId)
  const handle = localHandle()
  const controller = new AbortController()
  const policy = resolveThrottle(source.meta.defaults.throttle)

  // 读库失败时也要有兜底值：catch 分支会拿它算退避，不能是 undefined
  let throttleBefore: ThrottleState = {
    lastRunAt: null,
    cooldownUntil: null,
    cooldownReason: null,
    failStreak: 0
  }
  let timeout: ReturnType<typeof setTimeout> | undefined

  try {
    /**
     * 节流闸门：在开销最大的动作（建连接、开浏览器）之前判断。
     *
     * 上游要求的等待（429 的 Retry-After）与连续失败的退避都落在这里，被拦下时
     * **一次网络请求都不发**——否则用户连点几下就会把 4 小时的冷却越推越远，
     * 这正是「防止拉取太频繁」要解决的原始问题，而不是只在界面上禁用按钮。
     */
    throttleBefore = readSourceThrottle(handle, sourceId)
    const decision = decideThrottle(Date.now(), throttleBefore, policy)
    if (!decision.allowed) {
      console.log(
        `[${sourceId}] 节流跳过（${decision.reason}）：还需等待 ${describeWait(
          decision.retryAfterMs
        )}`
      )
      return {
        ...empty,
        ok: false,
        skipped: true,
        retryAfterMs: decision.retryAfterMs,
        reason: decision.reason,
        error: `抓取已暂停，还需等待 ${describeWait(decision.retryAfterMs)}`
      }
    }

    // 单项超时：卡住的请求要让这一轮失败并释放锁，否则渠道会永远停在「抓取中」
    timeout = setTimeout(() => controller.abort(), 2 * 60_000)
    markSourceRunning(handle, sourceId)

    const config = await store().sourceConfig(sourceId)
    const channelCursor = await store().sourceCursor(sourceId)
    // 外部渠道令牌由安全存储注入，不写进普通配置、也不随数据迁移
    const ctx = createContext(
      sourceId,
      { ...config, ...connectionCredentialsFor(sourceId) },
      controller.signal
    )
    const onlyWithContact = config.onlyWithContact === true || config.onlyWithContact === 'true'

    /**
     * 定向抓取：先按全体求职者的词表决定这一轮搜什么。
     *
     * 渠道声明 `keywordsPerRun` 才走这条路。不声明（例如 V2EX 的节点列表）
     * 就整节点拉——宁可多抓一批无关岗位，也不要伪造一个渠道并不支持的检索。
     *
     * 一轮只用一个词，且优先用该词自己的断点：带上关键词之后返回的是
     * 「命中该词的最新 N 条」，与全量序列不是一条时间线，共用渠道游标会让
     * 第二次搜索一上来就判定「全见过了」，看起来像「这个词没有岗位」。
     */
    const wordBudget = source.meta.defaults.keywordsPerRun ?? 0
    const plan = planWords(handle, sourceId, wordBudget)
    const probe = plan[0] ?? null
    const startCursor = probe ? probe.cursor : channelCursor
    if (wordBudget > 0) {
      console.log(
        probe
          ? `[${sourceId}] 本轮检索词：${probe.entry.raw}（词表共 ${plan.length} 个槽位）`
          : `[${sourceId}] 暂无可用关键词，退回全量抓取`
      )
    }

    const seen: RawJobSummary[] = []
    const jobs: NormalizedJob[] = []
    const raws: RawSourcePost[] = []
    let skipped = 0

    for await (const summary of source.list.fetchList(ctx, {
      cursor: startCursor ?? undefined,
      ...(probe ? { keywords: [probe.entry.raw] } : {})
    })) {
      // 先计数再判断上限：游标要覆盖所有「看见过」的条目，包括被过滤掉的，
      // 否则下一轮会重新拉一遍同样被过滤的帖子
      seen.push(summary)
      if (seen.length > source.meta.defaults.maxItemsPerRun) break

      if (!source.detail) {
        jobs.push(source.normalizer.normalize(summary))
        continue
      }

      const detail = await source.detail.fetchDetail(ctx, { externalId: summary.externalId })
      const job = source.normalizer.normalize(detail)
      if (onlyWithContact && !job.contactEmails?.length) {
        skipped += 1
        continue
      }
      jobs.push(job)

      const evidence = source.evidence?.(detail)
      if (evidence) raws.push(evidence)
    }

    const next = source.list.nextCursor?.(seen, startCursor ?? undefined) ?? null
    const result = await store().ingestJobs({
      sourceId,
      jobs,
      raws,
      at: Date.now(),
      /**
       * 定向抓取时不碰渠道级游标：这一轮的 `next` 是「该词序列」的断点，
       * 拿它当渠道断点会让下一轮的全量抓取从错误的位置起跑。
       */
      cursor: probe ? undefined : next ?? undefined,
      ...(probe
        ? {
            probe: {
              word: probe.entry.word,
              titled: countTitleHits(jobs, probe.entry.word),
              cursor: next
            }
          }
        : {})
    })

    console.log(
      `[${sourceId}] 采集完成：新 ${result.inserted} / 更新 ${result.updated} / 未变 ${result.unchanged}` +
        (skipped ? ` / 过滤 ${skipped}` : '') +
        (probe ? ` / 检索词 ${probe.entry.raw}` : '')
    )

    // 成功即清冷却：一次跑通足以证明渠道是通的，失败计数要从零开始
    markSourceSucceeded(handle, sourceId)

    return { sourceId, ok: true, ...result }
  } catch (error) {
    /**
     * 失败分两种：
     * - 上游明确说了要等（429 / 503 的 Retry-After）→ 完全采信它的时长；
     * - 说不清原因的（超时、解析错、断网）→ 本地指数退避，避免一直打。
     * 两种都要落库：只放内存的话，重启应用就能绕过冷却，等于没有冷却。
     */
    clearConnectionOnAuthError(sourceId, error)
    const message = messageOf(error)
    const next = failureThrottle(Date.now(), throttleBefore, policy, retryAfterOf(error))
    markSourceFailed(handle, sourceId, next)
    console.error(
      `[${sourceId}] 采集失败：${message}（冷却 ${describeWait(
        (next.cooldownUntil ?? 0) - Date.now()
      )}，成因 ${next.cooldownReason}，连续失败 ${next.failStreak} 次）`
    )
    return { ...empty, ok: false, error: message }
  } finally {
    // timeout 可能是 undefined：节流跳过时根本没装定时器
    if (timeout) clearTimeout(timeout)
    running.delete(sourceId)
  }
}
