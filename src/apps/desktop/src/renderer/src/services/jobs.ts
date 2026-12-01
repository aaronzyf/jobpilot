import type { JobAnalyzeEnqueueResult } from '@core'
import { ipc } from './ipc'

/**
 * 岗位解析的渲染层入口。
 *
 * 只有「入队」一个动作：解析过程在后台跑，进度靠 `db:changed` 推送，
 * 界面不需要为它维护一份自己的任务表——那会变成第二个真相。
 */
export const jobsService = {
  analyze: (jobIds: string[]): Promise<JobAnalyzeEnqueueResult> =>
    ipc.call('job:analyze', { jobIds })
}
