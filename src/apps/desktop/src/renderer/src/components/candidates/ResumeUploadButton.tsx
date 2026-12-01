import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Upload } from 'lucide-react'
import type { ResumeAnalyzeErrorCode, ResumeAnalyzePhase } from '@core'
import { Button } from '@/components/ui/button'
import type { TKey } from '@/i18n'
import { useI18n } from '@/i18n'
import { useApp } from '@/lib/store'
import { resumeService } from '@/services/resume'

/**
 * 上传简历并分析。
 *
 * 这个按钮承担的是「一次几十秒的长任务」，所以三件事必须自己管：
 * 自己订阅进度（进度事件只推给发起的窗口，别人订阅不到）、自己占位防重复点击、
 * 自己把错误码翻成文案。放进页面里做会让每个用到它的页面都复制一遍这些状态。
 */

/** 取消不算错误，不给文案也不弹提示 */
const ERROR_KEY: Record<ResumeAnalyzeErrorCode, TKey | null> = {
  canceled: null,
  unauthenticated: 'resume.errUnauthenticated',
  offline: 'resume.errOffline',
  unsupported_file: 'resume.errUnsupported',
  file_too_large: 'resume.errFileTooLarge',
  parse_failed: 'resume.errParseFailed',
  empty_document: 'resume.errEmptyDocument',
  quota_exceeded: 'resume.errQuota',
  rejected: 'resume.errServer',
  server: 'resume.errServer'
}

const PHASE_KEY: Record<ResumeAnalyzePhase, TKey> = {
  reading: 'resume.phaseReading',
  uploading: 'resume.phaseUploading',
  saving: 'resume.phaseSaving'
}

export function ResumeUploadButton({
  candidateId,
  hasAnalysis,
  variant = 'primary',
  size = 'sm',
  onDone
}: {
  candidateId: string
  /** 有分析结果时按钮叫「重新分析」，否则叫「上传简历」 */
  hasAnalysis: boolean
  variant?: 'primary' | 'outline' | 'ghost'
  size?: 'xs' | 'sm' | 'md'
  onDone?: () => void
}) {
  const { analyzeResume, toast } = useApp()
  const { t } = useI18n()
  const [phase, setPhase] = useState<ResumeAnalyzePhase | null>(null)
  const busyRef = useRef(false)

  // 进度只认本档案的：同一窗口可能同时开着多个档案的预览
  useEffect(
    () =>
      resumeService.onProgress((payload) => {
        if (payload.candidateId !== candidateId) return
        setPhase(payload.phase)
      }),
    [candidateId]
  )

  const run = useCallback(
    async (force: boolean) => {
      if (busyRef.current) return
      busyRef.current = true
      setPhase('reading')
      try {
        const outcome = await analyzeResume(candidateId, force)
        if (outcome.ok) {
          toast(t(outcome.reused ? 'resume.toastReused' : 'resume.toastDone'), 'success')
          onDone?.()
        } else if (outcome.code !== 'canceled') {
          const key = ERROR_KEY[outcome.code]
          toast(t(key ?? 'resume.errServer'), 'danger')
        }
      } finally {
        busyRef.current = false
        setPhase(null)
      }
    },
    [analyzeResume, candidateId, onDone, t, toast]
  )

  if (phase) {
    return (
      <span className="flex items-center gap-1.5 text-[11px] text-fg-muted">
        <Loader2 size={12} className="animate-spin" />
        {t(PHASE_KEY[phase])}
      </span>
    )
  }

  return (
    <Button variant={variant} size={size} onClick={() => void run(hasAnalysis)}>
      <Upload size={12} />
      {t(hasAnalysis ? 'resume.reanalyze' : 'resume.upload')}
    </Button>
  )
}
