import type {
  ApplicationStatus,
  CandidateDraft,
  CandidateProfilePatch,
  InterviewStatus,
  LoadResult,
  ResumeAnalysis,
  SourceConfigValues,
  ViewQuery
} from '@core'
import type { DatabaseHandle } from '../index'
import { seedIfEmpty } from '../seed'
import {
  appendOutgoingMessage,
  bumpRevision,
  clearBusinessTables,
  getSetting,
  insertCandidate,
  markAllConversationsRead,
  markConversationRead,
  setBookmark,
  setCandidateEnabled as updateCandidateEnabled,
  setSetting,
  setCandidateResume,
  setCandidateResumeFacts,
  setSourceRuntime,
  sourceConfigKey,
  updateApplicationStatus,
  updateCandidateProfile,
  upsertResumeAnalysis,
  updateInterviewStatus
} from '../repositories'
import { fromResumeAnalysis } from '../mappers'
import { readAfterWrite } from './read.service'

/**
 * 写用例层：业务规则 + 读后回传。
 *
 * 每个用例都遵循「写库 → bumpRevision → 回传当前查询」三步；
 * 仓储层只管单条 SQL，不决定版本号，也不负责刷新界面数据。
 */

/** 写完之后统一回传侧栏 + 当前页 */
function after(handle: DatabaseHandle, query: ViewQuery, mutate: () => void): LoadResult {
  mutate()
  bumpRevision(handle)
  return readAfterWrite(handle, query)
}

export function markRead(
  handle: DatabaseHandle,
  query: ViewQuery,
  conversationId: string
): LoadResult {
  return after(handle, query, () => markConversationRead(handle, conversationId))
}

export function markAllRead(handle: DatabaseHandle, query: ViewQuery): LoadResult {
  return after(handle, query, () => markAllConversationsRead(handle))
}

export function sendMessage(
  handle: DatabaseHandle,
  query: ViewQuery,
  conversationId: string,
  text: string
): LoadResult {
  return after(handle, query, () => appendOutgoingMessage(handle, conversationId, text))
}

export function setInterview(
  handle: DatabaseHandle,
  query: ViewQuery,
  id: string,
  status: InterviewStatus
): LoadResult {
  return after(handle, query, () => updateInterviewStatus(handle, id, status))
}

export function setSaved(
  handle: DatabaseHandle,
  query: ViewQuery,
  jobId: string,
  saved: boolean
): LoadResult {
  return after(handle, query, () => setBookmark(handle, jobId, saved))
}

export function setApplication(
  handle: DatabaseHandle,
  query: ViewQuery,
  id: string,
  status: ApplicationStatus
): LoadResult {
  return after(handle, query, () => updateApplicationStatus(handle, id, status))
}

/** 切换求职者：落 settings 后要用新 id 重读当前页，否则筛选还挂在旧人身上 */
export function setActiveCandidate(
  handle: DatabaseHandle,
  query: ViewQuery,
  id: string
): LoadResult {
  setSetting(handle, 'active_candidate_id', id)
  bumpRevision(handle)
  return readAfterWrite(handle, { ...query, candidateId: id })
}

/** 启用 / 禁用档案：禁用只停后台调度，历史分数保留 */
export function setCandidateEnabled(
  handle: DatabaseHandle,
  query: ViewQuery,
  id: string,
  enabled: boolean
): LoadResult {
  // 当前档案必须始终可匹配，服务层再拦一道，避免绕过 UI 的调用把它禁掉
  if (!enabled && getSetting<string>(handle, 'active_candidate_id') === id) {
    return readAfterWrite(handle, query)
  }
  return after(handle, query, () => updateCandidateEnabled(handle, id, enabled))
}

/** 保存档案配置：弹窗里的资料、阈值与邮件设置一次性落库 */
export function setCandidateProfile(
  handle: DatabaseHandle,
  query: ViewQuery,
  id: string,
  patch: CandidateProfilePatch
): LoadResult {
  return after(handle, query, () => updateCandidateProfile(handle, id, patch))
}

