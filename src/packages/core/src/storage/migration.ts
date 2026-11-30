import type { StorageMode } from './port'

/**
 * 存储迁移。
 *
 * 只有切换落点时才发生整批搬运，平时两种模式各走各的通道：
 * 本地模式直接读写 SQLite，云端模式直接请求服务端。不做「本地先写、
 * 后台再同步」——那套双向合并的代价（冲突消解、游标、重放）远大于
 * 一次迁移，而且会让两边都变成不可信的半成品。
 */

export type MigrationDirection = 'to-cloud' | 'to-local'

/**
 * 迁移阶段。两端的动作不对称：
 * - 去云端：先全量上传，校验通过后才切模式；
 * - 回本地：先全量下载并落库，再让服务端逻辑删除，最后切模式。
 */
export type MigrationPhase =
  | 'preparing'
  | 'uploading'
  | 'verifying'
  | 'downloading'
  | 'writing'
  | 'purging'
  | 'switching'
  | 'done'
  | 'failed'

export interface MigrationProgress {
  direction: MigrationDirection
  phase: MigrationPhase
  /** 已完成条数 / 总条数；总数未知时为 0 */
  done: number
  total: number
  /** 出错时的可读说明，界面直接展示 */
  error?: string
}

/** 迁移结果：成功时带上切换后的模式，失败时带上停在哪一步 */
export type MigrationResult =
  | { ok: true; mode: StorageMode }
  | { ok: false; phase: MigrationPhase; error: string }

export const migrationRatio = (p: MigrationProgress): number =>
  p.total > 0 ? Math.min(1, p.done / p.total) : 0
