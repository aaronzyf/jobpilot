import type {
  AppSnapshot,
  ConversationView,
  LoadResult,
  MatchRunView,
  ResumeView,
  ViewQuery
} from '../domain/view'
import type {
  ApplicationStatus,
  CandidateDraft,
  CandidateProfilePatch,
  InterviewStatus,
  NormalizedJob,
  RawSourcePost,
  RemoteType,
  Verdict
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

/**
 * 后台匹配的输入。
 *
 * 单独定义窄类型而不是复用 View：算分只看得懂这几个字段，给它整份读模型
 * 会让「哪些字段参与打分」变得含糊，也不利于远端只传必要列。
 */
export interface MatchCandidate {
  id: string
  headline: string
  /**
   * 求职者的额外说明。**只有模型看得懂它**——本地启发式刻意不读，
   * 因为「薪资不低于 25K」「不投外包」这类自然语言不是关键词匹配能覆盖的，
   * 用 `includes` 去猜只会得出看似有理由的错误结论。
   */
  note: string
  location: string
  years: number
  thresholdAuto: number
  thresholdReject: number
  /**
   * 服务端已抽取入库的简历 id。没有它就是没上传过简历，
   * 无法让模型基于事实打分，只能留在本地初筛。
   */
  documentId: string | null
}

export interface MatchJob {
  id: string
  company: string
  title: string
  city: string
  workMode: RemoteType
  tags: string[]
  /**
   * 渠道列表页里那句摘要（DeJob 120 字、V2EX 260 字）。
   *
   * 只给本地初筛和界面用。**不要拿它当模型输入**：这点长度连完整 JD 的
   * 开头都装不满，模型拿它判断技术栈与年限等于靠猜。
   */
  jdSummary: string
  /**
   * JD 全文。模型评估与生成展示标题都读它。
   *
   * 与 `jdSummary` 并存而不是替换：摘要短、适合本地初筛与列表预览，
   * 全文贵、只在真正要花额度时才送进模型。空串表示证据层没有原文
   * （种子数据、手工添加的岗位），调用方应退回 `jdSummary`。
   */
  description: string
  /**
   * 薪资原文。必须带上：求职者的额外说明里最常写的就是薪资底线，
   * 而模型要判断「25K 够不够」得先看见岗位写的是什么。
   */
  salaryText: string
}

/** 一条待写入的分数。并发算出来的结果先攒着，最后一并落库 */
export interface MatchScoreDraft {
  jobId: string
  candidateId: string
  score: number
  verdict: Verdict
  reasons: { label: string; weight: number; detail: string }[]
  gaps: string[]
  /**
   * 模型给的展示标题；空/缺省表示没有，界面退回渠道原标题。
   *
   * 与 `model` 分开：模型可能拒答这一项而其余部分正常，那时分数仍是模型算的，
   * 只是没有标题可用，不该因此把整条降级成本地估算。
   */
  displayTitle?: string
  /**
   * 这条分数的来源。缺省表示跟随整轮的 `model`。
   *
   * 需要逐条区分是因为一轮里两种算法并存：本地初筛直接否决的岗位不花额度，
   * 过了初筛的才交给模型。界面要能说清某个分数是「模型算的」还是「本地估算」，
   * 否则用户没法判断该不该信它。
   */
  model?: string
}

/** 单个档案这一轮的扫描摘要 */
export interface MatchRunDraft {
  scanned: number
  added: number
}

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
  /**
   * 渠道的抓取游标（上次见到的最后一条）。
   *
   * 单独开一个读方法而不是塞进快照：采集任务在后台跑，拿整份快照只为读一个字符串
   * 会把岗位页要用的全部数据也一起组装出来。
   */
  sourceCursor(sourceId: string): Promise<string | null>
  /**
   * 后台匹配的输入：启用中的档案、在架岗位、以及已打过分的主键对。
   * 分数是本地算的（将来换 LLM 也由客户端发起），所以读输入与写结果都要经端口。
   */
  matchInput(): Promise<{
    candidates: MatchCandidate[]
    jobs: MatchJob[]
    /** `jobId|candidateId`，用来跳过已经算过的组合 */
    scoredKeys: string[]
    /**
     * 今天已经花额度算过的条数。
     *
     * 由存储层自己数，不放在引擎的内存里：重启、切页、多窗口都不该让
     * 上限复位——按内存计数的话，用户重启一次就能突破每日预算。
     */
    llmScoresToday: number
  }>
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
  /**
   * 新建档案并切成当前档案。
   *
   * 除 `LoadResult` 之外多回一个 id：调用方紧接着要打开这个人的简历上传入口，
   * 靠「比对新旧 candidates 数组差集」猜新 id 在并发写场景下会猜错。
   */
  createCandidate(input: {
    query: ViewQuery
    draft: CandidateDraft
  }): Promise<{ result: LoadResult; id: string }>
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
  /**
   * 写回一轮匹配结果：分数与运行摘要一起提交。
   *
   * 一次提交而不是逐条写：远端模式下每条一个请求会把一轮扫描放大成几百次往返，
   * 也让「这一轮跑完了」这件事没有明确边界。返回值是最新的运行摘要，
   * 直接用于推给界面。
   */
  saveMatchRun(input: {
    at: number
    model: string
    scores: MatchScoreDraft[]
    runs: Record<string, MatchRunDraft>
  }): Promise<Record<string, MatchRunView>>
  /**
   * 写入一轮采集结果。
   *
   * 整轮一次提交而不是逐条写：一次抓取通常是几十条，逐条一个请求会把一轮变成
   * 几十次往返，中途失败还会留下「抓了一半」的状态，游标该不该前移说不清。
   */
  ingestJobs(input: IngestInput): Promise<IngestResult>
}

/** 端口本身：读写合一，外加一个只读的落点标记，供状态栏与设置页展示 */
/** 一轮采集的产物。原文与抽取结果一起提交，避免半轮数据落库 */
export interface IngestInput {
  sourceId: string
  jobs: NormalizedJob[]
  raws: RawSourcePost[]
  /** 本轮时间；同时作为原文的 fetchedAt 与渠道的 lastRunAt */
  at: number
  /** 本轮之后的游标，通常是本轮见到的最小 externalId 之前的位置 */
  cursor?: string
  /**
   * 本轮用的检索词。
   *
   * 带上它之后，这批岗位会记下「是被哪个词抓回来的」，选人时据此反查；
   * 同时累加该词的实测效果（返回多少条、其中多少条标题真的命中）。
   * 没带表示这轮是整节点拉（渠道不支持检索），岗位就没有检索溯源。
   */
  probe?: IngestProbe
}

/** 一轮检索的凭据：用了什么词，效果如何 */
export interface IngestProbe {
  /** 归一化后的词，与关键词表同一个键 */
  word: string
  /** 本轮返回的岗位里，标题或标签真正命中该词的条数 */
  titled: number
  /** 本轮该词的断点。与渠道游标分开存：带词之后返回序列换了 */
  cursor: string | null
}

export interface IngestResult {
  inserted: number
  /** 已存在但内容有变化（薪资改了、帖子被编辑过）的条数 */
  updated: number
  /** 已存在且内容一致，本次什么都没写 */
  unchanged: number
  /** 本轮结束后的游标，界面与下一轮都用它 */
  cursor: string | null
}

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
