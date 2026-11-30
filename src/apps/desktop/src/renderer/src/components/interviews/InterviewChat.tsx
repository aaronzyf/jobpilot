import { useEffect, useState } from 'react'
import { ArrowUpRight, MessagesSquare } from 'lucide-react'
import { PersonAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty } from '@/components/ui/misc'
import { useI18n } from '@/i18n'
import { clockLabel, dayDiff, dayLabel, stageMeta } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { ConversationView } from '@core'

/**
 * 面试详情里的沟通记录。
 *
 * 只读：这里回答「面试前后聊了什么」，回复动作留在沟通页，
 * 避免在 340px 的窄栏里塞一个编辑框，也免得两处输入框各存一份草稿。
 *
 * 会话按 id 按需读取——面试页的默认切片不带消息正文。
 */
export function InterviewChat({
  conversationId,
  peerFallback
}: {
  conversationId: string
  /** 会话缺失时用面试邀约上的面试官名字兜底，不显示空壳 */
  peerFallback?: string
}) {
  const { loadConversation, go } = useApp()
  const { lang, t } = useI18n()
  /** undefined 表示还在读，null 表示这个 id 已经查不到会话 */
  const [conv, setConv] = useState<ConversationView | null | undefined>(undefined)

  useEffect(() => {
    let alive = true
    setConv(undefined)
    loadConversation(conversationId).then((next) => {
      if (alive) setConv(next)
    })
    return () => {
      alive = false
    }
  }, [conversationId, loadConversation])

  // 本地读一次只要几毫秒，用一行淡文字占位即可，不必摆骨架屏闪一下
  if (conv === undefined) {
    return <div className="px-4 py-3 text-[10.5px] text-fg-subtle">{t('interviews.chatLoading')}</div>
  }

  if (!conv) {
    return (
      <Empty
        title={t('interviews.chatMissingTitle')}
        hint={t('interviews.chatMissingHint', { name: peerFallback ?? t('interviews.noInterviewers') })}
      />
    )
  }

  const meta = stageMeta[conv.stage]

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 对端：这是「跟谁聊的」，与头部的公司信息互补 */}
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
        <PersonAvatar name={conv.peer.name} hue={220} size={22} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11.5px] text-fg">{conv.peer.name}</div>
          <div className="truncate text-[10px] text-fg-subtle">{conv.peer.title}</div>
        </div>
        <Badge tone={meta.tone} className="shrink-0">
          {t(meta.labelKey)}
        </Badge>
        {conv.unread > 0 ? (
          <span className="shrink-0 rounded bg-accent/12 px-1 text-[10px] text-accent">
            {t('interviews.chatUnread', { n: conv.unread })}
          </span>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-gutter:stable]">
        {conv.messages.length === 0 ? (
          <div className="py-10 text-center text-[11px] text-fg-subtle">
            {t('interviews.chatNoMessage')}
          </div>
        ) : (
          conv.messages.map((m, idx) => {
            const prev = conv.messages[idx - 1]
            const showDay = !prev || dayDiff(prev.at) !== dayDiff(m.at)
            const diff = dayDiff(m.at)
            return (
              <div key={m.id}>
                {showDay ? (
                  <div className="my-2 flex items-center gap-2 text-[9.5px] text-fg-subtle">
                    <span className="h-px flex-1 bg-line" />
                    <span className="shrink-0">
                      {diff === 0
                        ? t('messages.dayToday')
                        : diff === 1
                          ? t('messages.dayYesterday')
                          : dayLabel(lang, m.at)}
                    </span>
                    <span className="h-px flex-1 bg-line" />
                  </div>
                ) : null}
                <div className={cn('flex', m.dir === 'out' ? 'justify-end' : 'justify-start')}>
                  <div
                    className={cn(
                      'max-w-[84%] rounded-lg px-2.5 py-1.5 text-[11px] leading-relaxed',
                      m.dir === 'out'
                        ? 'rounded-br-sm bg-accent text-white'
                        : 'rounded-bl-sm border border-line bg-bubble text-fg'
                    )}
                  >
                    <div className="whitespace-pre-wrap break-words">{m.text}</div>
                    <div
                      className={cn(
                        'mt-0.5 text-[9px]',
                        m.dir === 'out' ? 'text-white/65' : 'text-fg-subtle'
                      )}
                    >
                      {clockLabel(lang, m.at)}
                    </div>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* 只读说明 + 去沟通页回复：动作不重复放在底部操作栏 */}
      <div className="flex shrink-0 items-center gap-2 border-t border-line bg-surface-2/50 px-3 py-2">
        <MessagesSquare size={11} className="shrink-0 text-fg-subtle" />
        <span className="min-w-0 flex-1 truncate text-[10px] text-fg-subtle">
          {t('interviews.chatReadOnly')}
        </span>
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0 gap-1"
          onClick={() => go('messages', undefined, conv.id)}
        >
          {t('interviews.chatOpenInbox')}
          <ArrowUpRight size={10} />
        </Button>
      </div>
    </div>
  )
}
