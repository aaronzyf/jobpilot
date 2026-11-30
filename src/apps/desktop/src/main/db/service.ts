import { app, safeStorage } from 'electron'
import { basename, join } from 'node:path'
import type {
  ApplicationStatus,
  CandidateProfilePatch,
  InterviewStatus,
  SourceConfigValues,
  ViewKey,
  ViewQuery
} from '@core'
import type { LlmMode, LlmSettings, LlmSettingsPatch } from '@core'
import { registerInvoke } from '../ipc'
import { requestMatching } from '../matching/engine'
import { openDatabase, type DatabaseHandle } from './index'
import { seedIfEmpty } from './seed'
import { getSetting, LLM_SETTINGS_KEY, setSetting } from './repositories'
import * as service from './services'

let handle: DatabaseHandle | null = null
let activeDbFile = 'jobpilot.db'

/** 默认库；测试首次打开流程时可用环境变量换成独立文件并跳过种子 */
function resolveDatabaseTarget(): { file: string; seed: boolean } {
  const raw = process.env.JOBPILOT_DB_FILE?.trim()
  // 只接受 userData 下的简单文件名，避免环境变量把库写到任意路径
  const file = raw && raw === basename(raw) && /^[\w.-]+\.db$/.test(raw) ? raw : 'jobpilot.db'
  return { file, seed: process.env.JOBPILOT_NO_SEED !== '1' }
}

export function databaseTarget(): { file: string; fullPath: string } {
  return { file: activeDbFile, fullPath: join(app.getPath('userData'), activeDbFile) }
}

function requireHandle(): DatabaseHandle {
  if (!handle) throw new Error('数据库尚未初始化')
  return handle
}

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
      .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.baseUrl === 'string')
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
    activeCustomId: customConfigs.some((c) => c.id === patch.activeCustomId) ? patch.activeCustomId : null,
    customConfigs
  }
}

export function getLlmSettings(): LlmSettings {
  return readLlmSettings(requireHandle())
}

export function setLlmSettings(patch: LlmSettingsPatch): LlmSettings {
  const h = requireHandle()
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

export function initDatabase(): DatabaseHandle {
  const target = resolveDatabaseTarget()
  const file = join(app.getPath('userData'), target.file)
  const opened = openDatabase(file)
  // 空库测试要跳过种子，否则首次启动会被示例数据填满，看不到真正的空状态
  const seeded = target.seed ? seedIfEmpty(opened) : false
  handle = opened
  activeDbFile = target.file
  console.log(`[db] ${file}${seeded ? '（已写入示例数据）' : target.seed ? '' : '（已跳过种子）'}`)
  return opened
}

export function closeDatabase(): void {
  handle?.sqlite.close()
  handle = null
}

const PAGES: ViewKey[] = [
  'dashboard',
  'jobs',
  'applications',
  'messages',
  'interviews',
  'candidates',
  'settings'
]

const INTERVIEW_STATUSES: InterviewStatus[] = [
  'invited',
  'accepted',
  'rescheduled',
  'declined',
  'done',
  'cancelled'
]

const APPLICATION_STATUSES: ApplicationStatus[] = [
  'draft',
  'pending_confirm',
  'queued',
  'sent',
  'failed',
  'replied',
  'rejected'
]

/** IPC 传来的都是未知形状：这里只做校验，不碰业务与 SQL */
function queryOf(value: unknown): ViewQuery {
  if (!value || typeof value !== 'object') return { page: 'dashboard' }
  const q = value as Partial<ViewQuery>
  return {
    ...q,
    page: q.page && PAGES.includes(q.page) ? q.page : 'dashboard'
  }
}

/**
 * 档案配置补丁的校验。IPC 传来的是未知形状：
 * 这里只做类型与范围检查，缺字段就整份拒绝，避免写进半截数据。
 */
function patchOf(value: unknown): CandidateProfilePatch | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Partial<CandidateProfilePatch>
  if (typeof p.name !== 'string' || !p.name.trim()) return null
  if (typeof p.headline !== 'string' || typeof p.location !== 'string') return null
  if (!Array.isArray(p.languages) || p.languages.some((l) => typeof l !== 'string')) return null
  if (typeof p.note !== 'string' || typeof p.email !== 'string') return null
  if (typeof p.dailyCap !== 'number' || !Number.isInteger(p.dailyCap) || p.dailyCap <= 0)
    return null
  const t = p.thresholds
  if (!t || typeof t !== 'object') return null
  const auto = (t as { auto?: unknown }).auto
  const reject = (t as { reject?: unknown }).reject
  if (typeof auto !== 'number' || typeof reject !== 'number') return null
  if (auto < 0 || auto > 100 || reject < 0 || reject > 100) return null
  const smtp = endpointOf(p.smtp)
  const pop3 = endpointOf(p.pop3)
  if (p.smtp != null && !smtp) return null
  if (p.pop3 != null && !pop3) return null
  if (pop3 && typeof (p.pop3 as { enabled?: unknown }).enabled !== 'boolean') return null
  return {
    name: p.name.trim(),
    headline: p.headline,
    location: p.location,
    languages: p.languages,
    note: p.note,
    thresholds: { auto, reject },
    dailyCap: p.dailyCap,
    email: p.email,
    smtp,
    pop3: pop3 ? { ...pop3, enabled: (p.pop3 as { enabled: boolean }).enabled } : null
  }
}

