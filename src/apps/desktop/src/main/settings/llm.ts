import { safeStorage } from 'electron'
import type { LlmMode, LlmSettings, LlmSettingsPatch } from '@core'
import { localHandle } from '../data'
import type { DatabaseHandle } from '../data/local'
import { getSetting, LLM_SETTINGS_KEY, setSetting } from '../data/local/repositories'

/**
 * 大模型配置：设备级偏好，永远留在本机。
 *
 * 两条理由：自带 Key 模式的 apiKey 只该存在于这台机器（云端版接口文档明确
 * 「apiKey 永不上云」）；内置模式的登录态与账号也在主进程内存与本机密钥链里。
 * 因此这份配置不走存储端口，切到云端存储也不会被搬走。
 */

const DEFAULT_LLM_SETTINGS: LlmSettings = {
  mode: 'built-in',
  activeCustomId: null,
  customConfigs: []
}

type StoredLlmConfig = {
  id: string
  name: string
  baseUrl: string
  apiKeyEnc?: string
}

type StoredLlmSettings = {
  mode: LlmMode
  activeCustomId: string | null
  customConfigs: StoredLlmConfig[]
}

function readLlmSettings(h: DatabaseHandle): LlmSettings {
  const stored = getSetting<StoredLlmSettings>(h, LLM_SETTINGS_KEY)
  if (!stored || !Array.isArray(stored.customConfigs)) return DEFAULT_LLM_SETTINGS
  return {
    mode: stored.mode === 'custom' ? 'custom' : 'built-in',
    activeCustomId: typeof stored.activeCustomId === 'string' ? stored.activeCustomId : null,
    customConfigs: stored.customConfigs
      .filter(
        (c) =>
          c &&
          typeof c.id === 'string' &&
          typeof c.name === 'string' &&
          typeof c.baseUrl === 'string'
      )
      .map((c) => ({ id: c.id, name: c.name, baseUrl: c.baseUrl, hasKey: Boolean(c.apiKeyEnc) }))
  }
}

function encryptApiKey(value: string): string | undefined {
  if (!value.trim()) return undefined
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用')
  return safeStorage.encryptString(value).toString('base64')
}

function normalizeLlmSettings(patch: LlmSettingsPatch): StoredLlmSettings {
  const customConfigs = patch.customConfigs
    .filter((c) => c && c.id.trim() && c.name.trim() && c.baseUrl.trim())
    .map((c) => ({
      id: c.id.trim(),
      name: c.name.trim(),
      baseUrl: c.baseUrl.trim().replace(/\/$/, ''),
      ...(c.apiKey?.trim() ? { apiKeyEnc: encryptApiKey(c.apiKey) } : {})
    }))
  return {
    mode: patch.mode === 'custom' ? 'custom' : 'built-in',
    activeCustomId: customConfigs.some((c) => c.id === patch.activeCustomId)
      ? patch.activeCustomId
      : null,
    customConfigs
  }
}

export function getLlmSettings(): LlmSettings {
  return readLlmSettings(localHandle())
}

export function setLlmSettings(patch: LlmSettingsPatch): LlmSettings {
  const h = localHandle()
  const previous = getSetting<StoredLlmSettings>(h, LLM_SETTINGS_KEY)
  const next = normalizeLlmSettings({
    ...patch,
    customConfigs: patch.customConfigs.map((config) => {
      if (config.apiKey?.trim() || !previous) return config
      const old = previous.customConfigs?.find((item) => item.id === config.id)
      return old?.apiKeyEnc ? { ...config, apiKey: '' } : config
    })
  })
  next.customConfigs = next.customConfigs.map((config) => {
    const incoming = patch.customConfigs.find((item) => item.id === config.id)
    const old = previous?.customConfigs?.find((item) => item.id === config.id)
    if (!incoming?.apiKey?.trim() && old?.apiKeyEnc) return { ...config, apiKeyEnc: old.apiKeyEnc }
    return config
  })
  setSetting(h, LLM_SETTINGS_KEY, next)
  return readLlmSettings(h)
}
