import type { ResumeAnalyzePhase } from '@core'
import { analyze, readAnalysis } from '../resume/service'
import { emit, registerInvoke } from './registry'

/**
 * 简历分析通道。
 *
 * 只做参数校验与转发：选文件、上传、落库都在 `main/resume` 里。
 * 进度事件只推给发起这次分析的窗口——同一时间只可能有一个窗口在等结果，
 * 广播给所有窗口会让别的窗口莫名其妙地出现一个进度条。
 */

export function registerResumeChannels(): void {
  registerInvoke('resume:analysis', (_e, payload) => {
    if (!payload || typeof payload.candidateId !== 'string' || !payload.candidateId) return null
    return readAnalysis(payload.candidateId)
  })

  registerInvoke('resume:analyze', (event, payload) => {
    if (!payload || typeof payload.candidateId !== 'string' || !payload.candidateId) {
      return { ok: false as const, code: 'rejected' as const, message: '缺少 candidateId' }
    }

    const candidateId = payload.candidateId
    const progress = (phase: ResumeAnalyzePhase): void => {
      if (event.sender.isDestroyed()) return
      emit(event.sender, 'resume:progress', { candidateId, phase })
    }

    return analyze({ candidateId, force: payload.force === true, onPhase: progress })
  })
}
