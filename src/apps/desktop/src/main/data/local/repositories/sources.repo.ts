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
