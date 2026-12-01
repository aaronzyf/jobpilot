import type { ResumeAnalysis } from '@core'
import type { ResumeAnalysisInsert, ResumeAnalysisRow } from '../repositories/resume-analyses.repo'

/**
 * 简历分析快照的转换。
 *
 * 列与 `ResumeAnalysis` 的字段几乎同名，转换只做两件事：
 * 时间从 Date 还原成毫秒数、把 nullable 列统一成 `null`。
 * 不做字段重命名——服务端四层表的列名就是协议里的名字，
 * 中间再起一套别名，以后对不上时没人知道说的是同一个东西。
 */

export function toResumeAnalysis(row: ResumeAnalysisRow): ResumeAnalysis {
  return {
    candidateId: row.candidateId,
    documentId: row.documentId,
    fileName: row.fileName,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    pageCount: row.pageCount,
    charCount: row.charCount,
    parser: row.parser,
    model: row.model,
    summary: row.summary,
    quality: row.quality,
    facts: row.facts,
    skills: row.skills,
    directions: row.directions,
    extractedAt: row.extractedAt,
    syncedAt: row.syncedAt.getTime()
  }
}

export function fromResumeAnalysis(analysis: ResumeAnalysis): ResumeAnalysisInsert {
  return {
    candidateId: analysis.candidateId,
    documentId: analysis.documentId,
    fileName: analysis.fileName,
    mime: analysis.mime,
    sizeBytes: analysis.sizeBytes,
    pageCount: analysis.pageCount,
    charCount: analysis.charCount,
    parser: analysis.parser,
    model: analysis.model,
    summary: analysis.summary,
    quality: analysis.quality,
    facts: analysis.facts,
    skills: analysis.skills,
    directions: analysis.directions,
    extractedAt: analysis.extractedAt,
    syncedAt: new Date(analysis.syncedAt)
  }
}
