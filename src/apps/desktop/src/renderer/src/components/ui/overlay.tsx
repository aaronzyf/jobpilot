import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

function useEscape(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, onClose])
}

/** 可聚焦元素：Tab 顺序按 DOM 顺序走，所以这里只负责找出候选 */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',')

/**
 * 把键盘焦点锁在浮层里，关闭后还给打开它的那个元素。
 *
 * 只挂 Esc 是不够的：浮层是 fixed 定位的兄弟节点，不是 DOM 里的后续元素，
 * 焦点还留在背后的页面上，Tab 会一路穿到被遮住的按钮里去。
 * 焦点也必须在关闭时还回去，否则键盘用户会掉回文档开头。
 */
function useFocusTrap<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null)

  useEffect(() => {
    if (!active) return
    const panel = ref.current
    const previous = document.activeElement as HTMLElement | null
    // 先落在面板本身：直接跳第一个控件会让 Enter 一按就触发它
    panel?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !panel) return
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      )
      if (items.length === 0) {
        e.preventDefault()
        panel.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const onPanel = document.activeElement === panel
      if (e.shiftKey && (onPanel || document.activeElement === first)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (onPanel || document.activeElement === last)) {
        e.preventDefault()
        first.focus()
      }
    }
    // 捕获阶段拦，避免面板内的组件先吃掉 Tab
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (previous && document.contains(previous)) previous.focus()
    }
  }, [active])

  return ref
}

const widths = {
  sm: 'max-w-[420px]',
  md: 'max-w-[560px]',
  lg: 'max-w-[760px]'
}

/**
 * 浮层挂到 body 上。
 *
 * 页面容器带入场动画（transform），会让内部的 fixed 元素改以该容器为参照，
 * 结果弹窗被裁在页面里、层级也被兄弟元素盖住。挂到 body 才是一贯的整屏浮层。
 */
export function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null
  return createPortal(children, document.body)
}

