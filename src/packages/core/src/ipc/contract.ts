import type {
  ApplicationStatus,
  CandidateProfilePatch,
  InterviewStatus
} from '../domain/types'
import type { AppSnapshot, ConversationView, LoadResult, MatchRunView, ResumeView, ViewQuery } from '../domain/view'
import type { SourceConfigValues } from '../source/config'
import type { StorageMode } from '../storage/port'
import type { MigrationProgress, MigrationResult } from '../storage/migration'

/**
 * 跨进程的唯一契约。
 *
 * 三张表把「通道名 → 参数 → 返回」钉在一起：
 * - Invoke：请求-响应，渲染层 await主讲进程回传；
 * - Send：单向通知，不需要回包；
 * - Event：主进程主动推给渲染窗口（如 SQL 日志增量）。
 *
 * 主进程注册、preload 桥、渲染层调用都从同一份类型取值，
 * 改一个通道的三处签名时，任何一处漏改都会在 tsc 阶段报错。
 */

/** 请求-响应通道 */
export interface InvokeContract {
  /** 内置服务登录态与账号名：顶栏展示和选择内置模式前都从这里取 */
  'auth:status': {
    req: void
    res: AuthStatus
  }
  'settings:get-llm': {
    req: void
    res: LlmSettings
  }
  'settings:set-llm': {
    req: LlmSettingsPatch
    res: LlmSettings
  }
  'app:info': {
    req: void
    res: AppInfo
  }
  'db:snapshot': {
    req: void
    res: AppSnapshot
  }
  'db:load': {
    req: ViewQuery
    res: LoadResult
  }
  /** 简历预览：点开才读，不进任何页面的默认切片 */
  'db:load-resume': {
    req: { candidateId: string }
    res: ResumeView | null
  }
  /**
   * 单个会话与消息。
   *
   * 面试详情里切到「沟通记录」时才读：面试页的默认切片不带消息正文，
   * 否则每次打开面试页都要把全部往来邮件拖一遍。
   */
  'db:load-conversation': {
    req: { conversationId: string }
    res: ConversationView | null
  }
  'db:mark-conversation-read': {
    req: { query: ViewQuery; id: string }
    res: LoadResult
  }
  'db:mark-all-read': {
    req: ViewQuery
    res: LoadResult
  }
  'db:send-message': {
    req: { query: ViewQuery; conversationId: string; text: string }
    res: LoadResult
  }
  'db:set-interview-status': {
    req: { query: ViewQuery; id: string; status: InterviewStatus }
    res: LoadResult
  }
  'db:set-job-saved': {
    req: { query: ViewQuery; jobId: string; saved: boolean }
    res: LoadResult
  }
  'db:set-application-status': {
    req: { query: ViewQuery; id: string; status: ApplicationStatus }
    res: LoadResult
  }
  'db:set-active-candidate': {
    req: { query: ViewQuery; id: string }
    res: LoadResult
  }
  'db:set-candidate-enabled': {
    req: { query: ViewQuery; id: string; enabled: boolean }
    res: LoadResult
  }
  'db:set-candidate-profile': {
    req: { query: ViewQuery; id: string; patch: CandidateProfilePatch }
    res: LoadResult
  }
  'db:reset': {
    req: ViewQuery
    res: LoadResult
  }
  /** 渠道配置：表单里的字段值，键由渠道自己的表单声明决定 */
  'db:get-source-config': {
    req: { sourceId: string }
    res: SourceConfigValues
  }
  'db:set-source-config': {
    req: { query: ViewQuery; sourceId: string; values: SourceConfigValues }
    res: LoadResult
  }
  /** 列表里的启用开关：不打开表单，直接落库 */
  'db:set-source-enabled': {
    req: { query: ViewQuery; sourceId: string; enabled: boolean }
    res: LoadResult
  }
  /** 存储模式：本地库还是云端多租户库 */
  'storage:status': {
    req: void
    res: StorageStatus
  }
  /** 切换存储落点。耗时较长，进度经 storage:progress 事件推送 */
  'storage:switch': {
    req: { target: StorageMode }
    res: MigrationResult
  }
  /** 试连服务端：只发一次轻量读取，判断地址与登录态是否可用 */
  'storage:probe': {
    req: void
    res: StorageProbe
  }
  'sql-log:list': {
    req: void
    res: SqlLogEntry[]
  }
  'sql-log:status': {
    req: void
    res: SqlLogStatus
  }
  'sql-log:clear': {
    req: void
    res: SqlLogEntry[]
  }
  'sql-log:set-enabled': {
    req: boolean
    res: boolean
  }
}

