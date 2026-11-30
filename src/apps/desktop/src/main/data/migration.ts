import { app } from 'electron'
import {
  StoreError,
  isStoreError,
  type MigrationDirection,
  type MigrationPhase,
  type MigrationProgress,
  type MigrationResult,
  type StorageMode
} from '@core'
import { localHandle, rebuildStore } from './index'
import { MIGRATION_TABLES, countTable, exportTable, replaceAllTables, type Row, type MigrationTable } from './local/dump'
import { createApiClient } from './remote/client'
import { createMigrationApi, type RemoteMigrationApi } from './remote/migration-api'
import { apiBaseUrl, clientLocale, deviceId } from './remote/session'
import { ensureAccessToken } from '../account/tokens'
import { readStorageMode, writeStorageMode } from '../settings/storage'

/**
 * 切换存储落点。
 *
 * 两条路径都要求「先搬完再切」：
 * - 去云端：本地全量上传 → 核对行数 → 切模式；
 * - 回本地：云端全量下载 → 单事务写入本地库 → 切模式 → 让服务端逻辑删除。
 *
 * 顺序上有个刻意的选择：回本地时先切模式再 purge。purge 失败只留下待清理的
 * 云端数据（服务端按 deletedAt 过滤，界面看不到），不影响本地已经可用；
 * 反过来先 purge 再切，一旦切模式失败，云端已删、本地还没启用，数据就悬空了。
 */

/** 每批行数。500 行大约几百 KB，单请求可控，失败重试也只重传一小段 */
const PAGE = 500

let running = false

export const isMigrating = (): boolean => running

function createApi(handle: ReturnType<typeof localHandle>): RemoteMigrationApi {
  return createMigrationApi(
    createApiClient({
      baseUrl: apiBaseUrl(handle),
      getAccessToken: ensureAccessToken,
      deviceId: deviceId(handle),
      clientVersion: app.getVersion(),
      locale: clientLocale(),
      // 迁移是整批搬运，单批小但次数多，超时给宽一点
      timeoutMs: 60_000
    })
  )
}

function messageOf(err: unknown): string {
  if (isStoreError(err)) {
    const hint: Record<string, string> = {
      unauthenticated: '需要登录账号',
      offline: '无法连接服务端',
      conflict: '服务端上还有未完成的迁移',
      rejected: '服务端拒绝了这次请求',
      server: '服务端暂时不可用',
      not_found: '服务端没有这个资源'
    }
    return `${hint[err.code] ?? '请求失败'}：${err.message}`
  }
  return err instanceof Error ? err.message : String(err)
}

/** 把本地全量推上云端 */
async function uploadAll(
  api: RemoteMigrationApi,
  handle: ReturnType<typeof localHandle>,
  report: (phase: MigrationPhase, done: number, total: number) => void
): Promise<void> {
  const counts = MIGRATION_TABLES.map((table) => countTable(handle, table))
  const total = counts.reduce((sum, n) => sum + n, 0)
  let done = 0

  report('uploading', 0, total)
  for (let i = 0; i < MIGRATION_TABLES.length; i += 1) {
    const table = MIGRATION_TABLES[i]
    let offset = 0
    while (offset < counts[i]) {
      const rows = exportTable(handle, table, offset, PAGE)
      if (rows.length === 0) break
      await api.importTable(table, rows, offset, counts[i])
      offset += rows.length
      done += rows.length
      report('uploading', done, total)
    }
  }

  report('verifying', done, total)
  const remote = await api.status()
  const mismatch = MIGRATION_TABLES.find((table, i) => (remote.tables[table] ?? 0) !== counts[i])
  if (mismatch) {
    throw new StoreError('conflict', `服务端收到的行数与本地不一致（${mismatch}）`)
  }

  // 行数对上才切：切完发现少了数据，本地已经没有「回滚点」的意义
  report('switching', done, total)
  writeStorageMode(handle, 'cloud')
  rebuildStore()
  await api.finish()
  report('done', total, total)
}

/** 把云端全量拉回本地 */
async function downloadAll(
  api: RemoteMigrationApi,
  handle: ReturnType<typeof localHandle>,
  report: (phase: MigrationPhase, done: number, total: number) => void
): Promise<void> {
  report('preparing', 0, 0)
  const remote = await api.status()
  const total = MIGRATION_TABLES.reduce((sum, table) => sum + (remote.tables[table] ?? 0), 0)

  report('downloading', 0, total)
  const bundle: Partial<Record<MigrationTable, Row[]>> = {}
  let done = 0
  for (const table of MIGRATION_TABLES) {
    const rows: Row[] = []
    let offset = 0
    for (;;) {
      const page = await api.exportTable(table, offset, PAGE)
      if (page.rows.length === 0) break
      rows.push(...page.rows)
      done += page.rows.length
      report('downloading', done, total)
      if (page.nextOffset === null) break
      offset = page.nextOffset
    }
    bundle[table] = rows
  }

  /**
   * 写库前两道闸。
   *
   * 云端为空而本地有数据时绝不能往下走：那等于用「没有数据」覆盖掉用户
   * 唯一的一份。行数对不上同理——半程的数据比不迁移更糟。
   */
  if (total === 0) {
    throw new StoreError('rejected', '云端没有数据，已中止：继续会清空本地库')
  }
  const downloaded = MIGRATION_TABLES.reduce((sum, table) => sum + (bundle[table]?.length ?? 0), 0)
  if (downloaded !== total) {
    throw new StoreError('conflict', `下载行数与服务端不一致（${downloaded}/${total}），已中止`)
  }

  // 先全量拿到内存再写：重写本地库是单事务，中途失败整批回滚，
  // 不会留下「清空了但没写进去」的库
  report('writing', done, total)
  replaceAllTables(handle, bundle)

  report('switching', done, total)
  writeStorageMode(handle, 'local')
  rebuildStore()

  report('purging', done, total)
  try {
    await api.purge()
  } catch (err) {
    // 本地已经可用，云端残留只是「待清理」；服务端按 deletedAt 过滤，不会串数据
    console.warn('[migration] 云端逻辑删除失败，已切回本地：', messageOf(err))
  }
  await api.finish()
  report('done', total, total)
}

export async function switchStorage(
  target: StorageMode,
  onProgress: (progress: MigrationProgress) => void
): Promise<MigrationResult> {
  if (running) return { ok: false, phase: 'preparing', error: '已有迁移在进行中' }

  const handle = localHandle()
  if (readStorageMode(handle) === target) return { ok: true, mode: target }

  const direction: MigrationDirection = target === 'cloud' ? 'to-cloud' : 'to-local'
  let phase: MigrationPhase = 'preparing'
  const report = (next: MigrationPhase, done: number, total: number, error?: string): void => {
    phase = next
    onProgress({ direction, phase, done, total, error })
  }

  running = true
  const api = createApi(handle)
  try {
    report('preparing', 0, 0)
    await api.begin(direction)
    if (direction === 'to-cloud') await uploadAll(api, handle, report)
    else await downloadAll(api, handle, report)
    return { ok: true, mode: target }
  } catch (err) {
    const error = messageOf(err)
    report('failed', 0, 0, error)
    await api.abort(error).catch(() => undefined)
    return { ok: false, phase, error }
  } finally {
    running = false
  }
}
