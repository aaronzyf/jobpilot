import { Database, RefreshCw } from 'lucide-react'
import { APP_VERSION } from '@/generated/version'
import { useI18n } from '@/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

/** 应用状态栏：横跨窗口底部，承载后台匹配、渠道同步与本地数据状态 */
export function StatusBar() {
  const { candidates, sources } = useApp()
  const { t } = useI18n()
  const enabled = candidates.filter((c) => c.enabled).length
  const running = sources.filter((s) => s.state === 'running').length

  return (
    <footer className="flex h-7 shrink-0 select-none items-center gap-2 border-t border-line bg-surface-2 px-3 text-[10px] text-fg-subtle">
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          className={cn(
            'h-1.5 w-1.5 shrink-0 rounded-full',
            enabled > 0 ? 'animate-pulse bg-success' : 'bg-fg-subtle'
          )}
        />
        <span className="truncate">
          {enabled > 0
            ? t('statusBar.matching', { n: enabled })
            : t('statusBar.matchingPaused')}
        </span>
      </span>

      {running > 0 ? (
        <span className="flex shrink-0 items-center gap-1 border-l border-line pl-2">
          <RefreshCw size={9.5} strokeWidth={1.8} className="animate-spin" />
          {t('statusBar.syncing', { n: running })}
        </span>
      ) : null}

      <span className="ml-auto flex shrink-0 items-center gap-3">
        <span className="flex items-center gap-1">
          <Database size={9.5} strokeWidth={1.8} />
          {t('statusBar.localData')}
        </span>
        <span className="tnum">v{APP_VERSION}</span>
      </span>
    </footer>
  )
}
