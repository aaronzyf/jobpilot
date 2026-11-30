import type { AuthErrorCode } from '@core'
import type { TKey } from '@/i18n'

/**
 * 服务端错误码 → 文案。
 *
 * 登录浮层与用户中心共用这一份：新增错误码时 `satisfies` 会编译报错，
 * 不会有一处静默落回兜底文案。放在 lib 而不是某个组件里，是因为
 * 同一批码现在有两个使用方，复制两份迟早会走岔。
 */
export const AUTH_ERROR_TEXT = {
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
  version_too_low: 'auth.errVersionTooLow',
  invalid_code: 'auth.errInvalidCode',
  code_expired: 'auth.errCodeExpired',
  resend_too_soon: 'auth.errResendTooSoon',
  email_missing: 'auth.errEmailMissing'
} as const satisfies Record<AuthErrorCode, TKey>

export function authErrorKey(code: AuthErrorCode): TKey {
  return AUTH_ERROR_TEXT[code]
}
