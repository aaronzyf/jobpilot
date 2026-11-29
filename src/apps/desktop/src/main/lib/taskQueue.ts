import PQueue from 'p-queue'

/**
 * 异步任务队列。
 *
 * 用途：批量提交任务时限制并发，避免几十上百个请求在同一瞬间全部发出去
 * （接 LLM 网关后尤其重要——同时打出去会直接触发限流）。
 *
 * 兼容说明：p-queue@10 是纯 ESM，主进程经 externalizeDepsPlugin 以 CJS
 * require() 加载时拿到的是 module namespace，构造器在 .default 上；
 * 而 dev 阶段 Vite 走 ESM 时拿到的就是构造器本身。这里统一收口，
 * 业务代码只需 import { createTaskQueue } 即可，不必关心运行形态。
 */
const PQueueCtor = ((PQueue as unknown as { default?: typeof PQueue }).default ??
  PQueue) as typeof PQueue

export type TaskQueue = PQueue

/** 创建限流队列。concurrency 为同时执行的最大任务数 */
export function createTaskQueue(concurrency: number): TaskQueue {
  return new PQueueCtor({ concurrency })
}
