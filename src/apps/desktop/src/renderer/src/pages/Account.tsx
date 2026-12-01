import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Check,
  Fingerprint,
  LogOut,
  Mail,
  Monitor,
  RefreshCw,
  ShieldAlert,
  UserRound
} from 'lucide-react'
import type { AccountDetail, AccountSession, AuthQuota } from '@core'
import { PersonAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/form'
import { useI18n } from '@/i18n'
import { authErrorKey } from '@/lib/authErrors'
import { relativeLabel, tokenLabel, dateLineLabel } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { ipc } from '@/services/ipc'
import { cn } from '@/lib/utils'

/** 与服务端同一套写法，只挡明显不合法；最终裁决在服务端 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_RE = /^\d{6}$/
/** 服务端的重发窗口是 60 秒，界面跟着倒计时，避免白跑一次 resend_too_soon */
const RESEND_SECONDS = 60

/** darwin-arm64 → macOS。平台标识只用来给人看，取第一段就够了 */
function platformLabel(platform: string): string {
  const head = platform.split('-')[0]
  if (head === 'darwin') return 'macOS'
  if (head === 'win32' || head === 'windows') return 'Windows'
  if (head === 'linux') return 'Linux'
  return platform || '—'
}

/**
 * 「最后活跃」只能是过去。
 *
 * 两件事要一起处理：服务端与本机时钟差几秒会出现「1 分钟后活跃」，
 * 而相对时间格式化又把「不到一分钟」舍成 ±1，所以夹到至少一分钟前，
 * 文案才稳定落在「1 分钟前」这一侧。
 */
function pastIso(iso: string): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return iso
  return new Date(Math.min(Date.now() - 60_000, at)).toISOString()
}

/**
 * 用户中心。
 *
 * 这一页管的是「这个账号是谁」：昵称、邮箱与验证状态、登录设备、注销。
 * 余额与单价属于额度页，不放在这里——那是另一个问题，混在一起会让
 * 想改昵称的人先撞上一屏计费信息。
 *
 * 资料来自服务端，读不到就显示占位并给重试：不拿本地会话快照冒充实时资料，
 * 否则改完昵称刷新后看到的还是旧值，用户会以为没保存成功。
 */
