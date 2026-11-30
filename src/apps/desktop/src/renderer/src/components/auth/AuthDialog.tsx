import { useEffect, useState, type FormEvent } from 'react'
import type { AuthErrorCode } from '@core'
import { BrandMark } from '@/components/layout/BrandMark'
import { Field, Input } from '@/components/ui/form'
import { Portal } from '@/components/ui/overlay'
import { useI18n, type TKey } from '@/i18n'
import { ipc } from '@/services/ipc'
import { cn } from '@/lib/utils'

type Mode = 'login' | 'register'

/** 服务端错误码 → 文案。新增码时这里会编译报错，不会静默落到兜底 */
const ERROR_TEXT = {
  invalid_account: 'auth.errInvalidAccount',
  invalid_email: 'auth.errInvalidEmail',
  weak_password: 'auth.errWeakPassword',
  account_taken: 'auth.errAccountTaken',
  email_taken: 'auth.errEmailTaken',
  invalid_credentials: 'auth.errInvalidCredentials',
  too_many_attempts: 'auth.errTooManyAttempts',
  rate_limited: 'auth.errRateLimited',
  invalid_body: 'auth.errInvalidBody',
  offline: 'auth.errOffline',
  server: 'auth.errServer',
  version_too_low: 'auth.errVersionTooLow'
} as const satisfies Record<AuthErrorCode, TKey>

/**
 * 与后端同一条规则：字母开头，只能含字母、数字、下划线，3–32 位。
 * 放行交给服务端做最终裁决，这里只挡明显不合法的输入。
 */
const ACCOUNT_RE = /^[A-Za-z][A-Za-z0-9_]{2,31}$/
const MIN_PASSWORD = 8

/**
 * 登录浮层。
 *
 * 默认启动就进主界面，登录不再另开原生窗口：这里是主界面层级里的一个
 * 整屏浮层（840×560，左产品介绍 / 右表单），视觉与原认证窗一致。
 * 打开与关闭都由主进程驱动 —— auth:show 打开，auth:done 关闭。
 *
 * 表单提交走请求-响应：主进程真打服务端，失败带回稳定错误码，
 * 界面按码取文案。本地只做「明显不合法」的前置拦截，不做与服务端
 * 不一致的二次判定（比如密码强度细则）。
 */
