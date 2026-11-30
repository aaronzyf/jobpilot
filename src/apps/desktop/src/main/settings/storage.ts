import type { StorageMode } from '@core'
import type { DatabaseHandle } from '../data/local'
import { getSetting, setSetting } from '../data/local/repositories'

/**
 * 设备级偏好：数据存在哪台机器上由用户选，选择本身必须留在本机。
 *
 * 所以这个键不进存储端口——它要在「端口还没建起来」的时候就能读到，
 * 而且是切换流程的输入，不能存在被切换的那一侧。
 */
export const STORAGE_MODE_KEY = 'storage_mode'

export function readStorageMode(handle: DatabaseHandle): StorageMode {
  return getSetting<string>(handle, STORAGE_MODE_KEY) === 'cloud' ? 'cloud' : 'local'
}

export function writeStorageMode(handle: DatabaseHandle, mode: StorageMode): void {
  setSetting(handle, STORAGE_MODE_KEY, mode)
}
