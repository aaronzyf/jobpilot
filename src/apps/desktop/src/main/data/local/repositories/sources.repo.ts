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
 * 清掉「正在抓取」的残留，返回被清掉的渠道 id。
 *
 * `running` 是进程内的互斥锁投到表上的影子：真正防并发的是 collector 里那个
 * 内存 Set，进程一死就空了，但表里的 running 会一直留到下次抓取改写它。
 * 不清的话，界面会在每次启动后都宣称「渠道正在抓取」，而实际上什么都没跑。
 *
 * 归为 `ok` 而不是 `error`：崩溃不是「试过并且失败」，这一轮根本没有结论；
 * 而 lastRunAt 在失败与中断时都不前移，「上次成功」的时间戳会如实告诉用户
 * 数据有多旧——把状态标成 error 反而是在没有错误信息的情况下报红。
 */
export function resetRunningSources(handle: DatabaseHandle): string[] {
  const rows = handle.db
    .select({ id: schema.sources.id })
    .from(schema.sources)
    .where(eq(schema.sources.state, 'running'))
    .all()
  if (rows.length === 0) return []

  handle.db
    .update(schema.sources)
    .set({ state: 'ok' })
    .where(eq(schema.sources.state, 'running'))
    .run()
  return rows.map((row) => row.id)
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
