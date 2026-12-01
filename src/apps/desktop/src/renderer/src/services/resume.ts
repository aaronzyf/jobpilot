import type { ResumeAnalysis, ResumeAnalyzeOutcome, ResumeAnalyzePhase } from '@core'
import { ipc } from './ipc'

/**
 * 简历分析服务。
 *
 * 与 dbService 分开：那个是本地库的读写端口，这个是「一次带网络与模型的
 * 长任务」。混在一起会让「刷新页面」和「上传简历」看起来是同一类操作，
 * 而它们的失败语义完全不同。
 */
export const resumeService = {
  /** 读本机缓存的分析结果，不发网络请求 */
  analysis: (candidateId: string): Promise<ResumeAnalysis | null> =>
    ipc.call('resume:analysis', { candidateId }),

  /** 选文件 → 上传 → 分析 → 落库。用户取消返回 code='canceled' */
  analyze: (candidateId: string, force = false): Promise<ResumeAnalyzeOutcome> =>
    ipc.call('resume:analyze', { candidateId, force }),

  /** 订阅分析阶段；返回取消订阅函数 */
  onProgress: (cb: (payload: { candidateId: string; phase: ResumeAnalyzePhase }) => void) =>
    ipc.on('resume:progress', cb)
}
