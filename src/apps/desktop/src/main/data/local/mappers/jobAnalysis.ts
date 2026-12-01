import type { JobAnalysisView } from '@core'
import type { JobAnalysisRow } from '../repositories/job-analyses.repo'

/**
 * 岗位解析行 → 读模型。
 *
 * 时间列是 `timestamp_ms`，drizzle 还原成 Date，这里统一转回毫秒数：
 * 渲染层只做展示与相对时间换算，不需要认识 Date 对象。
 */
export function toJobAnalysisView(row: JobAnalysisRow): JobAnalysisView {
  return {
    status: row.status,
    engine: row.engine,
    result: row.result ?? null,
    error: row.error ?? null,
    queuedAt: row.queuedAt.getTime(),
    startedAt: row.startedAt ? row.startedAt.getTime() : null,
    finishedAt: row.finishedAt ? row.finishedAt.getTime() : null
  }
}

/** 按 jobId 建索引，给列表映射用 */
export function toJobAnalysisMap(rows: JobAnalysisRow[]): Map<string, JobAnalysisView> {
  const map = new Map<string, JobAnalysisView>()
  for (const row of rows) map.set(row.jobId, toJobAnalysisView(row))
  return map
}
