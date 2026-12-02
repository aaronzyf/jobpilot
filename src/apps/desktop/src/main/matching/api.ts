import type { Verdict } from '@core'
import { ensureAccessToken } from '../account/tokens'
import { localHandle } from '../data'
import { clientHeaders } from '../data/remote/headers'
import { apiBaseUrl } from '../data/remote/session'
import { fetchWithProxy } from '../network/proxy'

/**
 * 评估报告的传输层。
 *
 * 接口是 `POST /v1/assessments`：一次请求产出一份「简历 × 岗位」的报告，
 * 分数只是其中一个字段，后面还会长出 AI 概括标题之类的东西。所以这里
 * 用 `assess` 而不是 `score`——加字段时不必先想「这还算不算打分」。
 *
 * 与简历上传分开写：那个是 multipart、错误码围绕文件；这里是 JSON、
 * 错误码围绕「模型没答好 / 额度用完」。共用的只有请求头，已经抽到
 * `data/remote/headers.ts`。
 *
 * 这个接口的语义是「花额度换一次可解释的判定」，所以调用方必须能分清
 * 「没算成」的几种原因——额度用完和网络抖动在界面上是完全不同的两件事。
 */

/** 模型要跑完一轮多维度评估，给足 90 秒；超时就当失败，不重试 */
const TIMEOUT_MS = 90_000

export type MatchFailure =
  | 'unauthenticated'
  | 'quota_exceeded'
  | 'bad_output'
  | 'offline'
  | 'server'

export class MatchApiError extends Error {
  constructor(
    readonly code: MatchFailure,
    readonly status = 0,
    message?: string
  ) {
    super(message ?? code)
    this.name = 'MatchApiError'
  }
}

type ApiErrorBody = { error?: { code?: string; message?: string; details?: unknown } }

/**
 * 把服务端的错误体压成一行日志。
 *
 * `details` 是这里的关键：参数校验失败时 message 只有「请求参数不合法」，
 * 到底哪个字段错了全在 details 里。不打印它就等于每次都得手工重放一遍请求。
 */
function describeError(body: ApiErrorBody | undefined): string {
  const message = body?.error?.message ?? ''
  if (body?.error?.details === undefined) return message
  return `${message} ${JSON.stringify(body.error.details).slice(0, 400)}`
}


/**
 * 服务端码 → 客户端码。
 *
 * 402 一律按额度处理：服务端目前只有这一种会回 402 的原因（余额不足），
 * 其余情况会走 4xx 的语义码。
 */
function normalizeCode(raw: string | undefined, status: number): MatchFailure {
  if (raw === 'insufficient_quota' || status === 402) return 'quota_exceeded'
  if (raw === 'bad_model_output') return 'bad_output'
  if (status === 401 || status === 403) return 'unauthenticated'
  return 'server'
}

export type ServerDimension = {
  key: string
  label: string
  weight: number
  score: number
  weighted: number
  comment: string
}

/**
 * 服务端 `AssessResult` 的客户端视图，只声明用得上的字段。
 *
 * 这里刻意不把服务端返回的类型整体引过来：服务端会不断给报告加字段，
 * 客户端只挑自己已经消费的那几个，多出来的不影响也不报错。
 */
export type AssessmentReport = {
  /** 维度加权后的总分，服务端算的，不是模型自报的数字 */
  score: number
  verdict: Verdict
  thresholds: { auto: number; reject: number }
  summary: string
  /**
   * 适合在列表里展示的短标题；空串表示模型没给，调用方应退回渠道原标题。
   *
   * 服务端已做过折行与截断，这里拿到的是可以直接渲染的一行文本。
   */
  displayTitle: string
  dimensions: ServerDimension[]
  matches: { label: string; detail: string }[]
  gaps: { label: string; detail: string; severity: 'high' | 'medium' | 'low' }[]
  advice: string[]
  /** 内部模型 ID（与费率表同口径），落到 `job_scores.model` 供界面标注 */
  model: string
  callId: string
  usage: { inputTokens: number; outputTokens: number; costCents: number }
  latencyMs: number
  /** 实际送进模型的是什么：digest 表示用了已抽取的结构化摘要 */
  resumeSource: { mode: 'digest' | 'text'; chars: number; factCount?: number }
}

export type AssessRequest = {
  resume: {
    /** 服务端已抽取入库的简历；给了它就走结构化摘要，省 token */
    documentId?: string
    /** 简历正文。只有服务端没有这份文档时才用，客户端目前不传 */
    text?: string
    /** 求职者的额外说明（工资底线、只看远程、不接受外包……），由模型理解 */
    note?: string
  }
  job: {
    id?: string
    title: string
    company?: string
    city?: string
    salaryText?: string
    employment?: string
    workMode?: string
    tags?: string[]
    description: string
  }
  thresholds: { auto: number; reject: number }
}

export async function assess(request: AssessRequest): Promise<AssessmentReport> {
  const token = await ensureAccessToken()
  if (!token) throw new MatchApiError('unauthenticated')

  const handle = localHandle()
  let res: Response
  try {
    res = await fetchWithProxy('service', `${apiBaseUrl(handle)}/assessments`, {
      method: 'POST',
      headers: { ...clientHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch {
    // 网络层失败与超时都归到这里：对调用方来说都是「这次没拿到结果」
    throw new MatchApiError('offline')
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let body: ApiErrorBody | undefined
    try {
      body = text ? (JSON.parse(text) as ApiErrorBody) : undefined
    } catch {
      body = undefined
    }
    throw new MatchApiError(
      normalizeCode(body?.error?.code, res.status),
      res.status,
      describeError(body)
    )
  }

  return (await res.json()) as AssessmentReport
}
