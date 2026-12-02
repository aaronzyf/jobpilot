import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { Plug, RefreshCw, RotateCcw } from 'lucide-react'
import type {
  SourceConfigField,
  SourceConfigValues,
  SourceConnectCode,
  SourceConnectionStatus,
  SourceText,
  SourceView
} from '@core'
import { sourceConfigSchemaOf } from '@core'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'
import { useI18n, type Lang, type TKey } from '@/i18n'
import {
  authMeta,
  cooldownLeft,
  formatWait,
  relativeLabel,
  sourceStateLabelKey,
  sourceStateMeta
} from '@/lib/meta'
import { useApp } from '@/lib/store'
import { ipc } from '@/services/ipc'
import { cn } from '@/lib/utils'

/** 表单字段：把渠道声明与基础配置抹平成同一种渲染输入 */
interface FormField {
  key: string
  label: string
  hint?: string
  placeholder?: string
  required?: boolean
  type: SourceConfigField['type']
  options?: { value: string; label: string }[]
  min?: number
  max?: number
  unit?: string
  fallback: string | number | boolean
  showWhen?: { key: string; equals: string | number | boolean }
}

const pick = (text: SourceText | undefined, lang: Lang): string =>
  text ? (lang === 'en' ? text.en : text.zh) : ''

/** 排期时间已过就说明这一轮还没跑，不显示成「3 天前」误导成上次执行 */
function nextRunLabel(iso: string | null, lang: Lang, due: string): string {
  if (!iso) return due
  return new Date(iso).getTime() <= Date.now() ? due : relativeLabel(lang, iso)
}

/** 渠道声明 → 表单字段。缺省值缺失时按类型给一个空值，避免受控组件告警 */
function toFormField(field: SourceConfigField, lang: Lang): FormField {
  return {
    key: field.key,
    label: pick(field.label, lang),
    hint: pick(field.help, lang) || undefined,
    placeholder: pick(field.placeholder, lang) || undefined,
    required: field.required,
    type: field.type,
    options: field.options?.map((o) => ({ value: o.value, label: pick(o.label, lang) })),
    min: field.min,
    max: field.max,
    unit: pick(field.unit, lang) || undefined,
    fallback: field.fallback ?? (field.type === 'switch' ? false : field.type === 'number' ? 0 : ''),
    showWhen: field.showWhen
  }
}

const INTERVALS = [15, 30, 60, 120, 360, 720] as const
const INTERVAL_KEYS: Record<number, TKey> = {
  15: 'settings.every15',
  30: 'settings.every30',
  60: 'settings.every1h',
  120: 'settings.every2h',
  360: 'settings.every6h',
  720: 'settings.every12h'
}

/** 连接失败的可预期分支：站点状态码翻译成用户能照着做的提示 */
const CONNECT_KEYS: Record<SourceConnectCode, TKey> = {
  ok: 'settings.sourceConnectOk',
  unsupported: 'settings.sourceConnectUnsupported',
  invalid_code: 'settings.sourceConnectInvalid',
  pending: 'settings.sourceConnectPending',
  denied: 'settings.sourceConnectDenied',
  expired: 'settings.sourceConnectExpired',
  consumed: 'settings.sourceConnectConsumed',
  not_found: 'settings.sourceConnectNotFound',
  rate_limited: 'settings.sourceConnectRateLimited',
  network: 'settings.sourceConnectNetwork'
}

/** 打开表单后左列收窄到的宽度（不含右侧 16px 间距） */
const COL_W = 196
/** 收窄/展开与内容折叠统一的缓动，保持一处可改 */
const EASE = 'duration-300 ease-[cubic-bezier(.22,.61,.36,1)]'
/** 关闭时表单淡出的时长，之后才放开左列宽度 */
const LEAVE_MS = 120

