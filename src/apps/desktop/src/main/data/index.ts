import { app } from 'electron'
import { basename, join } from 'node:path'
import type { StorageMode, StorePort } from '@core'
import { openDatabase, type DatabaseHandle } from './local'
import { seedIfEmpty } from './local/seed'
import { createLocalStore } from './local/store'
import { createApiClient } from './remote/client'
import { createRemoteStore } from './remote/store'
import { apiBaseUrl, clientLocale, deviceId } from './remote/session'
import { ensureAccessToken } from '../account/tokens'
import { readStorageMode } from '../settings/storage'

/**
 * 数据层入口：决定这一次运行用哪个落点，并持有唯一实例。
 *
 * 上层只调 `store()`，拿到的都是 StorePort。切模式发生在设置页，
 * 由迁移流程改完数据后调用 `reopenStore()` 换实现，进程不重启。
 *
 * 本地库文件始终存在：它既是本地模式的数据源，也是云端模式下切回来时的
 * 落脚点。云端模式不会删它，只是不再当业务数据源。
 */

let handle: DatabaseHandle | null = null
let activeDbFile = 'jobpilot.db'
let activeStore: StorePort | null = null

/** 默认库；测试首次打开流程时可用环境变量换成独立文件并跳过种子 */
function resolveDatabaseTarget(): { file: string; seed: boolean } {
  const raw = process.env.JOBPILOT_DB_FILE?.trim()
  // 只接受 userData 下的简单文件名，避免环境变量把库写到任意路径
  const file = raw && raw === basename(raw) && /^[\w.-]+\.db$/.test(raw) ? raw : 'jobpilot.db'
  return { file, seed: process.env.JOBPILOT_NO_SEED !== '1' }
}

export function databaseTarget(): { file: string; fullPath: string } {
  return { file: activeDbFile, fullPath: join(app.getPath('userData'), activeDbFile) }
}

/** 本地库句柄：只给「永远是本地」的东西用（设备偏好、SQL 日志、迁移） */
export function localHandle(): DatabaseHandle {
  if (!handle) throw new Error('数据库尚未初始化')
  return handle
}

/** 当前存储端口。所有业务数据读写都从这里进 */
export function store(): StorePort {
  if (!activeStore) throw new Error('数据存储尚未初始化')
  return activeStore
}

/**
 * 当前生效的落点。
 *
 * 环境变量优先，给截图脚本与联调留一个不改数据库就能切模式的口子；
 * 正常运行时只认设置里的值。
 */
function effectiveMode(h: DatabaseHandle): StorageMode {
  const env = process.env.JOBPILOT_STORAGE_MODE?.trim()
  if (env === 'cloud' || env === 'local') return env
  return readStorageMode(h)
}

/** 打开本地库并灌种子。种子只在本地模式且库为空时发生 */
export function openLocal(): DatabaseHandle {
  const target = resolveDatabaseTarget()
  const file = join(app.getPath('userData'), target.file)
  const opened = openDatabase(file)
  // 空库测试要跳过种子，否则首次启动会被示例数据填满，看不到真正的空状态
  const seeded = target.seed ? seedIfEmpty(opened) : false
  handle = opened
  activeDbFile = target.file
  console.log(`[db] ${file}${seeded ? '（已写入示例数据）' : target.seed ? '' : '（已跳过种子）'}`)
  return opened
}

/**
 * 按当前存储模式建端口。
 *
 * 两种实现产出同一套读模型，上层调用没有分支。云端分支只建客户端，
 * 不预热数据：首屏由界面按页请求，和本地模式一样。
 */
export function buildStore(): StorePort {
  const h = localHandle()
  const mode = effectiveMode(h)
  if (mode === 'cloud') {
    activeStore = createRemoteStore(
      createApiClient({
        baseUrl: apiBaseUrl(h),
        getAccessToken: ensureAccessToken,
        deviceId: deviceId(h),
        clientVersion: app.getVersion(),
        locale: clientLocale()
      })
    )
    console.log(`[store] 云端模式 ${apiBaseUrl(h)}`)
    return activeStore
  }
  activeStore = createLocalStore(h)
  return activeStore
}

/** 启动入口：开库 → 建端口 */
export function initStore(): StorePort {
  openLocal()
  return buildStore()
}

/** 迁移完成或切换模式后重建端口，进程不重启 */
export function rebuildStore(): StorePort {
  activeStore = null
  return buildStore()
}

export function closeStore(): void {
  activeStore = null
  handle?.sqlite.close()
  handle = null
}
