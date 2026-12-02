import { hostname } from 'node:os'
import type {
  AccountActionResult,
  AccountDetail,
  AccountPatch,
  AccountSession,
  AuthOutcome,
  AuthQuota,
  AuthStatus
} from '@core'
import { localHandle } from '../data'
import { deviceId } from '../data/remote/session'
import { AccountError, request } from './http'
import {
  applyTokens,
  clearSession,
  ensureAccessToken,
  hasSession,
  patchSession,
  refreshToken,
  saveSession,
  sessionSnapshot,
  setRefresher
} from './tokens'

/**
 * 账号业务层。
 *
 * 覆盖注册、登录、静默续期、登出，外加额度快照。
 * 这一层决定「什么时候存令牌、失败怎么归类」，网络细节在 http，落盘在 tokens。
 *
 * 约定：登录/注册失败不抛异常，统一返回 `AuthOutcome`。失败是常规分支，
 * 抛异常会让渲染层拿到 Electron 包过的错误，原始 code 就丢了。
 */

type UserView = {
  id: string
  /** 登录账号；email 是可选绑定，未绑定时服务端返回 null */
  account: string
  email: string | null
  emailVerified: boolean
  locale: string
  timezone: string
  plan: string
  createdAt: string
}

type TokensView = {
  accessToken: string
  refreshToken: string
  tokenType: 'Bearer'
  expiresIn: number
}

type QuotaView = {
  plan: string
  grantedTokens: number
  usedTokens: number
  reservedTokens: number
  remainingTokens: number
  dailyRequests: { used: number; limit: number }
  rates: Array<{ model: string; inputCentsPerMTok: number; outputCentsPerMTok: number }>
}

type AuthResult = {
  user: UserView
  tokens: TokensView
  quota: QuotaView
}

/**
 * 只读接口的失败要降级成 null，但不能无声无息：以前这里整段吞掉，
 * 用户只看到「额度读不到」，连是没令牌还是服务端 401 都判断不了。
 * 只打错误码与状态码，不碰令牌与响应正文。
 */
function logReadFailure(scope: string, err: unknown): void {
  const detail = err instanceof AccountError ? `${err.code} (${err.status})` : String(err)
  console.warn(`[account] ${scope}: ${detail}`)
}

/** 会话被判失效时通知主窗口刷新登录态，由 main/index 注入，避免反向依赖 */
let sessionInvalidated: (() => void) | null = null

export function setSessionInvalidatedHandler(fn: () => void): void {
  sessionInvalidated = fn
}

/** 服务端要求 device 随请求走，用于会话绑定与按设备限流 */
function devicePayload(): { id: string; name: string; platform: string } {
  return {
    id: deviceId(localHandle()),
    name: hostname().slice(0, 64),
    platform: `${process.platform}-${process.arch}`
  }
}

/** 组装给界面的登录态：纯本地读，不探网络 */
export function status(): AuthStatus {
  const session = sessionSnapshot()
  if (!session) {
    return {
      signedIn: false,
      account: '',
      email: '',
      userId: null,
      emailVerified: false,
      plan: 'free'
    }
  }
  return {
    signedIn: true,
    // 旧版本会话只存了邮箱：退回去用它，界面至少不会显示空账号
    account: session.account || session.email,
    email: session.email,
    userId: session.userId || null,
    emailVerified: session.emailVerified,
    plan: session.plan
  }
}

/** 登录/注册共用的落库与状态收尾 */
function accept(result: AuthResult): AuthOutcome {
  applyTokens(result.tokens)
  saveSession({
    refreshToken: result.tokens.refreshToken,
    userId: result.user.id,
    account: result.user.account,
    email: result.user.email ?? '',
    emailVerified: result.user.emailVerified,
    plan: result.user.plan
  })
  return { ok: true, status: status() }
}

function toFailure(err: unknown): AuthOutcome {
  if (err instanceof AccountError) {
    return { ok: false, code: err.code, ...(err.field ? { field: err.field } : {}) }
  }
  return { ok: false, code: 'server' }
}

/** 写操作的失败收口：与登录同构，界面按 code 定位到字段 */
function toActionFailure(err: unknown): AccountActionResult {
  if (err instanceof AccountError) {
    return { ok: false, code: err.code, ...(err.field ? { field: err.field } : {}) }
  }
  return { ok: false, code: 'server' }
}

