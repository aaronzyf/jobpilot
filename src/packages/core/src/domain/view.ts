import type {
  ApplicationStatus,
  CommMessage,
  CommStage,
  EmploymentType,
  InterviewFormat,
  InterviewRound,
  InterviewStatus,
  RemoteType,
  Region,
  ResumeContact,
  ResumeEntryKind,
  ResumeSkillGroup,
  SubmitChannel,
  Verdict
} from './types'
import type { JobRoleOption } from './jobRoles'
import type { JobAnalysisView } from './jobAnalysis'

/**
 * 读模型（read model）。
 *
 * 表结构是写模型：列拆得细、时间戳是整数、没有冗余字段。
 * 页面需要的是一屏能直接渲染的形状：时间已经转成 ISO、统计已经聚合好、
 * 匹配分数按求职者分好组。两者之间的转换在主进程的仓储层完成，
 * 渲染层只吃这里的类型，不直接碰数据库行。
 *
 * 时间一律用 ISO 字符串：跨 IPC 传输后 Date 会退化成字符串，
 * 与其在两边各写一套还原逻辑，不如一开始就用字符串，展示时再用 Intl 格式化。
 */

export interface CandidateStats {
  applied: number
  replied: number
  pending: number
  interview: number
}

export interface CandidateView {
  id: string
  name: string
  headline: string
  years: number
  location: string
  hue: number
  resumeFile: string
  resumeUpdatedAt: string
  resumePages: number
  /** 是否已有结构化分析结果（本机缓存里有 `resume_analyses` 那一行） */
  hasAnalysis: boolean
  email: string
  smtp: { host: string; port: number; verified: boolean } | null
  /** POP3 收信配置；未配置时为 null */
  pop3: { host: string; port: number; enabled: boolean } | null
  note: string
  languages: string[]
  thresholds: { auto: number; reject: number }
  dailyCap: number
  /** 禁用后不再参与后台匹配；历史分数保留，只是不再更新 */
  enabled: boolean
  /** 从投递与面试现算，不落库 */
  stats: CandidateStats
  resumeFacts: { projects: number; experiences: number; skills: number }
}

/** 后台匹配每轮对每个启用档案的扫描摘要，按候选人 id 索引 */
export interface MatchRunView {
  at: number
  scanned: number
  added: number
}

/** 简历预览里的一条时间线记录：工作经历、项目或教育背景 */
export interface ResumeItemView {
  id: string
  kind: ResumeEntryKind
  /** 公司 / 项目 / 学校 */
  title: string
  /** 职位 */
  subtitle: string
  /** 时间区间，如 2024.01 – 2025.04 */
  period: string
  /** 技术栈 */
  stack: string
  /** 要点，逐条列出 */
  highlights: string[]
}

/**
 * 简历预览读模型。
 *
 * 文件元信息（文件名、页数、更新时间）来自候选人档案，
 * 正文与时间线来自解析结果，这里把两者拼成一屏能渲染的形状。
 */
export interface ResumeView {
  candidateId: string
  file: string
  pages: number
  updatedAt: string
  /** 个人简介 */
  profile: string
  /** 求职意向 */
  intent: string
  skills: ResumeSkillGroup[]
  contact: ResumeContact
  items: ResumeItemView[]
}

export interface JobMatchView {
  score: number
  verdict: Verdict
  reasons: { label: string; weight: number; detail: string }[]
  gaps: string[]
  /**
   * 模型为这个岗位起的展示标题（相对当前求职者）。
   *
   * 空串表示没有——本地估算的岗位、或模型这次没给。列表应退回渠道原标题，
   * 不要拼一个出来：渠道标题虽然泛，至少是原文；拼出来的假标题比重复更难辨真伪。
   */
  displayTitle: string
  /**
   * 这条分数的来源：`heuristic-v1` 是本地估算，其余是服务端模型 id。
   *
   * 界面上必须能区分，否则「本地 70 分」和「模型 70 分」看起来一样，
   * 而两者的可信度完全不同——本地根本没有读过简历正文和求职者的额外说明。
   */
  model: string
}

