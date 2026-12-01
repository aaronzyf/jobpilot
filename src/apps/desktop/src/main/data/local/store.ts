import type { StorePort } from '@core'
import type { DatabaseHandle } from './index'
import { toMatchRunViews } from './mappers'
import {
  bumpRevision,
  getSource,
  insertJobScore,
  listEnabledCandidates,
  listJobScores,
  listMatchRuns,
  listOpenJobs,
  upsertMatchRun
} from './repositories'
import * as read from './services/read.service'
import * as write from './services/write.service'
import { ingest } from './services/ingest.service'

/**
 * 本地实现：SQLite。
 *
 * 只做一件事——把端口的异步签名接到用例层的同步函数上。业务规则仍在
 * services/，SQL 仍在 repositories/，这一层不掺逻辑，将来读模型或仓储
 * 怎么改都不影响端口。
 *
 * 库里没有异步：better-sqlite3 是同步 API。包一层 Promise 的代价是一次
 * 微任务，换来调用层不必区分「本地立刻返回」和「云端要等网络」。
 */
export function createLocalStore(handle: DatabaseHandle): StorePort {
  const store: StorePort = {
    mode: 'local',

    snapshot: async () => read.readSnapshot(handle),
    load: async (query) => read.readAfterWrite(handle, query),
    resume: async (candidateId) => read.readResume(handle, candidateId),
    conversation: async (conversationId) => read.readConversation(handle, conversationId),
    sourceConfig: async (sourceId) => read.readSourceConfig(handle, sourceId),
    sourceCursor: async (sourceId) => getSource(handle, sourceId)?.cursor ?? null,

    markConversationRead: async ({ query, conversationId }) =>
      write.markRead(handle, query, conversationId),
    markAllRead: async (query) => write.markAllRead(handle, query),
    sendMessage: async ({ query, conversationId, text }) =>
      write.sendMessage(handle, query, conversationId, text),
    setInterviewStatus: async ({ query, id, status }) =>
      write.setInterview(handle, query, id, status),
    setJobSaved: async ({ query, jobId, saved }) => write.setSaved(handle, query, jobId, saved),
    setApplicationStatus: async ({ query, id, status }) =>
      write.setApplication(handle, query, id, status),
    setActiveCandidate: async ({ query, id }) => write.setActiveCandidate(handle, query, id),
    setCandidateEnabled: async ({ query, id, enabled }) =>
      write.setCandidateEnabled(handle, query, id, enabled),
    setCandidateProfile: async ({ query, id, patch }) =>
      write.setCandidateProfile(handle, query, id, patch),
    createCandidate: async ({ query, draft }) => write.createCandidate(handle, query, draft),
    setSourceConfig: async ({ query, sourceId, values }) =>
      write.setSourceConfig(handle, query, sourceId, values),
    setSourceEnabled: async ({ query, sourceId, enabled }) =>
      write.setSourceEnabled(handle, query, sourceId, enabled),
    reset: async (query) => write.resetData(handle, query),

    matchInput: async () => ({
      candidates: listEnabledCandidates(handle).map((c) => ({
        id: c.id,
        headline: c.headline,
        note: c.note,
        location: c.location,
        years: c.years,
        thresholdAuto: c.thresholdAuto,
        thresholdReject: c.thresholdReject
      })),
      jobs: listOpenJobs(handle).map((j) => ({
        id: j.id,
        company: j.company,
        title: j.title,
        city: j.city,
        workMode: j.workMode,
        tags: j.tags,
        jdSummary: j.jdSummary,
        companyVisa: j.companyVisa
      })),
      scoredKeys: listJobScores(handle).map((s) => `${s.jobId}|${s.candidateId}`)
    }),

    ingestJobs: async (input) => ingest(handle, input),

    saveMatchRun: async ({ at, model, scores, runs }) => {
      // 一轮扫描的结果整批落库：中途失败宁可整轮不算，也不要留下半轮分数
      handle.sqlite.transaction(() => {
        for (const score of scores) {
          insertJobScore(handle, {
            ...score,
            model,
            scoredAt: new Date(at)
          })
        }
        for (const [candidateId, run] of Object.entries(runs)) {
          upsertMatchRun(handle, candidateId, run.scanned, run.added)
        }
        if (scores.length > 0) bumpRevision(handle)
      })()
      return toMatchRunViews(listMatchRuns(handle))
    }
  }
  return store
}
