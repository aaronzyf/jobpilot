import { useEffect, useState, type ReactNode } from 'react'
import {
  Cpu,
  Database,
  Info,
  RefreshCw,
  KeyRound,
  Languages,
  Mail,
  Palette,
  Plug,
  Send,
  ShieldCheck,
  TriangleAlert,
  Type
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/form'
import { GuideDialog } from '@/components/ui/guide'
import { Switch } from '@/components/ui/switch'
import { ThemeChoices } from '@/components/layout/ThemeSwitch'
import { ModelSettings } from '@/components/settings/ModelSettings'
import { APP_VERSION } from '@/generated/version'
import { LANGS, useI18n, type TKey } from '@/i18n'
import { FONT_SCALES, FONT_SCALE_VALUES, useDisplay, type FontScale } from '@/lib/display'
import { authMeta, relativeLabel, sourceStateMeta } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { ipc } from '@/services/ipc'
import type { AppInfo } from '@core'

type Section = 'model' | 'sources' | 'delivery' | 'mail' | 'appearance' | 'data' | 'about'

const scaleLabelKey = (scale: FontScale): TKey =>
  `settings.displayScale${
    scale === 'x-large' ? 'XLarge' : scale.charAt(0).toUpperCase() + scale.slice(1)
  }` as TKey

const nav: { key: Section; labelKey: TKey; icon: typeof Cpu }[] = [
  { key: 'model', labelKey: 'settings.navModel', icon: Cpu },
  { key: 'sources', labelKey: 'settings.navSources', icon: Plug },
  { key: 'delivery', labelKey: 'settings.navDelivery', icon: Send },
  { key: 'mail', labelKey: 'settings.navMail', icon: Mail },
  { key: 'appearance', labelKey: 'settings.navAppearance', icon: Palette },
  { key: 'data', labelKey: 'settings.navData', icon: Database },
  { key: 'about', labelKey: 'settings.navAbout', icon: Info }
]

function Row({
  label,
  desc,
  children
}: {
  label: ReactNode
  desc?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] text-fg">{label}</div>
        {desc ? <div className="mt-0.5 text-[10.5px] leading-relaxed text-fg-subtle">{desc}</div> : null}
      </div>
      {children ? <div className="shrink-0">{children}</div> : null}
    </div>
  )
}

function Block({
  title,
  desc,
  action,
  children
}: {
  title: string
  desc?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <Card>
      <div className="flex items-start justify-between gap-3 px-4 pb-2.5 pt-3">
        <div>
          <div className="text-[12.5px] font-medium">{title}</div>
          {desc ? <div className="mt-0.5 text-[10.5px] text-fg-subtle">{desc}</div> : null}
        </div>
        {action}
      </div>
      {children}
    </Card>
  )
}

