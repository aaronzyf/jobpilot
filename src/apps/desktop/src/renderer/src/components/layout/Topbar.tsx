import { useRef, useState } from 'react'
import { Bell, Bug, ChevronDown, ChevronRight, Cpu, Crown, Languages, Loader2, LogOut, Pencil, Plug, RefreshCw, RotateCw, Search, UserRound } from 'lucide-react'
import type { AuthQuota } from '@core'
import { PersonAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { GuideDialog } from '@/components/ui/guide'
import { Kbd } from '@/components/ui/misc'
import { MenuItem, Popover } from '@/components/ui/overlay'
import { ThemeSwitch } from '@/components/layout/ThemeSwitch'
import { LANGS, useI18n } from '@/i18n'
import { formatWait, tokenLabel } from '@/lib/meta'
import { pageInfo } from '@/lib/nav'
import { useApp } from '@/lib/store'
import { ipc } from '@/services/ipc'
import { cn } from '@/lib/utils'

export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n()

  return (
    <Popover
      className="w-[152px]"
      trigger={({ toggle }) => (
        <button
          onClick={toggle}
          title={t('topbar.language')}
          className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
        >
          <Languages size={13.5} strokeWidth={1.7} />
          <span className="text-[10.5px] font-medium tabular-nums">
            {lang === 'zh' ? '中' : 'EN'}
          </span>
        </button>
      )}
    >
      {LANGS.map((item) => (
        <MenuItem
          key={item.value}
          selected={lang === item.value}
          onClick={() => setLang(item.value)}
        >
          {item.label}
        </MenuItem>
      ))}
    </Popover>
  )
}

/**
 * 自带接口模式的顶栏入口。
 *
 * 这个模式不消费内置额度，账号面板放在这里只会误导；改成显示当前生效的
 * 配置名，悬停直接去设置页改那份配置。已登录时保留用户中心入口，
 * 否则切到自带接口后就没地方看账号和退出了。
 */
function CustomModelMenu() {
  const { llmSettings, openSettingsSection, auth, go } = useApp()
  const { t } = useI18n()

  if (llmSettings.mode !== 'custom') return null

  const active =
    llmSettings.customConfigs.find((c) => c.id === llmSettings.activeCustomId) ??
    llmSettings.customConfigs[0]
  const name = active?.name || t('topbar.customModelFallback')
  const title = `${t('topbar.customModelTitle')} · ${name}`
  const editConfig = () =>
    openSettingsSection(active ? `model:custom:${active.id}` : 'model:custom')

  return (
    <Popover
      className="w-[248px]"
      portal
      mode="hover"
      closeOnItemClick
      trigger={({ toggle, open }) => (
        <button
          data-llm-menu
          onClick={toggle}
          title={title}
          aria-label={title}
          className={cn(
            'flex h-7 max-w-[196px] items-center gap-1.5 rounded-md border bg-surface-2 pl-2 pr-2 transition-colors hover:border-accent/40',
            open ? 'border-accent/50 bg-accent/[0.06]' : 'border-line'
          )}
        >
          <Cpu size={13} strokeWidth={1.8} className="shrink-0 text-accent-strong" />
          <span className="max-w-[132px] truncate text-[11px] font-medium text-fg">{name}</span>
        </button>
      )}
    >
      <div className="flex items-center gap-2.5 px-2.5 py-2">
        <Cpu size={16} strokeWidth={1.7} className="shrink-0 text-accent-strong" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11.5px] font-medium text-fg">{name}</div>
          <div className="mt-0.5 truncate font-mono text-[9.5px] text-fg-subtle">
            {active?.baseUrl || t('topbar.customModelNoEndpoint')}
          </div>
        </div>
        <span className="shrink-0 text-[10px] text-fg-subtle">
          {t('topbar.customModelBadge')}
        </span>
      </div>

      <div className="mx-2.5 h-px bg-line" />

      <button
        data-edit-llm
        onClick={editConfig}
        className="mt-1 flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
      >
        <Pencil size={13.5} strokeWidth={1.8} className="shrink-0 text-fg-subtle" />
        <span className="min-w-0 flex-1 truncate">{t('topbar.editCustomModel')}</span>
        <ChevronRight size={12} strokeWidth={1.8} className="shrink-0 text-fg-subtle" />
      </button>
      {auth.signedIn ? (
        <button
          onClick={() => go('account')}
          className="mb-1 flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
        >
          <UserRound size={13.5} strokeWidth={1.8} className="shrink-0 text-fg-subtle" />
          <span className="min-w-0 flex-1 truncate">{t('account.userCenter')}</span>
          <span className="shrink-0 text-[10px] text-fg-subtle">
            {t('account.userCenterHint')}
          </span>
          <ChevronRight size={12} strokeWidth={1.8} className="shrink-0 text-fg-subtle" />
        </button>
      ) : null}
    </Popover>
  )
}

