import type {
  AppSnapshot,
  ConversationView,
  JobRole,
  JobRoleOption,
  JobViewFilter,
  LoadResult,
  ResumeAnalysis,
  ResumeView,
  SidebarSnapshot,
  SourceConfigValues,
  ViewQuery,
  ViewSnapshot
} from '@core'
import { extractResumeRoles, roleKeywordGroups } from '@core'
import { wordsForCandidate } from '../../../keywords/service'
import type { DatabaseHandle } from '../index'
import {
  EMPTY_METRICS,
  candidateStatsOf,
  lastDays,
  toApplicationViews,
  toCandidateViews,
  toConversationViews,
  toInterviewViews,
  toJobAnalysisMap,
  toJobViews,
  toLlmUsageViews,
  toMatchRunViews,
  toMetrics,
  toResumeAnalysis,
  toResumeView,
  toSavedViewViews,
  toSourceViews
} from '../mappers'
import {
  countPendingApply,
  countPendingConfirm,
  countPendingInterviews,
  countUnreadMessages,
  getSetting,
  listApplicationLogs,
  listApplications,
  listAutoScores,
  listBookmarks,
  candidateApplicationRows,
  candidateInterviewRows,
  getConversation,
  getResumeAnalysis,
  getResumeDocument,
  listCandidates,
  listConversationMessages,
  listConversations,
  listInterviewers,
  listInterviews,
  listAnalyzedCandidateIds,
  listJobAnalyses,
  listJobDiscovery,
  listJobScores,
  listLlmUsage,
  listMatchRuns,
  listMessages,
  listMessagesSince,
  listResumeItems,
  listSavedViews,
  listSources,
  listSubmissions,
  sourceConfigKey,
  queryApplicationIds,
  queryConversationIds,
  queryInterviewIds,
  queryJobs
} from '../repositories'
import type { JobQuery } from '../repositories'

/**
 * 读用例层。
 *
 * 职责是「编排」：决定每个页面要取哪几组仓储数据、按什么顺序拼成读模型。
 * SQL 在仓储层，行到 View 的转换在 mapper，这里只把两者接起来。
 */

/** 所有页面共用的岗位读模型：先取行，再交给 mapper 拼分数 / 来源 / 收藏 */
function jobViews(handle: DatabaseHandle) {
  const sources = listSources(handle)
  const names = new Map(sources.map((s) => [s.id, s.name]))
  return toJobViews(
    queryJobs(handle),
    listJobScores(handle),
    listBookmarks(handle),
    names,
    toJobAnalysisMap(listJobAnalyses(handle))
  )
}

function applicationViews(handle: DatabaseHandle) {
  return toApplicationViews(listApplications(handle), listApplicationLogs(handle))
}

function conversationViews(handle: DatabaseHandle) {
  return toConversationViews(listConversations(handle), listMessages(handle))
}

function interviewViews(handle: DatabaseHandle) {
  return toInterviewViews(listInterviews(handle), listInterviewers(handle))
}

function metricsOf(handle: DatabaseHandle) {
  const from = lastDays(7)[0].getTime()
  return toMetrics(
    listJobDiscovery(handle),
    listAutoScores(handle),
    listSubmissions(handle),
    listMessagesSince(handle, from)
  )
}

/**
 * 侧栏常驻数据：未读数、待确认邀约、待投与待确认都用 COUNT 直接查库，
 * 不依赖当前页列表——角标每页都要显示，而列表切片只在对应页面下发。
 */
export function readSidebar(handle: DatabaseHandle): SidebarSnapshot {
  const stats = candidateStatsOf(
    candidateApplicationRows(handle),
    candidateInterviewRows(handle)
  )
  const candidates = toCandidateViews(
    listCandidates(handle),
    stats,
    new Set(listAnalyzedCandidateIds(handle))
  )
  const active = getSetting<string>(handle, 'active_candidate_id')
  const activeCandidateId =
    active && candidates.some((c) => c.id === active) ? active : (candidates[0]?.id ?? '')
  return {
    candidates,
    sources: toSourceViews(listSources(handle)),
    activeCandidateId,
    unreadTotal: countUnreadMessages(handle),
    pendingInterviews: countPendingInterviews(handle),
    pendingApply: countPendingApply(handle, activeCandidateId),
    pendingConfirm: countPendingConfirm(handle),
    matchRuns: toMatchRunViews(listMatchRuns(handle)),
    revision: getSetting<number>(handle, 'revision') ?? 0
  }
}

