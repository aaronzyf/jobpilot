/**
 * 简历结构化分析（服务端产出，客户端展示）。
 *
 * 这套类型是**服务端四层表的投影**，不是客户端自有模型：
 * 字段名与 `biz.resume_facts` / `resume_skills` / `resume_directions` 的列一一对应，
 * 只把 nullable 列统一成 `string | null`，不做重命名。
 *
 * 为什么不在客户端重新起一套名字：这些字段以后要参与匹配与抓取，
 * 两边叫法不同会让「同一个东西」在协议边界上被反复翻译，翻译层最容易漂。
 *
 * 时间字段全部是**原文写到的精度**，不是补全后的日期：`1995-04` 就是
 * `1995-04`，不会变成 `1995-04-01`。补全会凭空造出一个不存在的日子。
 */

/** 事实类别。与服务端 `resume_facts.kind` 一致 */
export type ResumeFactKind =
  | 'person'
  | 'experience'
  | 'project'
  | 'education'
  | 'certificate'
  | 'award'
  | 'publication'
  | 'oss'
  | 'language'

/** 日期精度：原文写到哪一位。`null` 表示没给出 */
export type ResumePeriodPrecision = 'day' | 'month' | 'year'

/** 可投方向从哪来：简历明写 / 从经历推出 / 跨方向转岗 */
export type ResumeDirectionKind = 'declared' | 'inferred' | 'lateral'

/** 方向在业务上的状态。`candidate` 待用户确认，`rejected` 用户已否掉 */
export type ResumeDirectionState = 'candidate' | 'accepted' | 'rejected'

/**
 * 简历里的一条事实。
 *
 * `person` 是一人一行（姓名、出生信息、城市放在 `detail` 里），
 * `experience` / `education` 是平铺的时间线，`project` 通过
 * `parentSeq` 挂到某条经历上——`parentSeq` 指向同一份文档内的 `seq`，
 * 不是 id，因为模型只知道自己在第几条。
 */
export interface ResumeFact {
  id: string
  /** 模型输出顺序，界面按它渲染 */
  seq: number
  /** 父事实的 `seq`；只有 project 可能有 */
  parentSeq: number | null
  kind: ResumeFactKind
  org: string | null
  title: string | null
  location: string | null
  /** 原文写到的精度，不补全 */
  startAt: string | null
  endAt: string | null
  isCurrent: boolean
  seniority: string | null
  domain: string | null
  periodPrecision: ResumePeriodPrecision | null
  /** 各类别各自的扩展字段，键由服务端白名单约束 */
  detail: Record<string, string>
  highlights: string[]
}

/**
 * 技能。这是派生索引而不是事实：做过交集查询，也做过归一化。
 *
 * 不存单一熟练度：实测 5/15 份简历把所有技能写成同一等级，
 * 所以只有 `claimedLevel`（原文措辞）与 `years`（由事实累计）两个维度，
 * 前者不可跨技能比较。
 */
export interface ResumeSkill {
  id: string
  seq: number
  canonical: string
  category: string | null
  /** 简历原话，展示时优先用它 */
  rawText: string | null
  /** exposure | proficient | expert；原文没写就是 null，不猜 */
  claimedLevel: string | null
  years: number | null
  evidence: string | null
}

/**
 * 可投方向（推导层）。
 *
 * 与用户自填的求职意向分开：方向每次重抽都重建、id 会变，意向是用户决定的。
 * `labelKey` 是稳定键，用于跨重抽匹配用户的接受/拒绝记录。
 */
export interface ResumeDirection {
  id: string
  label: string
  labelKey: string
  kind: ResumeDirectionKind
  /** 抓取时下推到渠道的标题关键词 */
  titleKeywords: string[]
  /** 抓取时下推到渠道的技能关键词 */
  skillKeywords: string[]
  /** 指回 `ResumeFact.id`，说明这条方向是从哪些事实推出来的 */
  basis: string[]
  seniorityHint: string | null
  /** 0–1，服务端归一化后给出 */
  confidence: number
  state: ResumeDirectionState
}

/** 解析质量：用来解释「为什么这份简历抽得少」 */
export interface ResumeQuality {
  /** 页均字符过少，疑似扫描件（无文本层） */
  suspectedScanned: boolean
  /** 去重、折行等规则各命中多少次，排查时看 */
  applied: Record<string, number>
  warnings: string[]
}

/** 一份简历的分析结果，也就是本地缓存表的整行 */
export interface ResumeAnalysis {
  /** 客户端关联键：一份档案一份简历 */
  candidateId: string
  /** 服务端 `resume_documents.id`，回查与重拉都用它 */
  documentId: string
  fileName: string
  mime: string
  sizeBytes: number
  pageCount: number
  charCount: number
  /** 解析器标识，形如 `pdfjs/1`，换解析器后可据此判断要不要重抽 */
  parser: string
  model: string | null
  /** 两三句概述，列表与预览抬头用 */
  summary: string
  quality: ResumeQuality
  facts: ResumeFact[]
  skills: ResumeSkill[]
  directions: ResumeDirection[]
  /** 服务端完成抽取的时刻（ISO） */
  extractedAt: string
  /** 本地缓存写入时刻（毫秒），用于判断快照是否过旧 */
  syncedAt: number
}

/**
 * 上传分析的阶段，用于界面进度提示。
 *
 * 只有三段，不把「服务端正在分析」单列：上传与分析在同一个请求里，
 * 客户端无从知道服务端什么时候开始调模型。硬拆一个 `analyzing` 出来，
 * 界面只能靠定时器猜，猜错了比不显示更糟。
 */
export type ResumeAnalyzePhase = 'reading' | 'uploading' | 'saving'

/** 分析失败的原因，界面按码取文案 */
export type ResumeAnalyzeErrorCode =
  | 'canceled'
  | 'unauthenticated'
  | 'offline'
  | 'unsupported_file'
  | 'file_too_large'
  | 'parse_failed'
  | 'empty_document'
  | 'quota_exceeded'
  | 'rejected'
  | 'server'

export type ResumeAnalyzeOutcome =
  | {
      ok: true
      analysis: ResumeAnalysis
      /** 命中服务端缓存时为 true，此时没花额度 */
      reused: boolean
      usage: { inputTokens: number; outputTokens: number; costCents: number } | null
      latencyMs: number
    }
  | { ok: false; code: ResumeAnalyzeErrorCode; message?: string }
