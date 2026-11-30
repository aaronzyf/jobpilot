import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { TriangleAlert } from 'lucide-react'
import type { Interview, InterviewStatus } from '@core'
import { dateOfIndex, dayIndexOf, TOTAL_DAYS } from '@/lib/dayIndex'
import { useI18n } from '@/i18n'
import { clockLabel, interviewStatusMeta, weekdayLabel } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

/** 视口里固定露出 7 天，跟「周」的心理模型对齐 */
const VISIBLE_DAYS = 7
/** 打开时今天落在第几列（1 起算） */
const TODAY_SLOT = 3
/** 视口外多渲染几列，滚动时不会露出空白 */
const OVERSCAN = 7

export interface WeekStripHandle {
  goToday: () => void
  shiftWeeks: (n: number) => void
}

const startOf = (i: Interview) => new Date(i.startsAt).getTime()
const dayKeyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

const dotTone: Record<string, string> = {
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-fg-subtle/60'
}

/**
 * 周视图：一天一列的横向长条，左右可无限滚。
 *
 * 用虚拟列表只渲染视口附近的列（约 3 周），滚动性能与数据量无关；
 * 打开时把今天放在第 3 列，前后都留出可滚动的余地。
 */
export const WeekStrip = forwardRef<
  WeekStripHandle,
  {
    rows: Interview[]
    selectedId: string
    onSelect: (id: string) => void
    statusOf: (i: Interview) => InterviewStatus
    conflictOf: (id: string) => unknown
    /** 首屏左侧第一列的日序号；不传则让今天落在第 3 列 */
    initialIndex?: number
    /** 可见范围变化时上报首尾两列的日序号，供导航栏显示与「今天」定位 */
    onVisibleRange?: (startIdx: number, endIdx: number) => void
  }
