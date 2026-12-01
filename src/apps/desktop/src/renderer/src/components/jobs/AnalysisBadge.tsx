import type { JobAnalysisView } from '@core'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'

/**
 * 岗位解析状态的徽标。
 *
 * 默认不显示「待解析」：一次抓取几十条，整列为灰字会把真正在动的状态淹掉。
 * 列表只显示「有解析记录」的行——排队、解析中、已解析、失败，这几种才是
 * 会随时间变化的信号；一条都没解析过时用底部计数说明总量。
 */
const TONE = {
  pending: { dot: 'bg-surface-4', text: 'text-fg-subtle', key: 'jobAnalysis.pending' },
  queued: { dot: 'bg-warning', text: 'text-warning', key: 'jobAnalysis.queued' },
  running: { dot: 'bg-accent animate-pulse', text: 'text-accent', key: 'jobAnalysis.running' },
  done: { dot: 'bg-success', text: 'text-fg-subtle', key: 'jobAnalysis.done' },
  failed: { dot: 'bg-danger', text: 'text-danger', key: 'jobAnalysis.failed' }
} as const

export function AnalysisBadge({
  analysis,
  showPending = false,
  className
}: {
  analysis: JobAnalysisView | null
  /** 详情面板要显示「待解析」，否则那里会出现一块没有标题的空白 */
  showPending?: boolean
  className?: string
}) {
  const { t } = useI18n()
  if (!analysis && !showPending) return null
  const state = (analysis?.status ?? 'pending') as keyof typeof TONE
  const tone = TONE[state]
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10px] leading-4',
        tone.text,
        className
      )}
    >
      <span className={cn('h-1 w-1 rounded-full', tone.dot)} />
      {t(tone.key)}
    </span>
  )
}
