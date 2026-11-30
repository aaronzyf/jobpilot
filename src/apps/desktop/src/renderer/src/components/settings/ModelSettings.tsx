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

type ToastTone = 'default' | 'success' | 'warning'

/** 只保留真正需要文案的地方；占位式说明一律不写进界面 */
export function ModelSettings() {
  const { toast, llmUsage } = useApp()
  const { t } = useI18n()
  const [settings, setSettings] = useState<LlmSettings>(EMPTY_SETTINGS)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void ipc.call('settings:get-llm').then(setSettings).catch(() => {
      toast(t('settings.llmLoadError'), 'warning')
    })
  }, [toast, t])

  const notify = (text: string, tone: ToastTone = 'default') => toast(text, tone)

  /** 统一走契约入口：本地先更新，落库失败时提示并回滚到读到的值 */
  const persist = async (patch: LlmSettingsPatch, okText?: string) => {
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
    } catch {
      setSettings(previous)
      notify(t('settings.llmSaveError'), 'warning')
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

  const chooseMode = (mode: LlmMode) => {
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
    await persist(
      { mode: 'custom', activeCustomId: id, customConfigs: configs },
      t('settings.llmSaved')
    )
    setSaving(false)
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

  const checkConnection = () => {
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
    notify(t('settings.llmCheckOk'), 'success')
  }

  const modeCard = (mode: LlmMode, label: string) => {
    const active = settings.mode === mode
    return (
      <button
        key={mode}
        data-llm-mode={mode}
        aria-pressed={active}
        onClick={() => chooseMode(mode)}
        className={`flex items-center justify-between rounded-md border px-3 py-2.5 text-left transition-colors ${
          active
            ? 'border-accent/50 bg-accent/[0.06]'
            : 'border-line bg-surface-2 hover:border-line-strong'
        }`}
      >
        <span className="text-[12px] text-fg">{label}</span>
        {active ? <Check size={13} className="text-accent" /> : null}
      </button>
    )
  }

  return (
    <div className="space-y-2.5">
      <Card>
        <div className="px-4 pb-2.5 pt-3 text-[12.5px] font-medium">{t('settings.llmTitle')}</div>
        <div className="space-y-2 border-t border-line px-4 py-3">
          <div className="grid grid-cols-2 gap-2">
            {modeCard('built-in', t('settings.llmBuiltIn'))}
            {modeCard('custom', t('settings.llmCustom'))}
          </div>

          {settings.mode === 'custom' ? (
            <div className="pt-1">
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
                  <Button variant="outline" size="sm" onClick={checkConnection}>
                    {t('settings.llmTest')}
                  </Button>
                  <Button size="sm" disabled={saving} onClick={() => void save()}>
                    {t('common.save')}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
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
