import type {
  AppSnapshot,
  ConversationView,
  LoadResult,
  ResumeView,
  ViewQuery
} from '../domain/view'
import type {
  ApplicationStatus,
  CandidateProfilePatch,
  InterviewStatus
} from '../domain/types'
import type { SourceConfigValues } from '../source/config'

/**
 * 存储端口。
 *
 * 业务数据有两种落点：本机 SQLite，或云端多租户库。上层（IPC 通道、后台任务）
 * 只依赖这里的接口，不关心数据实际存在哪、也不认识 SQL 或 HTTP。
 *
 * 两条硬约定：
 * 1. 全部异步。本地实现内部是同步调用，也不在接口上暴露同步签名——否则
 *    调用层会顺手写成同步，换成远端实现时整片代码要重写。
 * 2. 入参用对象。写操作参数多，位置参数在主进程里被拆来拆去，很容易把
 *    「哪一个是 id、哪一个是 query」搞反，远端实现还要再拼一遍请求体。
 *
 * 设备级偏好（主题、语言、当前存储模式、模型 API Key）不属于端口：
 * 它们永远留在本机，切到云端也不该上传，见 main/settings。
 */

/** 数据落点。切换由迁移流程负责，不在这里改 */
export type StorageMode = 'local' | 'cloud'

/** 读侧：页面切片与按需详情 */
export interface StoreReader {
  /** 整份快照。只给设置页手动刷新与脚本用，界面按页取数 */
  snapshot(): Promise<AppSnapshot>
  /** 当前页的数据切片，含侧栏常驻数据 */
  load(query: ViewQuery): Promise<LoadResult>
  /** 简历预览：点开才读，不进任何页面的默认切片 */
  resume(candidateId: string): Promise<ResumeView | null>
  /** 单个会话：面试详情切到沟通记录时才读 */
  conversation(conversationId: string): Promise<ConversationView | null>
  /** 渠道配置值：键由渠道自己的表单声明，端口不认字段含义 */
  sourceConfig(sourceId: string): Promise<SourceConfigValues>
}

/**
 * 写侧。
 *
 * 每个写操作都带 `query`：写完回传「侧栏 + 当前页」，界面据此刷新，
 * 省掉一次额外的读请求。远端实现同样返回完整切片，调用层因此不必区分。
 */
export interface StoreWriter {
  markConversationRead(input: {
    query: ViewQuery
    conversationId: string
  }): Promise<LoadResult>
  markAllRead(query: ViewQuery): Promise<LoadResult>
  sendMessage(input: {
    query: ViewQuery
    conversationId: string
    text: string
  }): Promise<LoadResult>
  setInterviewStatus(input: {
    query: ViewQuery
    id: string
    status: InterviewStatus
  }): Promise<LoadResult>
  setJobSaved(input: {
    query: ViewQuery
    jobId: string
    saved: boolean
  }): Promise<LoadResult>
  setApplicationStatus(input: {
    query: ViewQuery
    id: string
    status: ApplicationStatus
  }): Promise<LoadResult>
  setActiveCandidate(input: { query: ViewQuery; id: string }): Promise<LoadResult>
  setCandidateEnabled(input: {
    query: ViewQuery
    id: string
    enabled: boolean
  }): Promise<LoadResult>
  setCandidateProfile(input: {
    query: ViewQuery
    id: string
    patch: CandidateProfilePatch
  }): Promise<LoadResult>
  setSourceConfig(input: {
    query: ViewQuery
    sourceId: string
    values: SourceConfigValues
  }): Promise<LoadResult>
  setSourceEnabled(input: {
    query: ViewQuery
    sourceId: string
    enabled: boolean
  }): Promise<LoadResult>
  /** 清空业务数据并重灌示例数据。远端实现只在调试环境开放 */
  reset(query: ViewQuery): Promise<LoadResult>
}

/** 端口本身：读写合一，外加一个只读的落点标记，供状态栏与设置页展示 */
export interface StorePort extends StoreReader, StoreWriter {
  readonly mode: StorageMode
}

/**
 * 端口错误码。
 *
 * 换实现要能报同一种错：本地库可能 `not_found`，云端可能 `unauthenticated`
 * 或 `offline`，界面按码分派提示，不解析 message 文本。
 */
export type StoreErrorCode =
  | 'unauthenticated'
  | 'offline'
  | 'not_found'
  | 'conflict'
  | 'rejected'
  | 'server'

export class StoreError extends Error {
  readonly code: StoreErrorCode
  /** 是否为暂时性错误：界面可提示重试，不必把用户踢回登录 */
  readonly retryable: boolean

  constructor(code: StoreErrorCode, message: string, retryable = false) {
    super(message)
    this.name = 'StoreError'
    this.code = code
    this.retryable = retryable
  }
}

export const isStoreError = (value: unknown): value is StoreError =>
  value instanceof StoreError