export function AuthDialog() {
  const { t, lang, setLang } = useI18n()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<Mode>('login')
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const offShow = ipc.on('auth:show', () => {
      // 每次打开都回到干净状态，避免上次输入残留
      setMode('login')
      setAccount('')
      setPassword('')
      setConfirm('')
      setError('')
      setBusy(false)
      setOpen(true)
    })
    const offDone = ipc.on('auth:done', () => {
      setBusy(false)
      setOpen(false)
    })
    return () => {
      offShow()
      offDone()
    }
  }, [])

  if (!open) return null

  const switchMode = (next: Mode) => {
    setMode(next)
    setError('')
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return

    const name = account.trim()
    if (!name) {
      setError(t('auth.accountRequired'))
      return
    }
    // 账号规则不允许 @，所以出现 @ 一定是把邮箱当成了登录名：
    // 不静默提交去换一句「账号或密码错误」，直接说清楚该填什么
    if (name.includes('@')) {
      setError(t('auth.accountIsNotEmail'))
      return
    }
    // 登录不卡账号格式：老账号可能不符合现在的规则，让服务端判
    if (mode === 'register' && !ACCOUNT_RE.test(name)) {
      setError(t('auth.accountInvalid'))
      return
    }
    if (password.length < MIN_PASSWORD) {
      setError(t('auth.passwordShort'))
      return
    }
    if (mode === 'register' && password !== confirm) {
      setError(t('auth.passwordMismatch'))
      return
    }

    setError('')
    setBusy(true)
    try {
      const payload = { account: name, password }
      const outcome =
        mode === 'login'
          ? await ipc.call('auth:login', payload)
          : await ipc.call('auth:register', payload)
      if (outcome.ok) {
        // 主进程会推 auth:done，由上面的监听关掉浮层
        return
      }
      setError(t(ERROR_TEXT[outcome.code]))
    } catch {
      setError(t('auth.errServer'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Portal>
      <div className="fixed inset-0 z-[60] flex items-center justify-center p-6">
        <div className="anim-fade absolute inset-0 bg-scrim backdrop-blur-[2px]" />
        <div
          role="dialog"
          aria-modal="true"
          className={cn(
            'anim-pop relative flex h-[560px] max-h-full w-[840px] max-w-full overflow-hidden',
            'rounded-xl border border-line-strong bg-bg text-fg shadow-[0_24px_64px_-12px_rgba(0,0,0,0.7)]'
          )}
        >
          <aside className="auth-panel flex w-[42%] shrink-0 flex-col justify-between px-7 py-6 text-white">
            <div className="flex items-center gap-2.5">
              <BrandMark size={21} className="text-white" />
              <div className="leading-tight">
                <div className="text-[13px] font-medium">JobPilot</div>
                <div className="text-[9px] tracking-[0.18em] text-white/50">AI JOB COPILOT</div>
              </div>
            </div>

            <div>
              <div className="mb-6 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-white/60">
                <span>{t('auth.feature1')}</span>
                <span>{t('auth.feature2')}</span>
                <span>{t('auth.feature3')}</span>
              </div>
              <h2 className="whitespace-pre-line text-[27px] font-medium leading-[1.25] tracking-tight">
                {t('auth.heroTitle')}
              </h2>
              <p className="mt-3 text-[11.5px] leading-[1.7] text-white/65">{t('auth.heroDesc')}</p>
              <ul className="mt-5 space-y-2 text-[10.5px] leading-relaxed text-white/75">
                {[t('auth.point1'), t('auth.point2'), t('auth.point3')].map((line) => (
                  <li key={line} className="flex items-start gap-2">
                    <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-white/70" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="text-[9px] tracking-[0.16em] text-white/40">JOBPILOT · LOCAL-FIRST</div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-9 shrink-0 items-center justify-end px-6">
              <button
                type="button"
                onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
                className="rounded border border-line px-1.5 py-0.5 text-[10.5px] text-fg-muted transition-colors hover:text-fg"
              >
                {lang === 'zh' ? 'EN' : '中'}
              </button>
            </div>

            <main className="min-h-0 flex-1 overflow-y-auto px-8 pb-5">
              <div className="mx-auto flex min-h-full w-full max-w-[320px] flex-col justify-center">
                <div className="mb-3">
                  <h1 className="text-[18px] font-medium tracking-tight">
                    {mode === 'login' ? t('auth.loginTitle') : t('auth.registerTitle')}
                  </h1>
                  <p className="mt-1 text-[11px] leading-relaxed text-fg-muted">
                    {t('auth.subtitle')}
                  </p>
                </div>

                <div className="mb-3 flex gap-1 rounded-lg border border-line bg-surface-2 p-1">
                  {(['login', 'register'] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => switchMode(item)}
                      className={`h-7 flex-1 rounded-md text-[11.5px] transition-colors ${
                        mode === item ? 'bg-surface-4 text-fg' : 'text-fg-muted hover:text-fg'
                      }`}
                    >
                      {item === 'login' ? t('auth.tabLogin') : t('auth.tabRegister')}
                    </button>
                  ))}
                </div>

                <form onSubmit={submit} className="flex flex-col gap-2.5">
                  <Field label={t('auth.account')}>
                    <Input
                      type="text"
                      value={account}
                      onChange={(e) => setAccount(e.target.value)}
                      placeholder={t('auth.accountPlaceholder')}
                      autoComplete="username"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      disabled={busy}
                    />
                  </Field>
                  <Field label={t('auth.password')}>
                    <Input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t('auth.passwordPlaceholder')}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      disabled={busy}
                    />
                  </Field>
                  {mode === 'register' && (
                    <Field label={t('auth.confirmPassword')}>
                      <Input
                        type="password"
                        value={confirm}
                        onChange={(e) => setConfirm(e.target.value)}
                        placeholder={t('auth.confirmPlaceholder')}
                        autoComplete="new-password"
                        disabled={busy}
                      />
                    </Field>
                  )}
                  <div className="min-h-[15px] text-[10.5px] text-danger">{error}</div>
                  <button
                    type="submit"
                    disabled={busy}
                    className={cn(
                      'h-9 rounded-lg bg-accent text-[12px] font-medium text-white transition-colors',
                      busy ? 'cursor-wait opacity-70' : 'hover:bg-accent-strong'
                    )}
                  >
                    {busy
                      ? t('auth.signingIn')
                      : mode === 'login'
                        ? t('auth.loginAction')
                        : t('auth.registerAction')}
                  </button>
                </form>

                <div className="my-3 flex items-center gap-3 text-[10px] text-fg-subtle">
                  <span className="h-px flex-1 bg-line" />
                  {t('auth.or')}
                  <span className="h-px flex-1 bg-line" />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => ipc.emit('auth:use-custom')}
                  className="h-8 rounded-lg border border-line bg-surface-2 text-[11.5px] text-fg-muted transition-colors hover:border-accent/40 hover:text-fg disabled:opacity-60"
                >
                  {t('auth.useCustom')}
                </button>

                <p className="mt-3.5 text-center text-[10px] leading-relaxed text-fg-subtle">
                  {t('auth.privacyNote')}
                </p>
              </div>
            </main>
          </div>
        </div>
      </div>
    </Portal>
  )
}
