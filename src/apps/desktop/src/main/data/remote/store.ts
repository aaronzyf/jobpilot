import { StoreError, type StorePort, type ViewQuery } from '@core'
import { viewSearch, type ApiClient } from './client'

/**
 * 云端实现：服务端多租户库。
 *
 * 与本地实现的差别只在「数据在哪」：这一层把端口调用翻译成一组资源请求，
 * 服务端返回的仍是同一套读模型（ViewSnapshot / ResumeView …），所以调用层
 * 拿到的形状与本地模式完全一致，界面不需要知道现在是哪一种。
 *
 * 一个刻意的取舍：读模型在服务端组装，而不是把原始行拉回来本地拼。
 * 拉原始行意味着岗位页要把全库岗位搬到内存再筛，metrics 与筛选计数也得在
 * 客户端重算一遍——那正好抵消了云端存储的意义。代价是服务端要维护同一套
 * 查询语义，这条一致性约束由端口类型兜住形状。
 */

const encode = encodeURIComponent

/** 查无此项返回 null，其余错误继续抛：404 不是异常，是本页的正常空态 */
async function orNull<T>(task: Promise<T>): Promise<T | null> {
  try {
    return await task
  } catch (err) {
    if (err instanceof StoreError && err.code === 'not_found') return null
    throw err
  }
}

export function createRemoteStore(client: ApiClient): StorePort {
  return {
    mode: 'cloud',

    /**
     * 云端模式暂不支持采集。
     *
     * 采集要写原文与岗位两张表，而云端数据平面的写入接口（V2 契约里的 /raw-posts 与
     * /jobs）还没实现。与其在这里拼一个半截请求，不如明确拒绝——界面会按 rejected
     * 提示「切回本地存储后再抓」。
     */
    // 云端不落采集游标：采集只在本地库上跑，见 ingestJobs
    sourceCursor: async () => null,

    ingestJobs: async () => {
      throw new StoreError('rejected', '云端存储模式下暂不支持渠道采集')
    },

    snapshot: () => client.request('GET', '/snapshot'),

    load: (query: ViewQuery) =>
      client.request('GET', `/views/${encode(query.page)}${viewSearch(query)}`),

    resume: (candidateId) =>
      orNull(client.request('GET', `/candidates/${encode(candidateId)}/resume`)),

    conversation: (conversationId) =>
      orNull(client.request('GET', `/conversations/${encode(conversationId)}`)),

    sourceConfig: (sourceId) =>
      client.request('GET', `/sources/${encode(sourceId)}/config`),

    markConversationRead: ({ query, conversationId }) =>
      client.request('POST', `/conversations/${encode(conversationId)}/read`, { query }),

    markAllRead: (query) => client.request('POST', '/conversations/read-all', { query }),

    sendMessage: ({ query, conversationId, text }) =>
      client.request('POST', `/conversations/${encode(conversationId)}/messages`, {
        query,
        text
      }),

    setInterviewStatus: ({ query, id, status }) =>
      client.request('PATCH', `/interviews/${encode(id)}`, { query, status }),

    setJobSaved: ({ query, jobId, saved }) =>
      client.request('PUT', `/jobs/${encode(jobId)}/saved`, { query, saved }),

    setApplicationStatus: ({ query, id, status }) =>
      client.request('PATCH', `/applications/${encode(id)}`, { query, status }),

    setActiveCandidate: ({ query, id }) =>
      client.request('PUT', '/profile/active-candidate', { query, id }),

    setCandidateEnabled: ({ query, id, enabled }) =>
      client.request('PATCH', `/candidates/${encode(id)}/enabled`, { query, enabled }),

    setCandidateProfile: ({ query, id, patch }) =>
      client.request('PUT', `/candidates/${encode(id)}/profile`, { query, patch }),

    /**
     * 云端模式暂不支持新建档案：服务端数据平面的候选人写入接口还没实现
     * （V2 契约里的 `POST /candidates`）。与采集一样明确拒绝，不拼半截请求。
     */
    createCandidate: async () => {
      throw new StoreError('rejected', '云端存储模式下暂不支持新建求职者')
    },

    setSourceConfig: ({ query, sourceId, values }) =>
      client.request('PUT', `/sources/${encode(sourceId)}/config`, { query, values }),

    setSourceEnabled: ({ query, sourceId, enabled }) =>
      client.request('PATCH', `/sources/${encode(sourceId)}`, { query, enabled }),

    reset: (query) => client.request('POST', '/data/reset', { query }),

    /**
     * 云端存储的匹配输入。
     *
     * 服务端还没有这个端点（V2 数据平面未做），但接口形状已经定下：
     * 除了候选人、岗位、已打分的组合，还必须回 `llmScoresToday`——
     * 每日模型额度是全局预算，交给客户端自己数会在多设备时失效。
     */
    matchInput: () => client.request('GET', '/match/input'),

    // 一轮扫描的结果整批提交：服务端写分数、更新运行摘要，回最新摘要
    saveMatchRun: ({ at, model, scores, runs }) =>
      client.request('POST', '/match-runs', { at, model, scores, runs })
  }
}
