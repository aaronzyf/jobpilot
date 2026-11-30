import { useState } from 'react'
import { BrandMark } from '@/components/layout/BrandMark'
import { ModelSettings } from '@/components/settings/ModelSettings'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { useApp } from '@/lib/store'
import { ipc } from '@/services/ipc'
import { cn } from '@/lib/utils'

const DONE_KEY = 'jobpilot.onboarding.v1'

/** 截图脚本带 capture 参数：只抓主界面，不抓首次引导层 */
const isCapture = () => new URLSearchParams(window.location.search).get('capture') === '1'

/**
 * 首次启动引导。第一步配置大模型：选内置服务弹出认证窗，选自带接口就地填写并保存。
 * 完成或跳过后写入本地标记；引导层挂在 Shell 顶层，不阻塞侧栏数据读取。
 */
export function Onboarding() {
  const { t } = useI18n()
  const { toast } = useApp()
  const [open, setOpen] = useState(() => !isCapture() && localStorage.getItem(DONE_KEY) !== '1')

  const close = () => {
    localStorage.setItem(DONE_KEY, '1')
    setOpen(false)
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto px-6 py-[8vh]">
      <div className="fixed inset-0 bg-scrim backdrop-blur-[3px]" />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'anim-pop relative w-full max-w-[720px] overflow-hidden rounded-2xl border border-line-strong',
          'bg-surface shadow-[0_28px_80px_-16px_rgba(0,0,0,0.75)]'
        )}
      >
        <div className="flex items-center gap-2.5 border-b border-line px-5 py-3.5">
          <BrandMark size={19} />
          <div className="leading-tight">
            <div className="text-[13px] font-medium text-fg">{t('onboarding.title')}</div>
            <div className="mt-0.5 text-[10px] tracking-[0.12em] text-fg-subtle">
              {t('onboarding.step')}
            </div>
          </div>
          <span className="ml-auto rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] text-accent-strong">
            {t('onboarding.stepCount')}
          </span>
        </div>

        <div className="px-5 py-4">
          <h1 className="text-[16px] font-medium tracking-tight text-fg">{t('onboarding.stepTitle')}</h1>
          <p className="mt-1 text-[11.5px] leading-relaxed text-fg-muted">{t('onboarding.stepDesc')}</p>
          <div className="mt-3.5">
            <ModelSettings
              compact
              onBuiltInSelect={() => ipc.emit('auth:open')}
              onConfigured={() => {
                toast(t('onboarding.done'), 'success')
                close()
              }}
            />
          </div>
          <p className="mt-3 text-[10.5px] leading-relaxed text-fg-subtle">{t('onboarding.hint')}</p>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line bg-surface-2/60 px-5 py-2.5">
          <span className="text-[10px] text-fg-subtle">{t('onboarding.localNote')}</span>
          <Button variant="ghost" size="sm" onClick={close}>
            {t('onboarding.skip')}
          </Button>
        </div>
      </div>
    </div>
  )
}
