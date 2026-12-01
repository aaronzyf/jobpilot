import type {
  NormalizedJob,
  RawJobSummary,
  RawSourcePost,
  SourceConfigValues,
  SourceContext
} from '@core'
import { sourceOf } from '@core'
import { localHandle, store } from '../data'
import { markSourceFailed, markSourceRunning } from '../data/local/services/ingest.service'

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

  const source = sourceOf(sourceId)
  if (!source) return { ...empty, ok: false, error: `未注册的渠道：${sourceId}` }
  if (!source.list) return { ...empty, ok: false, error: '这个渠道不支持列表抓取' }
  if (store().mode !== 'local') {
    return { ...empty, ok: false, error: '云端存储模式下暂不支持渠道采集，请先切回本地存储' }
  }

  running.add(sourceId)
  const handle = localHandle()
  const controller = new AbortController()
  // 单项超时：卡住的请求要让这一轮失败并释放锁，否则渠道会永远停在「抓取中」
  const timeout = setTimeout(() => controller.abort(), 2 * 60_000)
  markSourceRunning(handle, sourceId)

  try {
    const config = await store().sourceConfig(sourceId)
    const cursor = await store().sourceCursor(sourceId)
    const ctx = createContext(sourceId, config, controller.signal)
    const onlyWithContact = config.onlyWithContact === true || config.onlyWithContact === 'true'

    const seen: RawJobSummary[] = []
    const jobs: NormalizedJob[] = []
    const raws: RawSourcePost[] = []
    let skipped = 0

    for await (const summary of source.list.fetchList(ctx, { cursor: cursor ?? undefined })) {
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

    const next = source.list.nextCursor?.(seen, cursor ?? undefined) ?? null
    const result = await store().ingestJobs({
      sourceId,
      jobs,
      raws,
      at: Date.now(),
      cursor: next ?? undefined
    })

    console.log(
      `[${sourceId}] 采集完成：新 ${result.inserted} / 更新 ${result.updated} / 未变 ${result.unchanged}` +
        (skipped ? ` / 过滤 ${skipped}` : '')
    )

    return { sourceId, ok: true, ...result }
  } catch (error) {
    markSourceFailed(handle, sourceId)
    const message = messageOf(error)
    console.error(`[${sourceId}] 采集失败：${message}`)
    return { ...empty, ok: false, error: message }
  } finally {
    clearTimeout(timeout)
    running.delete(sourceId)
  }
}
