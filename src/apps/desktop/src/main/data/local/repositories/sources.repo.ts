import { eq } from 'drizzle-orm'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export type SourceRow = typeof schema.sources.$inferSelect

/** 渠道配置值存在 settings 键值表里，键按渠道区分 */
export const sourceConfigKey = (sourceId: string): string => `source_config:${sourceId}`

/** 招聘来源，按界面排序键 */
export function listSources(handle: DatabaseHandle): SourceRow[] {
  return handle.db.select().from(schema.sources).orderBy(schema.sources.sort).all()
}

export function getSource(handle: DatabaseHandle, id: string): SourceRow | null {
  return handle.db.select().from(schema.sources).where(eq(schema.sources.id, id)).get() ?? null
}

/** 渠道的启用状态与刷新间隔是真实列，改这两项要写回本表 */
export function setSourceRuntime(
  handle: DatabaseHandle,
  id: string,
  patch: { enabled?: boolean; intervalMin?: number }
): void {
  if (patch.enabled === undefined && patch.intervalMin === undefined) return
  handle.db
    .update(schema.sources)
    .set({
      ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
      ...(patch.intervalMin === undefined ? {} : { intervalMin: patch.intervalMin })
    })
    .where(eq(schema.sources.id, id))
    .run()
}

/**
 * 写渠道的运行态：上次运行时间、下次计划、游标、已发现数。
 *
 * 与 setSourceRuntime 分开：那两个字段（enabled / interval）是用户设置的，
 * 这几个是抓取结果，混在一个函数里会让「用户改设置」和「程序跑完一轮」
 * 两条路径互相覆盖对方的写入。
 */
export function setSourceRunState(
  handle: DatabaseHandle,
  id: string,
  patch: {
    lastRunAt?: Date
    nextRunAt?: Date | null
    state?: 'ok' | 'running' | 'error' | 'paused'
    cursor?: string | null
    foundCount?: number
    cooldownUntil?: Date | null
    cooldownReason?: 'rate_limited' | 'backoff' | 'interval' | null
    failStreak?: number
  }
): void {
  handle.db
    .update(schema.sources)
    .set({
      ...(patch.lastRunAt === undefined ? {} : { lastRunAt: patch.lastRunAt }),
      ...(patch.nextRunAt === undefined ? {} : { nextRunAt: patch.nextRunAt }),
      ...(patch.state === undefined ? {} : { state: patch.state }),
      ...(patch.cursor === undefined ? {} : { cursor: patch.cursor }),
      ...(patch.foundCount === undefined ? {} : { foundCount: patch.foundCount }),
      ...(patch.cooldownUntil === undefined ? {} : { cooldownUntil: patch.cooldownUntil }),
      ...(patch.cooldownReason === undefined ? {} : { cooldownReason: patch.cooldownReason }),
      ...(patch.failStreak === undefined ? {} : { failStreak: patch.failStreak })
    })
    .where(eq(schema.sources.id, id))
    .run()
}
