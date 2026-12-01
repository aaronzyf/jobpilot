import type { DatabaseHandle } from '../data/local'
import { getSetting, bumpRevision, countUnreadMessages } from '../data/local/repositories'

/**
 * 测试面板自己的数据访问层。
 *
 * 这些 SQL 刻意不放进 `data/local/repositories`：那边的仓储是业务代码，
 * 正式构建要和产品一起打包；这里的读写只服务于「模拟一次操作看看效果」，
 * 整个 `testlab/` 目录不进正式包。
 *
 * 分层照旧——`actions.ts` 只调这里，不直接碰 SQL。方向也是单向的：
 * 测试面板可以引用业务代码（被剔除时引用一起消失），业务代码不引用它。
 *
 * 写操作末尾一律 `bumpRevision`：面板的价值就在于「点一下，主窗口自己动」，
 * 忘了广播就等于这个工具没有意义。
 */

export type TestLabStats = {
  /** 本次运行实际使用的库文件；换成 JOBPILOT_DB_FILE 时能在这里看出来 */
  dbFile: string
  revision: number
  jobs: number
  jobsToday: number
  raws: number
  analyzed: number
  inFlight: number
  failed: number
  scores: number
  resumes: number
  unread: number
}

/** better-sqlite3 的 get 返回任意形状，这里只取第一列，避免依赖列名 */
function scalar(handle: DatabaseHandle, sql: string, ...params: unknown[]): number {
  const row = handle.sqlite.prepare(sql).get(...params) as Record<string, unknown> | undefined
  const first = row ? Object.values(row)[0] : 0
  return typeof first === 'number' ? first : 0
}

function run(handle: DatabaseHandle, sql: string, ...params: unknown[]): number {
  return handle.sqlite.prepare(sql).run(...params).changes
}

/**
 * 今天的起点。
 *
 * 按本机时区算而不是 UTC——用户说「今天新增的」时想的是自己日历上的今天，
 * 用 UTC 会在东八区把凌晨八点前抓的岗位算成昨天。
 */
export function startOfToday(): number {
  const midnight = new Date()
  midnight.setHours(0, 0, 0, 0)
  return midnight.getTime()
}

export function readStats(handle: DatabaseHandle, dbFile: string): TestLabStats {
  const today = startOfToday()
  return {
    dbFile,
    revision: getSetting<number>(handle, 'revision') ?? 0,
    jobs: scalar(handle, 'select count(*) from jobs'),
    jobsToday: scalar(handle, 'select count(*) from jobs where discovered_at >= ?', today),
    raws: scalar(handle, 'select count(*) from raw_posts'),
    analyzed: scalar(handle, "select count(*) from job_analyses where status = 'done'"),
    inFlight: scalar(
      handle,
      "select count(*) from job_analyses where status in ('queued', 'running')"
    ),
    failed: scalar(handle, "select count(*) from job_analyses where status = 'failed'"),
    scores: scalar(handle, 'select count(*) from job_scores'),
    resumes: scalar(handle, 'select count(*) from resume_analyses'),
    unread: countUnreadMessages(handle)
  }
}

/** 清空「今天发现的」岗位。今天之前的一律不动 */
export function clearJobsSince(handle: DatabaseHandle, from: number): number {
  const removed = run(handle, 'delete from jobs where discovered_at >= ?', from)
  bumpRevision(handle)
  return removed
}

/**
 * 清空全部岗位。
 *
 * 只删 `jobs`：分数、收藏、解析记录、投递都靠外键级联带走（`foreign_keys = ON`
 * 在打开库时就设了）。渠道与求职者档案保留——清岗位不该连带清掉配置。
 */
export function clearAllJobs(handle: DatabaseHandle): number {
  const removed = run(handle, 'delete from jobs')
  bumpRevision(handle)
  return removed
}

/** 清空某个渠道的岗位与原文，并把游标退回起点 */
export function clearSource(handle: DatabaseHandle, sourceId: string): { jobs: number; raws: number } {
  const jobs = run(handle, 'delete from jobs where source_id = ?', sourceId)
  const raws = run(handle, 'delete from raw_posts where source_id = ?', sourceId)
  run(
    handle,
    // state 只能写 SourceView 允许的四个值：渠道本身没坏，清完仍算「正常」
    "update sources set cursor = null, found_count = 0, state = 'ok' where id = ?",
    sourceId
  )
  bumpRevision(handle)
  return { jobs, raws }
}

/** 只退游标，不清数据：下一轮会从最早的帖子重新扫，用来复现「首轮全量」 */
export function resetSourceCursor(handle: DatabaseHandle, sourceId: string): number {
  const changes = run(
    handle,
    "update sources set cursor = null, found_count = 0, state = 'ok' where id = ?",
    sourceId
  )
  bumpRevision(handle)
  return changes
}

export function clearScores(handle: DatabaseHandle): number {
  const removed = run(handle, 'delete from job_scores')
  bumpRevision(handle)
  return removed
}

export function clearResumeAnalyses(handle: DatabaseHandle): number {
  const removed = run(handle, 'delete from resume_analyses')
  // 档案卡上的统计来自候选人的三列计数，只删分析表会留下「有 13 个技能但没简历」
  run(handle, 'update candidates set fact_projects = 0, fact_experiences = 0, fact_skills = 0')
  bumpRevision(handle)
  return removed
}

/**
 * 还没解析过的岗位。优先取新抓的（按发现时间倒序），
 * 这样面板上点「解析几条」动的就是用户刚看到的那几条。
 */
export function unanalyzedJobIds(handle: DatabaseHandle, limit: number): string[] {
  return handle.sqlite
    .prepare(
      `select j.id from jobs j
       left join job_analyses a on a.job_id = j.id
       where a.job_id is null
       order by j.discovered_at desc
       limit ?`
    )
    .all(limit)
    .map((row) => (row as { id: string }).id)
}

/** 已经解析完成的岗位：换引擎后要重跑的就是这批 */
export function analyzedJobIds(handle: DatabaseHandle): string[] {
  return handle.sqlite
    .prepare("select job_id from job_analyses where status = 'done' order by finished_at desc")
    .all()
    .map((row) => (row as { job_id: string }).job_id)
}

export function activeCandidateId(handle: DatabaseHandle): string | null {
  return getSetting<string>(handle, 'active_candidate_id')
}

/**
 * 把几条岗位的发布时间打散到最近一周。
 *
 * 列表的排序、"4 天前"这类相对时间、以及按日期分组都吃 `posted_at`，
 * 想验证这些显示有没有错，最快的办法就是让时间本身变得不整齐。
 */
export function shufflePostedAt(handle: DatabaseHandle, count: number): number {
  const rows = handle.sqlite
    .prepare('select id, posted_at from jobs order by discovered_at desc limit ?')
    .all(count) as { id: string; posted_at: number }[]

  const day = 24 * 60 * 60 * 1000
  const update = handle.sqlite.prepare('update jobs set posted_at = ? where id = ?')
  handle.sqlite.transaction(() => {
    for (const row of rows) {
      // 种子数据里的时间戳可能离谱，用「现在」做基准才看得出效果
      update.run(Date.now() - Math.floor(Math.random() * 7 * day), row.id)
    }
  })()
  bumpRevision(handle)
  return rows.length
}
