import { and, eq } from 'drizzle-orm'
import type { CandidateProfilePatch } from '@core'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export type CandidateRow = typeof schema.candidates.$inferSelect
export type ApplicationAggregateRow = {
  candidateId: string
  status: (typeof schema.applications.$inferSelect)['status']
}
export type InterviewAggregateRow = {
  candidateId: string
  status: (typeof schema.interviews.$inferSelect)['status']
  startsAt: Date
  durationMin: number
}

/** 插入一行新档案。默认值由服务层补齐，这里落 SQL 不做判断 */
export function insertCandidate(
  handle: DatabaseHandle,
  row: typeof schema.candidates.$inferInsert
): void {
  handle.db.insert(schema.candidates).values(row).run()
}

/** 未归档的候选人，按创建时间升序 */
export function listCandidates(handle: DatabaseHandle): CandidateRow[] {
  return handle.db
    .select()
    .from(schema.candidates)
    .where(eq(schema.candidates.archived, false))
    .orderBy(schema.candidates.createdAt)
    .all()
}

/** 后台匹配只看未归档且启用的档案；当前选中的人如果被禁用，同样跳过 */
export function listEnabledCandidates(handle: DatabaseHandle): CandidateRow[] {
  return handle.db
    .select()
    .from(schema.candidates)
    .where(and(eq(schema.candidates.archived, false), eq(schema.candidates.enabled, true)))
    .orderBy(schema.candidates.createdAt)
    .all()
}

/** 启用 / 禁用档案。禁用只停调度，不清历史分数 */
export function setCandidateEnabled(
  handle: DatabaseHandle,
  id: string,
  enabled: boolean
): void {
  handle.db
    .update(schema.candidates)
    .set({ enabled, updatedAt: new Date() })
    .where(eq(schema.candidates.id, id))
    .run()
}

/**
 * 换简历后更新档案抬头上的三件事：文件名、页数、更新时间。
 *
 * 分开一个函数而不是塞进 `updateCandidateProfile`：那份是「用户在弹窗里编辑档案」，
 * 这个是「系统分析完之后回填」，触发者不同，将来要加的字段也不同。
 */
export function setCandidateResume(
  handle: DatabaseHandle,
  id: string,
  meta: { fileName: string; pages: number; updatedAt: Date }
): void {
  handle.db
    .update(schema.candidates)
    .set({
      resumeFile: meta.fileName,
      resumePages: meta.pages,
      resumeUpdatedAt: meta.updatedAt,
      updatedAt: new Date()
    })
    .where(eq(schema.candidates.id, id))
    .run()
}

/**
 * 回填「解析出多少条」的统计。
 *
 * 这三列原本由种子写入，换成真实分析后不同步就会自相矛盾：
 * 简历卡上写着 45 个技能，点进去只有 13 个。数字以最近一次分析为准。
 */
export function setCandidateResumeFacts(
  handle: DatabaseHandle,
  id: string,
  counts: { projects: number; experiences: number; skills: number }
): void {
  handle.db
    .update(schema.candidates)
    .set({
      factProjects: counts.projects,
      factExperiences: counts.experiences,
      factSkills: counts.skills,
      updatedAt: new Date()
    })
    .where(eq(schema.candidates.id, id))
    .run()
}

/**
 * 写档案配置：只改弹窗里可编辑的字段。
 * smtp / pop3 的 host 为空时落 null，表示「未配置」而不是空字符串。
 */
export function updateCandidateProfile(
  handle: DatabaseHandle,
  id: string,
  patch: CandidateProfilePatch
): void {
  handle.db
    .update(schema.candidates)
    .set({
      name: patch.name,
      headline: patch.headline,
      location: patch.location,
      languages: patch.languages,
      note: patch.note,
      thresholdAuto: patch.thresholds.auto,
      thresholdReject: patch.thresholds.reject,
      dailyCap: patch.dailyCap,
      email: patch.email,
      smtpHost: patch.smtp?.host ?? null,
      smtpPort: patch.smtp?.port ?? null,
      pop3Host: patch.pop3?.host ?? null,
      pop3Port: patch.pop3?.port ?? null,
      pop3Enabled: patch.pop3?.enabled ?? false,
      updatedAt: new Date()
    })
    .where(eq(schema.candidates.id, id))
    .run()
}

/** 候选人统计的原始明细：投递状态 + 面试时间，聚合交给 mapper */
export function candidateApplicationRows(handle: DatabaseHandle): ApplicationAggregateRow[] {
  return handle.db
    .select({
      candidateId: schema.applications.candidateId,
      status: schema.applications.status
    })
    .from(schema.applications)
    .all()
}

export function candidateInterviewRows(handle: DatabaseHandle): InterviewAggregateRow[] {
  return handle.db
    .select({
      candidateId: schema.interviews.candidateId,
      status: schema.interviews.status,
      startsAt: schema.interviews.startsAt,
      durationMin: schema.interviews.durationMin
    })
    .from(schema.interviews)
    .all()
}
