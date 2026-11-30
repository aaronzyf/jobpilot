import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'

/**
 * 设置页的两块骨架：一行「标签 + 说明 + 动作」，一块「标题 + 内容」。
 *
 * 抽出来是因为设置里出现了独立的分组组件（存储、渠道、模型），
 * 每个都要用同一套间距与分隔线；留在页面文件里就只能靠复制。
 */

export function Row({
  label,
  desc,
  children
}: {
  label: ReactNode
  desc?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] text-fg">{label}</div>
        {desc ? (
          <div className="mt-0.5 text-[10.5px] leading-relaxed text-fg-subtle">{desc}</div>
        ) : null}
      </div>
      {children ? <div className="shrink-0">{children}</div> : null}
    </div>
  )
}

export function Block({
  title,
  desc,
  action,
  children
}: {
  title: string
  desc?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <Card>
      <div className="flex items-start justify-between gap-3 px-4 pb-2.5 pt-3">
        <div>
          <div className="text-[12.5px] font-medium">{title}</div>
          {desc ? <div className="mt-0.5 text-[10.5px] text-fg-subtle">{desc}</div> : null}
        </div>
        {action}
      </div>
      {children}
    </Card>
  )
}
