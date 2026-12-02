import { app } from 'electron'
import type { AuthErrorCode, AuthField } from '@core'
import { localHandle } from '../data'
import { apiBaseUrl, deviceId } from '../data/remote/session'
import { fetchWithProxy } from '../network/proxy'

/**
 * 账号接口的传输层。
 *
 * 只负责三件事：拼地址、带公共请求头、把失败翻译成 `AccountError`。
 * 不认识登录与注册的差别，也不碰令牌存储——那是 service 与 tokens 的分工。
 *
 * 不用 remote/client.ts：那个是给业务数据端口用的，错误码被压成了五种
 * StoreError，而账号侧要按服务端的细码分支（email_taken / invalid_credentials
 * 的界面表现完全不同）。
 */

const TIMEOUT_MS = 15_000

/** 服务端错误体：`{ error: { code, message, details, requestId } }` */
type ApiErrorBody = {
  error?: {
    code?: string
    message?: string
    details?: { field?: unknown; retryAfter?: unknown }
    requestId?: string
  }
}

export class AccountError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    /** 字段级错误时给出定位，界面把提示标到对应输入框 */
    readonly field?: AuthField,
    /** HTTP 状态，排查用；传输层失败为 0 */
    readonly status = 0
  ) {
    super(code)
    this.name = 'AccountError'
  }
}

/** 服务端码 → 客户端码。未知码一律按 server 处理，界面走兜底文案 */
function normalizeCode(raw: string | undefined, status: number): AuthErrorCode {
  switch (raw) {
    case 'invalid_account':
    case 'invalid_email':
    case 'weak_password':
    case 'account_taken':
    case 'email_taken':
    case 'invalid_credentials':
    case 'too_many_attempts':
    case 'invalid_body':
    /** 用户中心：验证码与绑定邮箱 */
    case 'invalid_code':
    case 'code_expired':
    case 'resend_too_soon':
    case 'email_missing':
      return raw
    /** 刷新令牌失效或被判重放：登录态已不可恢复，必须清会话而不是反复重试 */
    case 'invalid_refresh':
    case 'refresh_reused':
      return 'invalid_credentials'
    default:
      if (status === 426) return 'version_too_low'
      if (status === 429) return 'rate_limited'
      return 'server'
  }
}

function normalizeField(raw: unknown): AuthField | undefined {
  return raw === 'account' || raw === 'email' || raw === 'password' || raw === 'code'
    ? raw
    : undefined
}

function platformTag(): string {
  return `${process.platform}-${process.arch}`
}

export type RequestOptions = {
  /** 需要鉴权的接口传当前 access token */
  token?: string | null
  /** 幂等键：写操作重试时复用，避免重复注册 */
  idempotencyKey?: string
}

/**
 * 发一次请求。成功返回资源本体，失败抛 `AccountError`。
 *
 * 204 用于登出这类「成功但无正文」的接口，返回 undefined。
 */
export async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: RequestOptions = {}
): Promise<T> {
  const base = apiBaseUrl(localHandle())
  const headers: Record<string, string> = {
    Accept: 'application/json',
    // 文档 §2.2 的头；服务端目前以 body 里的 device.id 为准，这个头留给
    // 网关按设备限流与审计，两边都带不会冲突
    'X-Device-Id': deviceId(localHandle()),
    'X-Client-Version': app.getVersion(),
    'X-Client-Platform': platformTag(),
    'X-Client-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Shanghai',
    'Accept-Language': 'zh-CN'
  }
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let res: Response
  try {
    res = await fetchWithProxy('service', `${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch {
    // 断网、DNS 失败、超时都归到这里：界面提示「检查网络后重试」
    throw new AccountError('offline', undefined, 0)
  }

  if (res.status === 204) return undefined as T

  const text = await res.text()
  let data: unknown
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      throw new AccountError('server', undefined, res.status)
    }
  }

  if (!res.ok) {
    const detail = (data as ApiErrorBody | undefined)?.error
    throw new AccountError(
      normalizeCode(detail?.code, res.status),
      normalizeField(detail?.details?.field),
      res.status
    )
  }

  return data as T
}
