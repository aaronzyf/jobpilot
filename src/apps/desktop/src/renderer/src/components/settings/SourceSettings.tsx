import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Plug, RotateCcw } from 'lucide-react'
import type {
  SourceConfigField,
  SourceConfigValues,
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
import { authMeta, relativeLabel, sourceStateMeta } from '@/lib/meta'
import { useApp } from '@/lib/store'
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

const INTERVALS = [15, 30, 60, 120, 360] as const
const INTERVAL_KEYS: Record<number, TKey> = {
  15: 'settings.every15',
  30: 'settings.every30',
  60: 'settings.every1h',
  120: 'settings.every2h',
  360: 'settings.every6h'
}

export function SourceSettings({ onAddSource }: { onAddSource: () => void }) {
  const { sources, toast, loadSourceConfig, saveSourceConfig, setSourceEnabled } = useApp()
  const { t, lang } = useI18n()

  /** null 表示没有打开表单：列表占满整行 */
  const [openId, setOpenId] = useState<string | null>(null)
  const [stored, setStored] = useState<SourceConfigValues>({})
  const [values, setValues] = useState<SourceConfigValues>({})
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  const active = sources.find((s) => s.id === openId) ?? null

  const openForm = useCallback(
    async (id: string) => {
      setOpenId(id)
      setLoading(true)
      setValues({})
      const loaded = await loadSourceConfig(id).catch(() => ({}))
      setStored(loaded)
      setValues(loaded)
      setLoading(false)
    },
    [loadSourceConfig]
  )

  const closeForm = useCallback(() => {
    setOpenId(null)
    setValues({})
    setStored({})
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
  const customFields = useMemo<FormField[]>(
    () => (schema?.groups ?? []).flatMap((g) => g.fields.map((f) => toFormField(f, lang))),
    [schema, lang]
  )
  const allFields = useMemo(() => [...commonFields, ...customFields], [commonFields, customFields])

  const valueOf = (key: string): string | number | boolean =>
    values[key] ?? allFields.find((f) => f.key === key)?.fallback ?? ''

  /** 按条收集当前字段值，供保存与脏检查共用 */
  const collect = useCallback((): SourceConfigValues => {
    const out: SourceConfigValues = {}
    for (const field of allFields) {
      if (!isVisible(field, valueOf)) continue
      const raw = valueOf(field.key)
      out[field.key] = field.type === 'number' ? Number(raw) || 0 : raw
    }
    return out
  }, [allFields, values])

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

  return (
    <div className="mx-auto flex w-full max-w-[880px] items-start gap-4">
      {/* 左：渠道列表。打开表单后收窄成窄栏 */}
      <div className={cn('min-w-0', openId ? 'w-[196px] shrink-0' : 'w-full')}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="text-[10px] uppercase tracking-wider text-fg-subtle">
            {t('settings.sourceListTitle')}
          </div>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={onAddSource}>
            <Plug size={11} />
            {t('settings.addSource')}
          </Button>
        </div>

        {openId ? (
          <div className="space-y-1">
            {sources.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  if (s.id === openId) return
                  // 未保存就切走会静默丢掉刚填的内容，先提示
                  if (dirty) {
                    toast(t('settings.sourceDirtyBlock'), 'warning')
                    return
                  }
                  void openForm(s.id)
                }}
                className={cn(
                  'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors',
                  s.id === openId ? 'bg-surface-3 text-fg' : 'text-fg-muted hover:bg-surface-2'
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 shrink-0 rounded-full',
                    sourceStateMeta[s.state].dot
                  )}
                />
                <span className="min-w-0 flex-1 truncate text-[12px]">{s.name}</span>
                <Switch
                  size="sm"
                  checked={s.enabled}
                  onChange={(v) => setSourceEnabled(s.id, v)}
                />
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="text-[10.5px] leading-relaxed text-fg-subtle">
              {t('settings.sourcesDesc')}
            </div>
            {sources.map((s) => (
              <SourceCard
                key={s.id}
                source={s}
                onConfig={() => void openForm(s.id)}
                onToggle={(v) => setSourceEnabled(s.id, v)}
              />
            ))}
          </div>
        )}
      </div>

      {/* 右：表单。没打开时不渲染，列表保持整行 */}
      {openId && active ? (
        <Card className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-medium text-fg">{active.name}</span>
                <Badge tone={active.region === 'cn' ? 'neutral' : 'accent'}>
                  {active.region === 'cn' ? t('meta.regionCn') : t('meta.regionGlobal')}
                </Badge>
                <Badge tone={sourceStateMeta[active.state].tone} dot>
                  {t(sourceStateMeta[active.state].labelKey)}
                </Badge>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-fg-subtle">
                <span>{t('settings.authMethod', { v: t(authMeta[active.auth]) })}</span>
                <span>{t('settings.account', { v: active.account })}</span>
              </div>
            </div>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={closeForm}>
              {t('settings.sourceBack')}
            </Button>
          </div>

          {active.state === 'error' ? (
            <div className="border-b border-line bg-danger/8 px-4 py-2 text-[10.5px] leading-relaxed text-danger/90">
              {t('settings.sourceReloginNote')}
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

function SourceCard({
  source,
  onConfig,
  onToggle
}: {
  source: SourceView
  onConfig: () => void
  onToggle: (v: boolean) => void
}) {
  const { t, lang } = useI18n()
  const meta = source.enabled ? sourceStateMeta[source.state] : sourceStateMeta.paused

  return (
    <Card className="px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[12.5px] font-medium text-fg">{source.name}</span>
            <Badge tone={source.region === 'cn' ? 'neutral' : 'accent'}>
              {source.region === 'cn' ? t('meta.regionCn') : t('meta.regionGlobal')}
            </Badge>
            <Badge tone={meta.tone} dot>
              {t(meta.labelKey)}
            </Badge>
          </div>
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
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[10.5px] text-fg-subtle">{t('settings.sourceEnabledLabel')}</span>
            <Switch size="sm" checked={source.enabled} onChange={onToggle} />
          </div>
          <Button
            variant={source.state === 'error' ? 'primary' : 'outline'}
            size="sm"
            className="gap-1.5"
            onClick={onConfig}
          >
            {t('settings.config')}
          </Button>
        </div>
      </div>
    </Card>
  )
}
