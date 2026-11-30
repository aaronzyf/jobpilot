import { and, eq, isNull, sql } from 'drizzle-orm'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export const LLM_SETTINGS_KEY = 'llm_settings'

/**
 * 登录令牌的本地落点。
 *
 * 与 LLM_SETTINGS_KEY 一样属于设备级配置：它描述「这台机器怎么连服务端」，
 * 不是业务数据，切换存储模式时不能跟着上传。定义在这里是为了让迁移的
 * 排除清单与读写方共用同一个常量，不必反向依赖 account 模块。
 */
export const AUTH_SESSION_KEY = 'auth_session'

/**
 * settings 仓储：键值配置与两个常驻计数。
 *
 * 只碰 SQL，不认识读模型；调用方（service 层）决定这些数字拼进哪一份快照。
 */
export function getSetting<T>(handle: DatabaseHandle, key: string): T | null {
  const row = handle.db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
    .get()
  return row ? (row.value as T) : null
}

export function setSetting(handle: DatabaseHandle, key: string, value: unknown): void {
  handle.db
    .insert(schema.settings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: { value, updatedAt: new Date() }
    })
    .run()
}

/** 删掉一个键。value 列是 NOT NULL，清空只能删行，不能写 null */
export function deleteSetting(handle: DatabaseHandle, key: string): void {
  handle.db.delete(schema.settings).where(eq(schema.settings.key, key)).run()
}

/** 数据版本号：每次写操作自增，渲染层用它识别外部改动 */
export function bumpRevision(handle: DatabaseHandle): void {
  const cur = getSetting<number>(handle, 'revision') ?? 0
  setSetting(handle, 'revision', cur + 1)
}

/** 全库未读消息数——不随当前页筛选变化 */
export function countUnreadMessages(handle: DatabaseHandle): number {
  const row = handle.db
    .select({ n: sql<number>`count(*)` })
    .from(schema.messages)
    .where(and(eq(schema.messages.dir, 'in'), isNull(schema.messages.readAt)))
    .get()
  return row?.n ?? 0
}

/** 全库待确认面试数 */
export function countPendingInterviews(handle: DatabaseHandle): number {
  const row = handle.db
    .select({ n: sql<number>`count(*)` })
    .from(schema.interviews)
    .where(eq(schema.interviews.status, 'invited'))
    .get()
  return row?.n ?? 0
}
