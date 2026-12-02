import { safeStorage } from 'electron'
import type { LlmProbeResult } from '@core'
import { localHandle } from '../data'
import { getSetting, LLM_SETTINGS_KEY } from '../data/local/repositories'
import { fetchWithProxy } from '../network/proxy'

/**
 * 模型接口试连。
 *
 * 「测试连接」以前只跑一次正则就报通过，等于什么都没测：域名写错、Key 过期、
 * 地址少了 `/v1`，这三种最常犯的错一个都发现不了。这里真的发一次请求。
 *
 * 只打 `GET /models`：它是 OpenAI 协议里最轻的一条，不消耗 token，
 * 而且对三类错误分得很干净——401 是 Key 不对，404 是路径不对（多半缺 `/v1`），
 * 连不上则是域名或网络。刻意不去发 `POST /chat/completions` 做兜底：
 * 那需要一个真实存在的模型名，拿一个猜的名字去试，会把「模型名不存在」
 * 误报成「接口不可用」，反而更难排查。
 *
 * 全程在主进程：Key 只在这一侧解密，渲染层拿不到明文。
 */

const TIMEOUT_MS = 8000

type StoredConfig = { id: string; apiKeyEnc?: string }

/** 从已存配置里取回 Key：用户不改 Key 直接点测试时用得到 */
function storedKey(configId: string): string | undefined {
  const stored = getSetting<{ customConfigs?: StoredConfig[] }>(localHandle(), LLM_SETTINGS_KEY)
  const enc = stored?.customConfigs?.find((c) => c.id === configId)?.apiKeyEnc
  if (!enc || !safeStorage.isEncryptionAvailable()) return undefined
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch {
    // 换机或钥匙串重置后解不开：当作没有 Key，让用户重填
    return undefined
  }
}

/** 从错误响应里挖一句人能看懂的话，挖不到就退回状态码 */
function describe(status: number, body: string): string {
  const text = body.trim()
  if (!text) return `HTTP ${status}`
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown }; message?: unknown }
    const msg = parsed.error?.message ?? parsed.message
    if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 200)
  } catch {
    // 不是 JSON：多半是网关的 HTML 错误页，截一段原文比状态码有用
  }
  return text.replace(/\s+/g, ' ').slice(0, 200)
}

function classify(status: number): LlmProbeResult['code'] {
  if (status >= 200 && status < 300) return 'ok'
  if (status === 401 || status === 403) return 'auth'
  if (status === 404 || status === 405) return 'not_found'
  return 'error'
}

export async function probeLlm(input: {
  baseUrl: string
  apiKey?: string
  configId?: string
}): Promise<LlmProbeResult> {
  const base = input.baseUrl.trim().replace(/\/+$/, '')
  const endpoint = `${base}/models`
  const key = input.apiKey?.trim() || (input.configId ? storedKey(input.configId) : undefined)

  const headers: Record<string, string> = { accept: 'application/json' }
  if (key) headers.authorization = `Bearer ${key}`

  const started = Date.now()
  try {
    const res = await fetchWithProxy('model', endpoint, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    const body = (await res.text()).slice(0, 2000)
    const code = classify(res.status)
    return {
      ok: code === 'ok',
      code,
      status: res.status,
      latencyMs: Date.now() - started,
      endpoint,
      message: code === 'ok' ? undefined : describe(res.status, body)
    }
  } catch (err) {
    const cause = (err as { cause?: { code?: string } }).cause?.code
    const message =
      cause ??
      (err instanceof Error
        ? err.name === 'TimeoutError'
          ? `超过 ${TIMEOUT_MS / 1000} 秒没有响应`
          : err.message
        : '未知错误')
    return {
      ok: false,
      code: 'network',
      status: 0,
      latencyMs: Date.now() - started,
      endpoint,
      message
    }
  }
}
