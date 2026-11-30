import type { MigrationDirection } from '@core'
import type { MigrationTable, Row } from '../local/dump'
import type { ApiClient } from './client'

/**
 * 迁移接口客户端。
 *
 * 与日常资源接口分开：这一组只在「切换存储」时被调用，服务端会给租户加写锁，
 * 期间其他设备的普通请求返回 409。搬完调 finish 解锁，失败调 abort。
 */

export type ExportPage = {
  rows: Row[]
  total: number
  /** 下一页起点；null 表示已经取完 */
  nextOffset: number | null
}

export type RemoteMigrationApi = {
  begin(direction: MigrationDirection): Promise<void>
  importTable(
    table: MigrationTable,
    rows: Row[],
    offset: number,
    total: number
  ): Promise<{ received: number; table: string }>
  exportTable(table: MigrationTable, offset: number, limit: number): Promise<ExportPage>
  status(): Promise<{ tables: Record<string, number> }>
  purge(): Promise<void>
  finish(): Promise<void>
  abort(reason: string): Promise<void>
}

export function createMigrationApi(client: ApiClient): RemoteMigrationApi {
  const encode = encodeURIComponent
  return {
    begin: (direction) => client.request('POST', '/migrate/begin', { direction }),
    importTable: (table, rows, offset, total) =>
      client.request('POST', `/migrate/import/${encode(table)}`, { rows, offset, total }),
    exportTable: (table, offset, limit) =>
      client.request('GET', `/migrate/export/${encode(table)}?offset=${offset}&limit=${limit}`),
    status: () => client.request('GET', '/migrate/status'),
    purge: () => client.request('POST', '/migrate/purge'),
    finish: () => client.request('POST', '/migrate/finish'),
    abort: (reason) => client.request('POST', '/migrate/abort', { reason })
  }
}