/** 邮件端点：host 为空即视为未配置 */
function endpointOf(value: unknown): { host: string; port: number } | null {
  if (!value || typeof value !== 'object') return null
  const v = value as { host?: unknown; port?: unknown }
  if (typeof v.host !== 'string') return null
  if (typeof v.port !== 'number' || !Number.isInteger(v.port)) return null
  if (v.port < 1 || v.port > 65535) return null
  const host = v.host.trim()
  if (!host) return null
  return { host, port: v.port }
}

/**
 * 数据通道注册。全部经 main/ipc/registry 的类型化入口，
 * 本文件不再直接出现 ipcMain，也不写 SQL、不拼读模型。
 * 参数不合法时回读当前视图，界面照常刷新，不返回 null。
 */
export function registerDbIpc(): void {
  registerInvoke('settings:get-llm', () => getLlmSettings())

  registerInvoke('settings:set-llm', (_e, payload) => {
    if (!payload || (payload.mode !== 'built-in' && payload.mode !== 'custom')) return getLlmSettings()
    if (!Array.isArray(payload.customConfigs)) return getLlmSettings()
    return setLlmSettings(payload)
  })

  registerInvoke('db:snapshot', () => service.readSnapshot(requireHandle()))

  registerInvoke('db:load', (_e, payload) =>
    service.readAfterWrite(requireHandle(), queryOf(payload))
  )

  registerInvoke('db:load-resume', (_e, payload) => {
    if (!payload || typeof payload.candidateId !== 'string') return null
    return service.readResume(requireHandle(), payload.candidateId)
  })

  registerInvoke('db:load-conversation', (_e, payload) => {
    if (!payload || typeof payload.conversationId !== 'string') return null
    return service.readConversation(requireHandle(), payload.conversationId)
  })

  registerInvoke('db:mark-conversation-read', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (typeof payload?.id !== 'string') return service.readAfterWrite(h, query)
    return service.markRead(h, query, payload.id)
  })

  registerInvoke('db:mark-all-read', (_e, payload) =>
    service.markAllRead(requireHandle(), queryOf(payload))
  )

  registerInvoke('db:send-message', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.conversationId !== 'string' || typeof payload.text !== 'string')
      return service.readAfterWrite(h, query)
    if (!payload.text.trim()) return service.readAfterWrite(h, query)
    return service.sendMessage(h, query, payload.conversationId, payload.text.trim())
  })

  registerInvoke('db:set-interview-status', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string' || !INTERVIEW_STATUSES.includes(payload.status))
      return service.readAfterWrite(h, query)
    return service.setInterview(h, query, payload.id, payload.status)
  })

  registerInvoke('db:set-job-saved', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.jobId !== 'string' || typeof payload.saved !== 'boolean')
      return service.readAfterWrite(h, query)
    return service.setSaved(h, query, payload.jobId, payload.saved)
  })

  registerInvoke('db:set-application-status', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string' || !APPLICATION_STATUSES.includes(payload.status))
      return service.readAfterWrite(h, query)
    return service.setApplication(h, query, payload.id, payload.status)
  })

  registerInvoke('db:set-active-candidate', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string') return service.readAfterWrite(h, query)
    return service.setActiveCandidate(h, query, payload.id)
  })

  registerInvoke('db:set-candidate-enabled', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string' || typeof payload.enabled !== 'boolean')
      return service.readAfterWrite(h, query)
    const result = service.setCandidateEnabled(h, query, payload.id, payload.enabled)
    requestMatching()
    return result
  })

  registerInvoke('db:set-candidate-profile', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string') return service.readAfterWrite(h, query)
    const patch = patchOf(payload.patch)
    if (!patch) return service.readAfterWrite(h, query)
    return service.setCandidateProfile(h, query, payload.id, patch)
  })

  registerInvoke('db:reset', (_e, payload) => {
    const result = service.resetData(requireHandle(), queryOf(payload))
    requestMatching()
    return result
  })

  registerInvoke('db:get-source-config', (_e, payload) => {
    if (!payload || typeof payload.sourceId !== 'string') return {}
    return service.readSourceConfig(requireHandle(), payload.sourceId)
  })

  registerInvoke('db:set-source-config', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.sourceId !== 'string') return service.readAfterWrite(h, query)
    const values = configValuesOf(payload.values)
    if (!values) return service.readAfterWrite(h, query)
    return service.setSourceConfig(h, query, payload.sourceId, values)
  })

  registerInvoke('db:set-source-enabled', (_e, payload) => {
    const h = requireHandle()
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.sourceId !== 'string' || typeof payload.enabled !== 'boolean')
      return service.readAfterWrite(h, query)
    return service.setSourceEnabled(h, query, payload.sourceId, payload.enabled)
  })
}

/**
 * 渠道配置值来自表单，形状不可信：只收标量，键名限长，
 * 避免半截对象或超长字符串被原样写进键值表。
 */
function configValuesOf(value: unknown): SourceConfigValues | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const out: SourceConfigValues = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!key || key.length > 64) return null
    if (typeof raw === 'string') out[key] = raw.slice(0, 4000)
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw
    else if (typeof raw === 'boolean') out[key] = raw
    else return null
  }
  return out
}
