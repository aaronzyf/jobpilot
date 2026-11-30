import { safeStorage } from 'electron'
import { localHandle } from '../data'
import {
  AUTH_SESSION_KEY,
  deleteSetting,
  getSetting,
  setSetting
} from '../data/local/repositories'

/**
 * 登录令牌的落点。
 *
 * 按接口文档 §3.1：access token 只放内存（15 分钟，丢了就换），
 * refresh token 用 `safeStorage` 加密后落本地 settings，重启后靠它静默续期。
 *
 * 这一层只管「存」和「取」，不发任何请求：刷新要拼地址、带设备标识、
 * 处理族撤销，那是 account/service 的事，放这里会让它依赖网络与库句柄。
 */

const SESSION_KEY = AUTH_SESSION_KEY

/** 提前 60 秒判定过期：留给网络往返的余量，避免令牌在途中失效 */
const EXPIRY_SKEW_MS = 60_000

type PersistedSession = {
  /** safeStorage 加密后的 refresh token（base64） */
  refreshEnc: string
  userId: string
  /** 登录账号（用户名）；旧版本写入的会话没有这一项，读出来是空串 */
  account: string
  /** 绑定邮箱，注册时可不填 */
  email: string
  /** 服务端给的昵称；旧版本写入的会话没有这一项，读出来是空串 */
  displayName: string
  emailVerified: boolean
  plan: string
}

type AccessToken = {
  value: string
  /** 绝对毫秒时间戳 */
  expiresAt: number
}

let access: AccessToken | null = null
/** undefined 表示还没读过库；null 表示读过且确实没有会话 */
let cached: PersistedSession | null | undefined

/**
 * 过期时的续期动作，由 account/service 在启动时注入。
 *
 * 反过来让 service 被 tokens 依赖会形成循环：service 要读会话才能刷，
 * 会话又要靠 service 刷。用一个注册点把这条边剪断。
 */
let refresher: (() => Promise<string | null>) | null = null
/** 并发去重：多个请求同时发现过期，只发一次 refresh */
let inflight: Promise<string | null> | null = null

export function setRefresher(fn: () => Promise<string | null>): void {
  refresher = fn
}

function encrypt(value: string): string {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用')
  return safeStorage.encryptString(value).toString('base64')
}

function decrypt(value: string): string | null {
  try {
    return safeStorage.decryptString(Buffer.from(value, 'base64'))
  } catch {
    // 换了机器或系统密钥链重置：解不开就当没有会话，让用户重新登录
    return null
  }
}

function read(): PersistedSession | null {
  if (cached !== undefined) return cached
  const raw = getSetting<Partial<PersistedSession>>(localHandle(), SESSION_KEY)
  if (!raw || typeof raw.refreshEnc !== 'string' || !raw.refreshEnc) {
    cached = null
    return null
  }
  cached = {
    refreshEnc: raw.refreshEnc,
    userId: typeof raw.userId === 'string' ? raw.userId : '',
    account: typeof raw.account === 'string' ? raw.account : '',
    email: typeof raw.email === 'string' ? raw.email : '',
    displayName: typeof raw.displayName === 'string' ? raw.displayName : '',
    emailVerified: raw.emailVerified === true,
    plan: typeof raw.plan === 'string' ? raw.plan : 'free'
  }
  return cached
}

/** 本机是否有会话。不发请求，判断「要不要显示已登录」只看这个 */
export function hasSession(): boolean {
  return read() !== null
}

/** refresh token 明文；解不开返回 null */
export function refreshToken(): string | null {
  const session = read()
  return session ? decrypt(session.refreshEnc) : null
}

/** 会话里的账号快照，界面离线展示用 */
export function sessionSnapshot(): Omit<PersistedSession, 'refreshEnc'> | null {
  const session = read()
  if (!session) return null
  const { refreshEnc: _enc, ...rest } = session
  return rest
}

/** 登录 / 注册成功后整体覆盖：新会话取代旧会话 */
export function saveSession(input: {
  refreshToken: string
  userId: string
  account: string
  email: string
  displayName: string
  emailVerified: boolean
  plan: string
}): void {
  const stored: PersistedSession = {
    refreshEnc: encrypt(input.refreshToken),
    userId: input.userId,
    account: input.account,
    email: input.email,
    displayName: input.displayName,
    emailVerified: input.emailVerified,
    plan: input.plan
  }
  setSetting(localHandle(), SESSION_KEY, stored)
  cached = stored
}

/** 只更新会话里的可变部分（昵称、邮箱、验证状态、套餐），不碰 refresh */
export function patchSession(
  patch: Partial<Pick<PersistedSession, 'displayName' | 'email' | 'emailVerified' | 'plan'>>
): void {
  const session = read()
  if (!session) return
  const next = { ...session, ...patch }
  setSetting(localHandle(), SESSION_KEY, next)
  cached = next
}

/** 令牌入内存。access token 从不落盘 */
export function applyTokens(tokens: { accessToken: string; expiresIn: number }): void {
  access = {
    value: tokens.accessToken,
    expiresAt: Date.now() + tokens.expiresIn * 1000
  }
}

/** 清空内存令牌与持久化会话；不负责通知服务端（登出接口另有其调用） */
export function clearSession(): void {
  access = null
  cached = null
  inflight = null
  deleteSetting(localHandle(), SESSION_KEY)
}

/** 内存里还有效的 access token；没有或已过期返回 null */
export function currentAccessToken(): string | null {
  if (!access) return null
  if (access.expiresAt - EXPIRY_SKEW_MS <= Date.now()) return null
  return access.value
}

/**
 * 取一个可用的 access token，必要时静默续期。
 *
 * 没有会话、续期失败、网络不通都返回 null——调用方按未登录处理，
 * 不在这里抛异常：业务请求失败时补一次登录远比崩在请求构造里好。
 *
 * `force` 用于服务端已经把令牌判废的情况（改了密码、全端登出会让
 * token_version 自增，本地这一份虽然没过期但已经无效）。此时忽略
 * 内存里的有效期，直接换一对新的。
 */
export async function ensureAccessToken(force = false): Promise<string | null> {
  if (!force) {
    const live = currentAccessToken()
    if (live) return live
  }
  if (!refresher || !hasSession()) return null
  if (!inflight) {
    inflight = refresher()
      .catch(() => null)
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}