export function Settings() {
  const {
    toast,
    candidates,
    sources,
    jobs,
    applications,
    resetData,
    focusSettingsSection,
    clearSettingsSection
  } = useApp()
  const { theme } = useTheme()
  const { fontScale, setFontScale } = useDisplay()
  const { t, lang, setLang } = useI18n()
  const [section, setSection] = useState<Section>('model')
  const [sourceGuide, setSourceGuide] = useState(false)
  const [customIntent, setCustomIntent] = useState(false)

  /** 引导弹窗的直达按钮：切到目标分组后立即消费意图，避免下次进设置又跳过去 */
  useEffect(() => {
    if (!focusSettingsSection) return
    const target = focusSettingsSection.startsWith('model:')
      ? 'model'
      : focusSettingsSection
    if (nav.some((n) => n.key === target)) setSection(target as Section)
    if (focusSettingsSection === 'model:custom') setCustomIntent(true)
    clearSettingsSection()
  }, [focusSettingsSection, clearSettingsSection])
  const [autoSend, setAutoSend] = useState(false)
  const [auto, setAuto] = useState(85)
  const [reject, setReject] = useState(40)
  // 库里文件的实际位置由主进程给出，不在前端拼路径
  const [dbPath, setDbPath] = useState('')
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)

  useEffect(() => {
    void ipc.call('app:info').then((info) => {
      setAppInfo(info)
      setDbPath(`${info.dataDir}/${info.dbFile}`)
    })
  }, [])

  return (
    <div className="flex h-full min-h-0">
      <div className="w-[172px] shrink-0 border-r border-line px-2 py-3">
        <div className="mb-1 px-2 text-[10px] uppercase tracking-wider text-fg-subtle">
          {t('settings.sideTitle')}
        </div>
        {nav.map((n) => {
          const Icon = n.icon
          const active = section === n.key
          return (
            <button
              key={n.key}
              data-section={n.key}
              onClick={() => setSection(n.key)}
              className={cn(
                'flex h-7 w-full items-center gap-2 rounded-md px-2 text-[12px] transition-colors',
                active ? 'bg-surface-3 text-fg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
              )}
            >
              <Icon size={13} strokeWidth={1.7} className={active ? 'text-accent-strong' : 'text-fg-subtle'} />
              {t(n.labelKey)}
            </button>
          )
        })}
        <div className="mt-4 rounded-md border border-line bg-surface px-2.5 py-2 text-[10px] leading-relaxed text-fg-subtle">
          {t('settings.sideNote')}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="mx-auto w-full max-w-[760px] px-5 py-4">
          {section === 'model' ? (
            <ModelSettings initialMode={customIntent ? 'custom' : undefined} />
          ) : null}

          {section === 'sources' ? (
            <div className="space-y-2.5">
              <Card className="flex items-center gap-3 px-4 py-2.5">
                <Plug size={13} className="shrink-0 text-fg-subtle" />
                <div className="min-w-0 flex-1 text-[10.5px] leading-relaxed text-fg-subtle">
                  {t('settings.sourcesDesc')}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setSourceGuide(true)}
                >
                  <Plug size={11} />
                  {t('settings.addSource')}
                </Button>
              </Card>

              {sources.map((s) => {
                const meta = sourceStateMeta[s.state]
                return (
                  <Card key={s.id} className="px-4 py-3">
                    <div className="flex items-start gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12.5px] font-medium text-fg">{s.name}</span>
                          <Badge tone={s.region === 'cn' ? 'neutral' : 'accent'}>
                            {s.region === 'cn' ? t('meta.regionCn') : t('meta.regionGlobal')}
                          </Badge>
                          <Badge tone={meta.tone} dot>
                            {t(meta.labelKey)}
                          </Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-fg-subtle">
                          <span>{t('settings.authMethod', { v: t(authMeta[s.auth]) })}</span>
                          <span>{t('settings.account', { v: s.account })}</span>
                          <span>{t('settings.detailCap', { v: s.capabilities.join(' / ') })}</span>
                        </div>
                      </div>
                      <Switch
                        checked={s.state !== 'paused'}
                        onChange={(v) =>
                          toast(
                            v
                              ? t('settings.toastEnabled', { name: s.name })
                              : t('settings.toastPaused', { name: s.name }),
                            'default'
                          )
                        }
                      />
                    </div>

                    <div className="mt-2.5 flex items-end gap-2">
                      <Field label={t('settings.refresh')} className="w-[132px]">
                        <Select defaultValue={String(s.intervalMin)} className="h-7 text-[11px]">
                          <option value="15">{t('settings.every15')}</option>
                          <option value="30">{t('settings.every30')}</option>
                          <option value="60">{t('settings.every1h')}</option>
                          <option value="120">{t('settings.every2h')}</option>
                          <option value="360">{t('settings.every6h')}</option>
                        </Select>
                      </Field>
                      <Field label={t('settings.limitLabel')} className="w-[92px]">
                        <Input defaultValue="100" className="h-7 text-[11px]" />
                      </Field>
                      <div className="flex-1 pb-0.5 text-[10px] leading-relaxed text-fg-subtle">
                        {t('settings.runSummary', {
                          last: s.lastRunAt ? relativeLabel(lang, s.lastRunAt) : '—',
                          next: s.nextRunAt ? relativeLabel(lang, s.nextRunAt) : t('settings.relogin'),
                          n: s.found
                        })}
                      </div>
                      <Button
                        variant={s.state === 'error' ? 'primary' : 'outline'}
                        size="sm"
                        className="gap-1.5"
                        onClick={() =>
                          toast(
                            s.state === 'error'
                              ? t('settings.toastRelogin', { name: s.name })
                              : t('settings.toastSavedSource', { name: s.name }),
                            'success'
                          )
                        }
                      >
                        {s.state === 'error' ? <KeyRound size={11} /> : null}
                        {s.state === 'error' ? t('settings.relogin') : t('settings.config')}
                      </Button>
                    </div>
                  </Card>
                )
              })}
            </div>
          ) : null}

          {section === 'delivery' ? (
            <div className="space-y-2.5">
              <Block
                title={t('settings.autoApplyTitle')}
                desc={t('settings.autoApplyDesc')}
                action={<Switch checked={autoSend} onChange={setAutoSend} />}
              >
                <div
                  className={cn(
                    'mx-4 mb-3 flex items-start gap-2 rounded-md border px-2.5 py-2 text-[10.5px] leading-relaxed',
                    autoSend
                      ? 'border-warning/30 bg-warning/8 text-warning/90'
                      : 'border-line bg-surface-2 text-fg-subtle'
                  )}
                >
                  <TriangleAlert size={11} className="mt-0.5 shrink-0" />
                  {autoSend ? t('settings.autoOnNote') : t('settings.autoOffNote')}
                </div>
                <Row label={t('settings.dailyCapTitle')} desc={t('settings.dailyCapDesc')}>
                  <div className="flex items-center gap-1.5">
                    <Input defaultValue="30" className="h-7 w-16 text-right text-[11px]" />
                    <span className="text-[10.5px] text-fg-subtle">{t('settings.perChannel')}</span>
                  </div>
                </Row>
                <Row label={t('settings.windowTitle')} desc={t('settings.windowDesc')}>
                  <Select defaultValue="work" className="h-7 w-[168px] text-[11px]">
                    <option value="work">{t('settings.windowWork')}</option>
                    <option value="morning">{t('settings.windowMorning')}</option>
                    <option value="any">{t('settings.windowAny')}</option>
                  </Select>
                </Row>
                <Row
                  label={t('settings.subjectCheckTitle')}
                  desc={t('settings.subjectCheckDesc')}
                >
                  <Switch
                    checked
                    onChange={() => toast(t('settings.protectionLocked'), 'warning')}
                  />
                </Row>
                <Row label={t('settings.truthCheckTitle')} desc={t('settings.truthCheckDesc')}>
                  <Switch
                    checked
                    onChange={() => toast(t('settings.protectionLocked'), 'warning')}
                  />
                </Row>
              </Block>

              <Block
                title={t('settings.defaultThresholdTitle')}
                desc={t('settings.defaultThresholdDesc')}
              >
                <div className="space-y-3 border-t border-line px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="w-[92px] shrink-0 text-[11px] text-fg-muted">
                      {t('candidates.auto')}
                    </span>
                    <input
                      type="range"
                      min={reject + 5}
                      max={99}
                      value={auto}
                      onChange={(e) => setAuto(Number(e.target.value))}
                      className="flex-1"
                    />
                    <span className="tnum w-7 text-right text-[11.5px] text-accent">{auto}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="w-[92px] shrink-0 text-[11px] text-fg-muted">
                      {t('candidates.reject')}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={auto - 5}
                      value={reject}
                      onChange={(e) => setReject(Number(e.target.value))}
                      className="flex-1"
                    />
                    <span className="tnum w-7 text-right text-[11.5px] text-warning">{reject}</span>
                  </div>
                  <div className="ml-[104px] flex h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div className="bg-soft-bar-hover" style={{ width: `${reject}%` }} />
                    <div className="bg-warning/70" style={{ width: `${auto - reject}%` }} />
                    <div className="bg-accent/80" style={{ width: `${100 - auto}%` }} />
                  </div>
                  <div className="ml-[104px] flex justify-between text-[9.5px] text-fg-subtle">
                    <span>{t('settings.distribLow')}</span>
                    <span>{t('settings.distribMid')}</span>
                    <span>{t('settings.distribHigh')}</span>
                  </div>
                </div>
              </Block>
            </div>
          ) : null}

          {section === 'mail' ? (
            <div className="space-y-2.5">
              <Card className="flex items-start gap-2 px-3.5 py-2.5">
                <ShieldCheck size={12} className="mt-0.5 shrink-0 text-fg-subtle" />
                <div className="text-[10.5px] leading-relaxed text-fg-subtle">
                  {t('settings.mailNote')}
                </div>
              </Card>

              {candidates.map((c) => (
                <Card key={c.id} className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] text-fg">{c.name}</span>
                    {c.smtp ? (
                      <Badge tone={c.smtp.verified ? 'success' : 'warning'} dot>
                        {c.smtp.verified ? t('settings.smtpVerified') : t('settings.smtpUnverified')}
                      </Badge>
                    ) : (
                      <Badge tone="danger" dot>
                        {t('common.notConfigured')}
                      </Badge>
                    )}
                    <span className="ml-auto text-[10px] text-fg-subtle">
                      {t('settings.sentToday', { sent: c.stats.applied, cap: c.dailyCap })}
                    </span>
                  </div>

                  <div className="mt-2 grid grid-cols-[1.4fr_0.8fr_0.7fr] gap-2">
                    <Field label={t('settings.smtpServer')}>
                      <Input
                        defaultValue={c.smtp?.host ?? ''}
                        placeholder="smtp.example.com"
                        className="h-7 text-[11px]"
                      />
                    </Field>
                    <Field label={t('settings.port')}>
                      <Input
                        defaultValue={c.smtp ? String(c.smtp.port) : '465'}
                        className="h-7 text-[11px]"
                      />
                    </Field>
                    <Field label={t('settings.encryption')}>
                      <Select defaultValue="ssl" className="h-7 text-[11px]">
                        <option value="ssl">SSL</option>
                        <option value="starttls">STARTTLS</option>
                      </Select>
                    </Field>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Field label={t('settings.fromAddress')}>
                      <Input defaultValue={c.email} className="h-7 text-[11px]" />
                    </Field>
                    <Field label={t('settings.authCode')} hint={t('settings.authCodeHint')}>
                      <Input
                        type="password"
                        defaultValue={c.smtp ? '••••••••••••' : ''}
                        placeholder={t('common.notConfigured')}
                        className="h-7 text-[11px]"
                      />
                    </Field>
                  </div>
                  <div className="mt-2.5 flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      disabled={!c.smtp}
                      onClick={() => toast(t('settings.toastTest', { email: c.email }), 'success')}
                    >
                      <Send size={11} />
                      {t('settings.sendTest')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toast(t('settings.toastSaved'), 'success')}
                    >
                      {t('common.save')}
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          ) : null}

          {section === 'appearance' ? (
            <div className="space-y-2.5">
              <Block title={t('settings.appearanceTitle')} desc={t('settings.appearanceDesc')}>
                <ThemeChoices />
                <div className="flex items-start gap-2 border-t border-line px-4 py-2.5">
                  <Palette size={11} className="mt-0.5 shrink-0 text-fg-subtle" />
                  <div className="text-[10.5px] leading-relaxed text-fg-subtle">
                    <div className="text-fg-muted">
                      {t('settings.appearanceEffective', {
                        v: t(theme === 'light' ? 'theme.light' : 'theme.dark')
                      })}
                    </div>
                    <div className="mt-0.5">{t('settings.appearanceNote')}</div>
                  </div>
                </div>
                <div className="border-t border-line px-4 py-3">
                  <div className="flex items-center gap-2 text-[12px] text-fg">
                    <Languages size={12} className="text-fg-subtle" />
                    {t('settings.displayLangTitle')}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-fg-subtle">
                    {t('settings.displayLangDesc')}
                  </div>
                  <div className="mt-3 flex gap-2">
                    {LANGS.map((item) => (
                      <Button
                        key={item.value}
                        variant={lang === item.value ? 'primary' : 'outline'}
                        size="sm"
                        aria-pressed={lang === item.value}
                        onClick={() => setLang(item.value)}
                      >
                        {item.label}
                      </Button>
                    ))}
                  </div>
                  <div className="mt-2.5 text-[10.5px] leading-relaxed text-fg-subtle">
                    <div className="text-fg-muted">
                      {t('settings.displayLangCurrent', {
                        v: LANGS.find((item) => item.value === lang)?.label ?? ''
                      })}
                    </div>
                    <div className="mt-0.5">{t('settings.displayNote')}</div>
                  </div>
                </div>
                <div className="border-t border-line px-4 py-3">
                  <div className="flex items-center gap-2 text-[12px] text-fg">
                    <Type size={12} className="text-fg-subtle" />
                    {t('settings.displayFontTitle')}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-fg-subtle">
                    {t('settings.displayFontDesc')}
                  </div>
                  <div className="mt-3 flex gap-2">
                    {FONT_SCALES.map((scale) => (
                      <Button
                        key={scale}
                        variant={fontScale === scale ? 'primary' : 'outline'}
                        size="sm"
                        aria-pressed={fontScale === scale}
                        onClick={() => setFontScale(scale)}
                      >
                        {t(scaleLabelKey(scale))}
                      </Button>
                    ))}
                  </div>
                  <div className="mt-2.5 text-[10.5px] leading-relaxed text-fg-subtle">
                    <div className="text-fg-muted">
                      {t('settings.displayCurrent', {
                        v: t(scaleLabelKey(fontScale)),
                        pct: Math.round(FONT_SCALE_VALUES[fontScale] * 100)
                      })}
                    </div>
                    <div className="mt-0.5">{t('settings.displayNote')}</div>
                  </div>
                </div>
              </Block>
            </div>
          ) : null}

          {section === 'data' ? (
            <div className="space-y-2.5">
              <Block title={t('settings.localDbTitle')} desc={t('settings.localDbDesc')}>
                <Row label={t('settings.filePath')} desc={dbPath}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => toast(t('settings.toastOpenDir'), 'default')}
                  >
                    {t('settings.openDir')}
                  </Button>
                </Row>
                <Row label={t('settings.sizeTitle')} desc={t('settings.sizeDesc')}>
                  <span className="tnum text-[11px] text-fg-muted">
                    {t('settings.dataCounts', { jobs: jobs.length, apps: applications.length })}
                  </span>
                </Row>
                <Row label={t('settings.resetSeed')} desc={t('settings.resetSeedDesc')}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      resetData()
                      toast(t('settings.toastReset'), 'success')
                    }}
                  >
                    {t('settings.resetSeed')}
                  </Button>
                </Row>
                <Row label={t('settings.retentionTitle')} desc={t('settings.retentionDesc')}>
                  <Select defaultValue="90" className="h-7 w-[120px] text-[11px]">
                    <option value="30">{t('settings.days30')}</option>
                    <option value="90">{t('settings.days90')}</option>
                    <option value="180">{t('settings.days180')}</option>
                    <option value="0">{t('settings.forever')}</option>
                  </Select>
                </Row>
              </Block>

              <Block title={t('settings.backupTitle')} desc={t('settings.backupDesc')}>
                <div className="flex gap-1.5 border-t border-line px-4 py-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => toast(t('settings.toastBackup'), 'success')}
                  >
                    {t('settings.backupNow')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => toast(t('settings.toastExportApps'), 'success')}
                  >
                    {t('settings.exportApps')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => toast(t('settings.toastExportJobs'), 'success')}
                  >
                    {t('settings.exportJobs')}
                  </Button>
                </div>
              </Block>

              <Card className="px-4 py-3">
                <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-medium">
                  <ShieldCheck size={12} className="text-fg-subtle" />
                  {t('settings.privacy')}
                </div>
                <ul className="space-y-1 text-[10.5px] leading-relaxed text-fg-subtle">
                  <li>· {t('settings.privacy1')}</li>
                  <li>· {t('settings.privacy2')}</li>
                  <li>· {t('settings.privacy3')}</li>
                </ul>
              </Card>
            </div>
          ) : null}

          {section === 'about' ? (
            <div className="space-y-2.5">
              <Card className="overflow-hidden">
                <div className="flex items-center gap-3 px-4 py-4">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-b from-accent-strong to-accent text-lg font-semibold text-white shadow-sm">
                    j
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-medium text-fg">jobpilot</div>
                    <div className="mt-0.5 text-[10.5px] text-fg-subtle">{t('settings.aboutDescription')}</div>
                  </div>
                  <Badge tone="accent">v{appInfo?.version ?? APP_VERSION}</Badge>
                </div>
                <div className="border-t border-line px-4 py-3 text-[10.5px] leading-relaxed text-fg-subtle">
                  {t('settings.aboutLocalFirst')}
                </div>
              </Card>

              <Block title={t('settings.aboutAppInfo')}>
                <Row label={t('settings.aboutVersion')}>
                  <span className="font-mono text-[11px] text-fg-muted">{appInfo?.version ?? APP_VERSION}</span>
                </Row>
                <Row label={t('settings.aboutPlatform')}>
                  <span className="text-[11px] text-fg-muted">
                    {appInfo?.platform === 'darwin'
                      ? 'macOS'
                      : appInfo?.platform === 'win32'
                        ? 'Windows'
                        : appInfo?.platform === 'linux'
                          ? 'Linux'
                          : '—'}
                  </span>
                </Row>
                <Row label={t('settings.aboutElectron')}>
                  <span className="font-mono text-[11px] text-fg-muted">{appInfo?.electron ?? '—'}</span>
                </Row>
              </Block>

              <Block title={t('settings.aboutUpdates')} desc={t('settings.aboutUpdatesDesc')}>
                <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
                  <span className="text-[10.5px] text-fg-subtle">{t('settings.aboutUpdatesPending')}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => toast(t('settings.aboutUpdatesPending'), 'default')}
                  >
                    <RefreshCw size={11} />
                    {t('settings.checkUpdates')}
                  </Button>
                </div>
              </Block>
            </div>
          ) : null}
        </div>
      </div>

      <GuideDialog
        open={sourceGuide}
        onClose={() => setSourceGuide(false)}
        icon={Plug}
        title={t('guide.sourceTitle')}
        reason={t('guide.sourceReason')}
        steps={[t('guide.sourceStep1'), t('guide.sourceStep2'), t('guide.sourceStep3')]}
        note={t('guide.sourceNote')}
        actionLabel={t('guide.sourceAction')}
        onAction={() => setSection('sources')}
      />
    </div>
  )
}
