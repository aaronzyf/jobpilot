import { BrowserWindow, app, dialog, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import type { SaveResult } from '@core'
import { databaseTarget, localHandle } from '../data'

/**
 * 导出与备份。
 *
 * 落点都在主进程：渲染层拿不到绝对路径，也不该自己写盘。
 * 用户点「取消」不是错误，单独回 `canceled`，界面据此静默返回——
 * 给取消弹一个「导出失败」的提示是最容易被骂的那种交互。
 */

const FILTERS: Record<string, { name: string; extensions: string[] }[]> = {
  csv: [{ name: 'CSV', extensions: ['csv'] }],
  json: [{ name: 'JSON', extensions: ['json'] }],
  ics: [{ name: 'iCalendar', extensions: ['ics'] }],
  txt: [{ name: 'Text', extensions: ['txt'] }],
  db: [{ name: 'SQLite', extensions: ['db'] }]
}

function filtersFor(name: string): { name: string; extensions: string[] }[] {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return FILTERS[ext] ?? [{ name: 'All files', extensions: ['*'] }]
}

/** 默认落到「下载」目录：用户想另存为再改，这里只是省一次翻目录 */
function defaultPathFor(name: string): string {
  try {
    return join(app.getPath('downloads'), basename(name))
  } catch {
    return basename(name)
  }
}

function toMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/**
 * 自动化落点。
 *
 * 设了 `JOBPILOT_EXPORT_DIR` 就跳过系统对话框，直接写进该目录。
 * 导出内容是纯拼装，人工点一次只能看个大概；跑脚本核对文件字节时需要一个
 * 不弹窗的入口。正常启动不带这个变量，用户永远走「另存为」。
 */
function automationDir(): string | null {
  const dir = process.env.JOBPILOT_EXPORT_DIR?.trim()
  return dir ? dir : null
}

async function pickPath(name: string): Promise<string | null> {
  const autoDir = automationDir()
  if (autoDir) {
    await fs.mkdir(autoDir, { recursive: true })
    return join(autoDir, basename(name))
  }
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null
  const options = {
    title: `Save ${basename(name)}`,
    defaultPath: defaultPathFor(name),
    filters: filtersFor(name)
  }
  const result = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  return result.filePath
}

/** 导出文本：CSV、JSON、.ics 都走这一条 */
export async function saveText(name: string, content: string): Promise<SaveResult> {
  const target = await pickPath(name)
  if (!target) return { ok: false, code: 'canceled' }
  try {
    // BOM 让 Excel 正确识别 UTF-8，否则中文列名会是乱码；
    // JSON 加 BOM 反而会让部分解析器报错，所以只给 csv 加
    const body = target.toLowerCase().endsWith('.csv') ? `\uFEFF${content}` : content
    await fs.writeFile(target, body, 'utf8')
    return { ok: true, path: target }
  } catch (err) {
    return { ok: false, code: 'error', message: toMessage(err) }
  }
}

/**
 * 备份数据库。
 *
 * 用 `VACUUM INTO` 而不是复制文件：库开着 WAL，直接 cp 会漏掉还没合并的日志，
 * 得到的副本可能少最近几笔写入。VACUUM INTO 由 SQLite 自己保证一致性快照。
 */
export async function backupDatabase(): Promise<SaveResult> {
  // 本地时间命名：备份文件名是给人看的，用 UTC 会显得像昨天备的
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}`
  const target = await pickPath(`jobpilot-backup-${stamp}.db`)
  if (!target) return { ok: false, code: 'canceled' }
  try {
    // VACUUM INTO 要求目标不存在
    await fs.rm(target, { force: true })
    const { sqlite } = localHandle()
    sqlite.prepare('vacuum into ?').run(target)
    return { ok: true, path: target }
  } catch (err) {
    return { ok: false, code: 'error', message: toMessage(err) }
  }
}

/** 打开数据目录：备份、看库文件都在这里 */
export async function openDataDir(): Promise<boolean> {
  return (await shell.openPath(app.getPath('userData'))) === ''
}

/** 库文件当前落点，导出后提示里要显示路径 */
export function currentDbFile(): string {
  return databaseTarget().fullPath
}
