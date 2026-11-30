import { Dialog } from '@/components/ui/overlay'
import { Kbd } from '@/components/ui/misc'
import { useI18n } from '@/i18n'
import { navItems } from '@/lib/nav'

/**
 * 快捷键一览。
 *
 * 快捷键不看就记不住，又没有地方能查，等于没有。这里把「导航」和
 * 「全局操作」分两组列出来，条目直接从 navItems 取，加页面不用改两处。
 */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()

  const row = (keys: string[], label: string) => (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-[12px] text-fg-muted">{label}</span>
      <span className="flex shrink-0 items-center gap-1">
        {keys.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </span>
    </div>
  )

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('help.shortcutsTitle')}
      desc={t('help.shortcutsDesc')}
      width="sm"
    >
      <div className="space-y-3">
        <div>
          <div className="mb-1 text-[10px] uppercase tracking-wider text-fg-subtle">
            {t('help.navGroup')}
          </div>
          <div className="divide-y divide-line">
            {navItems.map((item) => row([`⌘${item.shortcut}`], t(item.labelKey)))}
          </div>
        </div>
        <div>
          <div className="mb-1 text-[10px] uppercase tracking-wider text-fg-subtle">
            {t('help.generalGroup')}
          </div>
          <div className="divide-y divide-line">
            {row(['⌘K'], t('help.palette'))}
            {row(['⌘/'], t('help.thisDialog'))}
            {row(['Esc'], t('help.closeLayer'))}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
