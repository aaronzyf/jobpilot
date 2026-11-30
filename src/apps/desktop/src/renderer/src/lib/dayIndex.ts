/**
 * 连续日序：以 2000-01-01 为第 0 天。
 *
 * 周视图是「一天一列」的横向长条，靠日序号定位就能往前往后无限滚；
 * 用 UTC 取整计算，避免夏令时切换那天算出 23/25 小时导致错一格。
 */
const EPOCH_UTC = Date.UTC(2000, 0, 1)
const DAY_MS = 86_400_000

/** 支持滚动的年份上限，够用且虚拟列表的 count 不会离谱 */
const LAST_YEAR = 2080

export const dayIndexOf = (d: Date): number =>
  Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH_UTC) / DAY_MS)

export const dateOfIndex = (index: number): Date => {
  const d = new Date(2000, 0, 1)
  d.setDate(d.getDate() + index)
  return d
}

export const TOTAL_DAYS = dayIndexOf(new Date(LAST_YEAR, 11, 31)) + 1
