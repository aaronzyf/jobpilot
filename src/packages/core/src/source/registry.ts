/**
 * 内置渠道注册表。
 *
 * 代码是渠道清单的真源：新增一个渠道 = 实现一个 JobSource + 在这里登记一行。
 * 数据库里的 `sources` 表只是它的运行态镜像（开关、上次运行时间、统计），
 * 启动时按这份清单对齐，不做反向推导。
 *
 * 这里同时是全量自检点：`assertSourceContract` 在第一次取用前跑一遍，
 * 把「声明了能力却没实现」从运行时的静默失败提前到启动期的显式报错。
 */

import { assertSourceContract, type JobSource } from './types'
import { createAbetterpathSource } from './abetterpath'
import { createDejobSource } from './dejob'
import { createV2exSource } from './v2ex'
import type { HttpGet } from './v2ex/feed'

/** 按注入的 HTTP 实现分别缓存：默认一份，代理入口再一份，都不重复构造 */
const cached = new Map<HttpGet | undefined, JobSource[]>()

export function builtinSources(fetchImpl?: HttpGet): JobSource[] {
  const hit = cached.get(fetchImpl)
  if (hit) return hit

  const sources = [
    createV2exSource({ fetchImpl }),
    createDejobSource({ fetchImpl }),
    createAbetterpathSource({ fetchImpl })
  ]
  for (const source of sources) {
    assertSourceContract(source)
  }

  // id 重复说明两个适配器抢同一行镜像，越晚发现越难查
  const seen = new Set<string>()
  for (const source of sources) {
    if (seen.has(source.meta.id)) throw new Error(`渠道 id 重复：${source.meta.id}`)
    seen.add(source.meta.id)
  }

  cached.set(fetchImpl, sources)
  return sources
}

export function sourceOf(id: string, fetchImpl?: HttpGet): JobSource | undefined {
  return builtinSources(fetchImpl).find((s) => s.meta.id === id)
}
