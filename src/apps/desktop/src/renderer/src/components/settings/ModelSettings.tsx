import { useEffect, useState } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/form'
import { useI18n, type TKey } from '@/i18n'
import { useApp } from '@/lib/store'
import { ipc } from '@/services/ipc'
import type { LlmCustomConfig, LlmMode, LlmSettings, LlmSettingsPatch } from '@core'

const EMPTY_SETTINGS: LlmSettings = {
  mode: 'built-in',
  activeCustomId: null,
  customConfigs: []
}

/** 内置服务的展示费率：界面数据，随真实网关接入后再接服务端报价 */
const BUILT_IN_PRICING = [
  { model: 'deepseek-chat', input: '1', output: '2' },
  { model: 'deepseek-reasoner', input: '4', output: '16' },
  { model: 'claude-sonnet-4.6', input: '21', output: '84' },
  { model: 'gpt-5.2', input: '10', output: '30' }
]

type ToastTone = 'default' | 'success' | 'warning'

export interface ModelSettingsProps {
  /** 首次引导选了自带接口：跳到设置页后预选该模式并展开配置卡片 */
  initialMode?: LlmMode
  /** 顶栏「修改配置」直达：把指定配置填进下方表单，省去用户再找一遍 */
  initialConfigId?: string
}

/** 只保留真正需要文案的地方；占位式说明一律不写进界面 */
export function ModelSettings({ initialMode, initialConfigId }: ModelSettingsProps) {
  const { toast, llmUsage, auth } = useApp()
  const { t } = useI18n()
  const [settings, setSettings] = useState<LlmSettings>(EMPTY_SETTINGS)
  const [loaded, setLoaded] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    void ipc
      .call('settings:get-llm')
      .then((value) => {
        setSettings(value)
        setLoaded(true)
      })
      .catch(() => toast(t('settings.llmLoadError'), 'warning'))
  }, [toast, t])

  /** 登录浮层由主进程事件驱动，结果也靠事件回推；登录成功即启用内置服务 */
  useEffect(
    () =>
      ipc.on('auth:done', ({ mode }) => {
        if (mode === 'built-in') {
          // 先读最新配置再写，避免旧闭包抹掉刚保存的自带接口
          void ipc
            .call('settings:get-llm')
            .then((current) =>
              ipc.call('settings:set-llm', {
                mode: 'built-in',
                activeCustomId: current.activeCustomId,
                customConfigs: current.customConfigs.map((c) => ({
                  id: c.id,
                  name: c.name,
                  baseUrl: c.baseUrl
                }))
              })
            )
            .then(setSettings)
            .catch(() => toast(t('settings.llmSaveError'), 'warning'))
        } else {
          // 与内置分支同理：先读最新配置，避免旧闭包抹掉刚保存的自带接口
          void ipc
            .call('settings:get-llm')
            .then((current) =>
              ipc.call('settings:set-llm', {
                mode: 'custom',
                activeCustomId: current.activeCustomId,
                customConfigs: current.customConfigs.map((c) => ({
                  id: c.id,
                  name: c.name,
                  baseUrl: c.baseUrl
                }))
              })
            )
            .then(setSettings)
            .catch(() => toast(t('settings.llmSaveError'), 'warning'))
        }
      }),
    [toast, t]
  )

  const notify = (text: string, tone: ToastTone = 'default') => toast(text, tone)

  /** 统一走契约入口：本地先更新，落库失败时提示并回滚到读到的值 */
  const persist = async (patch: LlmSettingsPatch, okText?: string): Promise<boolean> => {
    const previous = settings
    const optimistic: LlmSettings = {
      mode: patch.mode,
      activeCustomId: patch.activeCustomId,
      customConfigs: patch.customConfigs.map(({ id, name, baseUrl, apiKey: key }) => ({
        id,
        name,
        baseUrl,
        hasKey: Boolean(key?.trim()) || previous.customConfigs.some((c) => c.id === id && c.hasKey)
      }))
    }
    setSettings(optimistic)
    try {
      const saved = await ipc.call('settings:set-llm', patch)
      setSettings(saved)
      if (okText) notify(okText, 'success')
      return true
    } catch {
      setSettings(previous)
      notify(t('settings.llmSaveError'), 'warning')
      return false
    }
  }

  const patchWith = (next: Partial<LlmSettingsPatch>): LlmSettingsPatch => ({
    mode: settings.mode,
    activeCustomId: settings.activeCustomId,
    customConfigs: settings.customConfigs.map((c) => ({
      id: c.id,
      name: c.name,
      baseUrl: c.baseUrl
    })),
    ...next
  })

  /** 引导选完并跳到设置页后再切换模式，避免与首次读取竞态 */
  useEffect(() => {
    if (!loaded || !initialMode || settings.mode === initialMode) return
    void persist(patchWith({ mode: initialMode }))
  }, [loaded, initialMode, settings.mode]) // eslint-disable-line react-hooks/exhaustive-deps

  /** 顶栏带来的配置 id：等模式切换和配置读取都落地后再填表单，避免被后续读取覆盖 */
  useEffect(() => {
    if (!loaded || !initialConfigId) return
    const target = settings.customConfigs.find((c) => c.id === initialConfigId)
    if (!target) return
    setEditingId(target.id)
    setName(target.name)
    setBaseUrl(target.baseUrl)
    setApiKey('')
  }, [loaded, initialConfigId, settings.customConfigs])

  const chooseMode = (mode: LlmMode) => {
    // 内置服务需要先登录；未登录时只弹登录浮层，不改动当前选择
    if (mode === 'built-in' && !auth.signedIn) {
      ipc.emit('auth:open')
      return
    }
    if (settings.mode === mode) return
    setSettings((current) => ({ ...current, mode }))
    void persist(patchWith({ mode }))
  }

  const startNew = () => {
    setEditingId(null)
    setName('')
    setBaseUrl('')
    setApiKey('')
  }

  const edit = (config: LlmCustomConfig) => {
    setEditingId(config.id)
    setName(config.name)
    setBaseUrl(config.baseUrl)
    setApiKey('')
  }

  const save = async () => {
    const trimmedName = name.trim()
    const trimmedUrl = baseUrl.trim()
    const existing = settings.customConfigs.find((c) => c.id === editingId)
    if (!trimmedName || !trimmedUrl || (!existing?.hasKey && !apiKey.trim())) {
      notify(t('settings.llmRequired'), 'warning')
      return
    }
    if (!/^https?:\/\/\S+$/i.test(trimmedUrl)) {
      notify(t('settings.llmUrlInvalid'), 'warning')
      return
    }
    const id = editingId ?? globalThis.crypto.randomUUID()
    const configs = settings.customConfigs.filter((c) => c.id !== id).map((c) => ({
      id: c.id,
      name: c.name,
      baseUrl: c.baseUrl
    }))
    configs.push({
      id,
      name: trimmedName,
      baseUrl: trimmedUrl,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {})
    })
    setSaving(true)
    const saved = await persist(
      { mode: 'custom', activeCustomId: id, customConfigs: configs },
      t('settings.llmSaved')
    )
    setSaving(false)
    if (!saved) return
    setEditingId(id)
    setApiKey('')
  }

  const remove = (id: string) => {
    const configs = settings.customConfigs
      .filter((c) => c.id !== id)
      .map((c) => ({ id: c.id, name: c.name, baseUrl: c.baseUrl }))
    const active = settings.activeCustomId === id ? (configs[0]?.id ?? null) : settings.activeCustomId
    void persist(patchWith({ activeCustomId: active, customConfigs: configs }))
    if (editingId === id) startNew()
  }

  /**
   * 试连：真的发一次请求（主进程执行），按失败原因分别给提示。
   * 这里只做「填没填」的前置检查，地址是否可用交给请求本身回答。
   */
  const checkConnection = async () => {
    const url = baseUrl.trim()
    if (!name.trim() || !url) {
      notify(t('settings.llmRequired'), 'warning')
      return
    }
    if (!/^https?:\/\/\S+$/i.test(url)) {
      notify(t('settings.llmUrlInvalid'), 'warning')
      return
    }
    const existing = settings.customConfigs.find((c) => c.id === editingId)
    if (!existing?.hasKey && !apiKey.trim()) {
      notify(t('settings.llmRequired'), 'warning')
      return
    }

    setTesting(true)
    try {
      const result = await ipc.call('settings:test-llm', {
        baseUrl: url,
        apiKey: apiKey.trim() || undefined,
        configId: editingId ?? undefined
      })
      if (result.ok) {
        notify(t('settings.llmCheckOk', { ms: result.latencyMs }), 'success')
        return
      }
      if (result.code === 'auth') {
        notify(t('settings.llmCheckAuth', { msg: result.message ?? '' }), 'warning')
      } else if (result.code === 'not_found') {
        notify(t('settings.llmCheckNotFound'), 'warning')
      } else if (result.code === 'network') {
        notify(t('settings.llmCheckNetwork', { msg: result.message ?? '' }), 'warning')
      } else {
        notify(
          t('settings.llmCheckError', { status: result.status, msg: result.message ?? '' }),
          'warning'
        )
      }
    } finally {
      setTesting(false)
    }
  }

  /** 卡片头部整块可点选；圆圈是单选按钮，展开状态完全由选中与否决定 */
  const cardHead = (
    mode: LlmMode,
    title: string,
    subtitle: string,
    active: boolean
  ) => (
    <div
      onClick={() => chooseMode(mode)}
      className={`flex cursor-pointer items-center gap-2.5 px-4 py-3 transition-colors ${
        active ? 'bg-accent/[0.045]' : 'hover:bg-surface-2'
      }`}
    >
      <button
        type="button"
        aria-label={active ? t('settings.llmInUse') : t('settings.llmUseThis')}
        aria-pressed={active}
        onClick={(e) => {
          e.stopPropagation()
          chooseMode(mode)
        }}
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
          active ? 'border-accent bg-accent text-white' : 'border-line-strong bg-surface-2 hover:border-accent'
        }`}
      >
        {active ? <Check size={10} strokeWidth={3} /> : null}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[12.5px] font-medium text-fg">{title}</span>
          {active ? (
            <Badge tone="accent">{t('settings.llmInUse')}</Badge>
          ) : mode === 'built-in' ? (
            <Badge>{t('settings.llmRecommended')}</Badge>
          ) : null}
        </div>
        <div className="mt-0.5 truncate text-[10.5px] text-fg-subtle">{subtitle}</div>
      </div>
      {!active ? (
        <Button
          variant="outline"
          size="xs"
          onClick={(e) => {
            e.stopPropagation()
            chooseMode(mode)
          }}
        >
          {t('settings.llmUseThis')}
        </Button>
      ) : null}
    </div>
  )

  const reveal = (open: boolean) =>
    `grid transition-[grid-template-rows] duration-200 ease-out ${
      open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
    }`

  const builtInActive = settings.mode === 'built-in'
  const customActive = settings.mode === 'custom'

  return (
    <div className="space-y-2.5">
      <Card
        data-llm-mode="built-in"
        className={
          builtInActive
            ? 'border-accent/60 bg-accent/[0.035]'
            : 'border-line-strong hover:border-accent/40'
        }
      >
        {cardHead(
          'built-in',
          t('settings.llmBuiltInName'),
          t('settings.llmBuiltInSubtitle'),
          builtInActive
        )}
        <div className={reveal(builtInActive)}>
          <div className="min-h-0 overflow-hidden">
            <div className="border-t border-line px-4 py-3">
              <p className="mb-2.5 text-[11px] leading-relaxed text-fg-muted">
                {t('settings.llmBuiltInIntro')}
              </p>
              <div className="overflow-hidden rounded-md border border-line">
                <div className="grid grid-cols-[1fr_82px_82px] bg-surface-2 px-3 py-1.5 text-[10px] text-fg-subtle">
                  <span>{t('settings.llmPricingModel')}</span>
                  <span className="text-right">{t('settings.llmPricingInput')}</span>
                  <span className="text-right">{t('settings.llmPricingOutput')}</span>
                </div>
                {BUILT_IN_PRICING.map((row) => (
                  <div
                    key={row.model}
                    className="grid grid-cols-[1fr_82px_82px] items-center border-t border-line px-3 py-1.5"
                  >
                    <span className="truncate font-mono text-[10.5px] text-fg">{row.model}</span>
                    <span className="tnum text-right text-[10.5px] text-fg-muted">¥{row.input}</span>
                    <span className="tnum text-right text-[10.5px] text-fg-muted">¥{row.output}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-fg-subtle">
                {t('settings.llmPricingUnit')} · {t('settings.llmPricingNote')}
              </p>
            </div>
          </div>
        </div>
      </Card>

      <Card
        data-llm-mode="custom"
        className={
          customActive
            ? 'border-accent/60 bg-accent/[0.035]'
            : 'border-line-strong hover:border-accent/40'
        }
      >
        {cardHead(
          'custom',
          t('settings.llmCustomName'),
          t('settings.llmCustomSubtitle'),
          customActive
        )}
        <div className={reveal(customActive)}>
          <div className="min-h-0 overflow-hidden">
            <div className="border-t border-line px-4 py-3">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-[11px] text-fg-muted">{t('settings.llmConfigs')}</span>
                <Button variant="outline" size="sm" onClick={startNew} className="gap-1.5">
                  <Plus size={12} />
                  {t('settings.llmAdd')}
                </Button>
              </div>

              {settings.customConfigs.length ? (
                <div className="mb-3 divide-y divide-line rounded-md border border-line">
                  {settings.customConfigs.map((config) => (
                    <div key={config.id} className="flex items-center gap-2 px-3 py-2">
                      <button className="min-w-0 flex-1 text-left" onClick={() => edit(config)}>
                        <span className="block truncate text-[11.5px] text-fg">{config.name}</span>
                        <span className="block truncate font-mono text-[9.5px] text-fg-subtle">
                          {config.baseUrl}
                        </span>
                      </button>
                      {settings.activeCustomId === config.id ? (
                        <Badge tone="accent">{t('settings.llmActive')}</Badge>
                      ) : (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            setSettings((current) => ({ ...current, activeCustomId: config.id }))
                            void persist(patchWith({ activeCustomId: config.id }))
                          }}
                        >
                          {t('settings.llmUse')}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('settings.llmDelete')}
                        title={t('settings.llmDelete')}
                        onClick={() => remove(config.id)}
                      >
                        <Trash2 size={12} />
                      </Button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mb-3 rounded-md border border-dashed border-line px-3 py-3 text-center text-[10.5px] text-fg-subtle">
                  {t('settings.llmEmpty')}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Field label={t('settings.llmConfigName')}>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('settings.llmNamePlaceholder')}
                  />
                </Field>
                <Field label={t('settings.llmBaseUrl')}>
                  <Input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                  />
                </Field>
                <Field
                  label={t('settings.llmKey')}
                  hint={
                    settings.customConfigs.find((c) => c.id === editingId)?.hasKey
                      ? t('settings.llmKeySaved')
                      : undefined
                  }
                  className="sm:col-span-2"
                >
                  <Input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={t('settings.llmKeyPlaceholder')}
                    autoComplete="new-password"
                  />
                </Field>
                <div className="flex items-end justify-end gap-1.5 sm:col-span-2">
                  {editingId ? (
                    <Button variant="ghost" size="sm" onClick={startNew}>
                      {t('common.cancel')}
                    </Button>
                  ) : null}
                  <Button variant="outline" size="sm" disabled={testing} onClick={() => void checkConnection()}>
                    {t(testing ? 'settings.llmTesting' : 'settings.llmTest')}
                  </Button>
                  <Button size="sm" disabled={saving} onClick={() => void save()}>
                    {t('common.save')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <div className="px-4 pb-2.5 pt-3 text-[12.5px] font-medium">{t('settings.sceneTitle')}</div>
        <div className="divide-y divide-line border-t border-line">
          {(
            [
              ['settings.sceneJd', 'deepseek-chat'],
              ['settings.sceneMatch', 'deepseek-chat'],
              ['settings.sceneLetter', 'claude-sonnet-4.6'],
              ['settings.sceneField', 'deepseek-chat']
            ] as const
          ).map(([label, model]) => (
            <div key={label} className="flex items-center gap-3 px-4 py-2.5">
              <span className="text-[11.5px] text-fg">{t(label)}</span>
              <div className="ml-auto w-[168px]">
                <Select defaultValue={model} className="h-7 text-[11px]">
                  <option value="deepseek-chat">deepseek-chat</option>
                  <option value="deepseek-reasoner">deepseek-reasoner</option>
                  <option value="claude-sonnet-4.6">claude-sonnet-4.6</option>
                  <option value="gpt-5.2">gpt-5.2</option>
                  <option value="qwen3:14b">{t('settings.localModel', { v: 'qwen3:14b' })}</option>
                </Select>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <div className="px-4 pb-2.5 pt-3 text-[12.5px] font-medium">{t('settings.usageTitle')}</div>
        <div className="border-t border-line">
          {llmUsage.map((u) => (
            <div key={u.labelKey} className="flex items-center gap-3 px-4 py-1.5 text-[11px]">
              <span className="w-[110px] shrink-0 truncate text-fg-muted">
                {t(u.labelKey as TKey)}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-fg-subtle">
                {u.model}
              </span>
              <span className="tnum w-14 shrink-0 text-right text-fg-subtle">
                {t('settings.usageCalls', { n: u.calls })}
              </span>
              <span className="tnum w-12 shrink-0 text-right text-fg">{u.cost}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
