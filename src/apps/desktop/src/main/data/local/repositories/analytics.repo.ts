import { and, eq, gte, sql } from 'drizzle-orm'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export type DiscoveredRow = { discoveredAt: Date; id: string }
export type AutoScoreRow = { jobId: string; score: number }
export type SubmittedRow = { submittedAt: Date }
export type MessageAtRow = { at: Date; dir: string }
export type LlmUsageRow = typeof schema.llmUsage.$inferSelect

/** 近 7 天趋势用的原始明细；日期窗口的组装交给 mapper */
export function listJobDiscovery(handle: DatabaseHandle): DiscoveredRow[] {
  return handle.db
    .select({ discoveredAt: schema.jobs.discoveredAt, id: schema.jobs.id })
    .from(schema.jobs)
    .all()
}

export function listAutoScores(handle: DatabaseHandle): AutoScoreRow[] {
  return handle.db
    .select({ jobId: schema.jobScores.jobId, score: schema.jobScores.score })
    .from(schema.jobScores)
    .where(sql`${schema.jobScores.verdict} = 'auto'`)
    .all()
}

export function listSubmissions(handle: DatabaseHandle): SubmittedRow[] {
  return handle.db
    .select({ submittedAt: schema.applications.submittedAt })
    .from(schema.applications)
    .all()
}

export function listMessagesSince(handle: DatabaseHandle, from: number): MessageAtRow[] {
  return handle.db
    .select({ at: schema.messages.at, dir: schema.messages.dir })
    .from(schema.messages)
    .where(gte(schema.messages.at, new Date(from)))
    .all()
}

export function listLlmUsage(handle: DatabaseHandle): LlmUsageRow[] {
  return handle.db.select().from(schema.llmUsage).all()
}

/**
 * 侧栏「够档可投但还没投」：判定为自动投递档、且该求职者名下没有投递记录。
 *
 * 在库里数而不是把岗位和投递整批拉到界面上再过滤——侧栏每页都要显示，
 * 不该为它多反序列化两份全量数组。
 */
export function countPendingApply(handle: DatabaseHandle, candidateId: string): number {
  if (!candidateId) return 0
  const row = handle.db
    .select({ n: sql<number>`count(*)` })
    .from(schema.jobScores)
    .where(
      and(
        eq(schema.jobScores.candidateId, candidateId),
        sql`${schema.jobScores.verdict} = 'auto'`,
        sql`not exists (
          select 1 from applications
          where applications.job_id = job_scores.job_id
            and applications.candidate_id = job_scores.candidate_id
        )`
      )
    )
    .get()
  return row?.n ?? 0
}

/** 侧栏「待确认」：求职信写完、等人点头的投递 */
export function countPendingConfirm(handle: DatabaseHandle): number {
  const row = handle.db
    .select({ n: sql<number>`count(*)` })
    .from(schema.applications)
    .where(eq(schema.applications.status, 'pending_confirm'))
    .get()
  return row?.n ?? 0
}

/** 清空全部业务表，保留表结构。用于「恢复示例数据」 */
export function clearBusinessTables(handle: DatabaseHandle): void {
  const tables = [
    'interview_interviewers',
    'interviews',
    'messages',
    'conversations',
    'application_logs',
    'applications',
    'job_bookmarks',
    'job_analyses',
    'job_scores',
    'match_runs',
    'jobs',
    'sources',
    'saved_views',
    'llm_usage',
    'settings',
    'resume_analyses',
    'resume_items',
    'resume_documents',
    'candidates'
  ]
  handle.sqlite.transaction(() => {
    for (const t of tables) handle.sqlite.exec(`delete from ${t}`)
  })()
}
