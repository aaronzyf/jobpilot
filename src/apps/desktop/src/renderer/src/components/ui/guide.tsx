import { CircleHelp, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/overlay'
import { useT } from '@/i18n'

/**
 * 阻断引导弹窗。用于「卡住了，需要告诉用户下一步怎么做」的场景：
 * 标题说清卡在哪，原因一句话，步骤编号列出，主按钮直接把用户送到能解决问题的地方。
 * 与 toast 的区别：toast 只报结果，引导弹窗必须给出可执行的下一步。
 */
export function GuideDialog({
  open,
  onClose,
  icon: Icon = CircleHelp,
  title,
  reason,
  steps,
  note,
  actionLabel,
  onAction
}: {
  open: boolean
  onClose: () => void
  icon?: LucideIcon
  title: string
  reason?: string
  /** 已经翻译好的步骤文案，组件只负责编号与排版 */
  steps: string[]
  note?: string
  actionLabel?: string
  onAction?: () => void
}) {
  const t = useT()

  return (
    <Dialog
      open={open}
      onClose={onClose}
      width="sm"
      title={
        <span className="flex items-center gap-2">
          <Icon size={14} className="shrink-0 text-accent-strong" />
          {title}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('common.later')}
          </Button>
          {actionLabel && onAction ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                onClose()
                onAction()
              }}
            >
              {actionLabel}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-3">
        {reason ? <p className="text-[11.5px] leading-relaxed text-fg-muted">{reason}</p> : null}
        {steps.length > 0 ? (
          <ol className="space-y-2">
            {steps.map((step, i) => (
              <li key={step} className="flex items-start gap-2.5">
                <span className="mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/10 text-[10px] font-medium text-accent-strong">
                  {i + 1}
                </span>
                <span className="text-[11.5px] leading-relaxed text-fg">{step}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {note ? (
          <p className="rounded-md border border-line bg-surface-2/60 px-2.5 py-2 text-[10.5px] leading-relaxed text-fg-subtle">
            {note}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}
