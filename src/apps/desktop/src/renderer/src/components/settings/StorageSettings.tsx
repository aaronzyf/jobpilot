import { useCallback, useEffect, useState } from 'react'
import { Check, Cloud, HardDrive, PlugZap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/overlay'
import type { MigrationProgress, StorageMode, StorageProbe, StorageStatus } from '@core'
import { storageService } from '@/services/storage'
import { useI18n } from '@/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import { Block, Row } from './layout'

/**
 * 存储位置。
 *
 * 两种落点只能选一个：本地库、云端多租户库。切换是整批搬家，不是双向同步，
 * 所以点之前先把「数据会往哪边走」说清楚，再让用户确认。
 */

const phaseKey = (phase: MigrationProgress['phase']) => `settings.storagePhase_${phase}` as const

export function StorageSettings() {
  const { t } = useI18n()
  const { toast } = useApp()
  const [status, setStatus] = useState<StorageStatus | null>(null)
  const [progress, setProgress] = useState<MigrationProgress | null>(null)
  const [target, setTarget] = useState<StorageMode | null>(null)
  const [probe, setProbe] = useState<StorageProbe | null>(null)
  const [probing, setProbing] = useState(false)

  const refresh = useCallback(() => {
    storageService.status().then(setStatus).catch(() => undefined)
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  // 迁移期间主进程持续推送进度；结束或失败后重读一次状态，把模式刷新过来
  useEffect(
    () =>
      storageService.onProgress((next) => {
        setProgress(next)
        if (next.phase === 'done' || next.phase === 'failed') refresh()
      }),
    [refresh]
  )

  const migrating = Boolean(
    status?.migrating || (progress && progress.phase !== 'done' && progress.phase !== 'failed')
  )

  const runSwitch = async (next: StorageMode) => {
    setTarget(null)
    setProgress(null)
    setProbe(null)
    const result = await storageService.switchTo(next)
    if (result.ok) {
      toast(t(next === 'cloud' ? 'settings.storageSwitchedCloud' : 'settings.storageSwitchedLocal'), 'success')
      refresh()
      // 数据整体换了一套，页面上的列表要重取
      window.location.reload()
    } else {
      toast(result.error, 'danger')
    }
  }

  const runProbe = async () => {
    setProbing(true)
    setProbe(await storageService.probe())
    setProbing(false)
  }

  const current = status?.mode ?? 'local'
  const direction = target === 'cloud' ? 'settings.storageMoveUp' : 'settings.storageMoveDown'

  return (
    <>
      <Block title={t('settings.storageTitle')} desc={t('settings.storageDesc')}>
        <div className="grid grid-cols-2 gap-2 px-4 pb-3">
          {(['local', 'cloud'] as StorageMode[]).map((mode) => {
            const active = current === mode
            const Icon = mode === 'local' ? HardDrive : Cloud
            return (
              <button
                key={mode}
                disabled={migrating}
                onClick={() => !active && setTarget(mode)}
                className={cn(
                  'rounded-lg border px-3 py-2.5 text-left transition-colors',
                  active
                    ? 'border-accent/60 bg-accent-soft'
                    : 'border-line bg-surface-2 hover:border-line-strong hover:bg-surface-3',
                  migrating && !active ? 'cursor-not-allowed opacity-60' : ''
                )}
              >
                <div className="flex items-center gap-1.5">
                  <Icon size={13} strokeWidth={1.8} className={active ? 'text-accent' : 'text-fg-muted'} />
                  <span className="text-[12px] font-medium text-fg">
                    {t(mode === 'local' ? 'settings.storageLocal' : 'settings.storageCloud')}
                  </span>
                  {active ? (
                    <Badge tone="accent" className="ml-auto">
                      {t('settings.storageInUse')}
                    </Badge>
                  ) : null}
                </div>
                <div className="mt-1 text-[10.5px] leading-relaxed text-fg-subtle">
                  {t(mode === 'local' ? 'settings.storageLocalDesc' : 'settings.storageCloudDesc')}
                </div>
              </button>
            )
          })}
        </div>

        {current === 'cloud' ? (
          <>
            <Row label={t('settings.storageEndpoint')} desc={status?.baseUrl}>
              <div className="flex items-center gap-1.5">
                <Badge tone={status?.signedIn ? 'success' : 'warning'} dot>
                  {t(status?.signedIn ? 'settings.storageSignedIn' : 'settings.storageSignedOut')}
                </Badge>
                <Button variant="outline" size="xs" disabled={probing} onClick={runProbe}>
                  <PlugZap size={11} />
                  {t('settings.storageProbe')}
                </Button>
              </div>
            </Row>
            {probe ? (
              <div
                className={cn(
                  'border-t border-line px-4 py-2 text-[10.5px]',
                  probe.ok ? 'text-success' : 'text-danger'
                )}
              >
                {probe.ok
                  ? t('settings.storageProbeOk', { ms: probe.latencyMs })
                  : t('settings.storageProbeFail', { msg: probe.message })}
              </div>
            ) : null}
          </>
        ) : (
          <Row label={t('settings.storageLocalHint')} desc={t('settings.storageLocalHintDesc')} />
        )}

        {migrating && progress ? (
          <div className="border-t border-line px-4 py-3">
            <div className="flex items-baseline justify-between text-[10.5px]">
              <span className="text-fg-muted">{t(phaseKey(progress.phase))}</span>
              <span className="tnum text-fg-subtle">
                {progress.total > 0 ? `${progress.done} / ${progress.total}` : ''}
              </span>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-3">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300"
                style={{
                  width: `${progress.total > 0 ? Math.min(100, (progress.done / progress.total) * 100) : 8}%`
                }}
              />
            </div>
            <div className="mt-1.5 text-[10px] text-fg-subtle">
              {t('settings.storageMigratingHint')}
            </div>
          </div>
        ) : null}
      </Block>

      <Dialog
        open={target !== null}
        onClose={() => setTarget(null)}
        title={t('settings.storageConfirmTitle')}
        desc={t(direction)}
        width="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" onClick={() => target && runSwitch(target)}>
              <Check size={12} />
              {t('settings.storageConfirm')}
            </Button>
          </>
        }
      >
        <ul className="space-y-1.5 text-[11.5px] leading-relaxed text-fg-muted">
          <li>· {t(target === 'cloud' ? 'settings.storageNoteUpload' : 'settings.storageNoteDownload')}</li>
          <li>· {t(target === 'cloud' ? 'settings.storageNoteKeepLocal' : 'settings.storageNotePurge')}</li>
          <li>· {t('settings.storageNoteOffline')}</li>
        </ul>
      </Dialog>
    </>
  )
}
