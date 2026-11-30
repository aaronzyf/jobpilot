import type { StorePort } from '@core'
import type { DatabaseHandle } from './index'
import * as read from './services/read.service'
import * as write from './services/write.service'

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
    setSourceConfig: async ({ query, sourceId, values }) =>
      write.setSourceConfig(handle, query, sourceId, values),
    setSourceEnabled: async ({ query, sourceId, enabled }) =>
      write.setSourceEnabled(handle, query, sourceId, enabled),
    reset: async (query) => write.resetData(handle, query)
  }
  return store
}
