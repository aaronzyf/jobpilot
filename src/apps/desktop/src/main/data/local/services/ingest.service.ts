import type { IngestInput, IngestResult, ThrottleState } from '@core'
import type { DatabaseHandle } from '../index'
import {
  bumpRevision,
  countJobsOfSource,
  getSource,
  setSourceRunState,
  upsertJobsFromSource,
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
    stat = upsertJobsFromSource(handle, source.region, input.jobs, input.at)

    const found = countJobsOfSource(handle, input.sourceId)
    setSourceRunState(handle, input.sourceId, {
      lastRunAt: new Date(input.at),
      nextRunAt: new Date(input.at + source.intervalMin * 60_000),
      state: 'ok',
      cursor: input.cursor ?? null,
      foundCount: found
    })
    bumpRevision(handle)
  })()

  return { ...stat, cursor: input.cursor ?? null }
}

/** 渠道进入「抓取中」：界面据此显示 spinner，不必等这一轮结束 */
export function markSourceRunning(handle: DatabaseHandle, sourceId: string): void {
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
