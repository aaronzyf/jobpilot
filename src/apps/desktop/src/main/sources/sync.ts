import { eq } from 'drizzle-orm'
import { builtinSources, type JobSource } from '@core'
import type { DatabaseHandle } from '../data/local'
import { listSources, resetRunningSources } from '../data/local/repositories'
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
function authKind(source: JobSource): 'password' | 'cookie' | 'connection' | 'none' {
  if (source.auth.kind === 'credentials') return 'password'
  if (source.auth.kind === 'qrcode' || source.auth.kind === 'browser-manual') return 'cookie'
  if (source.auth.kind === 'external-connection') return 'connection'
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

/**
 * 启动时收拾上一次运行留下的抓取状态。
 *
 * 与 syncSources 分开：那个是「代码 → 表」的镜像对齐，这个是运行态清理，
 * 混在一起会让「改了一个适配器名字」和「上次进程崩在抓取中途」两条路径
 * 挤进同一个函数，日后想单独关掉其中一个都做不到。
 *
 * 抓取这一轮本身没有断点——只落后于整轮成功，所以中断的这轮会整轮重来
 * （见 collector 的注释），这里能收拾的只有「界面以为它还在跑」这件事。
 */
export function recoverInterruptedSources(handle: DatabaseHandle): void {
  const ids = resetRunningSources(handle)
  if (ids.length === 0) return
  console.log(`[sources] 上次抓取被中断，已复位状态：${ids.join(', ')}`)
}
