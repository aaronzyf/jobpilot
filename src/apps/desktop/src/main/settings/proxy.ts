import { safeStorage } from 'electron'
import type {
  ProxyConfig,
  ProxyConfigInput,
  ProxyPurpose,
  ProxySettings,
  ProxySettingsPatch
} from '@core'
import { localHandle } from '../data'
import { getSetting, PROXY_SETTINGS_KEY, setSetting } from '../data/local/repositories'

/**
 * 代理配置落盘。
 *
 * 和大模型 Key 同一档敏感信息：密码经 safeStorage 加密后只留在本机 settings 表，
 * 不进读模型、不随数据备份上云、不回给渲染层。界面只知道「设过密码」。
 */

export type StoredProxy = {
  id: string
  name: string
  url: string
  username: string
  passwordEnc?: string
}

export type StoredProxySettings = {
  proxies: StoredProxy[]
  assignments: Record<ProxyPurpose, string | null>
}

const PURPOSES: ProxyPurpose[] = ['crawl', 'model', 'service']

const EMPTY: StoredProxySettings = {
  proxies: [],
  assignments: { crawl: null, model: null, service: null }
}

/** 只有 http/https 代理；socks5 需要另一套 agent，当前不支持 */
export function validProxyUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname)
  } catch {
    return false
  }
}

function normalizeUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export function readStoredProxySettings(): StoredProxySettings {
  const stored = getSetting<StoredProxySettings>(localHandle(), PROXY_SETTINGS_KEY)
  if (!stored || !Array.isArray(stored.proxies)) return EMPTY
  const proxies = stored.proxies.filter(
    (p) => p && typeof p.id === 'string' && typeof p.name === 'string' && validProxyUrl(p.url ?? '')
  )
  const ids = new Set(proxies.map((p) => p.id))
  const assignments = { ...EMPTY.assignments }
  for (const purpose of PURPOSES) {
    const id = stored.assignments?.[purpose]
    assignments[purpose] = id && ids.has(id) ? id : null
  }
  return { proxies, assignments }
}

function encrypt(value: string): string | undefined {
  if (!value) return undefined
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，密码没有保存')
  return safeStorage.encryptString(value).toString('base64')
}

export function decryptPassword(proxy: StoredProxy): string {
  if (!proxy.passwordEnc || !safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(proxy.passwordEnc, 'base64'))
  } catch {
    // 换机或钥匙串重置后解不开：当作没设密码，让连通性探测暴露问题
    return ''
  }
}

export function getProxySettings(): ProxySettings {
  const stored = readStoredProxySettings()
  return {
    proxies: stored.proxies.map(
      (p): ProxyConfig => ({
        id: p.id,
        name: p.name,
        url: p.url,
        username: p.username || '',
        hasPassword: Boolean(p.passwordEnc)
      })
    ),
    assignments: stored.assignments
  }
}

export function setProxySettings(patch: ProxySettingsPatch): ProxySettings {
  const previous = readStoredProxySettings()
  const seen = new Set<string>()
  const proxies: StoredProxy[] = []

  for (const input of patch.proxies) {
    if (!input || typeof input.id !== 'string' || !input.id.trim()) continue
    if (seen.has(input.id)) continue
    if (!input.name?.trim() || !validProxyUrl(input.url ?? '')) continue
    seen.add(input.id)
    const old = previous.proxies.find((p) => p.id === input.id)
    const password = input.password?.trim() ? input.password.trim() : undefined
    proxies.push({
      id: input.id.trim(),
      name: input.name.trim(),
      url: normalizeUrl(input.url),
      username: input.username?.trim() ?? '',
      ...(password ? { passwordEnc: encrypt(password) } : old?.passwordEnc ? old : {})
    })
  }

  const assignments = { ...EMPTY.assignments }
  for (const purpose of PURPOSES) {
    const id = patch.assignments?.[purpose]
    assignments[purpose] = id && seen.has(id) ? id : null
  }

  setSetting(localHandle(), PROXY_SETTINGS_KEY, { proxies, assignments })
  return getProxySettings()
}

/** 探测未保存的表单时，密码留空就取已存的那条，避免用户每次测试都要重填 */
export function proxyForProbe(input: ProxyConfigInput): StoredProxy {
  if (!validProxyUrl(input.url ?? '')) throw new Error('代理地址只支持 http:// 或 https://')
  const old = readStoredProxySettings().proxies.find((p) => p.id === input.id)
  const password = input.password?.trim()
  return {
    id: input.id,
    name: input.name?.trim() || old?.name || input.id,
    url: normalizeUrl(input.url),
    username: input.username?.trim() ?? '',
    ...(password
      ? { passwordEnc: encrypt(password) }
      : old?.passwordEnc
        ? { passwordEnc: old.passwordEnc }
        : {})
  }
}