export function Account() {
  const { auth, go, toast } = useApp()
  const { t, lang } = useI18n()

  const [profile, setProfile] = useState<AccountDetail | null>(null)
  const [sessions, setSessions] = useState<AccountSession[] | null>(null)
  const [quota, setQuota] = useState<AuthQuota | null>(null)
  const [loading, setLoading] = useState(true)

  const [nickname, setNickname] = useState('')
  const [nameBusy, setNameBusy] = useState(false)

  const [emailEditing, setEmailEditing] = useState(false)
  const [emailDraft, setEmailDraft] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)

  const [code, setCode] = useState('')
  const [codeBusy, setCodeBusy] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  const [deleteArmed, setDeleteArmed] = useState(false)
  const [deleteDraft, setDeleteDraft] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [logoutAllArmed, setLogoutAllArmed] = useState(false)

  const [error, setError] = useState('')

  /** 资料、设备、额度是三份独立数据，一次并起来读，任一失败各自降级 */
  const load = useCallback(async () => {
    setLoading(true)
    const [me, list, q] = await Promise.all([
      ipc.call('account:me').catch(() => null),
      ipc.call('account:sessions').catch(() => null),
      ipc.call('auth:quota').catch(() => null)
    ])
    setProfile(me)
    setNickname(me?.displayName ?? '')
    setEmailDraft(me?.email ?? '')
    setSessions(list)
    setQuota(q)
    setLoading(false)
  }, [])

  // 换了账号就重读：同一页面挂着两个身份的数据没有意义
  useEffect(() => {
    void load()
  }, [load, auth.userId])

  // 重发倒计时：到 0 自动恢复按钮，不用额外状态
  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setInterval(() => setCooldown((n) => (n <= 1 ? 0 : n - 1)), 1000)
    return () => clearInterval(timer)
  }, [cooldown])

  const email = profile?.email ?? ''
  const pendingVerify = Boolean(email) && !profile?.emailVerified
  const planName = quota
    ? quota.plan === 'free'
      ? t('membership.planFree')
      : quota.plan.toUpperCase()
    : t('membership.planFree')
  const total = quota?.grantedTokens ?? 0
  const used = quota?.usedTokens ?? 0
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((used / total) * 100))) : 0
  const exhausted = quota !== null && quota.remainingTokens <= 0

  const providers = useMemo(
    () => (sessions ? [...sessions].sort((a, b) => Number(b.current) - Number(a.current)) : []),
    [sessions]
  )

  /** 写操作的统一收口：失败把服务端码翻成人话，成功由调用方决定怎么收尾 */
  const run = async (
    action: () => Promise<{ ok: true } | { ok: false; code: Parameters<typeof authErrorKey>[0] }>,
    done: () => void
  ): Promise<boolean> => {
    setError('')
    const result = await action()
    if (result.ok) {
      done()
      return true
    }
    setError(t(authErrorKey(result.code)))
    return false
  }

  const saveName = async () => {
    const next = nickname.trim()
    if (!next) {
      setError(t('userCenter.displayNameEmpty'))
      return
    }
    if (next === profile?.displayName) return
    setNameBusy(true)
    await run(
      () => ipc.call('account:update', { displayName: next }),
      () => {
        setProfile((prev) => (prev ? { ...prev, displayName: next } : prev))
        toast(t('userCenter.saved'))
      }
    )
    setNameBusy(false)
  }

  /**
   * 绑定或换绑邮箱。
   *
   * 换绑后服务端会清掉验证状态并立刻发码，所以这里不直接标「已验证」，
   * 而是重读一次资料——界面可信的永远只有服务端那一份。
   */
  const bindEmail = async () => {
    const next = emailDraft.trim()
    if (!EMAIL_RE.test(next)) {
      setError(t('auth.errInvalidEmail'))
      return
    }
    setEmailBusy(true)
    const ok = await run(
      () => ipc.call('account:update', { email: next }),
      () => {
        setEmailEditing(false)
        setCooldown(RESEND_SECONDS)
        toast(t('userCenter.emailSent', { email: next }))
      }
    )
    if (ok) await load()
    setEmailBusy(false)
  }

  const verify = async () => {
    if (!CODE_RE.test(code.trim())) {
      setError(t('auth.errInvalidCode'))
      return
    }
    setCodeBusy(true)
    const ok = await run(
      () => ipc.call('account:verify-email', { code: code.trim() }),
      () => {
        setCode('')
        toast(t('userCenter.codeVerified'))
      }
    )
    if (ok) await load()
    setCodeBusy(false)
  }

  const resend = async () => {
    if (cooldown > 0) return
    setCooldown(RESEND_SECONDS)
    await run(
      () => ipc.call('account:resend-email'),
      () => toast(t('userCenter.emailSent', { email }))
    )
  }

  const revoke = async (sid: string) => {
    const ok = await run(
      () => ipc.call('account:revoke-session', { sid }),
      () => toast(t('userCenter.sessionRevoked'))
    )
    if (ok) setSessions(await ipc.call('account:sessions').catch(() => null))
  }

  /** 退出所有设备后本机也跟着掉登录，必须离开这一页，否则挂在一个空壳上 */
  const logoutAll = async () => {
    setLogoutAllArmed(false)
    const ok = await run(
      () => ipc.call('account:logout-all'),
      () => {
        toast(t('userCenter.loggedOutAll'))
        go('dashboard')
      }
    )
    if (!ok) return
  }

  const removeAccount = async () => {
    if (deleteDraft.trim() !== profile?.account) return
    setDeleteBusy(true)
    const ok = await run(
      () => ipc.call('account:delete'),
      () => {
        toast(t('userCenter.deleted'))
        go('dashboard')
      }
    )
    setDeleteBusy(false)
    if (!ok) setDeleteArmed(false)
  }

  /**
   * 未登录时不要显示「读不到」。
   *
   * 这一页现在也有侧栏入口，未登录的人点进来看到的应当是「去登录」，
   * 而不是一句「资料暂时读不到」——那读起来像服务端出了问题。
   */
  if (!auth.signedIn) {
    return (
      <div className="grid h-full place-items-center px-6">
        <div className="max-w-[320px] text-center">
          <p className="text-[12px] leading-relaxed text-fg-muted">
            {t('userCenter.notSignedIn')}
          </p>
          <Button
            className="mt-3"
            variant="primary"
            size="sm"
            onClick={() => ipc.emit('auth:open')}
          >
            {t('userCenter.signIn')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto [scrollbar-gutter:stable]" data-account-page>
      <div className="mx-auto max-w-[920px] px-6 py-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2 text-fg-muted">
            <UserRound size={19} strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-[16px] font-medium tracking-tight text-fg">
              {t('userCenter.title')}
            </h1>
            <p className="mt-0.5 text-[11px] text-fg-muted">{t('userCenter.desc')}</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void load()}
            title={t('userCenter.reload')}
          >
            <RefreshCw size={12.5} strokeWidth={1.8} className={cn(loading && 'animate-spin')} />
            {t('userCenter.reload')}
          </Button>
        </div>

        {!profile && !loading ? (
          <p className="mt-4 rounded-md border border-line bg-surface px-3 py-2 text-[11.5px] text-fg-muted">
            {t('userCenter.notLoaded')}
          </p>
        ) : null}

        <div className="mt-5 grid grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-3">
          <div className="min-w-0 space-y-3">
            {/* ---------------------------------------------------- 个人资料 */}
            <Card>
              <CardHeader
                title={t('userCenter.profileCard')}
                subtitle={t('userCenter.profileHint')}
                action={
                  <PersonAvatar
                    name={profile?.displayName || auth.displayName || auth.account}
                    hue={262}
                    size={30}
                  />
                }
              />
              <div className="space-y-3 px-4 pb-4">
                <div className="flex items-center gap-3 rounded-md border border-line bg-surface-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[10.5px] text-fg-subtle">
                      {t('userCenter.accountLabel')}
                    </div>
                    <div className="mt-0.5 truncate text-[12.5px] font-medium text-fg">
                      @{profile?.account ?? auth.account}
                    </div>
                  </div>
                  <span className="shrink-0 text-[10.5px] text-fg-subtle">
                    {t('userCenter.accountHint')}
                  </span>
                </div>

                <div className="flex items-end gap-2">
                  <Field
                    label={t('userCenter.displayName')}
                    hint={t('userCenter.displayNameHint')}
                    className="min-w-0 flex-1"
                  >
                    <Input
                      value={nickname}
                      maxLength={32}
                      placeholder={profile?.account ?? auth.account}
                      onChange={(e) => setNickname(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveName()
                      }}
                    />
                  </Field>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={nameBusy || !profile}
                    onClick={() => void saveName()}
                  >
                    {t('userCenter.save')}
                  </Button>
                </div>

                {/* 邮箱：未绑定 → 输入框；已绑未验 → 验证码；已验证 → 只读展示 */}
                <div className="rounded-md border border-line bg-surface-2 px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <Mail size={13} strokeWidth={1.7} className="shrink-0 text-fg-subtle" />
                    <span className="text-[11.5px] text-fg-muted">{t('userCenter.emailLabel')}</span>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-fg">
                      {email || t('userCenter.emailUnbound')}
                    </span>
                    {email ? (
                      <Badge tone={pendingVerify ? 'warning' : 'success'} dot>
                        {pendingVerify
                          ? t('userCenter.emailUnverified')
                          : t('userCenter.emailVerified')}
                      </Badge>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={emailEditing}
                      onClick={() => {
                        setEmailDraft(email)
                        setEmailEditing(true)
                      }}
                    >
                      {email ? t('userCenter.emailChange') : t('userCenter.emailBind')}
                    </Button>
                  </div>

                  {emailEditing ? (
                    <div className="mt-2 flex items-center gap-2">
                      <Input
                        autoFocus
                        value={emailDraft}
                        placeholder={t('userCenter.emailPlaceholder')}
                        onChange={(e) => setEmailDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void bindEmail()
                          if (e.key === 'Escape') setEmailEditing(false)
                        }}
                      />
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={emailBusy}
                        onClick={() => void bindEmail()}
                      >
                        {t('userCenter.save')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEmailEditing(false)}>
                        {t('userCenter.emailCancel')}
                      </Button>
                    </div>
                  ) : (
                    <p className="mt-1 text-[10.5px] text-fg-subtle">{t('userCenter.emailHint')}</p>
                  )}

                  {pendingVerify && !emailEditing ? (
                    <div className="mt-2.5 border-t border-line pt-2.5">
                      <div className="flex items-end gap-2">
                        <Field label={t('userCenter.codeLabel')} className="w-[148px] shrink-0">
                          <Input
                            value={code}
                            inputMode="numeric"
                            maxLength={6}
                            placeholder={t('userCenter.codePlaceholder')}
                            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void verify()
                            }}
                          />
                        </Field>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={codeBusy || !CODE_RE.test(code.trim())}
                          onClick={() => void verify()}
                        >
                          <Check size={12.5} strokeWidth={2} />
                          {t('userCenter.codeVerify')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={cooldown > 0}
                          onClick={() => void resend()}
                        >
                          {cooldown > 0
                            ? t('userCenter.codeResendIn', { s: cooldown })
                            : t('userCenter.codeResend')}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-md border border-line bg-surface-2 px-3 py-2">
                    <div className="text-[10.5px] text-fg-subtle">{t('userCenter.localeLabel')}</div>
                    <div className="mt-0.5 text-[12px] text-fg">
                      {/* 服务端存的是语言代码，这里按当前界面语言给出可读的名字 */}
                      {profile?.locale === 'en' ? 'English' : lang === 'zh' ? '中文' : 'Chinese'}
                    </div>
                  </div>
                  <div className="rounded-md border border-line bg-surface-2 px-3 py-2">
                    <div className="text-[10.5px] text-fg-subtle">
                      {t('userCenter.timezoneLabel')}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-fg">
                      {profile?.timezone || '—'}
                    </div>
                  </div>
                </div>

                {error ? <p className="text-[11px] text-danger">{error}</p> : null}
              </div>
            </Card>

            {/* ---------------------------------------------------- 登录设备 */}
            <Card>
              <CardHeader
                title={t('userCenter.sessionCard')}
                subtitle={t('userCenter.sessionHint')}
                action={
                  logoutAllArmed ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="danger"
                        onClick={() => void logoutAll()}
                      >
                        {t('userCenter.logoutAllConfirm')}
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setLogoutAllArmed(false)}>
                        {t('userCenter.logoutAllCancel')}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={providers.length <= 1}
                      onClick={() => setLogoutAllArmed(true)}
                    >
                      <LogOut size={12} strokeWidth={1.8} />
                      {t('userCenter.logoutAll')}
                    </Button>
                  )
                }
              />
              {/* 设备多时列表自己滚：别让一串旧设备把危险区推到很远 */}
              <div className="max-h-[286px] overflow-y-auto px-2 pb-2 [scrollbar-gutter:stable]">
                {providers.length === 0 ? (
                  <p className="px-2 py-3 text-[11.5px] text-fg-subtle">
                    {t('userCenter.sessionEmpty')}
                  </p>
                ) : (
                  providers.map((item) => (
                    <div
                      key={item.sid}
                      className="flex items-center gap-2.5 rounded-md px-2 py-2 transition-colors hover:bg-surface-2"
                    >
                      <span
                        className={cn(
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border',
                          item.current
                            ? 'border-accent/30 bg-accent/10 text-accent'
                            : 'border-line bg-surface-2 text-fg-subtle'
                        )}
                      >
                        <Monitor size={13.5} strokeWidth={1.7} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12px] text-fg">
                            {item.deviceName || platformLabel(item.platform)}
                          </span>
                          {item.current ? (
                            <Badge tone="accent">{t('userCenter.sessionCurrent')}</Badge>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-fg-subtle">
                          <span>{platformLabel(item.platform)}</span>
                          <span>·</span>
                          <span>
                            {t('userCenter.sessionLastSeen', {
                              when: relativeLabel(lang, pastIso(item.lastSeenAt))
                            })}
                          </span>
                        </div>
                      </div>
                      {item.current ? null : (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => void revoke(item.sid)}
                        >
                          {t('userCenter.sessionRevoke')}
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </Card>

            {/* ---------------------------------------------------- 危险区 */}
            <Card className="border-danger/25">
              <CardHeader
                title={
                  <span className="flex items-center gap-1.5 text-danger">
                    <ShieldAlert size={13} strokeWidth={1.8} />
                    {t('userCenter.dangerCard')}
                  </span>
                }
                subtitle={t('userCenter.dangerHint')}
              />
              <div className="px-4 pb-4">
                {deleteArmed ? (
                  <div className="flex items-end gap-2">
                    <Field
                      label={t('userCenter.deleteConfirmLabel', { account: profile?.account ?? '' })}
                      className="min-w-0 flex-1"
                    >
                      <Input
                        autoFocus
                        value={deleteDraft}
                        onChange={(e) => setDeleteDraft(e.target.value)}
                      />
                    </Field>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={
                        deleteBusy || deleteDraft.trim() !== (profile?.account ?? '')
                      }
                      onClick={() => void removeAccount()}
                    >
                      {t('userCenter.deleteConfirm')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setDeleteArmed(false)
                        setDeleteDraft('')
                      }}
                    >
                      {t('userCenter.emailCancel')}
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center justify-end">
                    <Button size="sm" variant="danger" onClick={() => setDeleteArmed(true)}>
                      {t('userCenter.deleteAccount')}
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* ---------------------------------------------------- 右栏：用量 */}
          <div className="min-w-0 space-y-3">
            <Card>
              <CardHeader
                title={t('userCenter.usageCard')}
                action={<Badge tone="accent">{planName}</Badge>}
              />
              <div className="px-4 pb-4">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[10.5px] text-fg-subtle">
                    {t('userCenter.usageRemaining')}
                  </span>
                  <span
                    className={cn(
                      'text-[13px] font-medium tabular-nums',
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
                <div className="mt-3 space-y-1 border-t border-line pt-2">
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="text-fg-subtle">{t('userCenter.usageDaily')}</span>
                    <span className="tabular-nums text-fg-muted">
                      {quota
                        ? t('userCenter.usageTimes', {
                            used: quota.dailyUsed,
                            limit: quota.dailyLimit
                          })
                        : '—'}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => go('membership')}
                  className="mt-3 flex w-full items-center justify-between gap-2 rounded-md border border-line bg-surface-2 px-2.5 py-1.5 text-[11px] text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
                >
                  <span className="flex items-center gap-1.5">
                    <Fingerprint size={12.5} strokeWidth={1.7} className="text-accent-strong" />
                    {t('userCenter.usageLink')}
                  </span>
                  <span className="text-fg-subtle">›</span>
                </button>
              </div>
            </Card>

            {/* 账号信息：注册时间与本次会话放这里，用量卡只讲额度 */}
            <Card>
              <CardHeader title={t('userCenter.metaCard')} />
              <div className="space-y-1.5 px-4 pb-4">
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-fg-subtle">{t('userCenter.idLabel')}</span>
                  <span className="truncate font-mono text-[10.5px] text-fg-muted">
                    {profile ? `${profile.id.slice(0, 8)}…` : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-fg-subtle">{t('userCenter.joinedLabel')}</span>
                  <span className="tabular-nums text-fg-muted">
                    {profile ? dateLineLabel(lang, profile.createdAt) : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-fg-subtle">{t('userCenter.signedInAt')}</span>
                  <span className="tabular-nums text-fg-muted">
                    {profile ? relativeLabel(lang, pastIso(profile.session.issuedAt)) : '—'}
                  </span>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}