/** 需要鉴权的调用统一从这里取令牌：没会话、续期失败都当未登录 */
async function token(): Promise<string | null> {
  if (!hasSession()) return null
  return ensureAccessToken()
}

export async function login(account: string, password: string): Promise<AuthOutcome> {
  try {
    const result = await request<AuthResult>('POST', '/auth/login', {
      account: account.trim(),
      password,
      device: devicePayload()
    })
    return accept(result)
  } catch (err) {
    return toFailure(err)
  }
}

export async function register(account: string, password: string): Promise<AuthOutcome> {
  try {
    const result = await request<AuthResult>('POST', '/auth/register', {
      account: account.trim(),
      password,
      locale: 'zh-CN',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Shanghai',
      device: devicePayload()
    })
    return accept(result)
  } catch (err) {
    return toFailure(err)
  }
}

/**
 * 用 refresh token 换一对新令牌。refresh 每次使用即轮转，旧值当场作废。
 *
 * 失败分两类：网络问题保留会话（下次再试），凭证问题（重新登录 /
 * 族被撤销）直接清空——留着只会让每个请求都 401 一次。
 */
async function refreshAccess(): Promise<string | null> {
  const refresh = refreshToken()
  if (!refresh) return null
  try {
    const tokens = await request<TokensView>('POST', '/auth/refresh', {
      refreshToken: refresh,
      deviceId: deviceId(localHandle())
    })
    applyTokens(tokens)
    // 轮转后的 refresh 必须写回，否则下一条 refresh 会撞上「已作废」触发族撤销
    const snapshot = sessionSnapshot()
    if (snapshot) {
      saveSession({
        refreshToken: tokens.refreshToken,
        userId: snapshot.userId,
        account: snapshot.account,
        email: snapshot.email,
        emailVerified: snapshot.emailVerified,
        plan: snapshot.plan
      })
    }
    return tokens.accessToken
  } catch (err) {
    logReadFailure('refresh', err)
    if (err instanceof AccountError && (err.code !== 'offline' && err.code !== 'server')) {
      clearSession()
      // 不清掉界面上的「已登录」，用户会一直对着一个永远读不到额度的头像
      sessionInvalidated?.()
    }
    return null
  }
}

export async function logout(): Promise<AuthStatus> {
  // 先撤销服务端会话，再清本地；服务端不可达也要让本机退出，否则用户被锁在登录态里
  const token = await ensureAccessToken().catch(() => null)
  if (token) {
    await request('POST', '/auth/logout', undefined, { token }).catch(() => undefined)
  }
  clearSession()
  return status()
}

/** 额度快照。需要网络，失败返回 null 由界面降级展示 */
export async function quota(): Promise<AuthQuota | null> {
  if (!hasSession()) return null
  const token = await ensureAccessToken()
  if (!token) {
    console.warn('[account] quota: 没有可用 access token')
    return null
  }
  try {
    const view = await request<QuotaView>('GET', '/me/quota', undefined, { token })
    // 账户类型可能变，顺手同步到本地快照，顶栏不必再请求一次
    patchSession({ plan: view.plan })
    return {
      plan: view.plan,
      grantedTokens: view.grantedTokens,
      usedTokens: view.usedTokens,
      remainingTokens: view.remainingTokens,
      dailyUsed: view.dailyRequests.used,
      dailyLimit: view.dailyRequests.limit,
      rates: view.rates
    }
  } catch (err) {
    logReadFailure('quota', err)
    return null
  }
}

/* ------------------------------------------------------------ 用户中心 */

type MeView = {
  user: UserView
  session: { sid: string; deviceId: string; issuedAt: string; expiresAt: string }
}

/**
 * 把服务端资料同步进本地快照。
 *
 * 本地这份只是「界面不用等网络」的缓存，服务端才是权威，所以每次
 * 拿到真资料都顺手覆盖一遍，顶栏与离线展示就不会长期停在旧值。
 */
function syncSession(user: UserView): void {
  patchSession({
    email: user.email ?? '',
    emailVerified: user.emailVerified,
    plan: user.plan
  })
}

/**
 * 读一次账号资料。
 *
 * 失败返回 null 而不抛：用户中心是「看一眼自己状态」的页面，
 * 服务端不可达时应当降级成占位，而不是把整页打成错误页。
 */