/** 单向通知通道 */
export interface SendContract {
  'theme:set-mode': ThemeMode
  'sql-log:open': void
  /** 引导或设置里选择内置模型时，请求主进程打开登录浮层 */
  'auth:open': void
  /** 认证浮层：登录 / 注册 / 不登录自己配置，三者都会关闭浮层 */
  'auth:login': { account: string; password: string }
  'auth:register': { account: string; password: string }
  'auth:use-custom': void
}

/** 主 → 渲染事件通道 */
export interface EventContract {
  'sql-log:entry': { entry: SqlLogEntry; count: number }
  'sql-log:cleared': void
  /** 后台匹配跑完一轮：附每个档案的最新扫描摘要 */
  'match:run': { at: number; runs: Record<string, MatchRunView> }
  /** 认证结束：built-in 表示已登录可完成引导；custom 表示切到自带接口配置 */
  'auth:done': { mode: LlmMode; account: string }
  /** 主进程请渲染层打开登录浮层（引导或设置里选「内置」时） */
  'auth:show': void
  /** 存储迁移进度：切换期间持续推送，界面据此显示阶段与条数 */
  'storage:progress': MigrationProgress
}

export type InvokeChannel = keyof InvokeContract
export type SendChannel = keyof SendContract
export type EventChannel = keyof EventContract

export type InvokeReq<K extends InvokeChannel> = InvokeContract[K]['req']
export type InvokeRes<K extends InvokeChannel> = InvokeContract[K]['res']
export type SendPayload<K extends SendChannel> = SendContract[K]
export type EventPayload<K extends EventChannel> = EventContract[K]

/** 无参数通道在调用时可以省略第二个参数 */
export type InvokeArgs<K extends InvokeChannel> = InvokeReq<K> extends void
  ? [payload?: undefined]
  : [payload: InvokeReq<K>]

export type SendArgs<K extends SendChannel> = SendPayload<K> extends void
  ? [payload?: undefined]
  : [payload: SendPayload<K>]

export type AppInfo = {
  version: string
  platform: string
  electron: string
  dataDir: string
  dbFile: string
}

export type ThemeMode = 'system' | 'light' | 'dark'

export type LlmMode = 'built-in' | 'custom'

/** 账号展示信息：当前来自登录浮层填写的账号，真实用户接口接入后替换来源 */
export type AuthStatus = {
  signedIn: boolean
  account: string
}

export type LlmCustomConfig = {
  id: string
  name: string
  baseUrl: string
  hasKey: boolean
}

export type LlmSettings = {
  mode: LlmMode
  activeCustomId: string | null
  customConfigs: LlmCustomConfig[]
}

export type LlmSettingsPatch = {
  mode: LlmMode
  activeCustomId: string | null
  customConfigs: Array<{
    id: string
    name: string
    baseUrl: string
    apiKey?: string
  }>
}

/** SQL 日志条目。参数在主进程已转成字符串，可安全跨 IPC */
/** 存储设置页要展示的状态 */
export type StorageStatus = {
  mode: StorageMode
  /** 云端模式的接口地址；本地模式下仅作展示 */
  baseUrl: string
  /** 是否已登录：云端模式必须有令牌，否则每次请求都会 401 */
  signedIn: boolean
  migrating: boolean
  /** 最近一次迁移进度；空闲时为 null */
  progress: MigrationProgress | null
}

/** 试连结果：ok 为 false 时 message 直接给用户看 */
export type StorageProbe = {
  ok: boolean
  message: string
  latencyMs: number
}

export type SqlLogEntry = {
  seq: number
  at: number
  sql: string
  params: string[]
}

export type SqlLogStatus = {
  enabled: boolean
  count: number
}
