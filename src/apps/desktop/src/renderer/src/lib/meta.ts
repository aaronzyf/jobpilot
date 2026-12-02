import type {
  ApplicationStatus,
  CommStage,
  InterviewFormat,
  InterviewRound,
  InterviewStatus,
  SubmitChannel,
  Verdict
} from '@core'
import type { Tone } from '@/components/ui/badge'
import type { Lang, TKey, TParams } from '@/i18n'

// 这里只存 i18n key，不存文案。渲染层用 t(meta.labelKey) 取词，
// 这样切换语言时所有枚举标签同时变化，不会出现中英混排。

export const statusMeta: Record<ApplicationStatus, { labelKey: TKey; tone: Tone }> = {
  draft: { labelKey: 'meta.statusDraft', tone: 'neutral' },
  pending_confirm: { labelKey: 'meta.statusPending', tone: 'warning' },
  queued: { labelKey: 'meta.statusQueued', tone: 'neutral' },
  sent: { labelKey: 'meta.statusSent', tone: 'success' },
  failed: { labelKey: 'meta.statusFailed', tone: 'danger' },
  replied: { labelKey: 'meta.statusReplied', tone: 'accent' },
  rejected: { labelKey: 'meta.statusRejected', tone: 'neutral' }
}

export const verdictMeta: Record<
  Verdict,
  { labelKey: TKey; tone: Tone; hintKey: TKey }
> = {
  auto: { labelKey: 'meta.verdictAuto', tone: 'accent', hintKey: 'meta.verdictAutoHint' },
  confirm: { labelKey: 'meta.verdictConfirm', tone: 'warning', hintKey: 'meta.verdictConfirmHint' },
  reject: { labelKey: 'meta.verdictReject', tone: 'neutral', hintKey: 'meta.verdictRejectHint' }
}

export const channelMeta: Record<SubmitChannel, { labelKey: TKey; shortKey: TKey }> = {
  email: { labelKey: 'meta.channelEmail', shortKey: 'meta.channelEmailShort' },
  'ats-form': { labelKey: 'meta.channelAtsForm', shortKey: 'meta.channelAtsFormShort' },
  'platform-message': {
    labelKey: 'meta.channelPlatformMessage',
    shortKey: 'meta.channelPlatformShort'
  },
  manual: { labelKey: 'meta.channelManual', shortKey: 'meta.channelManualShort' }
}

/** 沟通阶段。只描述对话进度，不替代 ApplicationStatus */
export const stageMeta: Record<CommStage, { labelKey: TKey; tone: Tone }> = {
  chatting: { labelKey: 'meta.stageChatting', tone: 'neutral' },
  screening: { labelKey: 'meta.stageScreening', tone: 'accent' },
  interview: { labelKey: 'meta.stageInterview', tone: 'warning' },
  offer: { labelKey: 'meta.stageOffer', tone: 'success' },
  closed: { labelKey: 'meta.stageClosed', tone: 'neutral' }
}

// ---------------------------------------------------------------- 面试邀约（R13）

/** 邀约状态：描述「这场面试答复到哪一步」，与面试是否已经发生无关 */
export const interviewStatusMeta: Record<
  InterviewStatus,
  { labelKey: TKey; tone: Tone }
> = {
  invited: { labelKey: 'meta.ivInvited', tone: 'warning' },
  accepted: { labelKey: 'meta.ivAccepted', tone: 'success' },
  rescheduled: { labelKey: 'meta.ivRescheduled', tone: 'accent' },
  declined: { labelKey: 'meta.ivDeclined', tone: 'neutral' },
  done: { labelKey: 'meta.ivDone', tone: 'neutral' },
  cancelled: { labelKey: 'meta.ivCancelled', tone: 'neutral' }
}

export const interviewFormatMeta: Record<InterviewFormat, TKey> = {
  video: 'meta.ivFormatVideo',
  onsite: 'meta.ivFormatOnsite',
  phone: 'meta.ivFormatPhone'
}

export const interviewRoundMeta: Record<InterviewRound, TKey> = {
  phone: 'meta.ivRoundPhone',
  technical: 'meta.ivRoundTechnical',
  design: 'meta.ivRoundDesign',
  manager: 'meta.ivRoundManager',
  hr: 'meta.ivRoundHr',
  final: 'meta.ivRoundFinal'
}