/**
 * 已登录才出现的账号入口：头像 + 账号，悬停展开用量面板。
 *
 * 这里放的是「这个月还能用多少」这类随时想看两眼的信息，所以做成悬停：
 * 扫一眼就移开，不会把界面留在一个人为必须点关的浮层上。
 *
 * 面板底部两行都是点击项：用户中心管「我是谁」（邮箱、设备），
 * 额度管「还能用多少」。两种问题分开入口，免得想看设备的人先撞上一屏计费。
 */
function AccountMenu() {
  const { auth, go, toast } = useApp()
  const { t, lang } = useI18n()
  const [quota, setQuota] = useState<AuthQuota | null>(null)
  const [loading, setLoading] = useState(false)
  /** 读不到时保留失败原因，但界面只显示占位符；详情放在 title 里 */
  const [failed, setFailed] = useState(false)
  /** 上次请求额度的时间：悬停会反复触发，60 秒内复用同一个结果 */
  const askedAt = useRef(0)

  /**
   * 悬停时才读额度。
   *
   * 不放在挂载时：菜单不展开就不该为它多打一次服务端，
   * 首屏也不必为一块看不见的界面等网络。
   */
  const loadQuota = async () => {
    if (Date.now() - askedAt.current < 60_000) return
    askedAt.current = Date.now()
    setLoading(true)
    setFailed(false)
    const next = await ipc.call('auth:quota').catch(() => null)
    setQuota(next)
    setFailed(next === null)
    setLoading(false)
  }

  if (!auth.signedIn) return null

  const account = auth.account
  // 没有昵称这一层了，账号就是显示名；空账号只在极早期的会话里出现
  const name = account || t('membership.accountFallback')
  const total = quota?.grantedTokens ?? 0
  const used = quota?.usedTokens ?? 0
  // 用「已用比例」画条：额度条从左往右长，比剩余条更符合直觉
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((used / total) * 100))) : 0
  // 余额制：扣到 0 就没有下一次调用，界面要说清楚是「停了」而不是「用完了」
  const exhausted = quota !== null && quota.remainingTokens <= 0

  /**
   * 退出登录。
   *
   * 主进程会先撤销服务端会话再清本地令牌，即使服务端不可达也保证本机能退出——
   * 否则用户会卡在一个怎么也退不掉的登录态里。
   */
  const signOut = async () => {
    await ipc.call('auth:logout')
    toast(t('account.signedOut'))
  }

  return (
    <Popover
      className="w-[272px]"
      portal
      mode="hover"
      closeOnItemClick
      trigger={({ toggle, open }) => (
        <button
          data-account-menu
          onClick={() => {
            toggle()
            // 点击展开也要读一次：只在悬停时拉的话，用键盘或触摸打开的面板
            // 会一直停在「额度暂时读不到」，看起来像服务端挂了
            void loadQuota()
          }}
          onMouseEnter={() => void loadQuota()}
          onFocus={() => void loadQuota()}
          title={account || t('account.menuTitle')}
          aria-label={t('account.menuTitle')}
          className={cn(
            'flex h-7 max-w-[196px] items-center gap-1.5 rounded-md border bg-surface-2 pl-1 pr-1.5 transition-colors hover:border-accent/40',
            open ? 'border-accent/50 bg-accent/[0.06]' : 'border-line'
          )}
        >
          <PersonAvatar name={name} hue={262} size={20} />
          {/* 账号最长 32 位，超出部分截断成省略号，完整值在 title 里 */}
          <span className="max-w-[132px] truncate text-[11px] font-medium text-fg">{name}</span>
          <ChevronDown
            size={11}
            strokeWidth={1.8}
            className={cn(
              'shrink-0 text-fg-subtle transition-transform',
              open ? 'rotate-180' : ''
            )}
          />
        </button>
      )}
    >
      <div className="flex items-center gap-2.5 px-2.5 py-2">
        <PersonAvatar name={name} hue={262} size={30} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11.5px] font-medium text-fg">{name}</div>
          <div className="mt-0.5 truncate text-[10px] text-fg-subtle">
            {auth.email || t('account.signedInAs')}
          </div>
        </div>
        {quota ? (
          <Badge tone="accent">
            {quota.plan === 'free' ? t('account.planFree') : quota.plan.toUpperCase()}
          </Badge>
        ) : null}
      </div>

      <div className="mx-2.5 rounded-md border border-line bg-surface px-2.5 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[10px] text-fg-subtle">{t('account.quotaRemaining')}</span>
          <span
            className={cn(
              'text-[12px] font-medium tabular-nums',
              exhausted ? 'text-danger' : 'text-fg'
            )}
          >
            {quota
              ? exhausted
                ? t('account.quotaExhausted')
                : tokenLabel(lang, quota.remainingTokens)
              : '—'}
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-4">
          <div
            className={cn(
              'h-full rounded-full',
              exhausted ? 'bg-danger' : pct >= 90 ? 'bg-warning' : 'bg-accent'
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
          <span
            className="truncate text-fg-subtle"
            title={failed && !loading ? t('account.quotaEmpty') : undefined}
          >
            {quota
              ? t('account.quotaOf', { n: tokenLabel(lang, total) })
              : loading
                ? t('account.quotaLoading')
                : '—'}
          </span>
          <span className="shrink-0 tabular-nums text-fg-subtle">
            {quota ? t('account.quotaUsed', { pct }) : ''}
          </span>
        </div>
        <div className="mt-1.5 space-y-1 border-t border-line pt-1.5">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="text-fg-subtle">{t('account.quotaDaily')}</span>
            <span className="tabular-nums text-fg-muted">
              {quota
                ? t('account.quotaTimes', { used: quota.dailyUsed, limit: quota.dailyLimit })
                : '—'}
            </span>
          </div>
        </div>
      </div>

      <div className="mx-2.5 mt-2 h-px bg-line" />

      <button
        data-account-center
        onClick={() => go('account')}
        className="mt-1 flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
      >
        <UserRound size={13.5} strokeWidth={1.8} className="shrink-0 text-fg-subtle" />
        <span className="min-w-0 flex-1 truncate">{t('account.userCenter')}</span>
        <span className="shrink-0 text-[10px] text-fg-subtle">{t('account.userCenterHint')}</span>
        <ChevronRight size={12} strokeWidth={1.8} className="shrink-0 text-fg-subtle" />
      </button>
      <button
        data-membership-link
        onClick={() => go('membership')}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
      >
        <Crown size={13.5} strokeWidth={1.8} className="shrink-0 text-accent-strong" />
        <span className="min-w-0 flex-1 truncate">{t('account.subscription')}</span>
        <span className="shrink-0 text-[10px] text-fg-subtle">{t('account.subscriptionHint')}</span>
        <ChevronRight size={12} strokeWidth={1.8} className="shrink-0 text-fg-subtle" />
      </button>
      <button
        data-sign-out
        onClick={() => void signOut()}
        className="mb-1 flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
      >
        <LogOut size={13.5} strokeWidth={1.8} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{t('account.signOut')}</span>
      </button>
    </Popover>
  )
}

