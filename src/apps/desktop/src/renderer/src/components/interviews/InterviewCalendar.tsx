import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react'
import type { Interview, InterviewStatus } from '@core'
import { useI18n } from '@/i18n'
import { clockLabel, interviewStatusMeta, weekdayLabel } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

const startOf = (i: Interview) => new Date(i.startsAt).getTime()
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/** 周一为一周开头 */
const startOfWeek = (d: Date) => {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7))
  return s
}

export type CalendarRange = 'week' | 'month'

const dotTone: Record<string, string> = {
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-fg-subtle/60'
}

/** 月视图每格最多铺几条，余下的折成「还有 N 场」；周视图一天占一整列，直接滚动看全 */
const PER_CELL_MONTH = 3
const PER_CELL_WEEK = 60

/**
 * 面试日历，分周视图与月视图。
 *
 * 只负责「哪几天有哪几场」，具体内容仍在右侧详情里看；
 * 条目颜色跟状态走，同一个人时间冲突的场次带一个警示角标。
 */
export function InterviewCalendar({
  rows,
  selectedId,
  onSelect,
  statusOf,
  anchor,
  range,
  onRangeChange,
  conflictOf
}: {
  rows: Interview[]
  selectedId: string
  onSelect: (id: string) => void
  statusOf: (i: Interview) => InterviewStatus
  /** 切进日历时定位到的日期：周视图落到那一周，月视图落到那个月 */
  anchor: Date
  range: CalendarRange
  onRangeChange: (r: CalendarRange) => void
  conflictOf: (id: string) => unknown
}) {
  const { t, lang } = useI18n()
  const { jobs } = useApp()
  const [cursor, setCursor] = useState(() =>
    range === 'week'
      ? startOfWeek(anchor)
      : new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  )

  const today = useMemo(() => dayKey(new Date()), [])

  /** 周一开头；月视图的行数按当月实际周数走，避免固定六行留一条空行 */
  const { cells, weeks } = useMemo(() => {
    if (range === 'week') {
      const first = startOfWeek(cursor)
      const list = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(first)
        d.setDate(first.getDate() + i)
        return d
      })
      return { cells: list, weeks: 1 }
    }
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
    const lead = (first.getDay() + 6) % 7
    const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate()
    const rowsCount = Math.ceil((lead + daysInMonth) / 7)
    const start = new Date(first)
    start.setDate(1 - lead)
    const list = Array.from({ length: rowsCount * 7 }, (_, i) => {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      return d
    })
    return { cells: list, weeks: rowsCount }
  }, [cursor, range])

  const byDay = useMemo(() => {
    const map = new Map<string, Interview[]>()
    for (const i of rows) {
      const k = dayKey(new Date(i.startsAt))
      const bucket = map.get(k)
      if (bucket) bucket.push(i)
      else map.set(k, [i])
    }
    for (const bucket of map.values()) bucket.sort((a, b) => startOf(a) - startOf(b))
    return map
  }, [rows])

  const weekdayHeads = useMemo(
    () => Array.from({ length: 7 }, (_, i) => weekdayLabel(lang, new Date(2024, 0, 1 + i).toISOString())),
    [lang]
  )

  const locale = lang === 'zh' ? 'zh-CN' : 'en-US'

  const title = useMemo(() => {
    if (range === 'month') {
      return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(cursor)
    }
    const a = cells[0]
    const b = cells[6]
    const md = new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' })
    const dayOnly = new Intl.DateTimeFormat(locale, { day: 'numeric' })
    const withYear = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
    const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()
    // 跨年或不在今年时补上年份；同月只写一次月份（「11月23日 – 29日」）
    const needYear = a.getFullYear() !== b.getFullYear() || a.getFullYear() !== new Date().getFullYear()
    const head = needYear ? withYear.format(a) : md.format(a)
    const tail = sameMonth ? dayOnly.format(b) : needYear ? withYear.format(b) : md.format(b)
    return `${head} – ${tail}`
  }, [cells, cursor, locale, range])

  /** 周视图按周翻，月视图按月翻 */
  const shift = (n: number) =>
    setCursor((c) => {
      if (range === 'week') {
        const s = startOfWeek(c)
        s.setDate(s.getDate() + n * 7)
        return s
      }
      return new Date(c.getFullYear(), c.getMonth() + n, 1)
    })

  const goToday = () => {
    const now = new Date()
    setCursor(
      range === 'week' ? startOfWeek(now) : new Date(now.getFullYear(), now.getMonth(), 1)
    )
  }

  const perCell = range === 'week' ? PER_CELL_WEEK : PER_CELL_MONTH

  const empty = !cells.some((d) => (range === 'week' || d.getMonth() === cursor.getMonth()) && byDay.has(dayKey(d)))

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* 时间范围导航 */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-1.5">
        <span className="min-w-0 truncate text-[12px] font-medium">{title}</span>
        <button
          type="button"
          onClick={goToday}
          className="shrink-0 rounded border border-line px-1.5 py-[1px] text-[10px] text-fg-muted transition-colors hover:text-fg"
        >
          {t('interviews.calToday')}
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {/* 周 / 月切换：只改网格粒度，不换页面 */}
          <div className="mr-1 inline-flex items-center gap-0.5 rounded border border-line p-[1px]">
            {(['week', 'month'] as CalendarRange[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  if (r === range) return
                  // 只对齐到周首，不做月份取整：再来回切的时候还能回到原来那一周
                  if (r === 'week') setCursor((c) => startOfWeek(c))
                  onRangeChange(r)
                }}
                className={cn(
                  'rounded px-1.5 py-[1px] text-[10px] transition-colors',
                  range === r
                    ? 'bg-surface-4 text-fg'
                    : 'text-fg-subtle hover:text-fg'
                )}
              >
                {r === 'week' ? t('interviews.calWeek') : t('interviews.calMonth')}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label={range === 'week' ? t('interviews.calPrevWeek') : t('interviews.calPrev')}
            title={range === 'week' ? t('interviews.calPrevWeek') : t('interviews.calPrev')}
            onClick={() => shift(-1)}
            className="flex h-5 w-5 items-center justify-center rounded text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            aria-label={range === 'week' ? t('interviews.calNextWeek') : t('interviews.calNext')}
            title={range === 'week' ? t('interviews.calNextWeek') : t('interviews.calNext')}
            onClick={() => shift(1)}
            className="flex h-5 w-5 items-center justify-center rounded text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      {/* 星期表头 */}
      <div className="grid shrink-0 grid-cols-7 border-b border-line/70 bg-surface-2/40">
        {weekdayHeads.map((label) => (
          <div
            key={label}
            className="border-r border-line/40 px-1.5 py-1 text-[9.5px] uppercase tracking-wider text-fg-subtle last:border-r-0"
          >
            {label}
          </div>
        ))}
      </div>

      {/* 网格：周视图一行，月视图按当月周数均分 */}
      <div
        className="grid min-h-0 flex-1 grid-cols-7"
        style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}
      >
        {cells.map((d, idx) => {
          const key = dayKey(d)
          const items = byDay.get(key) ?? []
          const inMonth = range === 'week' || d.getMonth() === cursor.getMonth()
          const isToday = key === today
          return (
            <div
              key={key}
              className={cn(
                'flex min-h-0 flex-col border-b border-r border-line/40 p-1 last:border-r-0',
                !inMonth && 'bg-surface-2/20',
                range === 'week' && isToday && 'bg-accent/[0.045]'
              )}
            >
              <div className="flex shrink-0 items-center gap-1">
                <span
                  className={cn(
                    'tnum flex h-4 w-4 items-center justify-center rounded-full text-[10px]',
                    isToday
                      ? 'bg-accent font-medium text-white'
                      : inMonth
                        ? 'text-fg-muted'
                        : 'text-fg-subtle/50'
                  )}
                >
                  {d.getDate()}
                </span>
                {/* 周视图只在行首或月初标一次月份，免得七列重复同一个「11月」 */}
                {range === 'week' && (idx === 0 || d.getDate() === 1) ? (
                  <span className="truncate text-[9.5px] text-fg-subtle">
                    {new Intl.DateTimeFormat(locale, { month: 'short' }).format(d)}
                  </span>
                ) : null}
                {items.length > 0 ? (
                  <span className="tnum ml-auto text-[9px] text-fg-subtle">{items.length}</span>
                ) : null}
              </div>

              <div
                className={cn(
                  'mt-0.5 min-h-0 space-y-[2px]',
                  range === 'week' ? 'flex-1 overflow-y-auto' : 'overflow-hidden'
                )}
              >
                {items.slice(0, perCell).map((i) => {
                  const job = jobs.find((j) => j.id === i.jobId)
                  const meta = interviewStatusMeta[statusOf(i)]
                  const active = i.id === selectedId
                  const when = clockLabel(lang, i.startsAt)
                  const tip = `${when} · ${job?.company ?? ''} · ${job?.title ?? ''}`
                  if (range === 'week') {
                    return (
                      <button
                        key={i.id}
                        type="button"
                        title={tip}
                        onClick={() => onSelect(i.id)}
                        className={cn(
                          'flex w-full flex-col gap-[1px] rounded px-1 py-[3px] text-left transition-colors',
                          active ? 'bg-accent/15 ring-1 ring-accent/40' : 'hover:bg-surface-2'
                        )}
                      >
                        <span className="flex items-center gap-1">
                          <span
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              dotTone[meta.tone] ?? 'bg-fg-subtle'
                            )}
                          />
                          <span className="tnum text-[10px] leading-4 text-fg-muted">{when}</span>
                          {conflictOf(i.id) ? (
                            <TriangleAlert size={8} className="ml-auto shrink-0 text-warning" />
                          ) : null}
                        </span>
                        <span className="w-full truncate text-[10.5px] leading-[15px] text-fg">
                          {job?.company}
                        </span>
                        <span className="w-full truncate text-[9.5px] leading-[13px] text-fg-subtle">
                          {job?.title}
                        </span>
                      </button>
                    )
                  }
                  return (
                    <button
                      key={i.id}
                      type="button"
                      title={tip}
                      onClick={() => onSelect(i.id)}
                      className={cn(
                        'flex w-full items-center gap-1 rounded px-1 py-[1px] text-left transition-colors',
                        active ? 'bg-accent/15 ring-1 ring-accent/40' : 'hover:bg-surface-2',
                        !inMonth && 'opacity-50'
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 shrink-0 rounded-full',
                          dotTone[meta.tone] ?? 'bg-fg-subtle'
                        )}
                      />
                      <span className="tnum shrink-0 text-[9px] leading-4 text-fg-muted">
                        {when}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[9.5px] leading-4 text-fg">
                        {job?.company}
                      </span>
                      {conflictOf(i.id) ? (
                        <TriangleAlert size={8} className="shrink-0 text-warning" />
                      ) : null}
                    </button>
                  )
                })}
                {items.length > perCell ? (
                  <div className="px-1 text-[9px] leading-4 text-fg-subtle">
                    {t('interviews.calMore', { n: items.length - perCell })}
                  </div>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>

      {empty ? (
        <div className="flex shrink-0 items-center justify-center gap-2 border-t border-line px-3 py-1.5 text-[10px] text-fg-subtle">
          <span>{range === 'week' ? t('interviews.calEmptyWeek') : t('interviews.calEmpty')}</span>
          <span className="text-fg-subtle/60">·</span>
          <span>{range === 'week' ? t('interviews.calEmptyHintWeek') : t('interviews.calEmptyHint')}</span>
        </div>
      ) : null}
    </div>
  )
}