export type WorkMode = 'remote' | 'hybrid' | 'onsite'

export const workModeMeta: Record<WorkMode, { labelKey: TKey; tone: Tone }> = {
  remote: { labelKey: 'meta.workModeRemote', tone: 'accent' },
  hybrid: { labelKey: 'meta.workModeHybrid', tone: 'neutral' },
  onsite: { labelKey: 'meta.workModeOnsite', tone: 'neutral' }
}

export type Employment = 'fulltime' | 'parttime' | 'intern' | 'contract'

export const employmentMeta: Record<Employment, TKey> = {
  fulltime: 'meta.employmentFulltime',
  parttime: 'meta.employmentParttime',
  intern: 'meta.employmentIntern',
  contract: 'meta.employmentContract'
}

export type SourceState = 'ok' | 'running' | 'error' | 'paused'

export const sourceStateMeta: Record<SourceState, { labelKey: TKey; tone: Tone; dot: string }> = {
  ok: { labelKey: 'meta.sourceOk', tone: 'success', dot: 'bg-success' },
  running: { labelKey: 'meta.sourceRunning', tone: 'accent', dot: 'bg-accent' },
  error: { labelKey: 'meta.sourceError', tone: 'danger', dot: 'bg-danger' },
  paused: { labelKey: 'meta.sourcePaused', tone: 'neutral', dot: 'bg-fg-subtle' }
}

export type AuthKind = 'password' | 'cookie' | 'connection' | 'none'
export const authMeta: Record<AuthKind, TKey> = {
  password: 'meta.authPassword',
  cookie: 'meta.authCookie',
  connection: 'meta.authConnection',
  none: 'meta.authNone'
}

/**
 * 失败状态的文案要看渠道需不需要登录。
 *
 * `error` 只说明这一轮没跑成，原因可能是会话过期，也可能是网络、限流、接口改版。
 * 对不需要登录的渠道（DeJob / V2EX 这类公开接口）说「登录失效」是错的——用户会
 * 去找一个根本不存在的登录入口。DeJob 撞限流时就是这样被标成「登录失效」的。
 */
export function sourceStateLabelKey(
  state: SourceState,
  auth: AuthKind,
  cooldownReason?: 'rate_limited' | 'backoff' | 'interval' | null
): TKey {
  /**
   * 限流冷却优先于「抓取失败/登录失效」：这一刻用户最需要知道的是
   * 「为什么点不动、什么时候能点」，而不是上一轮为什么没成。
   * 只对 rate_limited 特化——backoff 是本地退避，本质仍是抓取失败。
   */
  if (cooldownReason === 'rate_limited') return 'meta.sourceRateLimited'
  if (state === 'error' && auth === 'none') return 'meta.sourceErrorPublic'
  return sourceStateMeta[state].labelKey
}

/**
 * 把等待时长说成人话。
 *
 * core 里也有一个同名函数，但那个返回值是写死的中文——主进程日志用它可以，
 * 界面不行：英文界面会冒出「还需等待 3 小时」。所以渲染层按 i18n 片段自己拼，
 * 两个实现刻意不共享，共享就要把语言塞进 core。
 */
export function formatWait(t: (key: TKey, params?: TParams) => string, ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  if (total < 60) return t('meta.waitSecond', { n: total })
  const minutes = Math.ceil(total / 60)
  if (minutes < 60) return t('meta.waitMinute', { n: minutes })
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? t('meta.waitHourMin', { h: hours, m: rest }) : t('meta.waitHour', { h: hours })
}

/** 冷却还剩多久；没有冷却或已过期返回 null，界面据此决定要不要显示 */
export function cooldownLeft(source: { cooldownUntil: string | null }, now = Date.now()): number | null {
  if (!source.cooldownUntil) return null
  const left = new Date(source.cooldownUntil).getTime() - now
  return left > 0 ? left : null
}

export function scoreTone(score: number, thresholds: { auto: number; reject: number }): Tone {
  if (score >= thresholds.auto) return 'accent'
  if (score >= thresholds.reject) return 'warning'
  return 'neutral'
}

