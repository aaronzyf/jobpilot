import { useEffect, useState } from 'react'
import {
  Cpu,
  Database,
  Globe,
  Info,
  RefreshCw,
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
import { NetworkSettings } from '@/components/settings/NetworkSettings'
import { SourceSettings } from '@/components/settings/SourceSettings'
import { StorageSettings } from '@/components/settings/StorageSettings'
import { Block, Row } from '@/components/settings/layout'
import { APP_VERSION } from '@/generated/version'
import { LANGS, useI18n, type TKey } from '@/i18n'
import { FONT_SCALES, FONT_SCALE_VALUES, useDisplay, type FontScale } from '@/lib/display'
import {
  applicationsCsv,
  applicationsFileName,
  jobsCsv,
  jobsFileName,
  saveText
} from '@/lib/export'
import { useApp } from '@/lib/store'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { ipc } from '@/services/ipc'
import type { AppInfo } from '@core'

type Section = 'model' | 'sources' | 'network' | 'delivery' | 'mail' | 'appearance' | 'data' | 'about'

const scaleLabelKey = (scale: FontScale): TKey =>
  `settings.displayScale${
    scale === 'x-large' ? 'XLarge' : scale.charAt(0).toUpperCase() + scale.slice(1)
  }` as TKey

const nav: { key: Section; labelKey: TKey; icon: typeof Cpu }[] = [
  { key: 'model', labelKey: 'settings.navModel', icon: Cpu },
  { key: 'sources', labelKey: 'settings.navSources', icon: Plug },
  { key: 'network', labelKey: 'settings.navNetwork', icon: Globe },
  { key: 'delivery', labelKey: 'settings.navDelivery', icon: Send },
  { key: 'mail', labelKey: 'settings.navMail', icon: Mail },
  { key: 'appearance', labelKey: 'settings.navAppearance', icon: Palette },
  { key: 'data', labelKey: 'settings.navData', icon: Database },
  { key: 'about', labelKey: 'settings.navAbout', icon: Info }
]

export function Settings() {
  const {
    toast,
    candidates,
    candidate,
    candidateId,
    jobs,
    applications,
    saveCandidateProfile,
    resetData,
    focusSettingsSection,
    clearSettingsSection
  } = useApp()
  const { theme } = useTheme()
  const { fontScale, setFontScale } = useDisplay()
  const { t, lang, setLang } = useI18n()
  const [section, setSection] = useState<Section>('model')
  const [sourceGuide, setSourceGuide] = useState(false)
  const [llmIntent, setLlmIntent] = useState<'built-in' | 'custom' | null>(null)
  /** 顶栏「修改配置」带来的自带接口 id：进设置页后直接填进表单 */
  const [llmConfigIntent, setLlmConfigIntent] = useState<string | null>(null)
  /** 侧栏点具体渠道时带来的 id：切到渠道分组后由 SourceSettings 自动展开对应表单 */
  const [sourceIntent, setSourceIntent] = useState<string | null>(null)

  /** 引导弹窗与侧栏渠道的直达：切到目标分组后立即消费意图，避免下次进设置又跳过去 */
  useEffect(() => {
    if (!focusSettingsSection) return
    const [target, mode, extra] = focusSettingsSection.split(':')
    if (nav.some((n) => n.key === target)) setSection(target as Section)
    if (target === 'model' && (mode === 'built-in' || mode === 'custom')) setLlmIntent(mode)
    if (target === 'model' && mode === 'custom' && extra) setLlmConfigIntent(extra)
    else setLlmConfigIntent(null)
    if (target === 'sources' && mode) setSourceIntent(mode)
    clearSettingsSection()
  }, [focusSettingsSection, clearSettingsSection])
  const [autoSend, setAutoSend] = useState(false)
  // 初值取当前档案，改完直接落到同一份档案上：设置页和求职者弹窗改的是同一个东西
  const [auto, setAuto] = useState(candidate.thresholds.auto)
  const [reject, setReject] = useState(candidate.thresholds.reject)
  const [cap, setCap] = useState(candidate.dailyCap)
  // 库里文件的实际位置由主进程给出，不在前端拼路径
  const [dbPath, setDbPath] = useState('')
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)

  useEffect(() => {
    void ipc.call('app:info').then((info) => {
      setAppInfo(info)
      setDbPath(`${info.dataDir}/${info.dbFile}`)
    })
  }, [])

  /**
   * 导出与备份。
   *
   * 用户点「取消」是正常操作，只在真出错时提示；成功时把落点路径带出来，
   * 否则用户点完不知道文件去哪了。
   */
  const runExport = async (
    run: () => ReturnType<typeof saveText>,
    successKey: TKey,
    failKey: TKey
  ) => {
    const result = await run()
    if (result.ok) {
      toast(t(successKey, { path: result.path }), 'success')
      return
    }
    if (result.code === 'canceled') return
    toast(t(failKey, { message: result.message ?? '' }), 'danger')
  }

  const exportJobs = () =>
    void runExport(() => saveText(jobsFileName(), jobsCsv(jobs, candidateId, t)), 'export.done', 'export.failed')

  const exportApplications = () =>
    void runExport(
      () => saveText(applicationsFileName(), applicationsCsv(applications, jobs, t)),
      'export.done',
      'export.failed'
    )

  const backupDb = () =>
    void runExport(() => ipc.call('file:backup-db'), 'export.backupDone', 'export.backupFailed')

  const openDataDir = async () => {
    const opened = await ipc.call('shell:open-data-dir')
    if (!opened) toast(t('export.openDirFailed'), 'danger')
  }

  /** 切档案时先把三个值换成新档案的，别把上一个档案的阈值带过去 */
  useEffect(() => {
    setAuto(candidate.thresholds.auto)
    setReject(candidate.thresholds.reject)
    setCap(candidate.dailyCap)
  }, [candidate.id, candidate.thresholds.auto, candidate.thresholds.reject, candidate.dailyCap])

  /**
   * 阈值与每日上限落库。
   *
   * 拖滑块会连续触发，所以要防抖；与当前档案一致时不写，
   * 否则每次进设置页都会白写一条。写的是同一份候选人档案，
   * 求职者配置弹窗改的也是它，两处不会各存一套。
   */
  useEffect(() => {
    const same =
      auto === candidate.thresholds.auto &&
      reject === candidate.thresholds.reject &&
      cap === candidate.dailyCap
    if (same) return
    const timer = window.setTimeout(() => {
      saveCandidateProfile(candidate.id, {
        name: candidate.name,
        headline: candidate.headline,
        location: candidate.location,
        languages: candidate.languages,
        note: candidate.note,
        thresholds: { auto, reject },
        dailyCap: cap,
        email: candidate.email,
        smtp: candidate.smtp,
        pop3: candidate.pop3
      })
      toast(t('settings.thresholdSaved'), 'success')
    }, 500)
    return () => window.clearTimeout(timer)
  }, [auto, reject, cap, candidate, saveCandidateProfile, t, toast])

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
              onClick={() => {
                setSection(n.key)
                // 意图是一次性的：离开分组就丢掉，回来时不再重放；
                // 否则顶栏「修改配置」进过模型页后，每次切回来都会被拉回自带接口
                if (n.key !== 'model') {
                  setLlmIntent(null)
                  setLlmConfigIntent(null)
                }
                if (n.key !== 'sources') setSourceIntent(null)
              }}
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
        {/* 渠道页是左右两栏，需要比其余分组更宽 */}
        <div
          className={cn(
            'mx-auto w-full px-5 py-4',
            section === 'sources' ? 'max-w-[1000px]' : 'max-w-[760px]'
          )}
        >
          {section === 'model' ? (
            <ModelSettings
              initialMode={llmIntent ?? undefined}
              initialConfigId={llmConfigIntent ?? undefined}
            />
          ) : null}

          {section === 'sources' ? (
            <SourceSettings
              onAddSource={() => setSourceGuide(true)}
              initialSourceId={sourceIntent ?? undefined}
              onInitialSourceHandled={() => setSourceIntent(null)}
            />
          ) : null}

          {section === 'network' ? <NetworkSettings /> : null}

          {section === 'delivery' ? (
            <div className="space-y-2.5">
              <Block
                title={t('settings.autoApplyTitle')}
                desc={t('settings.autoApplyDesc')}
                action={<Switch checked={autoSend} onChange={setAutoSend} disabled />}
              >
                <div className="mx-4 mb-3 flex items-start gap-2 rounded-md border border-line bg-surface-2 px-2.5 py-2 text-[10.5px] leading-relaxed text-fg-subtle">
                  <TriangleAlert size={11} className="mt-0.5 shrink-0" />
                  <div className="space-y-0.5">
                    <div>{t('settings.autoOffNote')}</div>
                    <div>{t('settings.autoUnavailable')}</div>
                  </div>
                </div>
                <Row label={t('settings.dailyCapTitle')} desc={t('settings.dailyCapDesc')}>
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={String(cap)}
                      onChange={(e) => {
                        const next = Number(e.target.value.replace(/\D/g, ''))
                        setCap(Number.isFinite(next) ? Math.min(999, next) : 0)
                      }}
                      className="h-7 w-16 text-right text-[11px]"
                    />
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
                  <Switch checked onChange={() => {}} disabled />
                </Row>
                <Row label={t('settings.truthCheckTitle')} desc={t('settings.truthCheckDesc')}>
                  <Switch checked onChange={() => {}} disabled />
                </Row>
                <div className="mx-4 mb-3 rounded-md border border-line bg-surface-2 px-2.5 py-2 text-[10px] leading-relaxed text-fg-subtle">
                  {t('settings.protectionFixed')}
                </div>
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
                      onClick={() => toast(t('settings.testNotAvailable'), 'warning')}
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
              <StorageSettings />
              <Block title={t('settings.localDbTitle')} desc={t('settings.localDbDesc')}>
                <Row label={t('settings.filePath')} desc={dbPath}>
                  <Button variant="ghost" size="sm" onClick={() => void openDataDir()}>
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
                  <Button variant="outline" size="sm" onClick={() => void backupDb()}>
                    {t('settings.backupNow')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void exportApplications()}>
                    {t('settings.exportApps')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void exportJobs()}>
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