export function Topbar() {
  const {
    page,
    go,
    setPaletteOpen,
    toast,
    refresh,
    openSettingsSection,
    pendingConfirm,
    refreshSource,
    llmSettings
  } = useApp()
  const { t } = useI18n()
  const [syncGuide, setSyncGuide] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const info = pageInfo[page]

  /**
   * 同步：先去抓，再决定要不要引导。
   *
   * 这个按钮以前无条件弹「还没有可用的招聘渠道」，渠道接好了照样弹，于是顶栏
   * 最显眼的入口变成了一段说明文字。现在顺序反过来：有可跑的渠道就直接跑一轮，
   * 一个都没有（回包 outcomes 为空）才弹引导——那才是引导真正有意义的时刻。
   */
  const runSync = async () => {
    if (syncing) return
    setSyncing(true)
    const result = await refreshSource()
    setSyncing(false)

    if (!result || result.outcomes.length === 0) {
      setSyncGuide(true)
      return
    }

    const skipped = result.outcomes.filter((o) => o.skipped)
    const failed = result.outcomes.filter((o) => !o.ok && !o.skipped)
    if (result.inserted + result.updated > 0) {
      toast(
        t('settings.sourceRefreshDone', { n: result.inserted, u: result.updated }),
        'success'
      )
    } else if (skipped.length > 0) {
      // 全都在冷却：说清楚还要等多久。一句「抓取失败」会让人反复点，反而拖长冷却
      const waitMs = Math.max(...skipped.map((o) => o.retryAfterMs ?? 0))
      const rateLimited = skipped.some((o) => o.reason === 'rate_limited')
      toast(
        t(rateLimited ? 'settings.sourceThrottledRateLimited' : 'settings.sourceThrottled', {
          wait: formatWait(t, waitMs)
        }),
        'warning'
      )
    } else if (failed.length > 0) {
      toast(t('settings.sourceRefreshFailed', { e: failed[0].error ?? '—' }), 'danger')
    } else {
      toast(t('settings.sourceRefreshEmpty'), 'default')
    }
  }

  return (
    <header className="drag win-inset flex h-11 shrink-0 items-center gap-3 border-b border-line px-5">
      <div className="flex min-w-0 items-baseline gap-2">
        <h1 className="shrink-0 text-[13px] font-medium">{t(info.titleKey)}</h1>
        <span className="truncate text-[11px] text-fg-subtle">{t(info.hintKey)}</span>
      </div>

      <div className="no-drag ml-auto flex items-center gap-1.5">
        <button
          onClick={() => setPaletteOpen(true)}
          className="flex h-7 w-[188px] items-center gap-2 rounded-md border border-line bg-surface-2 px-2 text-[11.5px] text-fg-subtle transition-colors hover:border-line-strong hover:text-fg-muted"
        >
          <Search size={12.5} strokeWidth={1.8} />
          <span className="flex-1 truncate text-left">{t('topbar.searchOrJump')}</span>
          <Kbd>⌘K</Kbd>
        </button>

        {/*
          铃铛只报真实待办：以前红点常亮、提示写死「待确认 3 条」，
          待办清空后依然亮着，等于把提示变成了装饰。
        */}
        <button
          onClick={() => go('applications')}
          className="relative flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
          title={
            pendingConfirm > 0
              ? t('topbar.pendingCount', { n: pendingConfirm })
              : t('topbar.pendingNone')
          }
          aria-label={
            pendingConfirm > 0
              ? t('topbar.pendingCount', { n: pendingConfirm })
              : t('topbar.pendingNone')
          }
        >
          <Bell size={14} strokeWidth={1.7} />
          {pendingConfirm > 0 ? (
            <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-warning ring-2 ring-bg" />
          ) : null}
        </button>

        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={syncing}
          onClick={() => void runSync()}
        >
          {syncing ? (
            <Loader2 size={12.5} className="animate-spin" />
          ) : (
            <RefreshCw size={12.5} strokeWidth={1.8} />
          )}
          {t(syncing ? 'settings.sourceRefreshing' : 'topbar.sync')}
        </Button>

        <button
          onClick={() => {
            refresh()
            toast(t('topbar.toastReload'), 'default')
          }}
          title={t('topbar.reload')}
          aria-label={t('topbar.reload')}
          data-reload
          className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
        >
          <RotateCw size={13.5} strokeWidth={1.7} />
        </button>

        {/* 调试面板不走生产包；SQL 日志已收进面板内，不再单列入口 */}
        {__TESTLAB__ && (
          <button
            onClick={() => ipc.emit('testlab:open')}
            title={t('topbar.testLab')}
            aria-label={t('topbar.testLab')}
            data-testlab
            className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
          >
            <Bug size={14} strokeWidth={1.7} />
          </button>
        )}

        <span className="mx-0.5 h-4 w-px bg-line" />
        <ThemeSwitch />
        <LanguageSwitch />
        <span className="mx-0.5 h-4 w-px bg-line" />
        {llmSettings.mode === 'custom' ? <CustomModelMenu /> : <AccountMenu />}
      </div>

      <GuideDialog
        open={syncGuide}
        onClose={() => setSyncGuide(false)}
        icon={Plug}
        title={t('guide.syncTitle')}
        reason={t('guide.syncReason')}
        steps={[t('guide.syncStep1'), t('guide.syncStep2')]}
        note={t('guide.syncNote')}
        actionLabel={t('guide.syncAction')}
        onAction={() => openSettingsSection('sources')}
      />
    </header>
  )
}
