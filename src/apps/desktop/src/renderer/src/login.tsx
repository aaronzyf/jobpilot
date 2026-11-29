import { useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { BrandMark } from '@/components/layout/BrandMark'
import { Field, Input } from '@/components/ui/form'
import { I18nProvider, useI18n } from '@/i18n'
import { ipc } from '@/services/ipc'
import '@/index.css'

type Mode = 'login' | 'register'

/** 认证窗口：账号密码登录、注册，或直接跳过进入主界面 */
function AuthWindow() {
  const { t, lang, setLang } = useI18n()
  const [mode, setMode] = useState<Mode>('login')
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')

  const switchMode = (next: Mode) => {
    setMode(next)
    setError('')
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const name = account.trim()
    if (!name) {
      setError(t('auth.accountRequired'))
      return
    }
    if (password.length < 6) {
      setError(t('auth.passwordShort'))
      return
    }
    if (mode === 'register' && password !== confirm) {
      setError(t('auth.passwordMismatch'))
      return
    }
    setError('')
    if (mode === 'login') {
      ipc.emit('auth:login', { account: name, password })
    } else {
      ipc.emit('auth:register', { account: name, password })
    }
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg text-fg">
      <header className="drag flex h-12 shrink-0 items-center gap-2 border-b border-line px-6">
        <BrandMark size={18} className="text-accent" />
        <span className="text-[13px] font-medium tracking-tight">JobPilot</span>
        <button
          type="button"
          onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
          className="no-drag ml-auto rounded border border-line px-1.5 py-0.5 text-[10.5px] text-fg-muted transition-colors hover:text-fg"
        >
          {lang === 'zh' ? 'EN' : '中'}
        </button>
      </header>

      <main className="flex min-h-0 flex-1 flex-col justify-center px-9 pb-5">
        <div className="mb-5">
          <h1 className="text-[19px] font-medium tracking-tight">
            {mode === 'login' ? t('auth.loginTitle') : t('auth.registerTitle')}
          </h1>
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-fg-muted">
            {t('auth.subtitle')}
          </p>
        </div>

        <div className="mb-5 flex gap-1 rounded-lg border border-line bg-surface-2 p-1">
          {(['login', 'register'] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => switchMode(item)}
              className={`h-8 flex-1 rounded-md text-[12px] transition-colors ${
                mode === item
                  ? 'bg-surface-4 text-fg'
                  : 'text-fg-muted hover:text-fg'
              }`}
            >
              {item === 'login' ? t('auth.tabLogin') : t('auth.tabRegister')}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3.5">
          <Field label={t('auth.account')}>
            <Input
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              placeholder={t('auth.accountPlaceholder')}
              autoComplete="username"
              className="h-9"
            />
          </Field>
          <Field label={t('auth.password')}>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('auth.passwordPlaceholder')}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              className="h-9"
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
                className="h-9"
              />
            </Field>
          )}
          <div className="min-h-[16px] text-[11px] text-danger">{error}</div>
          <button
            type="submit"
            className="h-10 rounded-lg bg-accent text-[12.5px] font-medium text-white transition-colors hover:bg-accent-strong"
          >
            {mode === 'login' ? t('auth.loginAction') : t('auth.registerAction')}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3 text-[10.5px] text-fg-subtle">
          <span className="h-px flex-1 bg-line" />
          {t('auth.or')}
          <span className="h-px flex-1 bg-line" />
        </div>

        <button
          type="button"
          onClick={() => ipc.emit('auth:skip')}
          className="h-9 rounded-lg border border-line bg-surface-2 text-[12px] text-fg-muted transition-colors hover:border-accent/40 hover:text-fg"
        >
          {t('auth.skip')}
        </button>

        <p className="mt-5 text-center text-[10.5px] leading-relaxed text-fg-subtle">
          {t('auth.privacyNote')}
        </p>
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <I18nProvider>
    <AuthWindow />
  </I18nProvider>
)