export function Dialog({
  open,
  onClose,
  title,
  desc,
  children,
  footer,
  width = 'md'
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  desc?: ReactNode
  children: ReactNode
  footer?: ReactNode
  width?: keyof typeof widths
}) {
  useEscape(open, onClose)
  const panelRef = useFocusTrap<HTMLDivElement>(open)
  const titleId = useId()
  if (!open) return null

  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex items-start justify-center px-6 pt-[9vh]">
        <div className="anim-fade absolute inset-0 bg-scrim backdrop-blur-[2px]" onClick={onClose} />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className={cn(
            'anim-pop relative flex max-h-[82vh] w-full flex-col overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[0_24px_64px_-12px_rgba(0,0,0,0.7)] outline-none',
            widths[width]
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <div id={titleId} className="text-[13px] font-medium text-fg">
                {title}
              </div>
              {desc ? <div className="mt-0.5 text-[11.5px] text-fg-subtle">{desc}</div> : null}
            </div>
            <button
              onClick={onClose}
              className="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-subtle hover:bg-surface-3 hover:text-fg"
            >
              <X size={14} strokeWidth={1.8} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">{children}</div>
          {footer ? (
            <div className="flex items-center justify-end gap-2 border-t border-line bg-surface-2/60 px-4 py-2.5">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </Portal>
  )
}

export function Sheet({
  open,
  onClose,
  title,
  desc,
  children,
  footer,
  width = 420
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  desc?: ReactNode
  children: ReactNode
  footer?: ReactNode
  width?: number
}) {
  useEscape(open, onClose)
  const panelRef = useFocusTrap<HTMLElement>(open)
  const titleId = useId()
  if (!open) return null

  return (
    <Portal>
      <div className="fixed inset-0 z-40 flex justify-end">
        <div className="anim-fade absolute inset-0 bg-scrim-soft" onClick={onClose} />
        <aside
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="anim-slide relative flex h-full flex-col border-l border-line-strong bg-surface shadow-[-16px_0_48px_-16px_rgba(0,0,0,0.6)] outline-none"
          style={{ width }}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <div id={titleId} className="text-[13px] font-medium text-fg">
                {title}
              </div>
              {desc ? <div className="mt-0.5 text-[11.5px] text-fg-subtle">{desc}</div> : null}
            </div>
            <button
              onClick={onClose}
              className="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-subtle hover:bg-surface-3 hover:text-fg"
            >
              <X size={14} strokeWidth={1.8} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
          {footer ? (
            <div className="flex items-center justify-end gap-2 border-t border-line bg-surface-2/60 px-4 py-2.5">
              {footer}
            </div>
          ) : null}
        </aside>
      </div>
    </Portal>
  )
}

export function Popover({
  trigger,
  children,
  align = 'end',
  side = 'bottom',
  className,
  mode = 'click',
  portal = false,
  closeOnItemClick = false
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode
  children: ReactNode
  align?: 'start' | 'end'
  /** 面板展开方向：bottom 朝下（默认），top 朝上，用于贴近窗口底部的触发器 */
  side?: 'bottom' | 'top'
  className?: string
  /** hover 用于「悬停看选项、点击选项切换」的场景，默认仍是点击触发 */
  mode?: 'click' | 'hover'
  /** 挂到 body 并用 fixed 定位，避免被带 overflow-hidden 的容器裁掉 */
  portal?: boolean
  /** 菜单型浮层：点面板里的任意按钮后收起 */
  closeOnItemClick?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [style, setStyle] = useState<CSSProperties | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<number | null>(null)

  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    closeTimer.current = null
  }
  /**
   * 触发器与浮层之间留了 6px 视觉空隙，这段空隙归浮层所有（见下面的 padding），
   * 鼠标穿过去不会掉在「谁都不属于」的真空里。宽限期只是兜底：
   * 斜着移出、或者手慢在边角停留一下时，浮层仍要等一会儿才收。
   */
  const scheduleClose = () => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => setOpen(false), 260)
  }
  const changeOpen = (next: boolean) => {
    cancelClose()
    setOpen(next)
  }

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    []
  )

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (ref.current?.contains(target) || panelRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  /**
   * 悬停用原生 mouseenter/mouseleave，不依赖 React 的 enter/leave 合成事件：
   * 合成事件按 relatedTarget 拼装，在触发器与 portal 浮层之间移动时容易漏一次。
   */
  useEffect(() => {
    if (mode !== 'hover' || !ref.current) return
    const el = ref.current
    const enter = () => {
      cancelClose()
      setOpen(true)
    }
    const leave = () => scheduleClose()
    el.addEventListener('mouseenter', enter)
    el.addEventListener('mouseleave', leave)
    return () => {
      el.removeEventListener('mouseenter', enter)
      el.removeEventListener('mouseleave', leave)
    }
  }, [mode])

  useEffect(() => {
    if (mode !== 'hover' || !open || !panelRef.current) return
    const el = panelRef.current
    el.addEventListener('mouseenter', cancelClose)
    el.addEventListener('mouseleave', scheduleClose)
    return () => {
      el.removeEventListener('mouseenter', cancelClose)
      el.removeEventListener('mouseleave', scheduleClose)
    }
  }, [mode, open])

  /**
   * 点面板里的按钮就收起。
   *
   * 这里必须延到事件派发结束之后再收：这个监听挂在面板 DOM 上，早于 React
   * 挂在容器上的委托监听触发。一旦在点击途中把面板卸载掉，事件继续冒泡时
   * target 已经脱离文档，React 找不到对应的 fiber，按钮自己的 onClick 就丢了
   * ——表现是「点菜单项没反应，但菜单自己收起来了」。
   */
  useEffect(() => {
    if (!open || !closeOnItemClick || !panelRef.current) return
    const el = panelRef.current
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('button')) {
        window.setTimeout(() => setOpen(false), 0)
      }
    }
    el.addEventListener('click', onClick)
    return () => el.removeEventListener('click', onClick)
  }, [open, closeOnItemClick])

  useLayoutEffect(() => {
    if (!open || !portal || !ref.current) return
    const rect = ref.current.getBoundingClientRect()
    // 与触发器的 6px 间隙由外层的 padding 提供（那是命中区），所以这里贴边即可
    setStyle({
      position: 'fixed',
      ...(side === 'top'
        ? { bottom: window.innerHeight - rect.top }
        : { top: rect.bottom }),
      ...(align === 'start'
        ? { left: rect.left }
        : { right: window.innerWidth - rect.right })
    })
  }, [open, portal, side, align])

  /**
   * 外层只管命中区与定位，内层才是带边框和阴影的那块面板。
   *
   * 分开的原因是悬停菜单：如果 6px 空隙是 margin，鼠标从触发器移到菜单项时
   * 会先离开触发器（触发收起），再落进空气，再进入面板——手慢一点菜单就没了。
   * 空隙做成外层 padding 后，鼠标一路都在同一个元素里。
   */
  const panel = open ? (
    <div
      ref={panelRef}
      style={style ?? undefined}
      className={cn(
        'z-30',
        portal
          ? ''
          : cn(
              'absolute',
              side === 'top' ? 'bottom-full pb-1.5' : 'top-full pt-1.5',
              align === 'end' ? 'right-0' : 'left-0'
            ),
        portal ? (side === 'top' ? 'pb-1.5' : 'pt-1.5') : null
      )}
    >
      <div
        className={cn(
          'anim-pop min-w-[212px] overflow-hidden rounded-lg border border-line-strong bg-surface-2 py-1 shadow-[0_16px_40px_-8px_var(--popover-shadow)]',
          className
        )}
      >
        {children}
      </div>
    </div>
  ) : null

  return (
    <>
      <div ref={ref} className="relative">
        {trigger({ open, toggle: () => changeOpen(mode === 'hover' ? true : !open) })}
        {portal ? null : panel}
      </div>
      {portal && panel ? <Portal>{panel}</Portal> : null}
    </>
  )
}

export function MenuItem({
  children,
  onClick,
  selected,
  hint
}: {
  children: ReactNode
  onClick?: () => void
  selected?: boolean
  hint?: string
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors',
        selected ? 'text-fg' : 'text-fg-muted hover:bg-surface-3 hover:text-fg'
      )}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint ? <span className="shrink-0 text-[10.5px] text-fg-subtle">{hint}</span> : null}
      {selected ? <span className="h-1 w-1 shrink-0 rounded-full bg-accent" /> : null}
    </button>
  )
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-2.5 pb-1 pt-1.5 text-[10px] uppercase tracking-wider text-fg-subtle">
      {children}
    </div>
  )
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-line" />
}