function emptyView(): ViewSnapshot {
  return {
    jobs: [],
    applications: [],
    conversations: [],
    interviews: [],
    savedViews: [],
    llmUsage: [],
    metrics: EMPTY_METRICS,
    jobRoles: []
  }
}

/**
 * 方向选项与命中数。
 *
 * 计数用「其它筛选条件 + 这一个方向」，且不受「已选方向」影响：
 * 否则选中一个方向后，别的方向会一起变成 0，数字就没参考价值了。
 */
function roleOptions(
  handle: DatabaseHandle,
  base: JobQuery,
  roles: JobRole[]
): JobRoleOption[] {
  if (roles.length === 0) return []
  const withoutRoles = { ...base, roleIds: undefined }
  return roles.map((role) => ({
    id: role.id,
    label: role.label,
    phrasings: role.phrasings,
    count: queryJobs(handle, { ...withoutRoles, roleKeywords: [role.keywords] }).length
  }))
}

/**
 * 当前求职者的岗位方向：来自简历的求职意向。
 *
 * 没有简历、或简历里没写意向时返回空数组——界面据此说明
 * 「这份简历没有解析出岗位方向」，而不是伪造几个选项。
 */
function candidateRoles(handle: DatabaseHandle, candidateId: string): JobRole[] {
  if (!candidateId) return []
  return extractResumeRoles(getResumeDocument(handle, candidateId)?.intent)
}

/** 按页面读取数据：只查当前页真正用得到的那几组 */
export function readView(handle: DatabaseHandle, query: ViewQuery): ViewSnapshot {
  const view = emptyView()
  switch (query.page) {
    case 'dashboard':
      return {
        ...view,
        jobs: jobViews(handle),
        applications: applicationViews(handle),
        conversations: conversationViews(handle),
        interviews: interviewViews(handle),
        metrics: metricsOf(handle)
      }
    case 'jobs': {
      const allJobs = jobViews(handle)
      const sources = listSources(handle)
      const names = new Map(sources.map((s) => [s.id, s.name]))
      const candidateId = query.candidateId ?? query.jobs?.candidateId ?? ''
      const roles = candidateRoles(handle, candidateId)
      /**
       * 相关度过滤放在这一层而不是渲染层：词的来源是「所有求职者的分析结果」，
       * 渲染层没有这份数据，也不该为了筛列表把整份简历拖过去。
       */
      const scopeWords =
        (query.jobs?.scope ?? 'resume') === 'all' ? [] : wordsForCandidate(handle, candidateId)
      const base = {
        ...query.jobs,
        candidateId: query.candidateId ?? query.jobs?.candidateId,
        ...(scopeWords.length ? { scopeWords } : {})
      }
      // 方向 id → 关键词组；解析不到就退化成「不按方向筛」
      const roleKeywords = roleKeywordGroups(roles, query.jobs?.roleIds)
      // 分档在页面上是内存过滤，但方向命中数要跟当前分档一致，这里补上
      const tab = query.tab && query.tab !== 'all' ? (query.tab as JobViewFilter['verdict']) : undefined
      return {
        ...view,
        jobs: toJobViews(
          queryJobs(handle, { ...base, roleKeywords }),
          listJobScores(handle),
          listBookmarks(handle),
          names,
          toJobAnalysisMap(listJobAnalyses(handle))
        ),
        jobRoles: roleOptions(handle, { ...base, verdict: tab }, roles),
        jobScope: {
          applied: scopeWords.length > 0,
          words: scopeWords.length
        },
        // 保存视图命中数按全量岗位算，不随列表筛选变化
        savedViews: toSavedViewViews(listSavedViews(handle), allJobs)
      }
    }
    case 'applications':
      return {
        ...view,
        applications: applicationViews(handle),
        jobs: jobViews(handle),
        filterIds: queryApplicationIds(handle, query)
      }
    case 'messages':
      return {
        ...view,
        conversations: conversationViews(handle),
        jobs: jobViews(handle),
        filterIds: queryConversationIds(handle, query)
      }
    case 'interviews':
      return {
        ...view,
        interviews: interviewViews(handle),
        jobs: jobViews(handle),
        filterIds: queryInterviewIds(handle, query)
      }
    case 'settings':
      return {
        ...view,
        jobs: jobViews(handle),
        applications: applicationViews(handle),
        llmUsage: toLlmUsageViews(listLlmUsage(handle))
      }
    case 'candidates':
    default:
      return view
  }
}

