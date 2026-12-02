import { BrowserWindow } from 'electron'
import type {
  ApplicationStatus,
  CandidateDraft,
  CandidateProfilePatch,
  InterviewStatus,
  ProxyConfigInput,
  ProxyPurpose,
  ProxySettingsPatch,
  SourceConfigValues,
  ViewKey,
  ViewQuery
} from '@core'
import { PROXY_PURPOSES } from '@core'
import { enqueueJobAnalyses } from '../jobs/analyzer'
import { requestMatching } from '../matching/engine'
import { getLlmSettings, setLlmSettings } from '../settings/llm'
import { listModels, probeLlm } from '../settings/llmProbe'
import { getProxySettings, setProxySettings } from '../settings/proxy'
import { probeProxy } from '../network/proxy'
import { sourceOf } from '@core'
import { store } from '../data'
import { collectSource } from '../sources/collector'
import { connectSource, connectionStatus, disconnectSource } from '../sources/connections'
import { emit, registerInvoke } from './registry'

/**
 * 数据通道注册。
 *
 * 这一层只做三件事：校验 IPC 传来的未知形状、取当前端口、调端口。
 * 它不认识 SQLite，也不认识 HTTP——存储实现换了，这个文件不需要改。
 *
 * 参数不合法时回读当前视图，界面照常刷新，不返回 null。
 */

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

/** IPC 传来的都是未知形状：这里只做校验，不碰业务与存储 */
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
 * 新建档案的输入校验。
 *
 * 姓名是唯一必填项：没有名字的档案在列表里就是一个空壳，连「切给谁」都说不清。
 * 其余三项目前允许空串——用户可能先建人再补料，此时填个占位符反而更难改。
 * 各字段都给长度上限，避免把整篇粘贴进来的文本存进列表页要显示的位置。
 */
function draftOf(value: unknown): CandidateDraft | null {
  if (!value || typeof value !== 'object') return null
  const d = value as Partial<CandidateDraft>
  const text = (raw: unknown, max: number): string =>
    typeof raw === 'string' ? raw.trim().slice(0, max) : ''
  const name = text(d.name, 40)
  if (!name) return null
  return {
    name,
    headline: text(d.headline, 80),
    location: text(d.location, 40),
    note: text(d.note, 2000)
  }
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

/** IPC 传来的代理配置是未知形状：字段逐个验，缺字段就整份拒绝 */
function proxyInputOf(value: unknown): ProxyConfigInput | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Record<string, unknown>
  if (
    typeof p.id !== 'string' ||
    !p.id.trim() ||
    typeof p.name !== 'string' ||
    typeof p.url !== 'string' ||
    typeof p.username !== 'string'
  )
    return null
  if (p.password != null && typeof p.password !== 'string') return null
  return {
    id: p.id,
    name: p.name,
    url: p.url,
    username: p.username,
    ...(typeof p.password === 'string' ? { password: p.password } : {})
  }
}

function proxyPatchOf(value: unknown): ProxySettingsPatch | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Record<string, unknown>
  if (!Array.isArray(p.proxies) || !p.assignments || typeof p.assignments !== 'object') return null
  const proxies: ProxyConfigInput[] = []
  for (const item of p.proxies) {
    const proxy = proxyInputOf(item)
    if (!proxy) return null
    proxies.push(proxy)
  }
  const assignments = {} as Record<ProxyPurpose, string | null>
  for (const purpose of PROXY_PURPOSES) {
    const id = (p.assignments as Record<string, unknown>)[purpose]
    if (id != null && typeof id !== 'string') return null
    assignments[purpose] = typeof id === 'string' && id ? id : null
  }
  return { proxies, assignments }
}

