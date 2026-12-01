import { eq, inArray } from 'drizzle-orm'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export type JobAnalysisRow = typeof schema.jobAnalyses.$inferSelect
export type JobAnalysisInsert = typeof schema.jobAnalyses.$inferInsert

/** 单个岗位的解析记录。没解析过就是 null */
export function getJobAnalysis(handle: DatabaseHandle, jobId: string): JobAnalysisRow | null {
  return (
    handle.db.select().from(schema.jobAnalyses).where(eq(schema.jobAnalyses.jobId, jobId)).get() ??
    null
  )
}

/**
 * 整表单读。
 *
 * 岗位池一次只显示几十行，`job_analyses` 的行数与岗位数同阶，批量读一次
 * 比按 id 逐个查询更省往返；调用方自己按需要挑。
 */
export function listJobAnalyses(handle: DatabaseHandle): JobAnalysisRow[] {
  return handle.db.select().from(schema.jobAnalyses).all()
}

export function upsertJobAnalysis(handle: DatabaseHandle, row: JobAnalysisInsert): void {
  handle.db
    .insert(schema.jobAnalyses)
    .values(row)
    .onConflictDoUpdate({ target: schema.jobAnalyses.jobId, set: row })
    .run()
}

export function deleteJobAnalysis(handle: DatabaseHandle, jobId: string): void {
  handle.db.delete(schema.jobAnalyses).where(eq(schema.jobAnalyses.jobId, jobId)).run()
}

/** 待恢复的任务：进程重启后，上次排队与执行中的行都要重新排进队列 */
export function listPendingJobAnalyses(handle: DatabaseHandle): JobAnalysisRow[] {
  return handle.db
    .select()
    .from(schema.jobAnalyses)
    .where(inArray(schema.jobAnalyses.status, ['queued', 'running']))
    .all()
}
