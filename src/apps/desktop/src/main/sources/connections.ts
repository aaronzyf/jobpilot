import { safeStorage } from 'electron'
import {
  AbpHttpError,
  interpretPoll,
  pollConnection,
  type SourceConnectCode,
  type SourceConnectResult,
  type SourceConnectionStatus
} from '@core'
import { localHandle } from '../data'
import {
  deleteSetting,
  getSetting,
  setSetting,
  sourceCredentialKey
} from '../data/local/repositories'
import { crawlFetch } from '../network/proxy'

/**
 * 渠道外部连接（目前是 abetterpath 的 Agent 令牌）。
 *
 * 令牌与账号登录令牌同一安全等级：用 safeStorage 加密后只落本机 settings，
 * 不进读模型、不随备份上云、不回给渲染层。采集时由 collector 注入到渠道上下文，
 * 适配器因此完全不认识存储层。
 */

interface StoredConnection {
  tokenEnc: string
  tier?: string
  connectedAt: number
  prefix?: string
}

const SUPPORTED = new Set(['abetterpath'])

function emptyStatus(sourceId: string): SourceConnectionStatus {
  return { sourceId, connected: false, detail: '' }
}

function readStored(sourceId: string): StoredConnection | null {
  const stored = getSetting<StoredConnection>(localHandle(), sourceCredentialKey(sourceId))
  if (!stored || typeof stored.tokenEnc !== 'string') return null
  return stored
}

function decryptToken(stored: StoredConnection): string {
  if (!safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(stored.tokenEnc, 'base64'))
  } catch {
    // 换机或钥匙串重置后解不开：当作未连接，让界面提示重新连接
    return ''
  }
}

/** 连接状态只读元数据，令牌原文绝不出现在返回值里 */
export function connectionStatus(sourceId: string): SourceConnectionStatus {
  const stored = readStored(sourceId)
  if (!stored || !decryptToken(stored)) return emptyStatus(sourceId)
  return {
    sourceId,
    connected: true,
    detail: stored.tier === 'paid' ? 'Pro' : stored.prefix || 'Free',
    connectedAt: stored.connectedAt
  }
}

/** 给采集器注入的凭据。未知渠道返回空对象，不在这里写渠道分支 */
export function connectionCredentialsFor(sourceId: string): Record<string, string> {
  const stored = readStored(sourceId)
  if (!stored) return {}
  const token = decryptToken(stored)
  return token ? { accessToken: token } : {}
}

/** 401 / 令牌被撤销时清掉本地凭证，否则每次刷新都会重复失败 */
export function clearConnectionOnAuthError(sourceId: string, error: unknown): void {
  if (!(error instanceof AbpHttpError)) return
  if (error.status === 401 || error.code === 'invalid_token' || error.code === 'connect_required') {
    disconnectSource(sourceId)
  }
}

function result(
  sourceId: string,
  code: SourceConnectCode,
  message?: string
): SourceConnectResult {
  return { ok: code === 'ok', code, status: connectionStatus(sourceId), ...(message ? { message } : {}) }
}

export async function connectSource(sourceId: string, rawCode: string): Promise<SourceConnectResult> {
  if (!SUPPORTED.has(sourceId)) return result(sourceId, 'unsupported')

  const code = rawCode.trim()
  if (!code.startsWith('abpc_')) return result(sourceId, 'invalid_code')

  try {
    // 站点要求两次轮询至少间隔 5 秒；连接动作由用户触发，这里只轮询一次，
    // 还没批准就明确告诉用户「批准后再点一次」，不做应用内忙等。
    const poll = await pollConnection(crawlFetch, code)
    const parsed = interpretPoll(poll)
    if (!parsed.ok) return result(sourceId, parsed.code as SourceConnectCode)

    if (!safeStorage.isEncryptionAvailable()) {
      return result(sourceId, 'network', '系统安全存储不可用，令牌没有保存')
    }
    const stored: StoredConnection = {
      tokenEnc: safeStorage.encryptString(parsed.token).toString('base64'),
      ...(parsed.tier ? { tier: parsed.tier } : {}),
      connectedAt: Date.now(),
      prefix: `${parsed.token.slice(0, 8)}…`
    }
    setSetting(localHandle(), sourceCredentialKey(sourceId), stored)
    return result(sourceId, 'ok')
  } catch (error) {
    if (error instanceof AbpHttpError) {
      if (error.status === 429) return result(sourceId, 'rate_limited', error.message)
      if (error.status === 404) return result(sourceId, 'not_found', error.message)
    }
    return result(
      sourceId,
      'network',
      error instanceof Error ? error.message : String(error)
    )
  }
}

export function disconnectSource(sourceId: string): SourceConnectionStatus {
  deleteSetting(localHandle(), sourceCredentialKey(sourceId))
  return emptyStatus(sourceId)
}