export interface JobView {
  id: string
  company: string
  hue: number
  title: string
  city: string
  country: string
  workMode: RemoteType
  employment: EmploymentType
  salaryText: string
  sourceId: string
  sourceName: string
  region: Region
  channel: SubmitChannel
  /** 渠道发布时间 */
  postedAt: string
  /** 距现在的小时数，排序用。由 postedAt 现算 */
  postedHours: number
  /** 候选人有打分的岗位才有；键是 candidateId */
  matches: Record<string, JobMatchView>
  tags: string[]
  jdSummary: string
  responsibilities: string[]
  requirements: string[]
  contactEmail?: string
  subjectRule?: { raw: string; template: string; example: string }
  companyMeta: { size: string; stage: string; industry: string; visa: boolean }
  applicants: number
  saved: boolean
  /**
   * 岗位解析状态与产出。
   *
   * `null` 表示还没解析过——与「解析中」区分开，界面上前者是「待解析」，
   * 后者是转圈，把两种状态都塞进一个默认值会让用户以为任务已经跑过了。
   */
  analysis: JobAnalysisView | null
}

export interface ApplicationLogView {
  at: string
  label: string
  detail: string
}

export interface ApplicationView {
  id: string
  jobId: string
  candidateId: string
  channel: SubmitChannel
  status: ApplicationStatus
  submittedAt: string
  score: number
  resumeSnapshot: string
  subject?: string
  body?: string
  to?: string
  subjectRuleOk?: boolean
  error?: string
  logs: ApplicationLogView[]
}

export interface SourceView {
  id: string
  name: string
  region: Region
  intervalMin: number
  lastRunAt: string | null
  nextRunAt: string | null
  found: number
  state: 'ok' | 'running' | 'error' | 'paused'
  auth: 'password' | 'cookie' | 'connection' | 'none'
  account: string
  enabled: boolean
  capabilities: string[]
  /**
   * 冷却截止时刻与成因。与 state 正交：state 说「上一轮结果如何」，
   * 冷却说「现在能不能再跑」。两者不合并——冷却期间 state 仍然是 error，
   * 但界面该显示「限流冷却中，还需 3 小时」而不是干巴巴的「抓取失败」。
   */
  cooldownUntil: string | null
  cooldownReason: 'rate_limited' | 'backoff' | 'interval' | null
}

export interface ConversationView {
  id: string
  jobId: string
  candidateId: string
  sourceId: string
  peer: { name: string; title: string }
  stage: CommStage
  /** 由未读消息现算：dir='in' 且 readAt 为空 */
  unread: number
  messages: CommMessage[]
}

export interface InterviewView {
  id: string
  jobId: string
  candidateId: string
  sourceId: string
  conversationId?: string
  round: InterviewRound
  roundIndex: number
  roundTotal: number
  status: InterviewStatus
  startsAt: string
  durationMin: number
  format: InterviewFormat
  place: string
  interviewers: { name: string; title: string }[]
  invitedAt: string
  replyBy: string | null
  note: string
}

export interface SavedViewView {
  id: string
  nameKey: string
  /** 命中数按 filter 现算 */
  count: number
}

export interface LlmUsageView {
  labelKey: string
  model: string
  calls: number
  /** 已格式化的金额，如 ¥1.92 */
  cost: string
}

/** 概览页图表：近 7 天的抓取 / 匹配 / 投递 */
export interface TrendPointView {
  /** 本地日期键，形如 11-25；今天的点用 'today' */
  day: string
  found: number
  matched: number
  sent: number
}

/** 近 7 天沟通量 */
export interface CommTrendPointView {
  day: string
  in: number
  out: number
}

/** 今日按小时的抓取量 */
export interface HourlyPointView {
  h: string
  n: number
}

export interface MetricsView {
  trend: TrendPointView[]
  commTrend: CommTrendPointView[]
  hourly: HourlyPointView[]
}

// ---------------------------------------------------------------- 按需读取

/** 页面标识。主进程按它决定要执行哪几组查询，不传业务文案 */
export type ViewKey =
  | 'dashboard'
  | 'jobs'
  | 'applications'
  | 'messages'
  | 'interviews'
  | 'candidates'
  | 'settings'

