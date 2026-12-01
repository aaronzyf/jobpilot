import { BrowserWindow, dialog } from 'electron'
import { promises as fs } from 'node:fs'
import { basename } from 'node:path'
import type { ResumeAnalysis, ResumeAnalyzeOutcome, ResumeAnalyzePhase } from '@core'
import { localHandle } from '../data'
import { readResumeAnalysis, saveResumeAnalysis } from '../data/local/services'
import { ResumeApiError, analyze as uploadAnalyze } from './api'
import { toResumeAnalysis } from './map'

/**
 * 简历分析的业务层。
 *
 * 串起三件事：让用户选文件、交给服务端分析、把结果落到本机缓存。
 * 文件绝对路径不出这个模块——渲染层只交 candidateId，拿回结果。
 */

/** 与服务端 `MAX_FILE_BYTES` 对齐；本地先拦一道，免得白传 20MB 再被拒 */
const MAX_BYTES = 10 * 1024 * 1024

const PICK_FILTERS = [
  { name: 'Resume', extensions: ['pdf', 'docx', 'txt', 'md'] },
  { name: 'PDF', extensions: ['pdf'] },
  { name: 'Word', extensions: ['docx'] },
  { name: 'Text', extensions: ['txt', 'md'] }
]

type AnalyzeOptions = {
  candidateId: string
  force?: boolean
  /** 阶段回调，由 IPC 层转成事件推给发起的窗口 */
  onPhase?: (phase: ResumeAnalyzePhase) => void
}

function ownerWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null
}

/**
 * 选文件。
 *
 * 设了 `JOBPILOT_RESUME_FILE` 就跳过系统对话框，直接用这个路径。
 * 系统文件对话框是原生模态，脚本没法点；要验证「上传 → 分析 → 落库」这条链路
 * 必须有一个不弹窗的入口，否则每次只能人工点一遍。正常启动不带这个变量。
 */
export async function pickFile(): Promise<{ path: string; name: string } | null> {
  const preset = process.env.JOBPILOT_RESUME_FILE?.trim()
  if (preset) return { path: preset, name: basename(preset) }

  const win = ownerWindow()
  const options = {
    title: 'Select resume',
    properties: ['openFile' as const],
    filters: PICK_FILTERS
  }
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null
  const path = result.filePaths[0]
  return path ? { path, name: basename(path) } : null
}

/** 读本机缓存的分析结果 */
export function readAnalysis(candidateId: string): ResumeAnalysis | null {
  return readResumeAnalysis(localHandle(), candidateId)
}

/**
 * 选一份简历 → 上传 → 分析 → 落库。
 *
 * 用户在对话框点「取消」不是错误，回 `canceled` 由界面静默返回；
 * 其余失败都带稳定码，界面按码取文案，不解析 message。
 */
export async function analyze(options: AnalyzeOptions): Promise<ResumeAnalyzeOutcome> {
  const picked = await pickFile()
  if (!picked) return { ok: false, code: 'canceled' }

  options.onPhase?.('reading')
  let bytes: Buffer
  try {
    const stat = await fs.stat(picked.path)
    if (stat.size > MAX_BYTES) {
      return {
        ok: false,
        code: 'file_too_large',
        message: `文件 ${(stat.size / 1024 / 1024).toFixed(1)}MB，超过 10MB 上限`
      }
    }
    if (stat.size === 0) {
      return { ok: false, code: 'empty_document', message: '文件是空的' }
    }
    bytes = await fs.readFile(picked.path)
  } catch (err) {
    return {
      ok: false,
      code: 'parse_failed',
      message: err instanceof Error ? err.message : '读取文件失败'
    }
  }

  options.onPhase?.('uploading')
  try {
    const result = await uploadAnalyze(
      { bytes, fileName: picked.name, mime: guessMime(picked.name) },
      { force: options.force }
    )
    const analysis = toResumeAnalysis(options.candidateId, result, Date.now())

    options.onPhase?.('saving')
    saveResumeAnalysis(localHandle(), analysis)

    return {
      ok: true,
      analysis,
      reused: result.reused,
      usage: result.usage,
      latencyMs: result.latencyMs
    }
  } catch (err) {
    if (err instanceof ResumeApiError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return {
      ok: false,
      code: 'server',
      message: err instanceof Error ? err.message : String(err)
    }
  }
}

/**
 * 按扩展名给 MIME。
 *
 * 不靠系统判断：Electron 拿不到可靠的 MIME，而服务端对
 * `application/octet-stream` 也会按扩展名兜底，两边规则保持一致。
 */
function guessMime(fileName: string): string {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  }
  if (lower.endsWith('.md')) return 'text/markdown'
  return 'text/plain'
}
