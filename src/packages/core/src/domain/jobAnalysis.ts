/**
 * 岗位解析（JD 结构化）的领域类型。
 *
 * 与「匹配打分」分开：解析是把岗位正文拆成结构化事实，一次做完长期可用；
 * 匹配是「某份简历 × 某个岗位」的临时判断，换人就要重算。两者混在一起会让
 * 「这条岗位解析过没有」变成一个需要重新推理的问题。
 */

export type JobAnalysisStatus = 'queued' | 'running' | 'done' | 'failed'

/** 解析产出的结构化事实 */
export interface JobAnalysisResult {
  /** 归一化后的技能名，去重且保持出现顺序 */
  skills: string[]
  /** 要求的最低年限；没写就是 null，不拿 0 冒充 */
  yearsMin: number | null
  /** 薪资区间（单位：千元/月）。面议或写不清时都是 null */
  salaryMin: number | null
  salaryMax: number | null
  /** 是否明确接受远程；正文与结构都没提到时是 null */
  remote: boolean | null
  /** 职级线索：初级 / 中级 / 高级 / 资深 / 专家 */
  seniority: string | null
  /** 一句话概括，取自职责首条或摘要首句 */
  summary: string
}

export interface JobAnalysisView {
  status: JobAnalysisStatus
  /**
   * 产出引擎。当前是本地规则 `local-rule-v1`；接上服务端 JD 解析后换成模型标识，
   * 界面据此可以判断「要不要重新解析」。
   */
  engine: string
  result: JobAnalysisResult | null
  error: string | null
  queuedAt: number
  startedAt: number | null
  finishedAt: number | null
}

/** 入队结果：已经在队列里或已经解析过的条目不重复入队 */
export interface JobAnalyzeEnqueueResult {
  queued: number
  skipped: number
}
