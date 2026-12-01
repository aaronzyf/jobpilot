import type {
  ResumeAnalysis,
  ResumeDirection,
  ResumeFact,
  ResumeFactKind,
  ResumePeriodPrecision,
  ResumeQuality,
  ResumeSkill
} from '@core'
import type { ServerResumePayload } from './api'

/**
 * 服务端返回 → 客户端读模型。
 *
 * 服务端回的是数据库行，比读模型多出 `documentId` / `userId` / `createdAt`
 * 这类内部列。这里逐个字段挑出来而不是整体 `as`：接口一旦改了列名或类型，
 * 这里会安静地退化成默认值，而不是把 `undefined` 一路带到界面上渲染成空白。
 * 每个字段都有默认值，就是为了让「少一个字段」表现为「那块不显示」。
 */

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function int(value: unknown): number {
  return num(value) ?? 0
}

/** JSON 列可能是字符串（旧数据）也可能是数组，两种都收 */
function list(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

function strList(value: unknown): string[] {
  return list(value)
    .filter((v): v is string => typeof v === 'string')
    .slice(0, 40)
}

function record(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string' && v.length > 0) out[k] = v
  }
  return out
}

const FACT_KINDS: ResumeFactKind[] = [
  'person',
  'experience',
  'project',
  'education',
  'certificate',
  'award',
  'publication',
  'oss',
  'language'
]

function factKind(value: unknown): ResumeFactKind {
  return FACT_KINDS.find((k) => k === value) ?? 'experience'
}

/** 精度只有三种，其他一律当「没给」 */
function precision(value: unknown): ResumePeriodPrecision | null {
  return value === 'day' || value === 'month' || value === 'year' ? value : null
}

function toFact(raw: unknown, index: number): ResumeFact {
  const row = (raw ?? {}) as Record<string, unknown>
  return {
    // 没有 id 时用序号兜底：宁可 key 不稳定，也不要整个列表因为缺 key 重排
    id: str(row.id) ?? `fact-${index}`,
    seq: int(row.seq) || index + 1,
    parentSeq: num(row.parentSeq),
    kind: factKind(row.kind),
    org: str(row.org),
    title: str(row.title),
    location: str(row.location),
    startAt: str(row.startAt),
    endAt: str(row.endAt),
    isCurrent: row.isCurrent === true,
    seniority: str(row.seniority),
    domain: str(row.domain),
    periodPrecision: precision(row.periodPrecision),
    detail: record(row.detail),
    highlights: strList(row.highlights).slice(0, 8)
  }
}

function toSkill(raw: unknown, index: number): ResumeSkill {
  const row = (raw ?? {}) as Record<string, unknown>
  return {
    id: str(row.id) ?? `skill-${index}`,
    seq: int(row.seq) || index + 1,
    canonical: str(row.canonical) ?? '',
    category: str(row.category),
    rawText: str(row.rawText),
    claimedLevel: str(row.claimedLevel),
    years: num(row.years),
    evidence: str(row.evidence)
  }
}

function toDirection(raw: unknown, index: number): ResumeDirection {
  const row = (raw ?? {}) as Record<string, unknown>
  const kind = row.kind
  const state = row.state
  return {
    id: str(row.id) ?? `dir-${index}`,
    label: str(row.label) ?? '',
    labelKey: str(row.labelKey) ?? str(row.label) ?? `dir-${index}`,
    kind: kind === 'declared' || kind === 'inferred' || kind === 'lateral' ? kind : 'inferred',
    titleKeywords: strList(row.titleKeywords),
    skillKeywords: strList(row.skillKeywords),
    basis: strList(row.basis),
    seniorityHint: str(row.seniorityHint),
    confidence: num(row.confidence) ?? 0,
    state: state === 'accepted' || state === 'rejected' ? state : 'candidate'
  }
}

function toQuality(value: unknown): ResumeQuality {
  const row = (value ?? {}) as Record<string, unknown>
  const applied: Record<string, number> = {}
  if (row.applied && typeof row.applied === 'object' && !Array.isArray(row.applied)) {
    for (const [k, v] of Object.entries(row.applied as Record<string, unknown>)) {
      if (typeof v === 'number') applied[k] = v
    }
  }
  return {
    suspectedScanned: row.suspectedScanned === true,
    applied,
    warnings: strList(row.warnings)
  }
}

/** 把一次接口返回拼成可落库、可渲染的整份快照 */
export function toResumeAnalysis(
  candidateId: string,
  payload: ServerResumePayload,
  syncedAt: number
): ResumeAnalysis {
  const meta = payload.meta
  const warnings = toQuality(meta.quality).warnings
  return {
    candidateId,
    documentId: payload.documentId,
    fileName: meta.fileName,
    mime: meta.mime,
    sizeBytes: int(meta.sizeBytes),
    pageCount: int(meta.pageCount),
    charCount: int(meta.charCount),
    parser: `${meta.parser}/${meta.parserVersion}`,
    model: payload.model,
    summary: payload.summary,
    quality: { ...toQuality(meta.quality), warnings },
    facts: payload.facts.map(toFact),
    skills: payload.skills.map(toSkill),
    directions: payload.directions.map(toDirection),
    // 抽出时间缺失时用当前时间兜底：界面只拿它做「什么时候分析的」提示
    extractedAt: payload.extractedAt ?? new Date(syncedAt).toISOString(),
    syncedAt
  }
}