export function scoreBarClass(score: number, thresholds: { auto: number; reject: number }): string {
  if (score >= thresholds.auto) return 'bg-accent'
  if (score >= thresholds.reject) return 'bg-warning'
  return 'bg-surface-4'
}

/**
 * 匹配度色点：四档，分界由求职者自己的阈值推出来。
 *
 * 三档判定回答的是「能不能直接投」，待确认那档跨度能有四十分，
 * 一个颜色盖住整段等于没有区分度。这里把待确认按中界拆成上下两半：
 * 越靠近 auto 越亮，越靠近 reject 越淡，扫一眼就能看出「这批里哪几条更值得先看」。
 * 改阈值后分档自动跟着变，不需要重新算分。
 */
export function matchDotClass(score: number, thresholds: { auto: number; reject: number }): string {
  if (score >= thresholds.auto) return 'bg-accent'
  if (score >= thresholds.reject) {
    const mid = (thresholds.auto + thresholds.reject) / 2
    return score >= mid ? 'bg-warning' : 'bg-warning-dim'
  }
  return 'bg-surface-4'
}

/** 首页问候语按当前时间返回对应的 key */
export function greetingKey(): TKey {
  const h = new Date().getHours()
  if (h < 6) return 'greeting.dawn'
  if (h < 11) return 'greeting.morning'
  if (h < 14) return 'greeting.noon'
  if (h < 18) return 'greeting.afternoon'
  return 'greeting.evening'
}

const locale = (lang: Lang): string => (lang === 'zh' ? 'zh-CN' : 'en-US')

/** 日期按当前语言格式化，避免出现「2026 年 11 月 27 日」出现在英文界面 */
export function todayLabel(lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), {
    year: 'numeric',
    month: lang === 'zh' ? 'long' : 'short',
    day: 'numeric',
    weekday: 'long'
  }).format(new Date())
}

/**
 * 日期字段允许为空：新档案还没解析过简历、投递可能还没有时间。
 * 空串交给 `new Date('')` 会得到 Invalid Date，再进 `Intl.format` 直接抛
 * RangeError，整个页面白屏——所以统一在出口兜一层。
 */
