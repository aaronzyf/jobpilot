import { and, eq, gte, inArray, like, lt, notLike, or, sql, type SQL } from 'drizzle-orm'
import { LOCAL_MATCH_MODEL, type JobViewFilter, type NormalizedJob, type Region } from '@core'
import type { DatabaseHandle } from '../index'
import { schema } from '../index'

export type JobRow = typeof schema.jobs.$inferSelect
export type JobScoreRow = typeof schema.jobScores.$inferSelect
export type BookmarkRow = typeof schema.jobBookmarks.$inferSelect
export type SavedViewRow = typeof schema.savedViews.$inferSelect

/**
 * 岗位查询条件。
 *
 * `roleKeywords` 是服务层把「简历方向」解析成关键词组之后填进来的，
 * 渲染层只传方向 id；仓储层不认识简历，也就不认识方向。
 */
export interface JobQuery extends JobViewFilter {
  roleKeywords?: string[][]
  /**
   * 当前求职者的检索词（归一化后）。
   *
   * 传了它才按相关度过滤：岗位被这些词抓过 → 可见；岗位完全没有检索溯源
   * （整节点拉的渠道、种子数据、手工加的）→ 退回按标题/标签判断。
   * 空数组表示「这个人没有可用搜索词」，此时**不过滤**——否则他的岗位池是空的。
   */
  scopeWords?: string[]
}

/**
 * 岗位列表查询：筛选条件全部落成 SQL WHERE。
 * 页面改条件时会真正打到数据库，而不是拿快照在内存里过滤。
 */
export function queryJobs(handle: DatabaseHandle, filter?: JobQuery): JobRow[] {
  const conds: SQL[] = []
  if (filter) {
    if (filter.sourceIds?.length) {
      conds.push(inArray(schema.jobs.sourceId, filter.sourceIds))
    }
    if (filter.workModes?.length) {
      conds.push(inArray(schema.jobs.workMode, filter.workModes))
    }
    if (filter.region && filter.region !== 'all') {
      conds.push(eq(schema.jobs.region, filter.region))
    }
    if (filter.employment && filter.employment !== 'all') {
      conds.push(eq(schema.jobs.employmentType, filter.employment))
    }
    if (filter.visa) conds.push(eq(schema.jobs.companyVisa, true))
    // 下界由渲染层按本地日历算好再传进来（「今天」= 今天 0 点），这一层不猜时区
    if (filter.postedSince) {
      conds.push(gte(schema.jobs.postedAt, new Date(filter.postedSince)))
    }
    if (filter.excludeOutsource) {
      conds.push(
        and(
          notLike(schema.jobs.tags, '%外包%'),
          notLike(schema.jobs.tags, '%驻场%')
        ) as SQL
      )
    }
    if (filter.keyword?.trim()) {
      const kw = `%${filter.keyword.trim()}%`
      conds.push(
        or(
          like(schema.jobs.title, kw),
          like(schema.jobs.company, kw),
          like(schema.jobs.jdSummary, kw),
          like(schema.jobs.tags, kw)
        ) as SQL
      )
    }

    // 岗位方向：每组关键词内部是「或」，组与组之间也是「或」——
    // 选中多个方向意味着命中任意一个就算，和界面上的多选语义一致
    if (filter.roleKeywords?.length) {
      const groups = filter.roleKeywords.map(
        (words) =>
          or(
            ...words.flatMap((w) => [
              like(schema.jobs.title, `%${w}%`),
              like(schema.jobs.tags, `%${w}%`)
            ])
          ) as SQL
      )
      conds.push(or(...groups) as SQL)
    }

    /**
     * 相关度：岗位池是多人共用的，但每个人只该看到与自己简历有关的那些。
     *
     * 判据优先用检索溯源——「这条岗位是用我的词搜出来的」，比拿 JD 正文跟简历
     * 比字面更接近事实，也让定向抓取的收益真正落到界面上。没有溯源的岗位
     * （整节点拉的渠道、历史数据）退回按标题/标签匹配，而不是一律藏起来：
     * 藏起来会让人以为那些渠道白抓了，宽一点最多是噪音。
     */
    if (filter.scopeWords?.length) {
      const words = filter.scopeWords
      const wordList = sql.join(
        words.map((w) => sql`${w}`),
        sql`, `
      )
      conds.push(
        or(
          sql`exists (select 1 from job_keywords where job_keywords.job_id = ${schema.jobs.id} and job_keywords.word in (${wordList}))`,
          and(
            sql`not exists (select 1 from job_keywords where job_keywords.job_id = ${schema.jobs.id})`,
            or(
              ...words.flatMap((w) => [
                like(schema.jobs.title, `%${w}%`),
                like(schema.jobs.tags, `%${w}%`)
              ])
            )
          ) as SQL
        ) as SQL
      )
    }

    // 分数 / 档位依赖当前求职者的阈值，用 exists 子查询下推
    const verdict = filter.verdict && filter.verdict !== 'all' ? filter.verdict : null
    const min = filter.minScore ?? 0
    if ((filter.candidateId && verdict) || min > 0) {
      const scoreConds: SQL[] = min > 0 ? [gte(schema.jobScores.score, min)] : []
      if (filter.candidateId) scoreConds.push(eq(schema.jobScores.candidateId, filter.candidateId))
      if (verdict === 'auto') scoreConds.push(gte(schema.jobScores.score, filter.auto ?? 85))
      if (verdict === 'confirm') {
        scoreConds.push(gte(schema.jobScores.score, filter.reject ?? 40))
        scoreConds.push(lt(schema.jobScores.score, filter.auto ?? 85))
      }
      if (verdict === 'reject') scoreConds.push(lt(schema.jobScores.score, filter.reject ?? 40))
      conds.push(sql`exists (select 1 from job_scores where job_scores.job_id = ${schema.jobs.id} and ${and(...scoreConds)})`)
    }
  }

  return handle.db
    .select()
    .from(schema.jobs)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(schema.jobs.postedAt)
    .all()
}