/** 新档案的阈值与每日上限：与演示档案同口径，进档案后都能改 */
const NEW_CANDIDATE_DEFAULTS = { thresholdAuto: 85, thresholdReject: 40, dailyCap: 12 }

/** 头像色相按姓名散列，同一个人每次建出来都是同一个颜色 */
function hueOfName(name: string): number {
  let h = 0
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360
  return h
}

/**
 * 新建档案，并立刻切成当前档案。
 *
 * 建完就切是有意的：用户点「新建」是为了马上传简历，还让他再去点一次「切换」
 * 等于把一步拆成三步。授权（SMTP/POP3）、语言、年限一律留空——这些要么等简历
 * 分析结果，要么等用户进档案填，此刻编一个默认值只会变成假数据。
 */
export function createCandidate(
  handle: DatabaseHandle,
  query: ViewQuery,
  draft: CandidateDraft
): { result: LoadResult; id: string } {
  const id = `c-${crypto.randomUUID().slice(0, 8)}`
  const now = new Date()
  insertCandidate(handle, {
    id,
    name: draft.name,
    headline: draft.headline,
    years: 0,
    location: draft.location,
    hue: hueOfName(draft.name),
    email: '',
    languages: [],
    note: draft.note,
    ...NEW_CANDIDATE_DEFAULTS,
    // 还没有简历：文件名留空，界面据此显示「未上传」，而不是显示一个点开空白的链接
    resumeFile: '',
    resumeUpdatedAt: now,
    resumePages: 0,
    archived: false,
    enabled: true,
    createdAt: now,
    updatedAt: now
  })
  setSetting(handle, 'active_candidate_id', id)
  bumpRevision(handle)
  return { result: readAfterWrite(handle, { ...query, candidateId: id }), id }
}

/**
 * 落一份简历分析快照，并回填档案抬头上的文件名与页数。
 *
 * 不回 `LoadResult`：这不是页面上的某次编辑，而是几十秒后才有结果的异步任务。
 * 调用方（IPC 通道）拿到结果后让渲染层自己 `refresh()`，避免把「刷新哪一页」
 * 这件事塞进一次上传里——上传时用户可能已经切到别的页面了。
 */
export function saveResumeAnalysis(handle: DatabaseHandle, analysis: ResumeAnalysis): void {
  upsertResumeAnalysis(handle, fromResumeAnalysis(analysis))
  setCandidateResume(handle, analysis.candidateId, {
    fileName: analysis.fileName,
    pages: analysis.pageCount,
    updatedAt: new Date(analysis.syncedAt)
  })
  setCandidateResumeFacts(handle, analysis.candidateId, {
    projects: analysis.facts.filter((f) => f.kind === 'project').length,
    experiences: analysis.facts.filter((f) => f.kind === 'experience').length,
    skills: analysis.skills.length
  })
  bumpRevision(handle)
}

/** 保存渠道配置：字段值存键值表，启用状态与刷新间隔写回渠道表本身 */
export function setSourceConfig(
  handle: DatabaseHandle,
  query: ViewQuery,
  sourceId: string,
  values: SourceConfigValues
): LoadResult {
  return after(handle, query, () => {
    setSetting(handle, sourceConfigKey(sourceId), values)
    const interval = values.intervalMin
    if (typeof interval === 'number' && interval > 0) {
      setSourceRuntime(handle, sourceId, { intervalMin: interval })
    }
  })
}

/** 列表里的启用开关：不打开表单，直接落库 */
export function setSourceEnabled(
  handle: DatabaseHandle,
  query: ViewQuery,
  sourceId: string,
  enabled: boolean
): LoadResult {
  return after(handle, query, () => setSourceRuntime(handle, sourceId, { enabled }))
}

/** 清空业务表并重新灌种子 */
export function resetData(handle: DatabaseHandle, query: ViewQuery): LoadResult {
  clearBusinessTables(handle)
  seedIfEmpty(handle)
  bumpRevision(handle)
  return readAfterWrite(handle, query)
}
