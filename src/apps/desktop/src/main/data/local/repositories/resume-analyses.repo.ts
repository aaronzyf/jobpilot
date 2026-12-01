import { eq } from 'drizzle-orm'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export type ResumeAnalysisRow = typeof schema.resumeAnalyses.$inferSelect
export type ResumeAnalysisInsert = typeof schema.resumeAnalyses.$inferInsert

/** 一份档案的分析快照。没上传过就没有这一行 */
export function getResumeAnalysis(
  handle: DatabaseHandle,
  candidateId: string
): ResumeAnalysisRow | null {
  return (
    handle.db
      .select()
      .from(schema.resumeAnalyses)
      .where(eq(schema.resumeAnalyses.candidateId, candidateId))
      .get() ?? null
  )
}

/**
 * 写入（或整份替换）一个档案的分析结果。
 *
 * 用 upsert 而不是先删再插：换简历是整份替换语义，但中途失败时
 * 应该留下旧的一份可视，而不是先把用户能看的东西清空。
 */
export function upsertResumeAnalysis(handle: DatabaseHandle, row: ResumeAnalysisInsert): void {
  handle.db
    .insert(schema.resumeAnalyses)
    .values(row)
    .onConflictDoUpdate({ target: schema.resumeAnalyses.candidateId, set: row })
    .run()
}

/** 清掉一份分析：用户主动移除或换档案时用 */
export function deleteResumeAnalysis(handle: DatabaseHandle, candidateId: string): void {
  handle.db.delete(schema.resumeAnalyses).where(eq(schema.resumeAnalyses.candidateId, candidateId)).run()
}

/**
 * 已经有分析结果的档案 id。
 *
 * 列表页只需知道「有没有」，不需要正文；回一张 id 列表比把整份 JSON
 * 拖进页面默认切片便宜得多——一份分析里的 facts 与 skills 有几十 KB。
 */
export function listAnalyzedCandidateIds(handle: DatabaseHandle): string[] {
  return handle.db
    .select({ candidateId: schema.resumeAnalyses.candidateId })
    .from(schema.resumeAnalyses)
    .all()
    .map((row) => row.candidateId)
}
