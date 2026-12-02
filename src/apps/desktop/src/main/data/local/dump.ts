import type { DatabaseHandle } from './index'
import {
  AUTH_SESSION_KEY,
  clearBusinessTables,
  LLM_SETTINGS_KEY,
  SOURCE_CREDENTIAL_KEY_PREFIX
} from './repositories'

/**
 * 整库搬运。
 *
 * 只在切换存储模式时用：把一侧的全量业务数据导出成「表 → 行」的镜像，
 * 另一侧照单写入。不做增量、不做合并——切换是一次性的搬迁，不是长期同步。
 *
 * 用原生 SQL 而不是 Drizzle：这里要按表名动态查，Drizzle 需要每张表一个
 * 类型化入口，而搬家只关心列名与值，关心不到语义。表名来自下面的白名单，
 * 不来自调用方输入。
 */

/** 搬运顺序即外键依赖顺序：父表在前，子表在后 */
export const MIGRATION_TABLES = [
  'candidates',
  'resume_documents',
  'resume_items',
  'resume_analyses',
  'sources',
  'jobs',
  'job_analyses',
  'job_scores',
  'match_runs',
  'job_bookmarks',
  'applications',
  'application_logs',
  'conversations',
  'messages',
  'interviews',
  'interview_interviewers',
  'saved_views',
  'llm_usage',
  'settings'
] as const

export type MigrationTable = (typeof MIGRATION_TABLES)[number]

/**
 * 设备级设置：不参与搬运。
 *
 * 存储模式本身、服务端地址、设备标识、模型 Key 都是「这台机器怎么连世界」，
 * 传到云端既无意义也不安全（apiKey 明确不上云）。
 */
export const DEVICE_SETTING_KEYS = [
  'storage_mode',
  'api_base_url',
  'device_id',
  LLM_SETTINGS_KEY,
  // 登录令牌绝不随数据搬迁：它是这台设备的会话凭证，上云等于把密钥交给服务端
  AUTH_SESSION_KEY
] as const

export type Row = Record<string, unknown>

/** 行数：用于进度与迁移后的行数核对。settings 只算会搬走的那部分 */
export function countTable(handle: DatabaseHandle, table: MigrationTable): number {
  if (table === 'settings') {
    const marks = DEVICE_SETTING_KEYS.map(() => '?').join(', ')
    const row = handle.sqlite
      .prepare(
        `select count(*) as n from settings where key not in (${marks}) and key not like ?`
      )
      .get(...DEVICE_SETTING_KEYS, `${SOURCE_CREDENTIAL_KEY_PREFIX}%`) as { n: number }
    return row?.n ?? 0
  }
  const row = handle.sqlite.prepare(`select count(*) as n from ${table}`).get() as { n: number }
  return row?.n ?? 0
}

/** 取一页行。settings 表自动剔除设备级键 */
export function exportTable(
  handle: DatabaseHandle,
  table: MigrationTable,
  offset = 0,
  limit = -1
): Row[] {
  if (table === 'settings') {
    const marks = DEVICE_SETTING_KEYS.map(() => '?').join(', ')
    const base = `select * from settings where key not in (${marks}) and key not like ? order by key`
    const params = [...DEVICE_SETTING_KEYS, `${SOURCE_CREDENTIAL_KEY_PREFIX}%`]
    if (limit < 0) return handle.sqlite.prepare(base).all(...params) as Row[]
    return handle.sqlite
      .prepare(`${base} limit ? offset ?`)
      .all(...params, limit, offset) as Row[]
  }
  if (limit < 0) return handle.sqlite.prepare(`select * from ${table}`).all() as Row[]
  return handle.sqlite
    .prepare(`select * from ${table} limit ? offset ?`)
    .all(limit, offset) as Row[]
}

/** 列名：从表结构读，避免和 schema 各维护一份 */
function columnsOf(handle: DatabaseHandle, table: MigrationTable): string[] {
  return (handle.sqlite.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map(
    (c) => c.name
  )
}

/**
 * 用整包数据替换本地业务数据。
 *
 * 单事务：中途失败整批回滚，本地库保持迁移前的样子——这比「删了一半再失败」
 * 好收拾。设备级设置先取出来，清表后再写回。
 */
export function replaceAllTables(
  handle: DatabaseHandle,
  bundle: Partial<Record<MigrationTable, Row[]>>
): void {
  const marks = DEVICE_SETTING_KEYS.map(() => '?').join(', ')
  const deviceRows = handle.sqlite
    .prepare(`select * from settings where key in (${marks}) or key like ?`)
    .all(...DEVICE_SETTING_KEYS, `${SOURCE_CREDENTIAL_KEY_PREFIX}%`) as Row[]

  handle.sqlite.transaction(() => {
    clearBusinessTables(handle)
    for (const table of MIGRATION_TABLES) {
      const rows = bundle[table]
      if (!rows || rows.length === 0) continue
      const columns = columnsOf(handle, table)
      const statement = handle.sqlite.prepare(
        `insert or replace into ${table} (${columns.join(', ')}) values (${columns
          .map((c) => `@${c}`)
          .join(', ')})`
      )
      for (const row of rows) {
        const record: Row = {}
        for (const column of columns) record[column] = row[column] ?? null
        statement.run(record)
      }
    }
    // 设备级设置不在 bundle 里，单独写回，否则切回本地后存储模式自己丢了
    for (const row of deviceRows) {
      handle.sqlite
        .prepare('insert or replace into settings (key, value, updated_at) values (?, ?, ?)')
        .run(row.key, row.value, row.updated_at)
    }
  })()
}
