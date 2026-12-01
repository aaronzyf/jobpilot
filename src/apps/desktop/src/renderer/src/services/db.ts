import type {
  AppSnapshot,
  ApplicationStatus,
  CandidateDraft,
  CandidateProfilePatch,
  ConversationView,
  InterviewStatus,
  LoadResult,
  ResumeView,
  SourceConfigValues,
  SourceRefreshResult,
  ViewQuery
} from '@core'
import { ipc } from './ipc'

/**
 * 渲染层数据服务。
 *
 * 这是 UI 侧唯一碰 IPC 的地方：store 只认这里的方法，不直接调 ipc。
 * 以后要加缓存、请求去重或换成别的传输方式，改这一层即可，页面与状态层不用动。
 */
export const dbService = {
  /**
   * 订阅数据变化。
   *
   * 主进程只推版本号，不推数据：同一轮采集可能改几十行、一次解析只改一行，
   * 对界面的含义都是「你手上那份过期了」。要不要重读、读哪一页，
   * 由收到的一方按自己的查询条件决定。
   */
  onChanged: (cb: (revision: number) => void): (() => void) =>
    ipc.on('db:changed', ({ revision }) => cb(revision)),

  /** 一次性全量快照，仅脚本 / 兼容旧调用使用 */
  snapshot: (): Promise<AppSnapshot> => ipc.call('db:snapshot'),

  /** 按页面与筛选条件读取：返回侧栏 + 当前页数据 */
  load: (query: ViewQuery): Promise<LoadResult> => ipc.call('db:load', query),

  /** 简历预览：点开某位求职者的简历时才查一次库 */
  loadResume: (candidateId: string): Promise<ResumeView | null> =>
    ipc.call('db:load-resume', { candidateId }),

  /** 单个会话：面试详情切到「沟通记录」时才查一次库 */
  loadConversation: (conversationId: string): Promise<ConversationView | null> =>
    ipc.call('db:load-conversation', { conversationId }),

  markConversationRead: (query: ViewQuery, id: string): Promise<LoadResult> =>
    ipc.call('db:mark-conversation-read', { query, id }),

  markAllRead: (query: ViewQuery): Promise<LoadResult> =>
    ipc.call('db:mark-all-read', query),

  sendMessage: (query: ViewQuery, conversationId: string, text: string): Promise<LoadResult> =>
    ipc.call('db:send-message', { query, conversationId, text }),

  setInterviewStatus: (
    query: ViewQuery,
    id: string,
    status: InterviewStatus
  ): Promise<LoadResult> => ipc.call('db:set-interview-status', { query, id, status }),

  setJobSaved: (query: ViewQuery, jobId: string, saved: boolean): Promise<LoadResult> =>
    ipc.call('db:set-job-saved', { query, jobId, saved }),

  setApplicationStatus: (
    query: ViewQuery,
    id: string,
    status: ApplicationStatus
  ): Promise<LoadResult> => ipc.call('db:set-application-status', { query, id, status }),

  setActiveCandidate: (query: ViewQuery, id: string): Promise<LoadResult> =>
    ipc.call('db:set-active-candidate', { query, id }),

  setCandidateEnabled: (query: ViewQuery, id: string, enabled: boolean): Promise<LoadResult> =>
    ipc.call('db:set-candidate-enabled', { query, id, enabled }),

  setCandidateProfile: (
    query: ViewQuery,
    id: string,
    patch: CandidateProfilePatch
  ): Promise<LoadResult> => ipc.call('db:set-candidate-profile', { query, id, patch }),

  /**
   * 新建档案。
   *
   * 返回新 id 而不只是 LoadResult：调用方建完就要把简历上传入口对准这个人，
   * 靠比对新旧候选人列表猜 id 在并发写时不可靠。校验不过主进程回 null。
   */
  createCandidate: (
    query: ViewQuery,
    draft: CandidateDraft
  ): Promise<{ result: LoadResult; id: string } | null> =>
    ipc.call('db:create-candidate', { query, draft }),

  reset: (query: ViewQuery): Promise<LoadResult> => ipc.call('db:reset', query),

  /** 渠道配置：打开表单时才读，字段键由渠道自己的声明决定 */
  getSourceConfig: (sourceId: string): Promise<SourceConfigValues> =>
    ipc.call('db:get-source-config', { sourceId }),

  saveSourceConfig: (
    query: ViewQuery,
    sourceId: string,
    values: SourceConfigValues
  ): Promise<LoadResult> => ipc.call('db:set-source-config', { query, sourceId, values }),

  setSourceEnabled: (
    query: ViewQuery,
    sourceId: string,
    enabled: boolean
  ): Promise<LoadResult> => ipc.call('db:set-source-enabled', { query, sourceId, enabled }),

  /**
   * 立即抓取渠道。
   *
   * 只返回本轮统计，不返回视图：采集可能跑几十秒，界面要的是「抓到几条」，
   * 列表数据随后自己再拉一次即可。合成一个请求会让失败时的语义变得含糊。
   */
  refreshSource: (sourceId?: string): Promise<SourceRefreshResult> =>
    ipc.call('source:refresh', sourceId ? { sourceId } : {})
}
