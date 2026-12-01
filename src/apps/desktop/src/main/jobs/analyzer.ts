import type { JobAnalyzeEnqueueResult } from '@core'
import type { JobAnalysisRow } from '../data/local/repositories'
import type { DatabaseHandle } from '../data/local'
import { localHandle, store } from '../data'
import {
  bumpRevision,
  getJob,
  getJobAnalysis,
  listPendingJobAnalyses,
  upsertJobAnalysis
} from '../data/local/repositories'
import { createTaskQueue } from '../lib/taskQueue'
import { LOCAL_ENGINE, analyzeJob } from './analyze'

/**
 * 岗位解析队列。
 *
 * 三条硬约束，都是需求里点名要的：
 *
 * 1. **串行**：并发固定为 1。一次选十条，也是跑完一条再跑下一条；
 *    接上模型后这个队列就是限流器，不必另建一套。
 * 2. **逐条落库并通知**：每条开始、结束各写一次 `job_analyses` 并自增版本号，
 *    界面收到推送就重读，因此列表上的状态是一条条变的，不是全部跑完才变。
 * 3. **状态在库里**：队列只活在内存，但「谁在排队、谁在跑」写在表里。
 *    进程重启后按表恢复，界面也不会看到永远转圈的「解析中」。
 */

/** 本地规则引擎几乎瞬时完成，给一个最短占用时间，让串行行为在界面上可观察 */
const PACING_MS = 600

const queue = createTaskQueue(1)

/**
 * 入队并吞掉 rejection。
 *
 * p-queue 会把任务抛出的错误转成 `add()` 返回的 promise 拒绝；调用方一律是
 * 火后不管（`void add(...)`），不接住就变成 unhandled rejection——主进程在
 * Node 默认策略下会因此直接退出，等于自己给自己制造一次崩溃。
 * 任务内部已经逐条落库并有 try/catch，这里的兜底只针对落库本身失败这类
 * 意外，记日志即可，不必让整个应用陪葬。
 */
function submit(task: () => Promise<void>): void {
  void queue.add(task).catch((error) => {
    console.error('[job-analysis] 队列任务异常', error)
  })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** 落一次状态：写库 + 自增版本号（由 bumpRevision 顺带广播） */
function writeStatus(
  handle: DatabaseHandle,
  jobId: string,
  patch: Partial<JobAnalysisRow> & Pick<JobAnalysisRow, 'status'>
): void {
  const existing = getJobAnalysis(handle, jobId)
  upsertJobAnalysis(handle, {
    jobId,
    status: patch.status,
    engine: patch.engine ?? existing?.engine ?? '',
    result: patch.result ?? existing?.result ?? null,
    error: patch.error ?? null,
    queuedAt: patch.queuedAt ?? existing?.queuedAt ?? new Date(),
    startedAt: patch.startedAt ?? existing?.startedAt ?? null,
    finishedAt: patch.finishedAt ?? null
  })
  bumpRevision(handle)
}

async function runOne(jobId: string): Promise<void> {
  const handle = localHandle()
  const job = getJob(handle, jobId)
  const startedAt = new Date()

  if (!job) {
    writeStatus(handle, jobId, { status: 'failed', error: '岗位不存在', finishedAt: startedAt })
    return
  }

  writeStatus(handle, jobId, { status: 'running', startedAt })
  try {
    const result = analyzeJob({
      title: job.title,
      company: job.company,
      city: job.city,
      salaryText: job.salaryText,
      tags: job.tags,
      jdSummary: job.jdSummary,
      responsibilities: job.responsibilities,
      requirements: job.requirements,
      workMode: job.workMode
    })
    // 本地规则几乎瞬时，撑不满一帧；给个最短占用时间，串行才看得出来
    await sleep(PACING_MS)
    writeStatus(handle, jobId, {
      status: 'done',
      engine: LOCAL_ENGINE,
      result,
      finishedAt: new Date()
    })
  } catch (error) {
    writeStatus(handle, jobId, {
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      finishedAt: new Date()
    })
  }
}

/**
 * 入队。
 *
 * 排队中或正在跑的条目跳过，避免同一个岗位被点两次就在队里出现两遍；
 * 已完成的允许重新入队——「重新解析」是正常操作，比如换了引擎之后。
 */
export function enqueueJobAnalyses(jobIds: string[]): JobAnalyzeEnqueueResult {
  if (store().mode !== 'local') {
    return { queued: 0, skipped: jobIds.length }
  }
  const handle = localHandle()
  const unique = [...new Set(jobIds.filter((id) => typeof id === 'string' && id))]
  let queued = 0
  let skipped = 0

  for (const jobId of unique) {
    const existing = getJobAnalysis(handle, jobId)
    if (existing && (existing.status === 'queued' || existing.status === 'running')) {
      skipped += 1
      continue
    }
    // 先落「排队」再进队：界面立刻能看到状态，而不是点完毫无反应
    writeStatus(handle, jobId, { status: 'queued', queuedAt: new Date() })
    queued += 1
    submit(() => runOne(jobId))
  }

  return { queued, skipped }
}

/**
 * 进程重启后的恢复：上次排队与执行中的都重新排，执行中的先改回排队。
 *
 * 顺带清掉上一次的错误信息与耗时：这两项描述的是「上一次尝试」，而接下来的
 * 一次还没开始。留着的话，一条重新排队的岗位会带着上次的失败原因和完成时间，
 * 界面在 queued 状态下读到它们只会让人以为已经跑过了。
 * 成功结果（result）保留——万一这一轮又失败，旧结果还不至于被清空。
 */
export function recoverJobAnalyses(): void {
  if (store().mode !== 'local') return
  const handle = localHandle()
  const pending = listPendingJobAnalyses(handle)
  if (pending.length === 0) return

  for (const row of pending) {
    upsertJobAnalysis(handle, {
      ...row,
      status: 'queued',
      error: null,
      startedAt: null,
      finishedAt: null
    })
    submit(() => runOne(row.jobId))
  }
  bumpRevision(handle)
  console.log(`[job-analysis] resumed ${pending.length} interrupted task(s)`)
}