/** 全部匹配分数。按岗位分组是读模型的职责，这里只返回行 */
export function listJobScores(handle: DatabaseHandle): JobScoreRow[] {
  return handle.db.select().from(schema.jobScores).all()
}

/** 单个岗位。后台任务（解析、投递）按 id 取，不经过页面筛选 */
export function getJob(handle: DatabaseHandle, jobId: string): JobRow | null {
  return handle.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get() ?? null
}

/** 开放岗位，后台匹配按这份清单扫描 */
export function listOpenJobs(handle: DatabaseHandle): JobRow[] {
  return handle.db
    .select()
    .from(schema.jobs)
    .where(eq(schema.jobs.status, 'open'))
    .orderBy(schema.jobs.postedAt)
    .all()
}

/** 后台新算出的分数。同一个人同一岗位已存在时不覆盖 */
export function insertJobScore(handle: DatabaseHandle, row: JobScoreRow): void {
  handle.db
    .insert(schema.jobScores)
    .values(row)
    .onConflictDoNothing()
    .run()
}

/**
 * 今天已经花额度算过的条数。
 *
 * 数千数行而不是数调用次数：主键 `(job_id, candidate_id)` 让同一组合不会重复写入，
 * 所以这个数等于「今天被模型打过分的不重复岗位数」——正好是用户能理解的预算单位，
 * 也不会因为重跑一轮就把额度算两遍。
 */
export function countModelScoresSince(handle: DatabaseHandle, since: Date): number {
  const row = handle.db
    .select({ n: sql<number>`count(*)`.as('n') })
    .from(schema.jobScores)
    .where(
      and(
        sql`${schema.jobScores.model} <> ${LOCAL_MATCH_MODEL}`,
        gte(schema.jobScores.scoredAt, since)
      )
    )
    .get()
  return row?.n ?? 0
}

export function listBookmarks(handle: DatabaseHandle): BookmarkRow[] {
  return handle.db.select().from(schema.jobBookmarks).all()
}

export function listSavedViews(handle: DatabaseHandle): SavedViewRow[] {
  return handle.db.select().from(schema.savedViews).orderBy(schema.savedViews.sort).all()
}

/** 切换收藏：只写关联表，版本号由 service 层统一推进 */
export function setBookmark(handle: DatabaseHandle, jobId: string, saved: boolean): void {
  const { db } = handle
  if (saved) {
    db.insert(schema.jobBookmarks)
      .values({ jobId, createdAt: new Date() })
      .onConflictDoNothing()
      .run()
  } else {
    db.delete(schema.jobBookmarks).where(eq(schema.jobBookmarks.jobId, jobId)).run()
  }
}

// ---------------------------------------------------------------- 采集写入

export interface UpsertStat {
  inserted: number
  updated: number
  unchanged: number
}

/** 公司名 → 色相。只求稳定（同名同色），不求均匀分布 */
function hueOf(name: string): number {
  let h = 0
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360
  return h
}

