import { useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react'
import type { Interview, InterviewStatus } from '@core'
import { dateOfIndex, dayIndexOf } from '@/lib/dayIndex'
import { WeekStrip, type WeekStripHandle } from '@/components/interviews/WeekStrip'
import { useI18n } from '@/i18n'
import { clockLabel, interviewStatusMeta, weekdayLabel } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

const startOf = (i: Interview) => new Date(i.startsAt).getTime()
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

export type CalendarRange = 'week' | 'month'

const dotTone: Record<string, string> = {
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-fg-subtle/60'
}

/** 月视图每格最多铺几条，余下的折成「还有 N 场」 */
const PER_CELL = 3

/**
 * 面试日历：周视图横向连续滚动，月视图整月一屏。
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
  const locale = lang === 'zh' ? 'zh-CN' : 'en-US'
  const stripRef = useRef<WeekStripHandle | null>(null)

  /** 周视图可见范围的首尾日序号，标题与「今天」都靠它 */
  const [weekSpan, setWeekSpan] = useState<{ start: number; end: number } | null>(null)

  const [cursor, setCursor] = useState(
    () => new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  )

  const today = useMemo(() => dayKey(new Date()), [])

  /** 月视图网格：周一开头，行数按当月实际周数走，避免固定六行留一条空行 */
  const { cells, weeks } = useMemo(() => {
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
  }, [cursor])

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

  /** 周视图标题跟可见范围走：「11月30日 – 12月6日」，同月只写一次月份 */
  const weekTitle = useMemo(() => {
    const todayIdx = dayIndexOf(new Date())
    const a = dateOfIndex(weekSpan?.start ?? todayIdx - 2)
    const b = dateOfIndex(weekSpan?.end ?? todayIdx + 4)
    const md = new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' })
    const dayOnly = new Intl.DateTimeFormat(locale, { day: 'numeric' })
    const withYear = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
    const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()
    const needYear =
      a.getFullYear() !== b.getFullYear() || a.getFullYear() !== new Date().getFullYear()
    const head = needYear ? withYear.format(a) : md.format(a)
    const tail = sameMonth ? dayOnly.format(b) : needYear ? withYear.format(b) : md.format(b)
    return `${head} – ${tail}`
  }, [locale, weekSpan])

  const monthTitle = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(
    cursor
  )

  /** 月视图按月翻 */
  const shiftMonth = (n: number) =>
    setCursor((c) => new Date(c.getFullYear(), c.getMonth() + n, 1))

  const goToday = () => {
    if (range === 'week') {
      stripRef.current?.goToday()
      return
    }
    const now = new Date()
    setCursor(new Date(now.getFullYear(), now.getMonth(), 1))
  }

  const shift = (n: number) => {
    if (range === 'week') stripRef.current?.shiftWeeks(n)
    else shiftMonth(n)
  }

  const monthEmpty = !cells.some(
    (d) => d.getMonth() === cursor.getMonth() && byDay.has(dayKey(d))
  )

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* 时间范围导航 */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-1.5">
        <span className="min-w-0 truncate text-[12px] font-medium">
          {range === 'week' ? weekTitle : monthTitle}
        </span>
        <button
          type="button"
          onClick={goToday}
          className="shrink-0 rounded border border-line px-1.5 py-[1px] text-[10px] text-fg-muted transition-colors hover:text-fg"
        >
          {t('interviews.calToday')}
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {/* 周 / 月切换：只改粒度，不换页面 */}
          <div className="mr-1 inline-flex items-center gap-0.5 rounded border border-line p-[1px]">
            {(['week', 'month'] as CalendarRange[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  if (r === range) return
                  // 切到月视图时落在当前可见的第一天所在月，切回来还能接上
                  if (r === 'month') {
                    setCursor(dateOfIndex(weekSpan?.start ?? dayIndexOf(new Date())))
                  }
                  onRangeChange(r)
                }}
                className={cn(
                  'rounded px-1.5 py-[1px] text-[10px] transition-colors',
                  range === r ? 'bg-surface-4 text-fg' : 'text-fg-subtle hover:text-fg'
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

      {range === 'week' ? (
        <WeekStrip
          ref={stripRef}
          rows={rows}
          selectedId={selectedId}
          onSelect={onSelect}
          statusOf={statusOf}
          conflictOf={conflictOf}
          initialIndex={weekSpan?.start}
          onVisibleRange={(start, end) =>
            setWeekSpan((prev) =>
              prev && prev.start === start && prev.end === end ? prev : { start, end }
            )
          }
        />
      ) : (
        <>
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

          {/* 月历网格 */}
          <div
            className="grid min-h-0 flex-1 grid-cols-7"
            style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}
          >
            {cells.map((d) => {
              const key = dayKey(d)
              const items = byDay.get(key) ?? []
              const inMonth = d.getMonth() === cursor.getMonth()
              const isToday = key === today
              return (
                <div
                  key={key}
                  className={cn(
                    'flex min-h-0 flex-col border-b border-r border-line/40 p-1 last:border-r-0',
                    !inMonth && 'bg-surface-2/20'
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
                    {items.length > 0 ? (
                      <span className="tnum ml-auto text-[9px] text-fg-subtle">{items.length}</span>
                    ) : null}
                  </div>

                  <div className="mt-0.5 min-h-0 space-y-[2px] overflow-hidden">
                    {items.slice(0, PER_CELL).map((i) => {
                      const job = jobs.find((j) => j.id === i.jobId)
                      const meta = interviewStatusMeta[statusOf(i)]
                      const active = i.id === selectedId
                      return (
                        <button
                          key={i.id}
                          type="button"
                          title={`${clockLabel(lang, i.startsAt)} · ${job?.company ?? ''} · ${job?.title ?? ''}`}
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
                          <span className="tnum shrink-0 whitespace-nowrap text-[9px] leading-4 text-fg-muted">
                            {clockLabel(lang, i.startsAt)}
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
                    {items.length > PER_CELL ? (
                      <div className="px-1 text-[9px] leading-4 text-fg-subtle">
                        {t('interviews.calMore', { n: items.length - PER_CELL })}
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>

          {monthEmpty ? (
            <div className="flex shrink-0 items-center justify-center gap-2 border-t border-line px-3 py-1.5 text-[10px] text-fg-subtle">
              <span>{t('interviews.calEmpty')}</span>
              <span className="text-fg-subtle/60">·</span>
              <span>{t('interviews.calEmptyHint')}</span>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
