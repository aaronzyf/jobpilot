import { fetch as undiciFetch, ProxyAgent } from 'undici'
import type { ProxyConfigInput, ProxyProbeResult, ProxyPurpose } from '@core'
import {
  decryptPassword,
  proxyForProbe,
  readStoredProxySettings,
  type StoredProxy
} from '../settings/proxy'

/**
 * 主进程的统一出网口。
 *
 * 所有客户端请求都从这里走：按用途查当前分配的代理，本地回环直连，其余交给
 * undici 的 ProxyAgent。代理配置只存在本机，改完下次请求即生效，不需要重启。
 * 服务端请求上游模型是另一条链路，不受这里影响。
 */

const PROBE_URL = 'https://www.v2ex.com/robots.txt'
const PROBE_TIMEOUT_MS = 8000

/** 同一个代理复用一个 agent，避免每条岗位详情都重建连接池 */
const agents = new Map<string, ProxyAgent>()

function isLoopback(target: string): boolean {
  try {
    const host = new URL(target).hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0'
    )
  } catch {
    // 地址都解析不了时让 fetch 自己报错，不在这里替它决定走不走代理
    return false
  }
}

function agentFor(proxy: StoredProxy): ProxyAgent {
  const password = decryptPassword(proxy)
  const token =
    proxy.username || password
      ? `Basic ${Buffer.from(`${proxy.username}:${password}`).toString('base64')}`
      : undefined
  const key = `${proxy.url}|${proxy.username}|${token ?? ''}`
  let agent = agents.get(key)
  if (!agent) {
    agent = new ProxyAgent({ uri: proxy.url, ...(token ? { token } : {}) })
    agents.set(key, agent)
  }
  return agent
}

function proxyFor(purpose: ProxyPurpose) {
  const settings = readStoredProxySettings()
  const id = settings.assignments[purpose]
  return id ? (settings.proxies.find((p) => p.id === id) ?? null) : null
}

/** 用途 + 目标地址 → 是否走代理，给日志和排查用 */
export function routeOf(purpose: ProxyPurpose, url: string): string {
  if (isLoopback(url)) return 'direct(loopback)'
  return proxyFor(purpose)?.url ?? 'direct'
}

export async function fetchWithProxy(
  purpose: ProxyPurpose,
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const proxy = isLoopback(url) ? null : proxyFor(purpose)
  if (!proxy) return fetch(input, init)
  // Electron 自带的全局 fetch 与 npm 版 undici 是两份实现，只认自己那份 dispatcher；
  // 走代理时必须用同一个包的 fetch，否则会报 UND_ERR_INVALID_ARG。
  const dispatcher = agentFor(proxy)
  return undiciFetch(input as never, { ...init, dispatcher } as never) as unknown as Promise<Response>
}

/**
 * 渠道适配器注入用。签名与 core 的最小 HttpGet 一致（Response 天然满足 ok/status/text/headers），
 * 用稳定函数引用，让注册表的渠道实例缓存不会因为每次抓取新建函数而失效。
 */
export const crawlFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) =>
  fetchWithProxy('crawl', url, init as RequestInit | undefined)

/** 逐条代理探测：不受用途分配影响，未保存的表单也能测 */
export async function probeProxy(input: ProxyConfigInput): Promise<ProxyProbeResult> {
  const proxy = proxyForProbe(input)
  const started = Date.now()
  try {
    const res = await undiciFetch(PROBE_URL, {
      dispatcher: agentFor(proxy),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS)
    } as never)
    // 读掉响应体，避免代理连接池里留一个未消费的流
    await res.text()
    return {
      ok: res.ok,
      status: res.status,
      latencyMs: Date.now() - started,
      ...(res.ok ? {} : { message: `HTTP ${res.status}` })
    }
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause?.code
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - started,
      message:
        cause ??
        (error instanceof Error
          ? error.name === 'TimeoutError'
            ? `超过 ${PROBE_TIMEOUT_MS / 1000} 秒没有响应`
            : error.message
          : '未知错误')
    }
  }
}