export function registerDataChannels(): void {
  registerInvoke('settings:get-proxies', () => getProxySettings())

  registerInvoke('settings:set-proxies', (_e, payload) => {
    const patch = proxyPatchOf(payload)
    return patch ? setProxySettings(patch) : getProxySettings()
  })

  registerInvoke('settings:test-proxy', async (_e, payload) => {
    const input = proxyInputOf(payload)
    if (!input) {
      return { ok: false, status: 0, latencyMs: 0, message: '代理配置不完整' }
    }
    try {
      return await probeProxy(input)
    } catch (error) {
      return {
        ok: false,
        status: 0,
        latencyMs: 0,
        message: error instanceof Error ? error.message : String(error)
      }
    }
  })

  registerInvoke('source:connection-status', (_e, payload) =>
    connectionStatus(typeof payload?.sourceId === 'string' ? payload.sourceId : '')
  )

  registerInvoke('source:connect', async (_e, payload) => {
    if (
      !payload ||
      typeof payload.sourceId !== 'string' ||
      typeof payload.code !== 'string'
    ) {
      return { ok: false, code: 'invalid_code', status: connectionStatus('') }
    }
    return connectSource(payload.sourceId, payload.code)
  })

  registerInvoke('source:disconnect', (_e, payload) =>
    disconnectSource(typeof payload?.sourceId === 'string' ? payload.sourceId : '')
  )

  registerInvoke('settings:get-llm', () => getLlmSettings())

  registerInvoke('settings:set-llm', (_e, payload) => {
    if (!payload || (payload.mode !== 'built-in' && payload.mode !== 'custom'))
      return getLlmSettings()
    if (!Array.isArray(payload.customConfigs)) return getLlmSettings()
    const next = setLlmSettings(payload)
    // 顶栏的模型指示器与设置页共用同一份配置，保存后立刻推过去；
    // 不推的话用户改完配置要重开应用才看得到顶栏变化。
    for (const win of BrowserWindow.getAllWindows()) {
      emit(win.webContents, 'llm:changed', next)
    }
    return next
  })

  registerInvoke('settings:test-llm', (_e, payload) => {
    if (!payload || typeof payload.baseUrl !== 'string') {
      return { ok: false, code: 'error', status: 0, latencyMs: 0, endpoint: '', message: '参数缺失' }
    }
    return probeLlm({
      baseUrl: payload.baseUrl,
      apiKey: typeof payload.apiKey === 'string' ? payload.apiKey : undefined,
      configId: typeof payload.configId === 'string' ? payload.configId : undefined
    })
  })

  registerInvoke('settings:list-llm-models', (_e, payload) =>
    listModels({
      configId: typeof payload?.configId === 'string' ? payload.configId : undefined,
      baseUrl: typeof payload?.baseUrl === 'string' ? payload.baseUrl : undefined,
      apiKey: typeof payload?.apiKey === 'string' ? payload.apiKey : undefined
    })
  )

  registerInvoke('db:snapshot', () => store().snapshot())

  registerInvoke('db:load', (_e, payload) => store().load(queryOf(payload)))

  registerInvoke('db:load-resume', (_e, payload) => {
    if (!payload || typeof payload.candidateId !== 'string') return null
    return store().resume(payload.candidateId)
  })

  registerInvoke('db:load-conversation', (_e, payload) => {
    if (!payload || typeof payload.conversationId !== 'string') return null
    return store().conversation(payload.conversationId)
  })

  registerInvoke('db:mark-conversation-read', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (typeof payload?.id !== 'string') return store().load(query)
    return store().markConversationRead({ query, conversationId: payload.id })
  })

  registerInvoke('db:mark-all-read', (_e, payload) => store().markAllRead(queryOf(payload)))

  registerInvoke('db:send-message', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (
      !payload ||
      typeof payload.conversationId !== 'string' ||
      typeof payload.text !== 'string' ||
      !payload.text.trim()
    )
      return store().load(query)
    return store().sendMessage({
      query,
      conversationId: payload.conversationId,
      text: payload.text.trim()
    })
  })

  registerInvoke('db:set-interview-status', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string' || !INTERVIEW_STATUSES.includes(payload.status))
      return store().load(query)
    return store().setInterviewStatus({ query, id: payload.id, status: payload.status })
  })

  registerInvoke('db:set-job-saved', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.jobId !== 'string' || typeof payload.saved !== 'boolean')
      return store().load(query)
    return store().setJobSaved({ query, jobId: payload.jobId, saved: payload.saved })
  })

  registerInvoke('db:set-application-status', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string' || !APPLICATION_STATUSES.includes(payload.status))
      return store().load(query)
    return store().setApplicationStatus({ query, id: payload.id, status: payload.status })
  })

  registerInvoke('db:set-active-candidate', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string') return store().load(query)
    return store().setActiveCandidate({ query, id: payload.id })
  })

  registerInvoke('db:set-candidate-enabled', async (_e, payload) => {
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string' || typeof payload.enabled !== 'boolean')
      return store().load(query)
    const result = await store().setCandidateEnabled({
      query,
      id: payload.id,
      enabled: payload.enabled
    })
    requestMatching()
    return result
  })

  registerInvoke('db:set-candidate-profile', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.id !== 'string') return store().load(query)
    const patch = patchOf(payload.patch)
    if (!patch) return store().load(query)
    return store().setCandidateProfile({ query, id: payload.id, patch })
  })

  /**
   * 新建档案。返回里多带一个 id，界面据此立刻把上传简历的配置弹窗对准新人；
   * 校验不过回 null，界面提示「姓名必填」，不静默建一个空壳。
   */
  registerInvoke('db:create-candidate', (_e, payload) => {
    const draft = draftOf(payload?.draft)
    if (!draft) return null
    return store().createCandidate({ query: queryOf(payload?.query), draft })
  })

  registerInvoke('db:reset', async (_e, payload) => {
    const result = await store().reset(queryOf(payload))
    requestMatching()
    return result
  })

  registerInvoke('db:get-source-config', (_e, payload) => {
    if (!payload || typeof payload.sourceId !== 'string') return {}
    return store().sourceConfig(payload.sourceId)
  })

  registerInvoke('db:set-source-config', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.sourceId !== 'string') return store().load(query)
    const values = configValuesOf(payload.values)
    if (!values) return store().load(query)
    return store().setSourceConfig({ query, sourceId: payload.sourceId, values })
  })

  registerInvoke('source:refresh', async (_e, payload) => {
    const single = payload && typeof payload.sourceId === 'string' ? payload.sourceId : undefined

    // 不指定渠道时跑「已启用且真的注册过适配器」的那些：种子里还有 BOSS / LinkedIn
    // 这类占位行，它们没有适配器，跑起来只会得到一条「未注册」的失败记录。
    const sourceIds = single
      ? [single]
      : (await store().snapshot()).sources
          .filter((s) => s.enabled && sourceOf(s.id))
          .map((s) => s.id)

    const outcomes = []
    // 串行而不是并发：这几个渠道多数要打同一个站点的接口，并发不省时间，
    // 只会把限流一起触发
    for (const sourceId of sourceIds) {
      const outcome = await collectSource(sourceId)
      outcomes.push({
        sourceId: outcome.sourceId,
        ok: outcome.ok,
        inserted: outcome.inserted,
        updated: outcome.updated,
        unchanged: outcome.unchanged,
        ...(outcome.error ? { error: outcome.error } : {}),
        // 跳过要单独透传：渲染层拿 retryAfterMs 生成「还需等待 X」，
        // 比把中文文案从主进程塞过去更能配合界面语言
        ...(outcome.skipped
          ? {
              skipped: true,
              ...(outcome.retryAfterMs ? { retryAfterMs: outcome.retryAfterMs } : {}),
              ...(outcome.reason ? { reason: outcome.reason } : {})
            }
          : {})
      })
    }

    return {
      outcomes,
      inserted: outcomes.reduce((n, o) => n + o.inserted, 0),
      updated: outcomes.reduce((n, o) => n + o.updated, 0)
    }
  })

  /**
   * 岗位解析入队。
   *
   * 刻意不做成「分析并返回结果」：一条解析要走模型，批量选十条时等它跑完
   * 界面才更新，等于把逐条状态做废。状态写在库里，界面靠 `db:changed` 刷新。
   */
  registerInvoke('job:analyze', (_e, payload) => {
    if (!payload || !Array.isArray(payload.jobIds)) return { queued: 0, skipped: 0 }
    const ids = payload.jobIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    return enqueueJobAnalyses(ids)
  })

  registerInvoke('db:set-source-enabled', (_e, payload) => {
    const query = queryOf(payload?.query)
    if (!payload || typeof payload.sourceId !== 'string' || typeof payload.enabled !== 'boolean')
      return store().load(query)
    return store().setSourceEnabled({
      query,
      sourceId: payload.sourceId,
      enabled: payload.enabled
    })
  })
}