export function SourceSettings({
  onAddSource,
  initialSourceId,
  onInitialSourceHandled
}: {
  onAddSource: () => void
  /** 侧栏点具体渠道进来时，自动展开该渠道的配置表单 */
  initialSourceId?: string
  onInitialSourceHandled?: () => void
}) {
  const { sources, toast, loadSourceConfig, saveSourceConfig, setSourceEnabled, refreshSource } =
    useApp()
  const { t, lang } = useI18n()

  /** null 表示没有打开表单：列表占满整行 */
  const [openId, setOpenId] = useState<string | null>(null)
  const [stored, setStored] = useState<SourceConfigValues>({})
  const [values, setValues] = useState<SourceConfigValues>({})
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  /** 抓取中：按钮禁用并转圈。采集可能跑十几秒，没有反馈会被当成没点上 */
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  /** 外部连接：只保存「连没连」的读模型，令牌始终留在主进程 */
  const [connection, setConnection] = useState<SourceConnectionStatus | null>(null)
  const [connectCode, setConnectCode] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [connectNote, setConnectNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  /** 容器实际可用宽度：百分比与固定宽之间无法过渡，量成像素才能animate */
  const wrapRef = useRef<HTMLDivElement>(null)
  const [fullWidth, setFullWidth] = useState<number | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setFullWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /** 关闭时先让表单淡出，再放开宽度，避免内容被瞬间压扁 */
  const [leaving, setLeaving] = useState(false)
  const leaveTimer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (leaveTimer.current) window.clearTimeout(leaveTimer.current)
    },
    []
  )

  const active = sources.find((s) => s.id === openId) ?? null

  /**
   * 冷却剩余。刷新按钮不禁用：点下去会明确告诉你「还要等多久」，
   * 比一个灰按钮更能解释为什么现在点不动——灰按钮只会让人反复点。
   */
  const cooling = active ? cooldownLeft(active) : null

  const runRefresh = useCallback(async () => {
    if (!active || refreshing) return
    setRefreshing(true)
    setRefreshNote(null)
    try {
      const result = await refreshSource(active.id)
      const mine = result?.outcomes.find((o) => o.sourceId === active.id)
      if (!result || !mine) {
        setRefreshNote({ tone: 'error', text: t('settings.sourceRefreshFailed', { e: '—' }) })
      } else if (mine.skipped) {
        /**
         * 被节流拦下不是失败：一次请求都没发出去。说「失败」会让用户以为站点挂了，
         * 于是继续点；这里必须明确「还要等多久」，点了也没用。
         */
        const wait = mine.retryAfterMs ? formatWait(t, mine.retryAfterMs) : ''
        setRefreshNote({
          tone: 'error',
          text:
            mine.reason === 'rate_limited'
              ? t('settings.sourceThrottledRateLimited', { wait })
              : t('settings.sourceThrottled', { wait })
        })
      } else if (!mine.ok) {
        setRefreshNote({
          tone: 'error',
          text: t('settings.sourceRefreshFailed', { e: mine.error ?? '—' })
        })
      } else if (mine.inserted === 0 && mine.updated === 0) {
        setRefreshNote({ tone: 'ok', text: t('settings.sourceRefreshEmpty') })
      } else {
        setRefreshNote({
          tone: 'ok',
          text: t('settings.sourceRefreshDone', { n: mine.inserted, u: mine.updated })
        })
      }
    } finally {
      setRefreshing(false)
    }
  }, [active, refreshing, refreshSource, t])

  const openForm = useCallback(
    async (id: string) => {
      if (leaveTimer.current) window.clearTimeout(leaveTimer.current)
      setLeaving(false)
      setOpenId(id)
      setLoading(true)
      setValues({})
      setConnectCode('')
      setConnectNote(null)
      setConnection(null)
      const loaded = await loadSourceConfig(id).catch(() => ({}))
      setStored(loaded)
      setValues(loaded)
      setLoading(false)
    },
    [loadSourceConfig]
  )

  const closeForm = useCallback(() => {
    setLeaving(true)
    if (leaveTimer.current) window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => {
      setOpenId(null)
      setLeaving(false)
      setValues({})
      setStored({})
      setConnection(null)
      setConnectCode('')
      setConnectNote(null)
    }, LEAVE_MS)
  }, [])

  /** 表单字段 = 公共字段 + 该渠道自己声明的字段 */
  const commonFields = useMemo<FormField[]>(() => {
    const intervalOptions = INTERVALS.map((v) => ({
      value: String(v),
      label: t(INTERVAL_KEYS[v])
    }))
    return [
      {
        key: 'intervalMin',
        label: t('settings.refresh'),
        type: 'select',
        options: intervalOptions,
        fallback: active?.intervalMin ?? 30,
        hint: t('settings.refreshHint')
      },
      {
        key: 'limit',
        label: t('settings.limitLabel'),
        type: 'number',
        min: 10,
        max: 1000,
        unit: t('settings.limitUnit'),
        fallback: 100,
        hint: t('settings.limitHint')
      },
      {
        key: 'skipApplied',
        label: t('settings.skipAppliedTitle'),
        type: 'switch',
        fallback: true,
        hint: t('settings.skipAppliedDesc')
      }
    ]
  }, [t, active?.intervalMin])

  const schema = openId ? sourceConfigSchemaOf(openId) : null
  const connectionSchema = schema?.connection

  /** 连接状态每次打开渠道都重读一次：令牌可能在别处被撤销 */
  useEffect(() => {
    if (!openId || !connectionSchema) return
    let alive = true
    ipc
      .call('source:connection-status', { sourceId: openId })
      .then((status) => {
        if (alive) setConnection(status)
      })
      .catch(() => {
        if (alive) setConnection(null)
      })
    return () => {
      alive = false
    }
  }, [openId, connectionSchema])

  const doConnect = useCallback(async () => {
    if (!openId || connecting || !connectCode.trim()) return
    setConnecting(true)
    setConnectNote(null)
    try {
      const result = await ipc.call('source:connect', { sourceId: openId, code: connectCode })
      setConnection(result.status)
      setConnectNote({ tone: result.ok ? 'ok' : 'error', text: t(CONNECT_KEYS[result.code]) })
      if (result.ok) {
        setConnectCode('')
        toast(t('settings.sourceConnectOk'), 'success')
      }
    } catch {
      setConnectNote({ tone: 'error', text: t('settings.sourceConnectNetwork') })
    } finally {
      setConnecting(false)
    }
  }, [openId, connectCode, connecting, t, toast])

  const doDisconnect = useCallback(async () => {
    if (!openId) return
    const status = await ipc.call('source:disconnect', { sourceId: openId })
    setConnection(status)
    setConnectCode('')
    setConnectNote(null)
  }, [openId])

  const customFields = useMemo<FormField[]>(
    () => (schema?.groups ?? []).flatMap((g) => g.fields.map((f) => toFormField(f, lang))),
    [schema, lang]
  )

  /**
   * 出网方式。
   *
   * 渠道只要在声明里标了「需要代理」，这里就长出同一套代理字段：
   * 开关、协议、地址、端口与可选认证。字段是全渠道通用的，不写进各自的 groups，
   * 否则每个海外渠道都要重复声明一遍。
   */
  const networkFields = useMemo<FormField[]>(() => {
    const policy = schema?.network
    if (!policy) return []
    const whenOn = { key: 'network.proxyEnabled', equals: true }
    return [
      {
        key: 'network.proxyEnabled',
        label: t('settings.networkProxy'),
        type: 'switch',
        fallback: policy.proxyRecommended,
        hint: t('settings.networkProxyHint')
      },
      {
        key: 'network.proxyType',
        label: t('settings.networkType'),
        type: 'select',
        fallback: 'http',
        options: [
          { value: 'http', label: 'HTTP / HTTPS' },
          { value: 'socks5', label: 'SOCKS5' }
        ],
        showWhen: whenOn
      },
      {
        key: 'network.proxyHost',
        label: t('settings.networkHost'),
        type: 'text',
        placeholder: t('settings.networkHostPlaceholder'),
        required: true,
        fallback: '',
        showWhen: whenOn
      },
      {
        key: 'network.proxyPort',
        label: t('settings.networkPort'),
        type: 'number',
        min: 1,
        max: 65535,
        fallback: 7890,
        showWhen: whenOn
      },
      {
        key: 'network.proxyUser',
        label: t('settings.networkUser'),
        type: 'text',
        placeholder: t('settings.networkUserPlaceholder'),
        fallback: '',
        showWhen: whenOn
      },
      {
        key: 'network.proxyPassword',
        label: t('settings.networkPassword'),
        type: 'password',
        placeholder: t('settings.networkPasswordPlaceholder'),
        fallback: '',
        showWhen: whenOn
      }
    ]
  }, [schema, t])

  const allFields = useMemo(
    () => [...commonFields, ...customFields, ...networkFields],
    [commonFields, customFields, networkFields]
  )

  const valueOf = (key: string): string | number | boolean =>
    values[key] ?? allFields.find((f) => f.key === key)?.fallback ?? ''

  /** 按条收集当前字段值，供保存与脏检查共用 */
  const collect = useCallback((): SourceConfigValues => {
    const out: SourceConfigValues = {}
    for (const field of allFields) {
      if (!isVisible(field, valueOf)) {
        // 被条件隐藏的字段沿用上次保存的值，免得关掉开关再打开发现填过的代理没了
        if (stored[field.key] !== undefined) out[field.key] = stored[field.key]
        continue
      }
      const raw = valueOf(field.key)
      out[field.key] = field.type === 'number' ? Number(raw) || 0 : raw
    }
    return out
  }, [allFields, values, stored])

  const dirty = useMemo(() => {
    const now = collect()
    return Object.keys(now).some((k) => {
      const before = stored[k] ?? allFields.find((f) => f.key === k)?.fallback ?? ''
      return String(now[k]) !== String(before)
    })
  }, [collect, stored, allFields])

  const save = async () => {
    if (!openId || !active) return
    const missing = allFields.filter(
      (f) => f.required && isVisible(f, valueOf) && !String(valueOf(f.key)).trim()
    )
    if (missing.length > 0) {
      toast(t('settings.sourceRequired', { v: missing.map((m) => m.label).join(' / ') }), 'warning')
      return
    }
    setSaving(true)
    const next = collect()
    const ok = await saveSourceConfig(openId, next)
    setSaving(false)
    if (!ok) {
      toast(t('settings.sourceSaveError'), 'danger')
      return
    }
    setStored(next)
    toast(t('settings.sourceSaved', { name: active.name }), 'success')
  }

  /** 点渠道行：没开表单就是打开，已开着就是换一个；脏数据先拦一道 */
  const activate = (id: string) => {
    if (id === openId) return
    if (openId && dirty) {
      toast(t('settings.sourceDirtyBlock'), 'warning')
      return
    }
    void openForm(id)
  }

  /**
   * 从侧栏渠道按钮进来时自动展开对应配置。
   *
   * 走 activate 而不是直接 openForm：用户可能正停在设置页改另一个渠道，
   * 这时点侧栏切换也要受脏数据拦截，不能静默丢掉没保存的修改。
   * id 必须真实存在（可能已失效），且展开后立即通知上层消费意图——
   * 否则每次重渲染都会把用户刚关掉的表单重新打开。
   */
  useEffect(() => {
    if (!initialSourceId) return
    if (sources.some((s) => s.id === initialSourceId)) activate(initialSourceId)
    onInitialSourceHandled?.()
    // activate 每次渲染都是新函数，但意图只在 initialSourceId 出现时消费一次，
    // 把它排除在依赖外是刻意的，否则 dirty 变化就会重新触发展开。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSourceId, sources, onInitialSourceHandled])

  return (
    <div ref={wrapRef} className="mx-auto flex w-full max-w-[880px] items-start">
      {/* 左列：整行卡片与窄栏是同一批节点，宽度和内容一起过渡，不换组件 */}
      <div
        className={cn('min-w-0 shrink-0 transition-all', EASE)}
        style={{
          width: openId ? COL_W + 16 : (fullWidth ?? '100%'),
          paddingRight: openId ? 16 : 0
        }}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="truncate text-[10px] uppercase tracking-wider text-fg-subtle">
            {t('settings.sourceListTitle')}
          </div>
          {/* 窄栏放不下：收成 0 宽而不是直接消失，跟列宽同步动画 */}
          <div
            className={cn('shrink-0 overflow-hidden transition-all', EASE)}
            style={{ maxWidth: openId ? 0 : 120, opacity: openId ? 0 : 1 }}
          >
            <Button variant="outline" size="sm" className="gap-1.5" onClick={onAddSource}>
              <Plug size={11} />
              {t('settings.addSource')}
            </Button>
          </div>
        </div>

        <div
          className={cn('overflow-hidden transition-all', EASE)}
          style={{ maxHeight: openId ? 0 : 40, opacity: openId ? 0 : 1 }}
        >
          <div className="pb-2.5 text-[10.5px] leading-relaxed text-fg-subtle">
            {t('settings.sourcesDesc')}
          </div>
        </div>

        <div className="space-y-2">
          {sources.map((s) => (
            <SourceRow
              key={s.id}
              source={s}
              expanded={!openId}
              selected={s.id === openId}
              onOpen={() => activate(s.id)}
              onToggle={(v) => setSourceEnabled(s.id, v)}
            />
          ))}
        </div>
      </div>

      {/* 右：表单。没打开时不渲染，列表保持整行 */}
      {openId && active ? (
        <Card className={cn('min-w-0 flex-1', leaving ? 'anim-fade-out' : 'anim-slide')}>
          <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-medium text-fg">{active.name}</span>
                <Badge tone={active.region === 'cn' ? 'neutral' : 'accent'}>
                  {active.region === 'cn' ? t('meta.regionCn') : t('meta.regionGlobal')}
                </Badge>
                <Badge tone={sourceStateMeta[active.state].tone} dot>
                  {t(sourceStateLabelKey(active.state, active.auth, active.cooldownReason))}
                </Badge>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-fg-subtle">
                <span>{t('settings.authMethod', { v: t(authMeta[active.auth]) })}</span>
                <span>{t('settings.account', { v: active.account })}</span>
              </div>
            </div>
            {/*
              这里原本还放了一个「冷却 1h47m」的倒计时，窄窗（1024）下把渠道名挤出了
              可视区：右侧三项都是 shrink-0，被压缩的只能是左边。冷却信息在下面那条
              横幅里说得更全（还剩多久 + 为什么 + 点了会怎样），这里就不重复了。
            */}
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => void runRefresh()}
                disabled={refreshing}
              >
                <RefreshCw size={11} className={refreshing ? 'animate-spin' : undefined} />
                {refreshing ? t('settings.sourceRefreshing') : t('settings.sourceRefresh')}
              </Button>
              <Button variant="ghost" size="sm" className="gap-1.5" onClick={closeForm}>
                {t('settings.sourceBack')}
              </Button>
            </div>
          </div>

          {refreshNote ? (
            <div
              className={cn(
                'border-b border-line px-4 py-2 text-[10.5px] leading-relaxed',
                refreshNote.tone === 'error' ? 'bg-danger/8 text-danger/90' : 'bg-accent/8 text-accent'
              )}
            >
              {refreshNote.text}
            </div>
          ) : null}

          {/*
            三种状态说三件事，不能合并成一句：
            - 冷却中：「站点让你等」，点了也没用，所以不能叫人去点刷新；
            - 需要登录：会话过期，去重新登录；
            - 公开渠道抓取失败：网络或接口问题，可能可以重试。
          */}
          {cooling ? (
            <div className="border-b border-line bg-warning/8 px-4 py-2 text-[10.5px] leading-relaxed text-warning/90">
              {t('settings.sourceCoolingNote', { wait: formatWait(t, cooling) })}
            </div>
          ) : active.state === 'error' ? (
            <div className="border-b border-line bg-danger/8 px-4 py-2 text-[10.5px] leading-relaxed text-danger/90">
              {t(active.auth === 'none' ? 'settings.sourceFetchNote' : 'settings.sourceReloginNote')}
            </div>
          ) : null}

          {loading ? (
            <div className="px-4 py-6 text-[11.5px] text-fg-subtle">{t('settings.sourceLoading')}</div>
          ) : (
            <>
              <Section
                title={t('settings.sourceCommonTitle')}
                desc={t('settings.sourceCommonDesc')}
              >
                {commonFields.map((f) => (
                  <FieldRow
                    key={f.key}
                    field={f}
                    value={valueOf(f.key)}
                    onChange={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
                  />
                ))}
              </Section>

              {connectionSchema ? (
                <Section
                  title={pick(connectionSchema.title, lang)}
                  desc={pick(connectionSchema.desc, lang)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Badge tone={connection?.connected ? 'success' : 'neutral'} dot>
                        {connection?.connected
                          ? pick(connectionSchema.connected, lang)
                          : pick(connectionSchema.disconnected, lang)}
                      </Badge>
                      {connection?.connected ? (
                        <span className="truncate text-[10.5px] text-fg-subtle">
                          {connection.detail}
                        </span>
                      ) : null}
                    </div>
                    {connection?.connected ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void doDisconnect()}
                      >
                        {pick(connectionSchema.disconnect, lang)}
                      </Button>
                    ) : null}
                  </div>

                  {connection === null ? (
                    <div className="text-[10.5px] text-fg-subtle">
                      {t('settings.sourceConnectChecking')}
                    </div>
                  ) : null}

                  {connection && !connection.connected ? (
                    <>
                      <Field
                        label={pick(connectionSchema.codeLabel, lang)}
                        hint={pick(connectionSchema.help, lang)}
                      >
                        <Input
                          type="password"
                          value={connectCode}
                          placeholder={pick(connectionSchema.codePlaceholder, lang)}
                          onChange={(e) => setConnectCode(e.target.value)}
                          className="h-8 text-[11.5px]"
                        />
                      </Field>
                      <div className="flex justify-end">
                        <Button
                          size="sm"
                          onClick={() => void doConnect()}
                          disabled={connecting || !connectCode.trim()}
                        >
                          {connecting ? t('settings.sourceSaving') : pick(connectionSchema.action, lang)}
                        </Button>
                      </div>
                    </>
                  ) : null}

                  {connectNote ? (
                    <div
                      className={cn(
                        'text-[10.5px] leading-relaxed',
                        connectNote.tone === 'ok' ? 'text-success' : 'text-danger'
                      )}
                    >
                      {connectNote.text}
                    </div>
                  ) : null}
                </Section>
              ) : null}

              <Section
                title={schema ? pick(schema.title, lang) : t('settings.sourceCustomTitle')}
                desc={schema ? pick(schema.desc, lang) : t('settings.sourceNoSchema')}
              >
                {customFields.length === 0 ? (
                  <div className="text-[10.5px] text-fg-subtle">
                    {t('settings.sourceNoSchema')}
                  </div>
                ) : (
                  customFields.map((f) =>
                    isVisible(f, valueOf) ? (
                      <FieldRow
                        key={f.key}
                        field={f}
                        value={valueOf(f.key)}
                        onChange={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
                      />
                    ) : null
                  )
                )}
              </Section>

              {schema?.network ? (
                <Section
                  title={t('settings.networkTitle')}
                  desc={pick(schema.network.hint, lang)}
                >
                  {networkFields.map((f) =>
                    isVisible(f, valueOf) ? (
                      <FieldRow
                        key={f.key}
                        field={f}
                        value={valueOf(f.key)}
                        onChange={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
                      />
                    ) : null
                  )}
                </Section>
              ) : null}

              {/* 表单比窗口高时保存按钮会滚出视野，贴底常驻 */}
              <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 rounded-b-lg border-t border-line bg-surface px-4 py-3">
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setValues({})}
                  disabled={!dirty}
                >
                  <RotateCcw size={11} />
                  {t('settings.sourceReset')}
                </Button>
                <div className="flex items-center gap-2">
                  <span className="text-[10.5px] text-fg-subtle">
                    {dirty ? t('settings.sourceDirty') : t('settings.sourceClean')}
                  </span>
                  <Button variant="outline" size="sm" onClick={closeForm}>
                    {t('settings.sourceCancel')}
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => void save()} disabled={saving || !dirty}>
                    {saving ? t('settings.sourceSaving') : t('settings.sourceSave')}
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      ) : null}
    </div>
  )
}

/** 条件字段：依赖项取到指定值时才显示，例如选「GraphQL 接口」才出现接口地址 */
function isVisible(field: FormField, valueOf: (key: string) => string | number | boolean): boolean {
  if (!field.showWhen) return true
  return String(valueOf(field.showWhen.key)) === String(field.showWhen.equals)
}

function Section({
  title,
  desc,
  children
}: {
  title: string
  desc?: string
  children: ReactNode
}) {
  return (
    <div className="border-b border-line px-4 py-3 last:border-b-0">
      <div className="mb-2">
        <div className="text-[11.5px] font-medium text-fg">{title}</div>
        {desc ? (
          <div className="mt-0.5 text-[10px] leading-relaxed text-fg-subtle">{desc}</div>
        ) : null}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  )
}

function FieldRow({
  field,
  value,
  onChange
}: {
  field: FormField
  value: string | number | boolean
  onChange: (v: string | number | boolean) => void
}) {
  if (field.type === 'switch') {
    return (
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[11.5px] text-fg-muted">{field.label}</div>
          {field.hint ? (
            <div className="mt-0.5 text-[10px] leading-relaxed text-fg-subtle">{field.hint}</div>
          ) : null}
        </div>
        <Switch checked={Boolean(value)} onChange={onChange} />
      </div>
    )
  }

  const hint = field.required ? `${field.hint ?? ''}${field.hint ? ' · ' : ''}*` : field.hint

  return (
    <Field label={field.label} hint={hint}>
      <div className="flex items-center gap-2">
        {field.type === 'select' ? (
          <Select
            value={String(value)}
            onChange={(e) => onChange(e.target.value)}
            className="h-8 text-[11.5px]"
          >
            {(field.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        ) : field.type === 'textarea' ? (
          <Textarea
            value={String(value)}
            rows={3}
            placeholder={field.placeholder}
            onChange={(e) => onChange(e.target.value)}
            className="h-auto text-[11.5px]"
          />
        ) : field.type === 'number' ? (
          <>
            <Input
              type="number"
              value={String(value)}
              min={field.min}
              max={field.max}
              placeholder={field.placeholder}
              onChange={(e) => onChange(Number(e.target.value))}
              className="h-8 max-w-[140px] text-[11.5px]"
            />
            {field.unit ? (
              <span className="text-[10.5px] text-fg-subtle">{field.unit}</span>
            ) : null}
          </>
        ) : (
          <Input
            type={field.type === 'password' ? 'password' : 'text'}
            value={String(value)}
            placeholder={field.placeholder}
            onChange={(e) => onChange(e.target.value)}
            className="h-8 text-[11.5px]"
          />
        )}
      </div>
    </Field>
  )
}

/**
 * 一条渠道：宽态是详情卡片，窄态是单行。
 * 两态共用同一批节点，靠 padding / 折叠块 / 徽标宽度过渡完成变形，
 * 这样打开表单时列表是「收缩」而不是换成另一个页面。
 */
function SourceRow({
  source,
  expanded,
  selected,
  onOpen,
  onToggle
}: {
  source: SourceView
  expanded: boolean
  selected: boolean
  onOpen: () => void
  onToggle: (v: boolean) => void
}) {
  const { t, lang } = useI18n()
  const meta = source.enabled ? sourceStateMeta[source.state] : sourceStateMeta.paused
  const cooling = cooldownLeft(source)
  const stateLabel = source.enabled
    ? sourceStateLabelKey(source.state, source.auth, source.cooldownReason)
    : sourceStateMeta.paused.labelKey
  /** 只在展开态出现的外围元素：宽度收成 0，不参与窄栏排版 */
  const aside = (max: number): CSSProperties => ({
    maxWidth: expanded ? max : 0,
    opacity: expanded ? 1 : 0
  })

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        // 行内还有开关和按钮：焦点在它们身上时，空格属于它们。
        // 不判断来源就会一次按空格同时展开面板、又切换开关。
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      className={cn(
        'relative cursor-pointer overflow-hidden rounded-lg border transition-all',
        'before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[2px] before:rounded-full before:bg-accent before:transition-opacity',
        selected && !expanded ? 'before:opacity-100' : 'before:opacity-0',
        EASE,
        expanded
          ? 'border-line bg-surface px-4 py-3 hover:border-line-strong'
          : selected
            ? 'border-transparent bg-surface-3 px-2 py-1.5'
            : 'border-transparent px-2 py-1.5 hover:bg-surface-2'
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dot)} />
        <span
          className={cn(
            'min-w-0 flex-1 truncate transition-colors',
            EASE,
            expanded
              ? 'text-[12.5px] font-medium text-fg'
              : selected
                ? 'text-[12px] text-fg'
                : 'text-[12px] text-fg-muted'
          )}
        >
          {source.name}
        </span>

        <div
          className={cn('flex shrink-0 items-center gap-1.5 overflow-hidden transition-all', EASE)}
          style={aside(220)}
        >
          <Badge tone={source.region === 'cn' ? 'neutral' : 'accent'}>
            {source.region === 'cn' ? t('meta.regionCn') : t('meta.regionGlobal')}
          </Badge>
          <Badge tone={meta.tone} dot>
            {t(stateLabel)}
          </Badge>
        </div>

        <div
          className={cn('flex shrink-0 items-center overflow-hidden transition-all', EASE)}
          style={aside(76)}
        >
          <span className="whitespace-nowrap text-[10.5px] text-fg-subtle">
            {t('settings.sourceEnabledLabel')}
          </span>
        </div>

        <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
          <Switch size="sm" checked={source.enabled} onChange={onToggle} />
        </span>

        <div
          className={cn('shrink-0 overflow-hidden transition-all', EASE)}
          style={aside(72)}
        >
          <span onClick={(e) => e.stopPropagation()}>
            <Button
              variant={source.state === 'error' ? 'primary' : 'outline'}
              size="sm"
              className="whitespace-nowrap"
              onClick={onOpen}
            >
              {t('settings.config')}
            </Button>
          </span>
        </div>
      </div>

      {/* 详情行：用 grid 行高 1fr → 0fr 折叠，比直接隐藏多一个高度过渡 */}
      <div
        className={cn(
          'grid transition-all',
          EASE,
          expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-fg-subtle">
            <span>{t('settings.authMethod', { v: t(authMeta[source.auth]) })}</span>
            <span>{t('settings.account', { v: source.account })}</span>
            <span>{t('settings.detailCap', { v: source.capabilities.join(' / ') })}</span>
          </div>
          <div className="mt-1 text-[10px] leading-relaxed text-fg-subtle">
            {t('settings.runSummary', {
              last: source.lastRunAt ? relativeLabel(lang, source.lastRunAt) : '—',
              next: nextRunLabel(source.nextRunAt, lang, t('settings.nextDue')),
              n: source.found
            })}
          </div>
          {/*
            冷却单独一行、用警示色：它和上面的「计划下次刷新」不是一回事，
            混进同一句会读成「等一会儿自己会跑」，实际是撞了限流墙、
            过了这个点才允许再试。
          */}
          {cooling ? (
            <div className="mt-1 text-[10px] leading-relaxed text-warning/90">
              {t('settings.sourceCooling', { wait: formatWait(t, cooling) })} ·{' '}
              {t('settings.sourceCoolingHint')}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
