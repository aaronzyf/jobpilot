import { eq } from 'drizzle-orm'
import { builtinSources, type JobSource } from '@core'
import type { DatabaseHandle } from '../data/local'
import { listSources } from '../data/local/repositories'
import { schema } from '../data/local'

/**
 * 把内置渠道注册表镜像进 `sources` 表。
 *
 * 代码是真源、表是镜像：启动时按注册表对齐，新增渠道立刻出现在设置页，
 * 不必再改一遍种子数据。反向推导（按表里的行去找适配器）会在两处不一致时
 * 变成一堆「点了没反应」的幽灵渠道。
 *
 * 一个刻意的保留：**只补不删**。注册表里没有的行不删——那可能是用户历史数据
 * 指向的渠道，删掉会让岗位关联断开。这些行保留但不会被采集器识别。
 */

/** 能力声明由适配器上报，这里翻译成界面用的短标签 */
function capabilityLabels(source: JobSource): string[] {
  const { list, detail, apply } = source.meta.capabilities
  const labels: string[] = []
  if (list) labels.push('列表')
  if (detail) labels.push('详情')
  if (apply === 'platform-message') labels.push('站内消息')
  else if (apply === 'email') labels.push('邮件投递')
  else if (apply === 'ats-form') labels.push('外部链接')
  return labels
}

/** 登录方式落到表里的三档：界面按它决定显示「未连接 / 已登录」还是隐藏 */
function authKind(source: JobSource): 'password' | 'cookie' | 'none' {
  if (source.auth.kind === 'credentials') return 'password'
  if (source.auth.kind === 'qrcode' || source.auth.kind === 'browser-manual') return 'cookie'
  return 'none'
}

export function syncSources(handle: DatabaseHandle): void {
  const existing = new Map(listSources(handle).map((row) => [row.id, row]))
  const sources = builtinSources()

  handle.sqlite.transaction(() => {
    sources.forEach((source, index) => {
      const row = existing.get(source.meta.id)
      const capabilities = capabilityLabels(source)

      if (!row) {
        handle.db
          .insert(schema.sources)
          .values({
            id: source.meta.id,
            name: source.meta.name,
            region: source.meta.region,
            intervalMin: source.meta.defaults.refreshIntervalMin,
            foundCount: 0,
            state: 'ok',
            auth: authKind(source),
            account: '',
            capabilities,
            enabled: true,
            sort: index
          })
          .run()
        return
      }

      // 已有行只对齐「由代码决定」的字段：名字、能力、登录方式。
      // enabled / intervalMin / cursor / 统计都是运行态，覆盖它们等于每次启动
      // 都把用户的设置重置一遍。
      handle.db
        .update(schema.sources)
        .set({
          name: source.meta.name,
          region: source.meta.region,
          capabilities,
          auth: authKind(source),
          sort: index
        })
        .where(eq(schema.sources.id, source.meta.id))
        .run()
    })
  })()
}
