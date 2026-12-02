import { useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/form'
import { useI18n, type TKey } from '@/i18n'
import { useApp } from '@/lib/store'
import { ipc } from '@/services/ipc'
import type { ProxyPurpose, ProxySettings, ProxySettingsPatch } from '@core'

/**
 * 网络代理。多条配置存在本机，按用途各挑一条。
 *
 * 同一份配置在三个用途间共用，但「选谁」是独立的；没选就是直连，
 * 与选了一个连不通的代理是两种状态，前者不报错也不该显示成故障。
 */

const EMPTY: ProxySettings = {
  proxies: [],
  assignments: { crawl: null, model: null, service: null }
}

const PURPOSES: { key: ProxyPurpose; label: TKey; hint: TKey }[] = [
  { key: 'crawl', label: 'settings.proxyPurposeCrawl', hint: 'settings.proxyPurposeCrawlHint' },
  { key: 'model', label: 'settings.proxyPurposeModel', hint: 'settings.proxyPurposeModelHint' },
  { key: 'service', label: 'settings.proxyPurposeService', hint: 'settings.proxyPurposeServiceHint' }
]

type Form = { name: string; url: string; username: string; password: string }
const EMPTY_FORM: Form = { name: '', url: '', username: '', password: '' }

export function NetworkSettings() {
  const { toast } = useApp()
  const { t } = useI18n()
  const [settings, setSettings] = useState<ProxySettings>(EMPTY)
  const [editingId, setEditingId] = useState<string | null>(null)
  /** 新增时 editingId 为 null，表单开合必须单独记，不能靠「列表为空」猜 */
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<Form>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    void ipc
      .call('settings:get-proxies')
      .then((value) => {
        setSettings(value)
        if (value.proxies.length === 0) setFormOpen(true)
      })
      .catch(() => toast(t('settings.proxyLoadError'), 'warning'))
  }, [toast, t])

  /** 未带 password 的条目在服务端沿用已存密码，避免编辑时把密码清空 */
  const patchWith = (next: Partial<ProxySettingsPatch>): ProxySettingsPatch => ({
    proxies: settings.proxies.map((p) => ({
      id: p.id,
      name: p.name,
      url: p.url,
      username: p.username
    })),
    assignments: settings.assignments,
    ...next
  })

  const persist = async (patch: ProxySettingsPatch, okText?: string): Promise<boolean> => {
    setSaving(true)
    try {
      const saved = await ipc.call('settings:set-proxies', patch)
      setSettings(saved)
      if (okText) toast(okText, 'success')
      return true
    } catch {
      toast(t('settings.proxySaveError'), 'warning')
      return false
    } finally {
      setSaving(false)
    }
  }

  const startNew = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setFormOpen(true)
  }

  const closeForm = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setFormOpen(false)
  }

  const edit = (id: string) => {
    const proxy = settings.proxies.find((p) => p.id === id)
    if (!proxy) return
    setEditingId(id)
    setFormOpen(true)
    setForm({ name: proxy.name, url: proxy.url, username: proxy.username, password: '' })
  }

  const valid = () => {
    if (!form.name.trim() || !form.url.trim()) {
      toast(t('settings.proxyRequired'), 'warning')
      return false
    }
    if (!/^https?:\/\/\S+$/i.test(form.url.trim())) {
      toast(t('settings.proxyUrlInvalid'), 'warning')
      return false
    }
    return true
  }

  const save = async () => {
    if (!valid()) return
    const id = editingId ?? globalThis.crypto.randomUUID()
    const item = {
      id,
      name: form.name.trim(),
      url: form.url.trim(),
      username: form.username.trim(),
      ...(form.password.trim() ? { password: form.password.trim() } : {})
    }
    const proxies = settings.proxies.filter((p) => p.id !== id).map((p) => ({
      id: p.id,
      name: p.name,
      url: p.url,
      username: p.username
    }))
    proxies.push(item)
    if (await persist(patchWith({ proxies }), t('settings.proxySaved'))) {
      setEditingId(id)
      setForm((f) => ({ ...f, password: '' }))
    }
  }

  const remove = (id: string) => {
    const proxies = settings.proxies
      .filter((p) => p.id !== id)
      .map((p) => ({ id: p.id, name: p.name, url: p.url, username: p.username }))
    const assignments = { ...settings.assignments }
    for (const key of PURPOSES) {
      if (assignments[key.key] === id) assignments[key.key] = null
    }
    void persist(patchWith({ proxies, assignments }))
    if (editingId === id) closeForm()
  }

  const assign = (purpose: ProxyPurpose, id: string) => {
    void persist(patchWith({ assignments: { ...settings.assignments, [purpose]: id || null } }))
  }

  /** 逐条连通性测试：未保存的表单也测，服务端会沿用它已有的密码 */
  const check = async (id?: string) => {
    const target = settings.proxies.find((p) => p.id === (id ?? editingId))
    const input = {
      id: id ?? editingId ?? '',
      name: target?.name ?? form.name,
      url: target?.url ?? form.url,
      username: target?.username ?? form.username,
      ...(form.password.trim() ? { password: form.password.trim() } : {})
    }
    if (!input.name.trim() || !/^https?:\/\/\S+$/i.test(input.url.trim())) {
      toast(t('settings.proxyRequired'), 'warning')
      return
    }
    setTesting(true)
    try {
      const result = await ipc.call('settings:test-proxy', input)
      if (result.ok) toast(t('settings.proxyTestOk', { ms: result.latencyMs }), 'success')
      else toast(t('settings.proxyTestFail', { msg: result.message ?? `HTTP ${result.status}` }), 'warning')
    } catch {
      toast(t('settings.proxyTestFail', { msg: t('settings.proxySaveError') }), 'warning')
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-2.5">
      <Card>
        <div className="px-4 pb-2 pt-3">
          <div className="text-[12.5px] font-medium">{t('settings.proxyRouteTitle')}</div>
          <div className="mt-0.5 text-[10.5px] text-fg-subtle">{t('settings.proxyDesc')}</div>
        </div>
        <div className="space-y-2 px-4 pb-3">
          {PURPOSES.map((p) => (
            <div key={p.key} className="flex items-center gap-3 border-t border-line pt-2">
              <div className="min-w-0 flex-1">
                <div className="text-[12px] text-fg">{t(p.label)}</div>
                <div className="mt-0.5 text-[10.5px] leading-relaxed text-fg-subtle">
                  {t(p.hint)}
                </div>
              </div>
              <Select
                className="w-[190px] shrink-0"
                value={settings.assignments[p.key] ?? ''}
                onChange={(e) => assign(p.key, e.target.value)}
              >
                <option value="">{t('settings.proxyNone')}</option>
                {settings.proxies.map((proxy) => (
                  <option key={proxy.id} value={proxy.id}>
                    {proxy.name}
                  </option>
                ))}
              </Select>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-3">
          <div>
            <div className="text-[12.5px] font-medium">{t('settings.proxyList')}</div>
            <div className="mt-0.5 text-[10.5px] text-fg-subtle">{t('settings.proxyNote')}</div>
          </div>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={startNew}>
            <Plus size={12.5} strokeWidth={1.8} />
            {t('settings.proxyAdd')}
          </Button>
        </div>

        <div className="px-4 pb-3">
          {settings.proxies.length === 0 ? (
            <div className="rounded-md border border-dashed border-line px-3 py-4 text-center text-[11px] text-fg-subtle">
              {t('settings.proxyEmpty')}
            </div>
          ) : (
            <div className="space-y-1.5">
              {settings.proxies.map((proxy) => (
                <div
                  key={proxy.id}
                  className="flex items-center gap-3 rounded-md border border-line bg-surface-2 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[12px] text-fg">{proxy.name}</span>
                      {proxy.hasPassword ? (
                        <Badge tone="accent" className="shrink-0 text-[9.5px]">
                          {t('settings.proxyPasswordSet')}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 truncate text-[10.5px] text-fg-subtle">
                      {proxy.username ? `${proxy.username} @ ` : ''}
                      {proxy.url}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={testing}
                    onClick={() => void check(proxy.id)}
                  >
                    {t('settings.proxyTest')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1"
                    onClick={() => edit(proxy.id)}
                    aria-label={t('settings.proxyEdit')}
                  >
                    <Pencil size={12} strokeWidth={1.7} />
                    {t('settings.proxyEdit')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1 text-danger"
                    onClick={() => remove(proxy.id)}
                    aria-label={t('settings.proxyDelete')}
                  >
                    <Trash2 size={12} strokeWidth={1.7} />
                    {t('settings.proxyDelete')}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        {formOpen ? (
          <div className="space-y-2.5 border-t border-line px-4 pt-3 pb-3">
            <div className="grid grid-cols-2 gap-2.5">
              <Field label={t('settings.proxyName')}>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={t('settings.proxyName')}
                />
              </Field>
              <Field label={t('settings.proxyUsername')}>
                <Input
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  autoComplete="off"
                />
              </Field>
            </div>
            <Field label={t('settings.proxyUrl')} hint={t('settings.proxyUrlHint')}>
              <Input
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder="http://127.0.0.1:7890"
                spellCheck={false}
              />
            </Field>
            <Field label={t('settings.proxyPassword')} hint={t('settings.proxyPasswordHint')}>
              <Input
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                autoComplete="new-password"
              />
            </Field>
            <div className="flex items-center gap-2">
              <Button size="sm" disabled={saving} onClick={() => void save()}>
                {t('settings.proxySave')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={testing}
                onClick={() => void check()}
              >
                {testing ? t('settings.proxyTesting') : t('settings.proxyTest')}
              </Button>
              <Button variant="ghost" size="sm" onClick={closeForm}>
                {t('settings.proxyCancel')}
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  )
}