/** 岗位页筛选。条件在主进程落成 SQL WHERE，不再只留在渲染层内存里 */
export interface JobViewFilter {
  workModes?: RemoteType[]
  region?: 'all' | 'cn' | 'global'
  employment?: 'all' | 'fulltime' | 'contract'
  minScore?: number
  /**
   * 发布时间下界（ISO 时间点），null / 缺省表示不限。
   *
   * 传绝对时间而不是「最近 N 小时」：界面上的「今天」按本地自然日算，
   * 边界一旦在渲染层确定，这层只做比较，不必知道用户在哪个时区。
   */
  postedSince?: string
  keyword?: string
  excludeOutsource?: boolean
  visa?: boolean
  /** 按渠道筛：命中的渠道 id，空表示不限 */
  sourceIds?: string[]
  /** 按岗位方向筛：方向 id 来自简历提取结果，由主进程解析成关键词 */
  roleIds?: string[]
  /** 分数与档位依赖当前求职者，筛查时一起带上 */
  candidateId?: string
  auto?: number
  reject?: number
  verdict?: Verdict | 'all'
  /**
   * 相关度口径。缺省 `resume`：只保留被当前求职者的词抓过、
   * 或没有检索溯源但标题/标签对得上的岗位。
   *
   * `all` 是给「我确实想看看全池」用的，不是默认值——池子是多人共用的，
   * 默认全量会让每个人每天都先看到一堆别人的岗位。
   */
  scope?: 'resume' | 'all'
}

/**
 * 一次读取的查询条件。
 *
 * `tab` / `q` / `scope` 是列表页工具条的通用参数；
 * `jobs` 只给岗位页用，其余页面忽略。
 */
export interface ViewQuery {
  page: ViewKey
  candidateId?: string
  tab?: string
  q?: string
  scope?: 'all' | 'me'
  jobs?: JobViewFilter
}

/** 侧栏常驻数据：换页也要保持准确，所以不跟着页面筛选走 */
export interface SidebarSnapshot {
  candidates: CandidateView[]
  sources: SourceView[]
  activeCandidateId: string
  unreadTotal: number
  pendingInterviews: number
  /**
   * 侧栏角标：全库统计，与当前页下发什么切片无关。
   *
   * 之前角标由界面拿当前页的岗位 / 投递数组现算，切到不下载这两份数据的
   * 页面（求职者、设置）就变成 0，看上去像「待办清空了」。数字挪到主进程算，
   * 换页不再影响。
   */
  pendingApply: number
  pendingConfirm: number
  /** 后台匹配最近一轮结果；禁用档案保留旧记录，便于回看 */
  matchRuns: Record<string, MatchRunView>
  revision: number
}

/** 当前页面的数据切片。不属于本页的字段给空值 */
export interface ViewSnapshot {
  jobs: JobView[]
  applications: ApplicationView[]
  conversations: ConversationView[]
  interviews: InterviewView[]
  savedViews: SavedViewView[]
  llmUsage: LlmUsageView[]
  metrics: MetricsView
  /** 岗位方向筛选项：从当前求职者简历的求职意向里提取，带命中数 */
  jobRoles?: JobRoleOption[]
  /**
   * 岗位池的相关度过滤是否真的生效。
   *
   * 单独回传而不是让界面自己猜：简历里一个搜索词都没抽出来时，过滤层会
   * 主动放行全部岗位（否则池子直接空掉），但界面上「只看相关」是打开的，
   * 用户会以为自己看到的是筛过的结果。把实际情况说清楚比保持沉默好。
   */
  jobScope?: { applied: boolean; words: number }
  /** 列表页筛选命中的主键，页面据此收窄行；全量数组留给标签计数 */
  filterIds?: string[]
}

/** 读或写之后回传的完整结果：侧栏 + 当前页 */
export interface LoadResult {
  sidebar: SidebarSnapshot
  view: ViewSnapshot
}

/** 兼容旧调用：整份快照仍可用于一次性读取（设置页手动刷新等） */
export interface AppSnapshot {
  candidates: CandidateView[]
  jobs: JobView[]
  applications: ApplicationView[]
  sources: SourceView[]
  conversations: ConversationView[]
  interviews: InterviewView[]
  savedViews: SavedViewView[]
  llmUsage: LlmUsageView[]
  metrics: MetricsView
  /** 上次选中的求职者，存 settings 表 */
  activeCandidateId: string
  /** 后台匹配运行摘要 */
  matchRuns: Record<string, MatchRunView>
  /** 数据版本号，写操作后自增，渲染层据此判断是否需要重取 */
  revision: number
}
