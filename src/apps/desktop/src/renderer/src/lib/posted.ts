import type { TKey } from '@/i18n'

/**
 * 发布时间快捷档位。
 *
 * 这些值只存在内存里（不落库、不进 URL），但会被当成 key 四处比对，
 * 改名等于把已有筛选条件全废掉，所以保持稳定。
 */
export type PostedPreset = 'any' | 'today' | '3d' | '7d' | '30d'

interface PostedOption {
  value: PostedPreset
  labelKey: TKey
  /** 含今天一共几天；0 表示不限 */
  days: number
}

/**
 * 档位按「本地自然日」切，不按滚动小时数。
 *
 * 用户说的「今天」是今天 0 点起，不是最近 24 小时——早上八点打开应用时，
 * 「近 24 小时」里还挂着昨天下午的岗位，和「今天」在很多人的理解里不是一回事。
 *
 * 新增档位只在这里加一行：工具栏、筛选面板、已选条件 chip 都从这张表读，
 * 不在三处各写一遍 switch。
 */
export const POSTED_OPTIONS: PostedOption[] = [
  { value: 'any', labelKey: 'filters.postedAny', days: 0 },
  { value: 'today', labelKey: 'filters.postedToday', days: 1 },
  { value: '3d', labelKey: 'filters.posted3d', days: 3 },
  { value: '7d', labelKey: 'filters.posted7d', days: 7 },
  { value: '30d', labelKey: 'filters.posted30d', days: 30 }
]

export function postedOption(preset: PostedPreset): PostedOption {
  return POSTED_OPTIONS.find((o) => o.value === preset) ?? POSTED_OPTIONS[0]
}

/**
 * 档位对应的绝对下界（ISO 字符串），不限返回 null。
 *
 * 返回绝对时间点而不是小时数，是为了让下推的 SQL 和目标时区解耦：
 * 边界已经在渲染层按本地日历算好，主进程只管比大小。
 */
export function postedSinceOf(preset: PostedPreset, now: Date = new Date()): string | null {
  const { days } = postedOption(preset)
  if (days <= 0) return null
  const from = new Date(now)
  from.setHours(0, 0, 0, 0)
  // days = 1 是今天本身，往前退 0 天；days = 3 退 2 天
  from.setDate(from.getDate() - (days - 1))
  return from.toISOString()
}