function parseIso(iso: string): Date | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/** 09:42 / 9:42 AM。时间一律从 ISO 现算，不把「今天 09:42」写进数据 */
export function clockLabel(lang: Lang, iso: string): string {
  const date = parseIso(iso)
  if (!date) return '—'
  return new Intl.DateTimeFormat(locale(lang), {
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

/**
 * 18 分钟前 / in 2 hours。
 * 正负两个方向都要成立：这里算的是「与现在的时间差」，不是「已过去多久」。
 * 一周以上直接给日期：再往后「9 天前」的信息量不如具体日子。
 */
export function relativeLabel(lang: Lang, iso: string): string {
  const target = parseIso(iso)
  if (!target) return '—'
  const diffMin = Math.round((target.getTime() - Date.now()) / 60_000)
  const rtf = new Intl.RelativeTimeFormat(locale(lang), { numeric: 'auto', style: 'short' })
  // 未来为正、过去为负；至少按 1 个单位算，避免出现「此刻」。
  // 边界归过去：diffMin 为 0 是「就是刚才」，按未来算会说成「1 分钟后」——
  // 上传简历刚存完、时间戳与此刻相同，界面就显示成了一件还没发生的事。
  const signed = (n: number) => (diffMin > 0 ? Math.max(1, n) : -Math.max(1, n))
  const abs = Math.abs(diffMin)
  if (abs < 60) return rtf.format(signed(abs), 'minute')
  const hours = Math.round(abs / 60)
  if (hours < 24) return rtf.format(signed(hours), 'hour')
  const days = Math.round(hours / 24)
  if (days <= 6) return rtf.format(signed(days), 'day')
  return new Intl.DateTimeFormat(locale(lang), { month: 'short', day: 'numeric' }).format(target)
}

/**
 * 列表里的时间列：今天只给时刻（09:42），更早给「昨天 16:20」「3 天前 11:03」。
 * 不把这种组合写进数据，语言切换时同一个时间戳要能重新拼。
 */
export function atLabel(lang: Lang, iso: string): string {
  if (!parseIso(iso)) return '—'
  if (dayDiff(iso) === 0) return clockLabel(lang, iso)
  return `${relativeLabel(lang, iso)} ${clockLabel(lang, iso)}`
}

/**
 * 岗位列表的发布时间：今天也带前缀。
 *
 * 列表里只写「09:42」会让人分不清是今天九点还是昨天九点，
 * 这一列又要单独承担「这条岗位还新不新鲜」，所以两天内给「今天 / 昨天 + 时刻」，
 * 一周内给「3 天前 + 时刻」，再往前是具体日期（带年份，免得跨年看不出来）。
 */
export function postedLabel(lang: Lang, iso: string): string {
  const date = parseIso(iso)
  if (!date) return '—'
  const diff = dayDiff(iso)
  const clock = clockLabel(lang, iso)
  if (diff === 0 || diff === 1) {
    const rtf = new Intl.RelativeTimeFormat(locale(lang), { numeric: 'auto', style: 'long' })
    return `${rtf.format(-diff, 'day')} ${clock}`
  }
  if (diff > 1 && diff <= 6) return `${relativeLabel(lang, iso)} ${clock}`
  // 一周以上只给日子，带年份会撑破列宽；跨年了才补年份
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat(
    locale(lang),
    sameYear
      ? { month: 'numeric', day: 'numeric' }
      : { year: 'numeric', month: 'numeric', day: 'numeric' }
  ).format(date)
}

/** 完整到分钟的时间（含年份）。列表放不下，留给悬停提示 */
export function fullLabel(lang: Lang, iso: string): string {
  const date = parseIso(iso)
  if (!date) return '—'
  return new Intl.DateTimeFormat(locale(lang), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

/** 按本地日历算天数差：0 = 今天，1 = 昨天。用于消息流里的日期分隔 */
export function dayDiff(iso: string): number {  const then = parseIso(iso)
  if (!then) return Number.NaN
  then.setHours(0, 0, 0, 0)
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  return Math.round((now.getTime() - then.getTime()) / 86_400_000)
}

/** 分隔条上的短日期：11月25日 / Nov 25 */
export function dayLabel(lang: Lang, iso: string): string {
  const date = parseIso(iso)
  if (!date) return '—'
  return new Intl.DateTimeFormat(locale(lang), { month: 'short', day: 'numeric' }).format(date)
}

/** 周六 / Sat */
export function weekdayLabel(lang: Lang, iso: string): string {
  const date = parseIso(iso)
  if (!date) return '—'
  return new Intl.DateTimeFormat(locale(lang), { weekday: 'short' }).format(date)
}

/**
 * 11月28日 周六 / Sat, Nov 28。
 * 中英文的日期与星期顺序本来就不一样，交给各自的语序拼，不硬套一个模板。
 */
export function dateLineLabel(lang: Lang, iso: string): string {
  const day = dayLabel(lang, iso)
  const weekday = weekdayLabel(lang, iso)
  return lang === 'zh' ? `${day} ${weekday}` : `${weekday}, ${day}`
}

/**
 * 额度数字：一万以上取「万」/「k」，不留小数点后多余的 0。
 *
 * 下拉菜单只有两百多像素宽，20 万 token 写成 200000 会把整行撑开，
 * 而额度本来就不需要精确到个位，缩写更好读。
 */
export function tokenLabel(lang: Lang, n: number): string {
  const trim = (v: number) => {
    const s = v.toFixed(1)
    return s.endsWith('.0') ? s.slice(0, -2) : s
  }
  if (lang === 'zh') {
    if (n >= 100_000_000) return `${trim(n / 100_000_000)} 亿`
    if (n >= 10_000) return `${trim(n / 10_000)} 万`
    return String(n)
  }
  if (n >= 1_000_000) return `${trim(n / 1_000_000)}M`
  if (n >= 1_000) return `${trim(n / 1_000)}k`
  return String(n)
}

/** 相对今天的天数：明天 +1、昨天 -1。日程类页面要用正数方向，dayDiff 是反的 */
export function dayOffset(iso: string): number {
  const then = new Date(iso)
  then.setHours(0, 0, 0, 0)
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  return Math.round((then.getTime() - now.getTime()) / 86_400_000)
}