>(function WeekStrip(
  { rows, selectedId, onSelect, statusOf, conflictOf, initialIndex, onVisibleRange },
  ref
) {
  const { t, lang } = useI18n()
  const { jobs } = useApp()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [colWidth, setColWidth] = useState(0)

  const todayIdx = useMemo(() => dayIndexOf(new Date()), [])
  const todayKey = useMemo(() => dayKeyOf(new Date()), [])
  const startIdxRef = useRef(initialIndex ?? todayIdx - (TODAY_SLOT - 1))
  const positionedRef = useRef(false)
  const rangeCbRef = useRef(onVisibleRange)
  rangeCbRef.current = onVisibleRange

  const virtualizer = useVirtualizer({
    count: TOTAL_DAYS,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => colWidth || 160,
    horizontal: true,
    overscan: OVERSCAN
  })

  /** 列宽 = 视口宽度 / 7；窗口缩放时保持左侧起始日不动 */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => {
      const next = el.clientWidth / VISIBLE_DAYS
      if (!next) return
      setColWidth((prev) => {
        if (prev && Math.abs(prev - next) > 0.5) el.scrollLeft = startIdxRef.current * next
        return next
      })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /** 拿到列宽后先量一次，再把首屏滚到今天那一列 */
  useEffect(() => {
    if (!colWidth) return
    virtualizer.measure()
    if (positionedRef.current) return
    const el = scrollRef.current
    if (!el) return
    el.scrollLeft = Math.max(0, startIdxRef.current * colWidth)
    positionedRef.current = true
  }, [colWidth, virtualizer])

  /** 滚动时把可见范围报给导航栏，一帧最多算一次 */
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !colWidth) return
    let raf = 0
    const report = () => {
      raf = 0
      const first = Math.round(el.scrollLeft / colWidth)
      startIdxRef.current = first
      rangeCbRef.current?.(first, first + VISIBLE_DAYS - 1)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(report)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    report()
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [colWidth])

  /** 滚动结束后吸到最近的一天，列不会停在半格上 */
  const snapToDay = useCallback(() => {
    const el = scrollRef.current
    if (!el || !colWidth) return
    const target = Math.round(el.scrollLeft / colWidth) * colWidth
    if (Math.abs(target - el.scrollLeft) > 0.5) el.scrollTo({ left: target, behavior: 'smooth' })
  }, [colWidth])

  /** 普通鼠标只有竖滚轮，翻译成横向滚动；触控板横向手势保持原生 */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let timer = 0
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY) || e.deltaY === 0) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
      window.clearTimeout(timer)
      timer = window.setTimeout(snapToDay, 160)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.clearTimeout(timer)
    }
  }, [snapToDay])

  /**
   * 按住拖动横向平移。
   *
   * 位移超过 4px 才认作拖拽并接管指针，普通点击仍然能选中条目；
   * 松手吸到最近一天，一格就是一列。
   */
  const dragRef = useRef<{ id: number; startX: number; startLeft: number; moved: boolean } | null>(
    null
  )
  const movedRef = useRef(false)
  const [dragging, setDragging] = useState(false)

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const el = scrollRef.current
    if (!el) return
    // 按在底部滚动条上时交给原生滚动条，不要抢
    const box = el.getBoundingClientRect()
    if (e.clientY > box.bottom - 12) return
    dragRef.current = { id: e.pointerId, startX: e.clientX, startLeft: el.scrollLeft, moved: false }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    const el = scrollRef.current
    if (!d || !el || d.id !== e.pointerId) return
    const dx = e.clientX - d.startX
    if (!d.moved) {
      if (Math.abs(dx) < 4) return
      d.moved = true
      setDragging(true)
      // 拖起来才接管指针，避免影响普通点击
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        // 合成事件拿不到真实指针，忽略即可
      }
    }
    el.scrollLeft = d.startLeft - dx
  }

  const endDrag = () => {
    const d = dragRef.current
    const el = scrollRef.current
    dragRef.current = null
    setDragging(false)
    if (!d || !el) return
    if (el.hasPointerCapture?.(d.id)) {
      try {
        el.releasePointerCapture(d.id)
      } catch {
        // 同上
      }
    }
    if (!d.moved) return
    // 拖完紧跟的那次 click 不算选中，下一轮事件循环再恢复
    movedRef.current = true
    window.setTimeout(() => {
      movedRef.current = false
    }, 0)
    snapToDay()
  }

  useImperativeHandle(
    ref,
    () => ({
      goToday: () => {
        const el = scrollRef.current
        if (!el || !colWidth) return
        const target = Math.max(0, (todayIdx - (TODAY_SLOT - 1)) * colWidth)
        // 隔了几个月再点「今天」，平滑滚动会拖好几秒，直接跳过去
        if (Math.abs(target - el.scrollLeft) > colWidth * VISIBLE_DAYS * 3) el.scrollLeft = target
        else el.scrollTo({ left: target, behavior: 'smooth' })
      },
      shiftWeeks: (n: number) => {
        const el = scrollRef.current
        if (!el || !colWidth) return
        el.scrollBy({ left: n * VISIBLE_DAYS * colWidth, behavior: 'smooth' })
      }
    }),
    [colWidth, todayIdx]
  )

  const byDay = useMemo(() => {
    const map = new Map<string, Interview[]>()
    for (const i of rows) {
      const k = dayKeyOf(new Date(i.startsAt))
      const bucket = map.get(k)
      if (bucket) bucket.push(i)
      else map.set(k, [i])
    }
    for (const bucket of map.values()) bucket.sort((a, b) => startOf(a) - startOf(b))
    return map
  }, [rows])

  const monthShort = useMemo(
    () => new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short' }),
    [lang]
  )
  const weekdayOf = (d: Date) => weekdayLabel(lang, d.toISOString())

  const visible = virtualizer.getVirtualItems()
  const noneInView = !visible.some((v) => byDay.has(dayKeyOf(dateOfIndex(v.index))))

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={(e) => {
          if (!movedRef.current) return
          e.preventDefault()
          e.stopPropagation()
        }}
        className={cn(
          'min-h-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-x-contain',
          dragging ? 'cursor-grabbing select-none' : 'cursor-grab'
        )}
      >
        <div
          className="relative h-full"
          style={{ width: virtualizer.getTotalSize() }}
        >
          {visible.map((v) => {
            const d = dateOfIndex(v.index)
            const key = dayKeyOf(d)
            const items = byDay.get(key) ?? []
            const isToday = key === todayKey
            const isMonday = d.getDay() === 1
            return (
              <div
                key={v.key}
                className={cn(
                  'absolute top-0 flex h-full flex-col border-r border-line/40',
                  isMonday && 'border-l border-line',
                  isToday && 'bg-accent/[0.045]'
                )}
                style={{ left: 0, width: colWidth || v.size, transform: `translateX(${v.start}px)` }}
              >
                {/* 每列自带表头：星期、日期，月初再补一个月份 */}
                <div className="flex shrink-0 items-center gap-1 overflow-hidden border-b border-line/40 px-1.5 py-1">
                  <span className="min-w-0 truncate text-[9.5px] uppercase tracking-wider text-fg-subtle">
                    {weekdayOf(d)}
                  </span>
                  <span
                    className={cn(
                      'tnum flex h-4 min-w-4 items-center justify-center rounded-full px-0.5 text-[10px]',
                      isToday ? 'bg-accent font-medium text-white' : 'text-fg-muted'
                    )}
                  >
                    {d.getDate()}
                  </span>
                  {/* 列太窄时月份标记会挤掉日期，直接不显示 */}
                  {d.getDate() === 1 && colWidth >= 88 ? (
                    <span className="truncate text-[9px] text-fg-subtle">{monthShort.format(d)}</span>
                  ) : null}
                  {items.length > 0 ? (
                    <span className="tnum ml-auto text-[9px] text-fg-subtle">{items.length}</span>
                  ) : null}
                </div>

                <div className="mt-0.5 min-h-0 flex-1 space-y-[2px] overflow-y-auto px-1 pb-1">
                  {items.map((i) => {
                    const job = jobs.find((j) => j.id === i.jobId)
                    const meta = interviewStatusMeta[statusOf(i)]
                    const active = i.id === selectedId
                    const when = clockLabel(lang, i.startsAt)
                    return (
                      <button
                        key={i.id}
                        type="button"
                        title={`${when} · ${job?.company ?? ''} · ${job?.title ?? ''}`}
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
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {noneInView ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <div className="flex items-center gap-2 rounded-full border border-line bg-surface/90 px-2.5 py-1 text-[10px] text-fg-subtle shadow-sm backdrop-blur">
            <span>{t('interviews.calEmptyWeek')}</span>
            <span className="text-fg-subtle/60">·</span>
            <span>{t('interviews.calEmptyHintWeek')}</span>
          </div>
        </div>
      ) : null}
    </div>
  )
})
