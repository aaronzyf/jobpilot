import type { IngestInput, IngestResult, ThrottleState } from '@core'
import { usageAfterRun } from '@core'
import type { DatabaseHandle } from '../index'
import {
  attachJobKeywords,
  bumpRevision,
  countJobsOfSource,
  getKeywordStat,
  getSource,
  setSourceRunState,
  upsertJobsFromSource,
  upsertKeywordStat,
  upsertRawPost
} from '../repositories'

/**
 * 采集入库用例。
 *
 * 三步在一个事务里：写原文 → 写岗位 → 更新渠道运行态。分开提交的话，
 * 中途失败会留下「原文进了但岗位没进」，下一轮因为游标已经前移而永远补不上——
 * 这是采集类任务最常见的丢数据方式，而不是抓取失败本身。
 *
 * 渠道的 region 从 sources 表取而不是让调用方传：一个渠道属于哪个市场是它的
 * 固有属性，不该让每个调用点都记一遍。
 */
export function ingest(handle: DatabaseHandle, input: IngestInput): IngestResult {
  const source = getSource(handle, input.sourceId)
  if (!source) throw new Error(`渠道不存在：${input.sourceId}`)
  if (!input.jobs.length && !input.raws.length) {
    /**
     * 空轮也要记一次检索。
     *
     * 「这个词搜回来 0 条」是判断一个词该不该淘汰的关键证据；不记的话，
     * 零命中的词永远停在「没跑过」，会被一直排在最前面反复烧额度。
     */
    if (input.probe) {
      recordProbe(handle, input.sourceId, input.probe, 0, input.at, [])
    }
    // 空轮也要更新 lastRunAt/nextRunAt，否则界面上「上次运行」永远停在第一次成功
    return {
      inserted: 0,
      updated: 0,
      unchanged: 0,
      cursor: input.cursor ?? source.cursor ?? null
    }
  }

  let stat = { inserted: 0, updated: 0, unchanged: 0 }

  handle.sqlite.transaction(() => {
    for (const raw of input.raws) upsertRawPost(handle, raw)
    const written = upsertJobsFromSource(handle, source.region, input.jobs, input.at)
    stat = { inserted: written.inserted, updated: written.updated, unchanged: written.unchanged }

    /**
     * 检索溯源与岗位写入必须同一个事务。
     *
     * 分开提交会出现「岗位进了库但没有溯源」：它既不属于任何词，读取侧又会把它
     * 当成「整节点拉的、按标题判断可见性」，于是定向抓取的意义被悄悄抹掉，
     * 而且没有任何报错能提示这件事发生过。
     */
    if (input.probe) {
      recordProbe(handle, input.sourceId, input.probe, written.ids.length, input.at, written.ids)
    }

    const found = countJobsOfSource(handle, input.sourceId)
    setSourceRunState(handle, input.sourceId, {
      lastRunAt: new Date(input.at),
      nextRunAt: new Date(input.at + source.intervalMin * 60_000),
      state: 'ok',
      // 未传新游标时保留原值：定向抓取不该把渠道级断点清空或改错
      cursor: input.cursor ?? source.cursor ?? null,
      foundCount: found
    })
    bumpRevision(handle)
  })()

  return { ...stat, cursor: input.cursor ?? source.cursor ?? null }
}

/**
 * 记一轮检索：给岗位打溯源 + 累加该词的效果。
 *
 * 两件事都做，是因为它们回答的是不同问题：`job_keywords` 决定「谁能看见这条」，
 * `keyword_stats` 决定「下一轮该先搜哪个词」。只写前者，词表就永远不知道
 * 哪个词在浪费额度；只写后者，选人时就没有依据反查岗位。
 */
function recordProbe(
  handle: DatabaseHandle,
  sourceId: string,
  probe: NonNullable<IngestInput['probe']>,
  returned: number,
  at: number,
  jobIds: string[]
): void {
  const fetchedAt = new Date(at)
  attachJobKeywords(
    handle,
    jobIds.map((jobId) => ({ jobId, word: probe.word, sourceId, at: fetchedAt }))
  )

  const previous = getKeywordStat(handle, probe.word, sourceId)
  const next = usageAfterRun(
    previous
      ? {
          word: previous.word,
          runs: previous.runs,
          returned: previous.returned,
          titled: previous.titled,
          lastUsedAt: previous.lastUsedAt?.getTime() ?? null,
          cursor: previous.cursor
        }
      : null,
    { returned, titled: probe.titled, cursor: probe.cursor, at },
    probe.word
  )
  upsertKeywordStat(handle, {
    word: next.word,
    sourceId,
    runs: next.runs,
    returned: next.returned,
    titled: next.titled,
    cursor: next.cursor,
    lastUsedAt: next.lastUsedAt === null ? null : new Date(next.lastUsedAt)
  })
}

/** 渠道进入「抓取中」：界面据此显示 spinner，不必等这一轮结束 */export function markSourceRunning(handle: DatabaseHandle, sourceId: string): void {
  setSourceRunState(handle, sourceId, { state: 'running' })
}

/**
 * 读节流运行态。
 *
 * 时间戳在这里统一转成毫秒数：节流判定是纯函数，不该认识 Date 对象，
 * 否则测「4 小时冷却」还得造 Date 并考虑时区。
 */
export function readSourceThrottle(handle: DatabaseHandle, sourceId: string): ThrottleState {
  const row = getSource(handle, sourceId)
  if (!row) throw new Error(`渠道不存在：${sourceId}`)
  return {
    lastRunAt: row.lastRunAt?.getTime() ?? null,
    cooldownUntil: row.cooldownUntil?.getTime() ?? null,
    cooldownReason: row.cooldownReason ?? null,
    failStreak: row.failStreak
  }
}

/**
 * 抓取失败：改状态 + 记冷却。
 *
 * 不动 lastRunAt——「上次成功」比「上次尝试」更有信息量，连续失败时前者
 * 才能告诉你数据到底有多旧。
 */
export function markSourceFailed(
  handle: DatabaseHandle,
  sourceId: string,
  cooldown?: Pick<ThrottleState, 'cooldownUntil' | 'cooldownReason' | 'failStreak'>
): void {
  setSourceRunState(handle, sourceId, {
    state: 'error',
    ...(cooldown
      ? {
          cooldownUntil: cooldown.cooldownUntil === null ? null : new Date(cooldown.cooldownUntil),
          cooldownReason: cooldown.cooldownReason,
          failStreak: cooldown.failStreak
        }
      : {})
  })
}

/** 抓取成功：清冷却与失败计数 */
export function markSourceSucceeded(handle: DatabaseHandle, sourceId: string): void {
  setSourceRunState(handle, sourceId, {
    cooldownUntil: null,
    cooldownReason: null,
    failStreak: 0
  })
}
