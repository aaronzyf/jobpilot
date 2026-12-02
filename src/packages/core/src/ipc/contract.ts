import type {
  ApplicationStatus,
  CandidateDraft,
  CandidateProfilePatch,
  InterviewStatus
} from '../domain/types'
import type { AppSnapshot, ConversationView, LoadResult, MatchRunView, ResumeView, ViewQuery } from '../domain/view'
import type {
  ResumeAnalysis,
  ResumeAnalyzeOutcome,
  ResumeAnalyzePhase
} from '../domain/resumeAnalysis'
import type {
  ProxyConfigInput,
  ProxyProbeResult,
  ProxySettings,
  ProxySettingsPatch
} from '../domain/proxy'
import type { JobAnalyzeEnqueueResult } from '../domain/jobAnalysis'
import type {
  SourceConnectResult,
  SourceConnectionStatus
} from '../domain/sourceConnection'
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
/** 一轮采集的结果。失败时 error 有值，计数保持 0 */
export interface SourceRefreshResult {
  /** 本次涉及的所有渠道各自的结果 */
  outcomes: {
    sourceId: string
    ok: boolean
    inserted: number
    updated: number
    unchanged: number
    error?: string
    /**
     * 被节流拦下、**没有出网**。与 ok=false 分开：失败是「试了但没成」，
     * 跳过是「压根没试」。界面上前者要说错误原因，后者只需说还要等多久。
     */
    skipped?: boolean
    /** 跳过时要等多久，仅 skipped 时有值 */
    retryAfterMs?: number
    /** 跳过的成因：站点限流 / 本地退避 / 刚抓过 */
    reason?: 'rate_limited' | 'backoff' | 'interval'
  }[]
  /** 汇总，省得界面自己加起来 */
  inserted: number
  updated: number
}

export interface InvokeContract {
  /** 内置服务登录态与账号：只读本机，不发网络请求，离线也必须可用 */
  'auth:status': {
    req: void
    res: AuthStatus
  }
  /**
   * 登录 / 注册走请求-响应而不是单向通知。
   *
   * 失败是常规分支（账号已被占用、密码错误、被限流），界面要按 code 定位到字段，
   * 单向通道只能靠事件回推错误，多一个状态机且容易和并发提交打架。
   */
  'auth:login': {
    req: { account: string; password: string }
    res: AuthOutcome
  }
  'auth:register': {
    req: { account: string; password: string }
    res: AuthOutcome
  }
  /** 退出当前设备：撤销服务端会话并清掉本机 refresh */
  'auth:logout': {
    req: void
    res: AuthStatus
  }
  /** 额度快照：需要登录态，失败时返回 null 由界面降级展示 */
  'auth:quota': {
    req: void
    res: AuthQuota | null
  }

  /* ------------------------------------------------------------ 用户中心 */

