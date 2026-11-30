import { useState } from 'react'
import { ArrowRight, Plug, Sparkles, X } from 'lucide-react'
import { BrandMark } from '@/components/layout/BrandMark'
import { useI18n } from '@/i18n'
import { useApp } from '@/lib/store'
import { ipc } from '@/services/ipc'
import { cn } from '@/lib/utils'

const DONE_KEY = 'jobpilot.onboarding.v1'

/** 截图脚本带 capture 参数：只抓主界面，不抓首次引导层 */
const isCapture = () => new URLSearchParams(window.location.search).get('capture') === '1'

/**
 * 首次引导只问一句：用内置还是自带。选择后关闭弹窗，跳转设置页或登录浮层完成配置。
 */
export function Onboarding() {
  const { t } = useI18n()
  const { openSettingsSection } = useApp()
  const [open, setOpen] = useState(() => !isCapture() && localStorage.getItem(DONE_KEY) !== '1')

  const close = () => {
    localStorage.setItem(DONE_KEY, '1')
    setOpen(false)
  }

  const choose = async (mode: 'built-in' | 'custom') => {
    if (mode === 'built-in') {
      // 已登录就直接切到内置模式；未登录才弹登录浮层，避免重复登录
      const auth = await ipc.call('auth:status').catch(() => ({ signedIn: false, account: '' }))
      close()
      openSettingsSection(auth.signedIn ? 'model:built-in' : 'model')
      if (!auth.signedIn) ipc.emit('auth:open')
      return
    }
    close()
    openSettingsSection('model:custom')
  }

  if (!open) return null

  const options = [
    {
      mode: 'built-in' as const,
      icon: Sparkles,
      title: t('onboarding.builtIn'),
      desc: t('onboarding.builtInDesc')
    },
    {
      mode: 'custom' as const,
      icon: Plug,
      title: t('onboarding.custom'),
      desc: t('onboarding.customDesc')
    }
  ]

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto px-4 py-8">
      <div className="fixed inset-0 bg-scrim backdrop-blur-[3px]" />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'anim-pop relative w-full max-w-[430px] overflow-hidden rounded-xl border border-line-strong',
          'bg-surface shadow-[0_24px_64px_-16px_rgba(0,0,0,0.7)]'
        )}
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <BrandMark size={16} />
          <span className="text-[12px] font-medium text-fg">{t('onboarding.title')}</span>
          <span className="rounded-full border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[9px] text-accent-strong">
            {t('onboarding.stepCount')}
          </span>
          <button
            type="button"
            onClick={close}
            title={t('onboarding.skip')}
            aria-label={t('onboarding.skip')}
            className="ml-auto flex h-6 w-6 items-center justify-center rounded text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <X size={13} />
          </button>
        </div>

        <div className="px-4 py-4">
          <h1 className="text-[14px] font-medium tracking-tight text-fg">{t('onboarding.stepTitle')}</h1>
          <p className="mt-1 text-[11px] leading-relaxed text-fg-muted">{t('onboarding.stepDesc')}</p>
          <div className="mt-3.5 space-y-2">
            {options.map(({ mode, icon: Icon, title, desc }) => (
              <button
                key={mode}
                type="button"
                onClick={() => choose(mode)}
                className="group flex w-full items-center gap-3 rounded-lg border border-line bg-surface-2/60 px-3 py-2.5 text-left transition-colors hover:border-accent/50 hover:bg-accent/[0.06]"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-accent-strong">
                  <Icon size={14} strokeWidth={1.8} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11.5px] font-medium text-fg">{title}</span>
                  <span className="mt-0.5 block text-[10px] text-fg-subtle">{desc}</span>
                </span>
                <ArrowRight
                  size={13}
                  className="shrink-0 text-fg-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-accent-strong"
                />
              </button>
            ))}
          </div>
        </div>

        <div className="border-t border-line bg-surface-2/50 px-4 py-2 text-[10px] text-fg-subtle">
          {t('onboarding.localNote')}
        </div>
      </div>
    </div>
  )
}
