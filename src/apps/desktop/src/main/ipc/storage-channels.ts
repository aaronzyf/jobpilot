import { BrowserWindow } from 'electron'
import type {
  MigrationProgress,
  StorageProbe,
  StorageStatus
} from '@core'
import { localHandle, store } from '../data'
import { isMigrating, switchStorage } from '../data/migration'
import { apiBaseUrl } from '../data/remote/session'
import { hasSession } from '../account/tokens'
import { emit, registerInvoke } from './registry'

/**
 * 存储设置通道。
 *
 * 状态与切换放在一起：界面上「现在存在哪」和「切过去」是同一个决策，
 * 拆到两个模块反而要多维护一份进行中的迁移状态。
 */

let lastProgress: MigrationProgress | null = null

/** 迁移进度推给所有窗口：设置页可能在任一窗口里 */
function broadcast(progress: MigrationProgress): void {
  lastProgress = progress
  for (const win of BrowserWindow.getAllWindows()) {
    const contents = win.webContents
    if (!contents.isDestroyed()) emit(contents, 'storage:progress', progress)
  }
}

function statusOf(): StorageStatus {
  const handle = localHandle()
  return {
    mode: store().mode,
    baseUrl: apiBaseUrl(handle),
    // 有 refresh token 就算已登录：access 过期会自动续期，不代表身份没了
    signedIn: hasSession(),
    migrating: isMigrating(),
    progress: lastProgress
  }
}

export function registerStorageChannels(): void {
  registerInvoke('storage:status', () => statusOf())

  registerInvoke('storage:switch', async (_e, payload) => {
    if (!payload || (payload.target !== 'local' && payload.target !== 'cloud')) {
      return { ok: false as const, phase: 'preparing' as const, error: '目标模式不合法' }
    }
    const result = await switchStorage(payload.target, broadcast)
    return result
  })

  registerInvoke('storage:probe', async (): Promise<StorageProbe> => {
    const startedAt = Date.now()
    try {
      // 用一次最小读取探活：能拿到当前页切片就说明地址、网络与登录态都通
      await store().load({ page: 'dashboard' })
      return { ok: true, message: '', latencyMs: Date.now() - startedAt }
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        latencyMs: Date.now() - startedAt
      }
    }
  })
}