  /** 当前账号资料 + 本次会话。需要网络，失败返回 null */
  'account:me': {
    req: void
    res: AccountDetail | null
  }
  /** 绑定/换绑邮箱、语言、时区 */
  'account:update': {
    req: AccountPatch
    res: AccountActionResult
  }
  /** 登录设备列表 */
  'account:sessions': {
    req: void
    res: AccountSession[] | null
  }
  /** 撤销指定设备（不含当前设备，当前设备走登出） */
  'account:revoke-session': {
    req: { sid: string }
    res: AccountActionResult
  }
  /**
   * 退出所有设备：服务端撤销全部会话并让令牌版本自增，成功后本机清空会话。
   *
   * 失败不静默清本地：那样用户以为所有设备都退了，实际服务端会话还活着。
   */
  'account:logout-all': {
    req: void
    res: AccountActionResult
  }
  /** 提交邮箱验证码 */
  'account:verify-email': {
    req: { code: string }
    res: AccountActionResult
  }
  /** 重发验证码，服务端 60 秒一次 */
  'account:resend-email': {
    req: void
    res: AccountActionResult
  }
  /** 注销账号：服务端软删并撤销全部会话，成功后本机清空会话 */
  'account:delete': {
    req: void
    res: AccountActionResult
  }
  'settings:get-llm': {
    req: void
    res: LlmSettings
  }
  'settings:set-llm': {
    req: LlmSettingsPatch
    res: LlmSettings
  }
  /**
   * 试连模型接口：主进程真的发一个最小请求。
   *
   * 必须在主进程发——Key 只在这一侧解密，渲染层拿不到明文；
   * 也顺便绕开渲染进程的跨域限制。
   */
  'settings:test-llm': {
    req: { baseUrl: string; apiKey?: string; configId?: string }
    res: LlmProbeResult
  }
  /** 分场景下拉用：读取自带接口实际提供的模型名，Key 只在主进程解密 */
  'settings:list-llm-models': {
    req: { configId?: string; baseUrl?: string; apiKey?: string }
    res: LlmModelsResult
  }
  'app:info': {
    req: void
    res: AppInfo
  }
  /** 网络代理：设备级配置，密码只以「设过没有」回给界面 */
  'settings:get-proxies': {
    req: void
    res: ProxySettings
  }
  'settings:set-proxies': {
    req: ProxySettingsPatch
    res: ProxySettings
  }
  /** 逐条测连通性：未保存的表单也能测，密码为空时沿用已存的那条 */
  'settings:test-proxy': {
    req: ProxyConfigInput
    res: ProxyProbeResult
  }