/** 写操作之后回传「侧栏 + 当前页」，避免界面读到过期筛选结果 */
export function readAfterWrite(handle: DatabaseHandle, query: ViewQuery): LoadResult {
  return { sidebar: readSidebar(handle), view: readView(handle, query) }
}

/**
 * 读某位求职者的简历预览。
 *
 * 与页面读模型不同：预览是「点开才读」的详情，不进任何页面的默认切片，
 * 否则每个页面都要拖着全量简历正文走。
 */
export function readResume(handle: DatabaseHandle, candidateId: string): ResumeView | null {
  const candidate = listCandidates(handle).find((c) => c.id === candidateId)
  if (!candidate) return null
  return toResumeView(
    getResumeDocument(handle, candidateId),
    listResumeItems(handle, candidateId),
    {
      file: candidate.resumeFile,
      pages: candidate.resumePages,
      updatedAt: candidate.resumeUpdatedAt
    }
  )
}

/**
 * 读某位求职者的结构化分析快照。
 *
 * 与 `readResume` 并存：那份是早期的示例数据（种子直接写进库的展示内容），
 * 这份是真实上传分析出来的结论。哪个有就展示哪个，由界面决定优先级。
 */
export function readResumeAnalysis(
  handle: DatabaseHandle,
  candidateId: string
): ResumeAnalysis | null {
  const row = getResumeAnalysis(handle, candidateId)
  return row ? toResumeAnalysis(row) : null
}

/**
 * 读单个会话。
 *
 * 面试详情切到「沟通记录」时才调用：消息正文只在这时进内存，
 * 面试页的默认切片因此不必背全部往来邮件。会话不存在返回 null，
 * 由界面说明「这场面试没有关联的沟通记录」。
 */
export function readConversation(
  handle: DatabaseHandle,
  conversationId: string
): ConversationView | null {
  const row = getConversation(handle, conversationId)
  if (!row) return null
  return toConversationViews([row], listConversationMessages(handle, conversationId))[0] ?? null
}

/** 一次读全。只给脚本 / 旧调用方用，界面已切到 readView */
export function readSnapshot(handle: DatabaseHandle): AppSnapshot {
  const jobs = jobViews(handle)
  const active = getSetting<string>(handle, 'active_candidate_id')
  const candidates = toCandidateViews(
    listCandidates(handle),
    candidateStatsOf(candidateApplicationRows(handle), candidateInterviewRows(handle)),
    new Set(listAnalyzedCandidateIds(handle))
  )
  return {
    candidates,
    jobs,
    applications: applicationViews(handle),
    sources: toSourceViews(listSources(handle)),
    conversations: conversationViews(handle),
    interviews: interviewViews(handle),
    savedViews: toSavedViewViews(listSavedViews(handle), jobs),
    llmUsage: toLlmUsageViews(listLlmUsage(handle)),
    metrics: metricsOf(handle),
    activeCandidateId:
      active && candidates.some((c) => c.id === active) ? active : (candidates[0]?.id ?? ''),
    matchRuns: toMatchRunViews(listMatchRuns(handle)),
    revision: getSetting<number>(handle, 'revision') ?? 0
  }
}

/**
 * 渠道配置值：只读键值表，不校验字段是否属于该渠道——
 * 表单声明在渲染层，主进程不认识具体字段，避免两边各维护一份。
 */
export function readSourceConfig(handle: DatabaseHandle, sourceId: string): SourceConfigValues {
  const stored = getSetting<SourceConfigValues>(handle, sourceConfigKey(sourceId))
  if (!stored || typeof stored !== 'object') return {}
  // 只回传标量，挡住历史脏数据把对象或数组带进表单
  return Object.fromEntries(
    Object.entries(stored).filter(
      ([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    )
  )
}