/** 归一结果 → 岗位行。抽取不到的可选字段一律落成空值/空串，不让 NULL 漏进 NOT NULL 列 */
function toJobRow(job: NormalizedJob, region: Region, at: number): typeof schema.jobs.$inferInsert {
  return {
    id: job.externalId ? `${job.sourceId}:${job.externalId}` : crypto.randomUUID(),
    sourceId: job.sourceId,
    externalId: job.externalId,
    company: job.company || '未知公司',
    companyHue: hueOf(job.company || job.sourceId),
    title: job.title || '（无标题）',
    city: job.city ?? '',
    country: job.country ?? '',
    workMode: job.remoteType ?? 'onsite',
    employmentType: job.employmentType ?? 'fulltime',
    salaryText: job.salaryText ?? '',
    salaryMin: job.salaryMin ?? null,
    salaryMax: job.salaryMax ?? null,
    salaryCurrency: job.salaryCurrency ?? null,
    region,
    submitChannel: job.submitChannel ?? 'manual',
    postedAt: job.postedAt ?? new Date(at),
    discoveredAt: new Date(at),
    tags: job.tags ?? [],
    jdSummary: job.jdSummary ?? '',
    responsibilities: job.responsibilities ?? [],
    requirements: job.requirements ?? [],
    contactEmail: job.contactEmails?.[0] ?? null,
    status: 'open',
    createdAt: new Date(at)
  }
}

/**
 * 按 (sourceId, externalId) 写入岗位。
 *
 * 用「先查再决定 insert/update/跳过」而不是一条 upsert：需要区分「新发现」
 * 与「帖子被编辑过」，渠道面板上这两个数字含义不同，混成一个「写入 N 条」
 * 会让人误以为每次刷新都在发现新岗位。
 *
 * id 用 `sourceId:externalId` 拼接而不是随机 UUID：这样重跑同一轮采集
 * 不会因为 id 变了而留下孤儿分数行（job_scores 以 jobId 为外键）。
 */
export function upsertJobsFromSource(
  handle: DatabaseHandle,
  region: Region,
  jobs: NormalizedJob[],
  at: number
): UpsertStat & { ids: string[] } {
  const { db } = handle
  const stat: UpsertStat = { inserted: 0, updated: 0, unchanged: 0 }
  // 一并返回落库的 id：调用方要给这批岗位打检索溯源，重新按
  // `sourceId:externalId` 拼一遍 id 等于把主键规则复制到第二处
  const ids: string[] = []

  for (const job of jobs) {
    const row = toJobRow(job, region, at)
    ids.push(row.id)
    const existing = db
      .select()
      .from(schema.jobs)
      .where(
        and(eq(schema.jobs.sourceId, job.sourceId), eq(schema.jobs.externalId, job.externalId))
      )
      .get()

    if (!existing) {
      db.insert(schema.jobs).values(row).run()
      stat.inserted += 1
      continue
    }

    // 「有没有变」只看会被抽取改写的字段。discoveredAt / createdAt 不参与判断，
    // 否则每轮都算更新。
    const same =
      existing.title === row.title &&
      existing.company === row.company &&
      existing.salaryText === row.salaryText &&
      existing.city === row.city &&
      existing.jdSummary === row.jdSummary &&
      existing.workMode === row.workMode &&
      JSON.stringify(existing.tags) === JSON.stringify(row.tags)

    if (same) {
      stat.unchanged += 1
      continue
    }

    db.update(schema.jobs)
      .set({
        company: row.company,
        companyHue: row.companyHue,
        title: row.title,
        city: row.city,
        country: row.country,
        workMode: row.workMode,
        employmentType: row.employmentType,
        salaryText: row.salaryText,
        salaryMin: row.salaryMin,
        salaryMax: row.salaryMax,
        salaryCurrency: row.salaryCurrency,
        submitChannel: row.submitChannel,
        postedAt: row.postedAt,
        tags: row.tags,
        jdSummary: row.jdSummary,
        responsibilities: row.responsibilities,
        requirements: row.requirements,
        contactEmail: row.contactEmail
      })
      .where(eq(schema.jobs.id, existing.id))
      .run()
    stat.updated += 1
  }

  return { ...stat, ids }
}

/** 某渠道已入库的岗位数，用于渠道面板的「已发现」 */
export function countJobsOfSource(handle: DatabaseHandle, sourceId: string): number {
  const row = handle.db
    .select({ n: sql<number>`count(*)` })
    .from(schema.jobs)
    .where(eq(schema.jobs.sourceId, sourceId))
    .get()
  return row?.n ?? 0
}