  /**
   * 外部渠道连接。连接码与令牌只在主进程出现，渲染层拿到的只有「连没连」。
   * 新增渠道走同一组通道，不需要为每个站点再开一对 IPC。
   */
  'source:connection-status': {
    req: { sourceId: string }
    res: SourceConnectionStatus
  }
  'source:connect': {
    req: { sourceId: string; code: string }
    res: SourceConnectResult
  }
  'source:disconnect': {
    req: { sourceId: string }
    res: SourceConnectionStatus
  }
  /**
   * 导出文本文件（CSV / JSON / .ics）。
   *
   * 选路径在主进程弹系统对话框，渲染层只交内容与建议文件名：
   * 渲染进程拿不到绝对路径，也不该自己写盘。
   */
  'file:save-text': {
    req: { name: string; content: string }
    res: SaveResult
  }
  /** 备份数据库：用 VACUUM INTO 落一份一致的副本，不停服务、不复制 WAL */
  'file:backup-db': {
    req: void
    res: SaveResult
  }
  /** 在访达 / 资源管理器里打开数据目录 */
  'shell:open-data-dir': {
    req: void
    res: boolean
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
   * 选一份简历文件交给服务端分析，成功后结果落到本机缓存。
   *
   * 文件选择在主进程弹系统对话框：渲染层拿不到绝对路径，也不该读盘。
   * 分析本身要几十秒，进度经 `resume:progress` 事件推送，界面据此显示阶段。
   */
  'resume:analyze': {
    req: { candidateId: string; force?: boolean }
    res: ResumeAnalyzeOutcome
  }
  /** 读本机缓存的分析结果；没有则回 null，界面提示去上传 */
  'resume:analysis': {
    req: { candidateId: string }
    res: ResumeAnalysis | null
  }
  /**
   * 岗位解析入队。
   *
   * 只入队、不等待：解析一条要走模型或规则抽取，等它返回再让界面刷新，
   * 就成了「批量跑完才更新」。状态变化经 `db:changed` 推送，界面自己重读。
   */
  'job:analyze': {
    req: { jobIds: string[] }
    res: JobAnalyzeEnqueueResult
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
  /**
   * 新建档案。
   *
   * res 里多带一个新 id：界面建完要把简历上传入口对准这个人，
   * 只回 LoadResult 就得靠比对新旧列表猜 id。校验不过回 null。
   */
  'db:create-candidate': {
    req: { query: ViewQuery; draft: CandidateDraft }
    res: { result: LoadResult; id: string } | null
  }
  'db:reset': {
    req: ViewQuery
    res: LoadResult
  }
  /**
   * 立即抓取渠道。
   *
   * 不传 sourceId 表示跑所有启用的渠道。返回的是本轮统计而不是整份视图，
   * 界面拿它显示「新发现 N 条」，随后自己再拉一次当前页即可——采集可能跑几十秒，
   * 让它顺带回传视图会让一个请求承担两件不同的事。
   */
  'source:refresh': {
    req: { sourceId?: string }
    res: SourceRefreshResult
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
  /**
   * 打开调试面板。处理器只在带测试面板的构建里注册，正式包里顶栏也不渲染这个按钮；
   * 通道放在契约里是为了让渲染层仍走统一的 IPC 入口，而不是在组件里裸发字符串。
   */
  'testlab:open': void
  /** 引导或设置里选择内置模型时，请求主进程打开登录浮层 */
  'auth:open': void
  /** 不登录、改用自带 Key：关掉浮层并切到自定义配置 */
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
  /** 模型配置已保存：顶栏据此刷新「内置 / 自带接口」指示器 */
  'llm:changed': LlmSettings
  /**
   * 登录态变化（目前只有登出会用）。
   *
   * 与 auth:done 分开：那个事件表示「用户做完了选择」，会驱动引导推进或
   * 模式切换；登出只是身份没了，不该让界面误以为用户改选了自定义接口。
   */
  'auth:changed': AuthStatus
  /** 主进程请渲染层打开登录浮层（引导或设置里选「内置」时） */
  'auth:show': void
  /** 存储迁移进度：切换期间持续推送，界面据此显示阶段与条数 */
  'storage:progress': MigrationProgress
  /**
   * 简历分析阶段。
   *
   * 一次分析要经历读盘、上传、等模型三段，加起来几十秒。
   * 没有进度的话界面只能干转，用户不知道是在等他还是在等网络。
   */
  'resume:progress': { candidateId: string; phase: ResumeAnalyzePhase }
  /**
   * 业务数据变了。
   *
   * 只发版本号，不发数据本身：一条岗位解析完成和一次批量归档，对界面的含义
   * 都是「你手上那份快照过期了」，让渲染层按自己的查询条件重读即可。
   * 只带 revision 还能天然去重——本窗口自己发起的写操作已经拿到新快照，
   * 收到不大于本地版本的事件就直接忽略。
   */
  'db:changed': { revision: number }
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

/**
 * 导出结果。
 *
 * 用户点「取消」是正常分支，不该报错弹窗，所以和失败分开：
 * 界面只对 `error` 提示，`canceled` 静默返回。
 */
export type SaveResult =
  | { ok: true; path: string }
  | { ok: false; code: 'canceled' | 'error'; message?: string }

export type ThemeMode = 'system' | 'light' | 'dark'

export type LlmMode = 'built-in' | 'custom'

/**
 * 本机登录态。
 *
 * 只读本机持久化的会话快照，不探网络：离线、服务端挂了、令牌过期，
 * 这一份都应该照常返回，界面据此决定「显示头像」还是「提示登录」。
 * 令牌是否还有效由第一次真实请求的结果来暴露。
 */
export type AuthStatus = {
  signedIn: boolean
  /** 登录账号（用户名），也是界面上唯一的显示名；未登录为空串 */
  account: string
  /** 绑定的邮箱，注册时可不填；未绑定或未登录为空串 */
  email: string
  userId: string | null
  emailVerified: boolean
  plan: string
}

/**
 * 额度与费率快照，来自 `GET /me/quota`。
 *
 * 余额制：`grantedTokens` 是累计获得（初始额度 + 充值），
 * `remainingTokens` 是当前余额。没有周期、没有重置，扣到 0 即停。
 */
export type AuthQuota = {
  plan: string
  grantedTokens: number
  usedTokens: number
  remainingTokens: number
  dailyUsed: number
  dailyLimit: number
  rates: Array<{ model: string; inputCentsPerMTok: number; outputCentsPerMTok: number }>
}

/**
 * 账号侧失败原因。
 *
 * 前半段与服务端错误码逐字对齐，客户端只认这些码，
 * 不解析 message；后半段是传输层自己产生的，服务端不会返回。
 */
export type AuthErrorCode =
  | 'invalid_account'
  | 'invalid_email'
  | 'weak_password'
  | 'account_taken'
  | 'email_taken'
  | 'invalid_credentials'
  | 'too_many_attempts'
  | 'invalid_body'
  | 'rate_limited'
  | 'offline'
  | 'server'
  | 'version_too_low'
  /** 用户中心：邮箱验证码与验证状态 */
  | 'invalid_code'
  | 'code_expired'
  | 'resend_too_soon'
  | 'email_missing'

/** 校验失败时对应的表单字段，界面据此把错误标到输入框下 */
export type AuthField = 'account' | 'email' | 'password' | 'code'

/** 登录 / 注册结果：失败不抛异常，走同一个返回类型 */
export type AuthOutcome =
  | { ok: true; status: AuthStatus }
  | { ok: false; code: AuthErrorCode; field?: AuthField }

/**
 * 用户中心的一次账号资料。
 *
 * 与 `AuthStatus` 分开：那个是「本机缓存的登录态」，离线也要能显示；
 * 这里是服务端的实时资料，用来绑邮箱、看注册时间与登录设备，
 * 读不到就让界面显示「暂时读不到」，不拿旧值冒充。
 */
export type AccountDetail = {
  id: string
  /** 登录账号，不可改；界面上也直接拿它当显示名 */
  account: string
  /** 未绑定为空串 */
  email: string
  emailVerified: boolean
  locale: string
  timezone: string
  plan: string
  /** ISO 8601 */
  createdAt: string
  /** 本次会话：界面用它标出「当前设备」与令牌到期时间 */
  session: { sid: string; deviceId: string; issuedAt: string; expiresAt: string }
}

/** 可改的资料字段。只传要改的那几项，缺省表示不动 */
export type AccountPatch = {
  email?: string
  locale?: 'zh-CN' | 'en'
  timezone?: string
}

/** 一台已登录设备 */
export type AccountSession = {
  sid: string
  deviceId: string
  deviceName: string
  platform: string
  /** 最后一次活动时间，ISO 8601 */
  lastSeenAt: string
  current: boolean
}

/** 账号侧写操作的结果：与 AuthOutcome 同构，失败也带字段定位 */
export type AccountActionResult =
  | { ok: true }
  | { ok: false; code: AuthErrorCode; field?: AuthField }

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

/**
 * 试连结果。
 *
 * 真的发一次最小请求，而不是只校验 URL 写法——写错域名、Key 过期、
 * 接口不是 OpenAI 协议，这些都只有发出去才知道。
 * 失败按原因分档，界面据此给出能照着改的提示。
 */
export type LlmProbeResult = {
  ok: boolean
  /** auth = Key 被拒，not_found = 地址对但路径不对，network = 连不上 */
  code: 'ok' | 'auth' | 'not_found' | 'network' | 'error'
  /** HTTP 状态码；连不上时为 0 */
  status: number
  latencyMs: number
  /** 命中的接口路径，便于用户确认打到了哪里 */
  endpoint: string
  /** 失败时的原始说明，截断到一行 */
  message?: string
  /** 成功时顺带回传的模型名，省得界面为下拉再打一次 /models */
  models?: string[]
}

/** 自带接口的模型清单。失败也带原因，界面据此给出「重试」而不是空下拉 */
export type LlmModelsResult = {
  ok: boolean
  code: LlmProbeResult['code']
  models: string[]
  status: number
  endpoint: string
  message?: string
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
