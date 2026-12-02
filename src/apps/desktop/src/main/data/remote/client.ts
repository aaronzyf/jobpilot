import { StoreError } from '@core'
import { fetchWithProxy } from '../../network/proxy'

/**
 * 云端接口的最小客户端。
 *
 * 只做四件事：拼 URL、带公共请求头、超时、把失败翻译成 StoreError。
 * 业务语义全在 remote/store.ts，这一层不认识岗位与面试。
 *
 * 用 Node 内置 fetch（Electron 主进程自带），不引 axios：
 * 这里只需要 JSON 与超时，多一个依赖不划算。
 */

export type ApiClientOptions = {
  /** 形如 https://api.example.com，末尾不带斜杠；版本前缀由调用方拼进 path */
  baseUrl: string
  /**
   * 每次请求前取令牌，由账号模块提供（过期会静默续期）。
   *
   * 不用构造时传入的字符串：令牌 15 分钟一换，一次构造的快照很快就会失效。
   * `force` 表示服务端已判废本地这一份（改密、全端登出），此时忽略有效期
   * 直接换新的。
   */
  getAccessToken?: (force?: boolean) => Promise<string | null>
  /** 设备标识：服务端用它做会话审计与限流 */
  deviceId: string
  clientVersion: string
  /** zh-CN / en，影响服务端返回的错误文案与邮件语言 */
  locale: string
  timeoutMs?: number
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export type ApiClient = {
  request<T>(method: Method, path: string, body?: unknown): Promise<T>
  readonly baseUrl: string
}

/** 服务端错误体：`{ error: { code, message, requestId } }` */
type ApiErrorBody = {
  error?: { code?: string; message?: string; requestId?: string }
}

/** HTTP 状态 → 端口错误码。界面按码分派提示，不解析文案 */
function codeOfStatus(status: number): { code: StoreError['code']; retryable: boolean } {
  if (status === 401 || status === 403) return { code: 'unauthenticated', retryable: false }
  if (status === 404) return { code: 'not_found', retryable: false }
  if (status === 409 || status === 412) return { code: 'conflict', retryable: false }
  if (status === 422 || status === 400) return { code: 'rejected', retryable: false }
  if (status === 429 || status >= 500) return { code: 'server', retryable: true }
  return { code: 'rejected', retryable: false }
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const base = options.baseUrl.replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 15_000
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC'

  async function send(
    method: Method,
    path: string,
    body: unknown,
    token: string | null
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Device-Id': options.deviceId,
      'X-Client-Version': options.clientVersion,
      'X-Client-Timezone': timeZone,
      'Accept-Language': options.locale
    }
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'

    try {
      return await fetchWithProxy('service', `${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        // 超时走 AbortSignal：Electron 主进程的 fetch 支持，不需要自己 setTimeout
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      // 网络不可达与超时都归到这里：可重试，界面提示「检查网络后重试」
      throw new StoreError('offline', `无法连接服务端：${reason}`, true)
    }
  }

  async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
    const firstToken = (await options.getAccessToken?.()) ?? null
    let res = await send(method, path, body, firstToken)

    // 令牌被服务端判废（改密 / 全端登出 / 族撤销）：换一对新的重试一次。
    // 只重试一次，避免服务端持续 401 时打成死循环。
    if (res.status === 401 && options.getAccessToken) {
      const retried = await options.getAccessToken(true)
      if (retried && retried !== firstToken) {
        res = await send(method, path, body, retried)
      }
    }

    // 204 用于「查无此项」与「删除成功」，两者都不带响应体
    if (res.status === 204) return undefined as T

    const text = await res.text()
    let data: unknown
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        throw new StoreError('server', '服务端返回了非 JSON 响应', true)
      }
    }

    if (!res.ok) {
      const detail = (data as ApiErrorBody | undefined)?.error
      const mapped = codeOfStatus(res.status)
      const message = detail?.message?.trim() || `请求失败（HTTP ${res.status}）`
      throw new StoreError(mapped.code, message, mapped.retryable)
    }

    return data as T
  }

  return { request, baseUrl: base }
}

/**
 * 把查询对象拍平成 query string。
 *
 * 嵌套的 jobs 筛选用 `jobs.xxx` 前缀，数组用逗号分隔——服务端按同一套规则
 * 还原，两边的字段名都来自 ViewQuery，不需要另维护一份参数表。
 */
export function viewSearch(query: object): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
    if (value === undefined || value === null || key === 'page') continue
    if (typeof value === 'object' && !Array.isArray(value)) {
      for (const [inner, innerValue] of Object.entries(value as Record<string, unknown>)) {
        if (innerValue === undefined || innerValue === null) continue
        params.set(
          `${key}.${inner}`,
          Array.isArray(innerValue) ? innerValue.join(',') : String(innerValue)
        )
      }
      continue
    }
    params.set(key, Array.isArray(value) ? value.join(',') : String(value))
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}
