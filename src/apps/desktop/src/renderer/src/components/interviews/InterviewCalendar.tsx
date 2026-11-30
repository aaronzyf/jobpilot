import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react'
import type { Interview, InterviewStatus } from '@core'
import { useI18n } from '@/i18n'
import { clockLabel, interviewStatusMeta, weekdayLabel } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

const startOf = (i: Interview) => new Date(i.startsAt).getTime()
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

const dotTone: Record<string, string> = {
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-fg-subtle/60'
}

/** 每格最多铺几条，余下的折成「还有 N 场」 */
const PER_CELL = 3

/**
 * 面试月历。
 *
 * 只负责「哪一天有哪几场」，具体内容仍在右侧详情里看；
 * 条目颜色跟状态走，同一个人时间冲突的场次带一个警示角标。
 */
export function InterviewCalendar({
  rows,
  selectedId,
  onSelect,
  statusOf,
  initialMonth,
  conflictOf
}: {
  rows: Interview[]
  selectedId: string
  onSelect: (id: string) => void
  statusOf: (i: Interview) => InterviewStatus
  initialMonth: Date
  conflictOf: (id: string) => unknown
}) {
  const { t, lang } = useI18n()
  const { jobs } = useApp()
  const [cursor, setCursor] = useState(
    () => new Date(initialMonth.getFullYear(), initialMonth.getMonth(), 1)
  )

  const today = useMemo(() => {
    const d = new Date()
    return dayKey(d)
  }, [])

  /** 周一开头；行数按当月实际周数走，避免固定六行留一条空行 */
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

  const monthTitle = new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: 'long'
  }).format(cursor)

  const shift = (n: number) =>
    setCursor((c) => new Date(c.getFullYear(), c.getMonth() + n, 1))

  const monthEmpty = !cells.some((d) => d.getMonth() === cursor.getMonth() && byDay.has(dayKey(d)))

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* 月份导航 */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-1.5">
        <span className="text-[12px] font-medium">{monthTitle}</span>
        <button
          type="button"
          onClick={() => setCursor(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}
          className="rounded border border-line px-1.5 py-[1px] text-[10px] text-fg-muted transition-colors hover:text-fg"
        >
          {t('interviews.calToday')}
        </button>
        <div className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            aria-label={t('interviews.calPrev')}
            title={t('interviews.calPrev')}
            onClick={() => shift(-1)}
            className="flex h-5 w-5 items-center justify-center rounded text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            aria-label={t('interviews.calNext')}
            title={t('interviews.calNext')}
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
                      <span className="tnum shrink-0 text-[9px] leading-4 text-fg-muted">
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
    </div>
  )
}
