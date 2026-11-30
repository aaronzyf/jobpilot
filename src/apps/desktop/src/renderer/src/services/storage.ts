import type { MigrationProgress, StorageMode } from '@core'
import { ipc } from './ipc'

/**
 * 存储位置：状态、切换、试连。
 *
 * 与 db.ts 分开：那些是业务数据的读写，这三个是「数据存在哪」的管理动作，
 * 只在设置页用，不该混进页面的数据通道。
 */
export const storageService = {
  status: () => ipc.call('storage:status'),

  switchTo: (target: StorageMode) => ipc.call('storage:switch', { target }),

  probe: () => ipc.call('storage:probe'),

  /** 订阅迁移进度，返回取消订阅函数 */
  onProgress: (cb: (progress: MigrationProgress) => void) => ipc.on('storage:progress', cb)
}
