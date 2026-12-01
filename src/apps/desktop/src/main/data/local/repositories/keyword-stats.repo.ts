import { and, eq } from 'drizzle-orm'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export type KeywordStatRow = typeof schema.keywordStats.$inferSelect
export type JobKeywordRow = typeof schema.jobKeywords.$inferSelect

/** 某个渠道上所有词的使用记录。一次读全，避免按词逐个查 */
export function listKeywordStats(handle: DatabaseHandle, sourceId: string): KeywordStatRow[] {
  return handle.db
    .select()
    .from(schema.keywordStats)
    .where(eq(schema.keywordStats.sourceId, sourceId))
    .all()
}

/** 全渠道全词。词表排序要的是「这个词整体好不好用」，不按渠道拆 */
export function listAllKeywordStats(handle: DatabaseHandle): KeywordStatRow[] {
  return handle.db.select().from(schema.keywordStats).all()
}

/** 一个词在某个渠道上的记录，没有则为空 */
export function getKeywordStat(
  handle: DatabaseHandle,
  word: string,
  sourceId: string
): KeywordStatRow | null {
  return (
    handle.db
      .select()
      .from(schema.keywordStats)
      .where(and(eq(schema.keywordStats.word, word), eq(schema.keywordStats.sourceId, sourceId)))
      .get() ?? null
  )
}

/** 写入（或覆盖）一个词的累计统计 */
export function upsertKeywordStat(
  handle: DatabaseHandle,
  row: typeof schema.keywordStats.$inferInsert
): void {
  handle.db
    .insert(schema.keywordStats)
    .values(row)
    .onConflictDoUpdate({
      target: [schema.keywordStats.word, schema.keywordStats.sourceId],
      set: {
        runs: row.runs,
        returned: row.returned,
        titled: row.titled,
        cursor: row.cursor ?? null,
        lastUsedAt: row.lastUsedAt ?? null
      }
    })
    .run()
}

/**
 * 给一批岗位打上检索溯源。
 *
 * 用 `onConflictDoNothing` 而不是 update：同一条岗位被同一个词抓到两次
 * （翻页重叠、词表轮转回来）不该改写首次抓到的时间——那个时间回答的是
 * 「我们是哪一轮发现它的」，重复抓只是验证了一遍，不改变首次发现的事实。
 */
export function attachJobKeywords(
  handle: DatabaseHandle,
  rows: { jobId: string; word: string; sourceId: string; at: Date }[]
): void {
  if (rows.length === 0) return
  handle.db
    .insert(schema.jobKeywords)
    .values(rows.map((r) => ({ ...r, fetchedAt: r.at })))
    .onConflictDoNothing()
    .run()
}

/** 一个岗位被哪些词抓过。界面解释「为什么我能看到这条」时用 */
export function listWordsOfJob(handle: DatabaseHandle, jobId: string): string[] {
  return handle.db
    .select({ word: schema.jobKeywords.word })
    .from(schema.jobKeywords)
    .where(eq(schema.jobKeywords.jobId, jobId))
    .all()
    .map((r) => r.word)
}

/** 整库有多少岗位带检索溯源。用于界面区分「定向抓的」和「整节点拉的」 */
export function countAttributedJobs(handle: DatabaseHandle): number {
  return handle.db
    .select({ jobId: schema.jobKeywords.jobId })
    .from(schema.jobKeywords)
    .groupBy(schema.jobKeywords.jobId)
    .all().length
}
