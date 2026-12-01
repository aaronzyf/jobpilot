import { and, eq } from 'drizzle-orm'
import type { RawSourcePost } from '@core'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export type RawPostRow = typeof schema.rawPosts.$inferSelect

/**
 * 原文落库。
 *
 * 同一条帖子被重复抓到时覆盖正文与抓取时间：帖子会被作者编辑（补联系方式、
 * 改薪资、关闭岗位），留住第一次抓到的版本没有意义——要的是「现在这条长什么样」。
 * `extractedAt` 由抽取步骤单独写，所以覆盖原文不会让抽取记录失真。
 */
export function upsertRawPost(handle: DatabaseHandle, post: RawSourcePost): void {
  handle.db
    .insert(schema.rawPosts)
    .values({
      sourceId: post.sourceId,
      externalId: post.externalId,
      url: post.url,
      title: post.title,
      body: post.body,
      fetchedAt: new Date(post.fetchedAt)
    })
    .onConflictDoUpdate({
      target: [schema.rawPosts.sourceId, schema.rawPosts.externalId],
      set: {
        url: post.url,
        title: post.title,
        body: post.body,
        fetchedAt: new Date(post.fetchedAt)
      }
    })
    .run()
}

export function getRawPost(
  handle: DatabaseHandle,
  sourceId: string,
  externalId: string
): RawPostRow | null {
  return (
    handle.db
      .select()
      .from(schema.rawPosts)
      .where(and(eq(schema.rawPosts.sourceId, sourceId), eq(schema.rawPosts.externalId, externalId)))
      .get() ?? null
  )
}