export async function me(): Promise<AccountDetail | null> {
  const access = await token()
  if (!access) {
    console.warn('[account] me: 没有可用 access token')
    return null
  }
  try {
    const view = await request<MeView>('GET', '/me', undefined, { token: access })
    syncSession(view.user)
    return { ...view.user, email: view.user.email ?? '', session: view.session }
  } catch (err) {
    logReadFailure('me', err)
    return null
  }
}

/**
 * 改资料。
 *
 * 换绑邮箱时服务端会清掉验证状态并立刻发一枚验证码，
 * 所以回来后要把本地快照的 emailVerified 一并刷掉，顶栏才不会还挂着「已验证」。
 */
export async function updateProfile(patch: AccountPatch): Promise<AccountActionResult> {
  const access = await token()
  if (!access) return { ok: false, code: 'offline' }
  try {
    const user = await request<UserView>('PATCH', '/me', patch, { token: access })
    syncSession(user)
    return { ok: true }
  } catch (err) {
    return toActionFailure(err)
  }
}

/** 登录设备列表。读不到返回 null，界面退回「暂时读不到」 */
export async function sessions(): Promise<AccountSession[] | null> {
  const access = await token()
  if (!access) return null
  try {
    const view = await request<{ sessions: AccountSession[] }>('GET', '/me/sessions', undefined, {
      token: access
    })
    return view.sessions
  } catch {
    return null
  }
}

/**
 * 撤销某台设备的会话。
 *
 * 当前设备也允许撤：撤完下一次请求会 401，客户端按「登录失效」重新登录，
 * 这条路径比单独做一个「踢自己」的接口简单，行为也可预期。
 */
export async function revokeSession(sid: string): Promise<AccountActionResult> {
  const access = await token()
  if (!access) return { ok: false, code: 'offline' }
  try {
    await request('DELETE', `/me/sessions/${encodeURIComponent(sid)}`, undefined, { token: access })
    return { ok: true }
  } catch (err) {
    return toActionFailure(err)
  }
}

/**
 * 退出所有设备。
 *
 * 服务端会让令牌版本自增，本机这份 refresh 随之作废，所以成功后必须清会话；
 * 失败则一律不动本地——否则界面显示「都退了」，服务端会话其实还活着。
 */
export async function logoutAll(): Promise<AccountActionResult> {
  const access = await token()
  if (!access) return { ok: false, code: 'offline' }
  try {
    await request('POST', '/auth/logout-all', undefined, { token: access })
    clearSession()
    return { ok: true }
  } catch (err) {
    return toActionFailure(err)
  }
}

/** 提交邮箱验证码：成功后本地快照立即标成已验证 */
export async function verifyEmail(code: string): Promise<AccountActionResult> {
  const access = await token()
  if (!access) return { ok: false, code: 'offline' }
  try {
    await request('POST', '/auth/email/verify', { code }, { token: access })
    patchSession({ emailVerified: true })
    return { ok: true }
  } catch (err) {
    return toActionFailure(err)
  }
}

/** 重发验证码：服务端 60 秒一次，太快会回 resend_too_soon */
export async function resendEmail(): Promise<AccountActionResult> {
  const access = await token()
  if (!access) return { ok: false, code: 'offline' }
  try {
    await request('POST', '/auth/email/resend', undefined, { token: access })
    return { ok: true }
  } catch (err) {
    return toActionFailure(err)
  }
}

/** 注销账号：服务端软删并撤销全部会话，成功后本机照登出处理 */
export async function deleteAccount(): Promise<AccountActionResult> {
  const access = await token()
  if (!access) return { ok: false, code: 'offline' }
  try {
    await request('DELETE', '/me', undefined, { token: access })
    clearSession()
    return { ok: true }
  } catch (err) {
    return toActionFailure(err)
  }
}

/**
 * 启动时静默恢复登录态。
 *
 * access token 只在内存，进程重启就没了，靠 refresh token 换一对新的。
 * 走 ensureAccessToken 而不是直接调 refreshAccess：它带并发去重，
 * 否则启动瞬间的首屏请求可能和这次恢复并发用同一个 refresh，
 * 后到的那个会被服务端判成「已作废的凭证在用」而撤销整个会话族。
 *
 * 网络不通时不清会话：离线启动仍显示已登录，等下次请求再判。
 */
export async function restore(): Promise<void> {
  if (!hasSession()) return
  await ensureAccessToken(true)
}

/** 挂上续期回调：tokens 层发现令牌过期时调它，避免两边互相依赖 */
export function initAccount(): void {
  setRefresher(refreshAccess)
}
