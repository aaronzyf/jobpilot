/**
 * 抓取节流：决定「现在能不能跑」，以及「失败了要等多久」。
 *
 * 放在 core 而不是主进程：这是一组纯函数，输入是几个时间戳和计数，输出是一个判定。
 * 不依赖 Electron、不依赖数据库，边界情况（首次运行没有 lastRunAt、时钟被回拨、
 * 退避指数涨到溢出）可以直接测，不必为了验证「等 4 小时」真的等 4 小时。
 *
 * 两道闸，越硬越靠前：
 *
 * 1. **冷却（cooldown）**——上游明确要求等待（429 的 `Retry-After`，DeJob 实测是
 *    14392 秒≈4 小时），或连续失败按指数退避。这段时间内任何刷新都不出网。
 * 2. **最小间隔**——防止手抖连点。它是硬下限，不是计划频率。
 *
 * 刻意**不管**用户设的刷新间隔（`intervalMin`）：那是「计划多久跑一轮」，是排期，
 * 不是闸门。手动点「立即刷新」是明确意图，应该能突破排期；能突破到什么程度由
 * 最小间隔兜底。反过来，如果拿 intervalMin 当闸门，「立即刷新」按钮就点不动了。
 */

/** 渠道的节流参数。适配器按站点脾气声明，没声明就用 DEFAULT_THROTTLE */
export interface ThrottlePolicy {
  /** 两次抓取之间的硬下限，手动刷新也受它约束 */
  minIntervalSec: number
  /** 连续失败的基础退避，按 2 的幂递增 */
  backoffBaseMs: number
  /** 退避上限：指数涨到离谱时截断，否则一天不跑也正常 */
  backoffMaxMs: number
}

/**
 * 缺省值按「能公开访问的站点」给：1 分钟不让连点、失败从 1 分钟起翻倍、封顶 30 分钟。
 * 限流紧的站点（DeJob）自己声明更长的值，不能指望改这里。
 */
export const DEFAULT_THROTTLE: ThrottlePolicy = {
  minIntervalSec: 60,
  backoffBaseMs: 60_000,
  backoffMaxMs: 30 * 60_000
}

/**
 * 冷却的成因。存进库是为了让界面能区分「站点让你等」和「我们自己在退避」——
 * 前者用户只能等，后者说明渠道在连续出错、值得去看一眼日志。
 */
export type ThrottleReason = 'rate_limited' | 'backoff' | 'interval'

/** 从 sources 表读出来的节流相关字段 */
export interface ThrottleState {
  lastRunAt: number | null
  cooldownUntil: number | null
  cooldownReason: ThrottleReason | null
  failStreak: number
}

export type ThrottleDecision =
  | { allowed: true }
  | { allowed: false; reason: ThrottleReason; retryAfterMs: number }

/** 适配器只声明在乎的项，其余走缺省 */
export function resolveThrottle(policy?: Partial<ThrottlePolicy>): ThrottlePolicy {
  if (!policy) return DEFAULT_THROTTLE
  return {
    minIntervalSec: policy.minIntervalSec ?? DEFAULT_THROTTLE.minIntervalSec,
    backoffBaseMs: policy.backoffBaseMs ?? DEFAULT_THROTTLE.backoffBaseMs,
    backoffMaxMs: policy.backoffMaxMs ?? DEFAULT_THROTTLE.backoffMaxMs
  }
}

/**
 * 判定现在能不能跑。
 *
 * 时钟回拨的处理：`now < lastRunAt` 时**放行**。真实场景里这只会发生在改系统时间
 * 或夏令时跳变之后，那时算出「还要等 6 天」比多抓一次更难解释，也更难恢复。
 * 冷却字段同理——只认 `cooldownUntil > now`，不认「差值为负就一定有问题」。
 */
export function decideThrottle(
  now: number,
  state: ThrottleState,
  policy: ThrottlePolicy
): ThrottleDecision {
  if (state.cooldownUntil !== null && state.cooldownUntil > now) {
    return {
      allowed: false,
      // 老数据可能只有截止时间没有成因，当成退避处理：至少别说成「站点限流」
      reason: state.cooldownReason ?? 'backoff',
      retryAfterMs: state.cooldownUntil - now
    }
  }

  if (state.lastRunAt !== null && now >= state.lastRunAt) {
    const gap = now - state.lastRunAt
    const floor = policy.minIntervalSec * 1000
    if (gap < floor) {
      return { allowed: false, reason: 'interval', retryAfterMs: floor - gap }
    }
  }

  return { allowed: true }
}

/**
 * 失败之后的新状态。
 *
 * `retryAfterMs` 有值代表上游明确说了「等这么久」（429 / 503 的 `Retry-After`），
 * 这时**完全采信上游**，不叠加自己的退避：站点说 4 小时就是 4 小时，我们按指数
 * 退避算出来的 2 分钟只会让下一次请求继续挨打，还顺带把冷却时间拖长。
 */
export function failureThrottle(
  now: number,
  state: ThrottleState,
  policy: ThrottlePolicy,
  retryAfterMs?: number
): Pick<ThrottleState, 'cooldownUntil' | 'cooldownReason' | 'failStreak'> {
  const failStreak = state.failStreak + 1

  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return {
      cooldownUntil: now + retryAfterMs,
      cooldownReason: 'rate_limited',
      failStreak
    }
  }

  // 2 的幂会溢出成 Infinity，交给 min 截断即可，不必额外判上限
  const delay = Math.min(policy.backoffBaseMs * 2 ** (failStreak - 1), policy.backoffMaxMs)
  return { cooldownUntil: now + delay, cooldownReason: 'backoff', failStreak }
}

/** 成功之后清空冷却与计数：一次成功足以证明渠道是通的 */
export function successThrottle(): Pick<
  ThrottleState,
  'cooldownUntil' | 'cooldownReason' | 'failStreak'
> {
  return { cooldownUntil: null, cooldownReason: null, failStreak: 0 }
}

/**
 * 从错误里取上游要求的等待时长。
 *
 * 用鸭子类型而不是 `instanceof`：适配器在 core 里，HTTP 错误类可能来自不同实现
 * （DeJob 用自己的 `DejobHttpError`，将来的渠道可能用别的），只要挂了
 * `retryAfterMs` 就认。跨包 `instanceof` 既脆又会把 core 和具体渠道绑死。
 */
export function retryAfterOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined
  const value = (error as { retryAfterMs?: unknown }).retryAfterMs
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** 把等待时长说成人话。界面上「还需 3 小时 58 分」比「14388000 毫秒」有用 */
export function describeWait(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  if (total < 60) return `${total} 秒`
  const minutes = Math.ceil(total / 60)
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`
}
