import { app } from 'electron'
import type { ResumeAnalyzeErrorCode } from '@core'
import { ensureAccessToken } from '../account/tokens'
import { localHandle } from '../data'
import { apiBaseUrl, deviceId } from '../data/remote/session'

/**
 * 简历接口的传输层。
 *
 * 不复用 `data/remote/client.ts`：那个客户端只会发 JSON（`JSON.stringify`），
 * 而简历必须是 multipart —— 服务端要拿到原始字节才能解析版式与页数，
 * 转成 base64 塞进 JSON 会让 10MB 的上限变成一个更小的实际上限。
 *
 * 也不复用 `account/http.ts`：那套的错误码是为登录场景设计的细码，
 * 这里需要的是「文件格式不支持 / 太大 / 解析失败」这组与简历相关的码。
 */

/** 上传超时放宽到 3 分钟：服务端要解析再加一次模型抽取，几十秒是常态 */
const UPLOAD_TIMEOUT_MS = 180_000
/** 详情与列表走普通超时 */
const READ_TIMEOUT_MS = 20_000

export class ResumeApiError extends Error {
  constructor(
    readonly code: ResumeAnalyzeErrorCode,
    readonly status = 0,
    message?: string
  ) {
    super(message ?? code)
    this.name = 'ResumeApiError'
  }
}

type ApiErrorBody = { error?: { code?: string; message?: string } }

/** 服务端码 → 客户端码。未知一律按 server，界面走兜底文案 */
function normalizeCode(raw: string | undefined, status: number): ResumeAnalyzeErrorCode {
  switch (raw) {
    case 'unsupported_file':
    case 'file_too_large':
    case 'parse_failed':
    case 'empty_document':
    case 'insufficient_quota':
      return raw === 'insufficient_quota' ? 'quota_exceeded' : raw
    default:
      if (status === 401 || status === 403) return 'unauthenticated'
      if (status === 402) return 'quota_exceeded'
      if (status === 413) return 'file_too_large'
      if (status === 415) return 'unsupported_file'
      if (status === 422) return 'parse_failed'
      if (status === 400) return 'rejected'
      return 'server'
  }
}

function commonHeaders(token: string): Record<string, string> {
  const handle = localHandle()
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'X-Device-Id': deviceId(handle),
    'X-Client-Version': app.getVersion(),
    'X-Client-Platform': `${process.platform}-${process.arch}`,
    'X-Client-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Shanghai',
    'Accept-Language': 'zh-CN'
  }
}

async function readBody<T>(res: Response): Promise<T> {
  const text = await res.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}

/** 服务端分析的返回。`meta` 与 `detail` 两个端点的形状刻意保持一致 */
export type ServerResumeMeta = {
  fileName: string
  mime: string
  sizeBytes: number
  pageCount: number
  charCount: number
  parser: string
  parserVersion: string
  quality: { suspectedScanned?: boolean; applied?: Record<string, number>; warnings?: string[] }
}

export type ServerResumePayload = {
  documentId: string
  meta: ServerResumeMeta
  model: string | null
  extractedAt: string | null
  summary: string
  facts: unknown[]
  skills: unknown[]
  directions: unknown[]
}

export type ServerAnalyzeResult = ServerResumePayload & {
  reused: boolean
  callId: string | null
  warnings: { code: string; message: string }[]
  usage: { inputTokens: number; outputTokens: number; costCents: number } | null
  latencyMs: number
}

/**
 * 上传并分析。
 *
 * 一定要带 `force` 才能重抽：服务端按文件内容哈希缓存，同一份文件重复上传
 * 会直接回旧结果且不计费，这正是「换了个档案但文件没变」时的正确行为。
 */
export async function analyze(
  file: { bytes: Buffer; fileName: string; mime: string },
  options: { force?: boolean; model?: string } = {}
): Promise<ServerAnalyzeResult> {
  const token = await ensureAccessToken()
  if (!token) throw new ResumeApiError('unauthenticated')

  const form = new FormData()
  // Buffer 不是 Blob，要包一层：undici 只认 Blob / string / 流
  const blob = new Blob([new Uint8Array(file.bytes)], { type: file.mime || 'application/octet-stream' })
  form.append('file', blob, file.fileName)
  if (options.force) form.append('force', 'true')
  if (options.model) form.append('model', options.model)

  let res: Response
  try {
    res = await fetch(`${apiBaseUrl(localHandle())}/resume/analyze`, {
      method: 'POST',
      headers: commonHeaders(token),
      body: form,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS)
    })
  } catch {
    throw new ResumeApiError('offline')
  }

  if (!res.ok) {
    const detail = await readBody<ApiErrorBody>(res).catch(() => undefined)
    throw new ResumeApiError(
      normalizeCode(detail?.error?.code, res.status),
      res.status,
      detail?.error?.message
    )
  }

  return readBody<ServerAnalyzeResult>(res)
}

/** 回查一份已入库的简历。用于缓存丢了但服务端还在的情况 */
export async function detail(documentId: string): Promise<ServerResumePayload> {
  const token = await ensureAccessToken()
  if (!token) throw new ResumeApiError('unauthenticated')

  let res: Response
  try {
    res = await fetch(`${apiBaseUrl(localHandle())}/resume/${encodeURIComponent(documentId)}`, {
      method: 'GET',
      headers: commonHeaders(token),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS)
    })
  } catch {
    throw new ResumeApiError('offline')
  }

  if (!res.ok) {
    const body = await readBody<ApiErrorBody>(res).catch(() => undefined)
    throw new ResumeApiError(
      normalizeCode(body?.error?.code, res.status),
      res.status,
      body?.error?.message
    )
  }

  return readBody<ServerResumePayload>(res)
}
