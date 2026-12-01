/**
 * 抓取关键词表。
 *
 * 岗位池由多个求职者共享，但抓取请求是全局的；如果把「抓取」和「求职者」绑成
 * 一对一，同一家公司同一个岗位会被不同的人重复抓很多遍。所以这里把两者解耦：
 *
 *   求职者 ──> 词  <──  求职者        （词是多个人共用的，只请求一次）
 *             │
 *             └──> 岗位                （岗位记住自己是哪些词抓来的）
 *
 * 选某个人时，用「我的词抓回来的岗位」做过滤，不必再拿简历去比正文。
 *
 * 词按来源分四路，预期命中率从高到低。**这不是美学排序，是额度分配**：
 * DeJob 一轮 429 就是 4 小时，额度必须先花在「搜了大概率有用」的词上。
 */

import { extractResumeRoles, roleFamilyIdOf, roleSynonymsOf } from './jobRoles'

/**
 * 词的来源。
 *
 * - `title`：模型从简历推出的方向标题词（「前端」「产品设计师」）。渠道按岗位名搜索，
 *   命中率最高，是主力。
 * - `intent`：求职意向原文里点明的方向。用户自己写的，意图明确，但措辞可能比
 *   岗位名宽（「大前端负责人」），所以要按方向族折成通用词。
 * - `skill`：技术栈（React、TypeScript）。渠道若搜全文能捞到标题不含方向的岗位；
 *   若只搜标题则命中率骤降，因此排在中位而不是弃用。
 * - `domain`：经历里的行业/领域词（电商、web3）。最宽，噪音最大，留作长尾补充。
 *
 * 数组顺序即默认优先级。
 */
export type KeywordOrigin = 'title' | 'intent' | 'skill' | 'domain'

/** 来源的默认优先级，越小越先抓 */
const ORIGIN_RANK: Record<KeywordOrigin, number> = {
  title: 0,
  intent: 1,
  skill: 2,
  domain: 3
}

/**
 * 不作为搜索词的高频泛词。
 *
 * 这些词单独拿去搜等于不筛：搜「工程师」会把整站捞回来，既浪费额度又污染池子。
 * 只过滤**单独立词**的情况，不切断词组内部（「前端工程师」里的「工程师」不删）。
 */
const STOP_WORDS = new Set([
  '工程师',
  '开发',
  '开发工程师',
  '岗位',
  '职位',
  '工作',
  '求职',
  '招聘',
  '全职',
  '兼职',
  '实习',
  '远程',
  '外包',
  '面议',
  '高级',
  '资深',
  '初级',
  '中级',
  '专家',
  '负责人',
  '经理',
  '主管',
  '总监',
  'engineer',
  'developer',
  'job',
  'jobs',
  'remote',
  'full time',
  'fulltime',
  'part time',
  'intern',
  'senior',
  'junior',
  'lead',
  'manager'
])

/** 单个词的长度上限。超过这个长度基本是一句话，不是搜索词 */
const MAX_WORD_LENGTH = 20

/** 一个词的抓取效果。用于把「猜的优先级」换成「实测的命中率」 */
export interface KeywordStats {
  /** 已抓轮数 */
  runs: number
  /** 累计抓回条数 */
  fetched: number
  /** 累计判为相关的条数（匹配分数达标） */
  kept: number
}

/** 词表里的一行 */
export interface KeywordEntry {
  /** 归一化后的词，去重键：小写 + 去首尾空白 */
  word: string
  /** 展示用写法，保留首次出现的原始大小写 */
  raw: string
  /** 这个词来自哪些来源，可能不止一个 */
  origins: KeywordOrigin[]
  /** 用到这个词的求职者 id。长度即「一次请求能服务几个人」 */
  candidateIds: string[]
  /** 有实测数据时优先按命中率排，没有则按来源优先级 */
  stats: KeywordStats | null
}

/**
 * 从简历分析里真正用到的字段。
 *
 * 刻意收窄成结构类型而不是直接要求 `ResumeAnalysis`：主进程手上是
 * `resume_analyses` 的行，没有整份分析的其余字段；为了满足一个签名去补
 * summary / quality / skills 纯属浪费，而这里只需要两组关键词和一个行业字段。
 */
export interface ResumeKeywordSource {
  directions: { titleKeywords: string[]; skillKeywords: string[] }[]
  facts: { domain: string | null }[]
}

/** 一个求职者能提供的词源 */
export interface CandidateKeywordInput {
  candidateId: string
  /** 简历结构化分析；没上传或没解析过就是 null */
  analysis: ResumeKeywordSource | null
  /** 求职意向自由文本；来自 `resume_documents.intent` */
  intent: string | null
}

/** 归一化：去重与比较都用它。中文不受影响，英文统一小写 */
export function normalizeWord(word: string): string {
  return word.trim().toLowerCase()
}

/** 能不能当搜索词：非空、不太长、不是纯符号或纯数字、不是泛词 */
export function isUsableWord(word: string): boolean {
  const w = normalizeWord(word)
  if (!w || w.length > MAX_WORD_LENGTH) return false
  if (STOP_WORDS.has(w)) return false
  // 纯符号 / 纯数字 / 只由标点组成：搜出来没有意义
  if (!/[\p{L}]/u.test(w)) return false
  return true
}

/**
 * 从一个求职者身上收词。
 *
 * 意向那一路只取每个方向族的**第一个**词：族里的其余项是同一件事的不同写法
 * （`前端` / `frontend` / `front-end`），各搜一遍只是把同一批岗位抓 N 次。
 * 模型给的标题词不做这种折叠——它们通常是不同的细分（「前端」「工程化」），
 * 折叠会真的漏掉岗位。
 */
function wordsOfCandidate(input: CandidateKeywordInput): { word: string; origin: KeywordOrigin }[] {
  const out: { word: string; origin: KeywordOrigin }[] = []
  const directions = input.analysis?.directions ?? []

  for (const direction of directions) {
    for (const word of direction.titleKeywords) out.push({ word, origin: 'title' })
    for (const word of direction.skillKeywords) out.push({ word, origin: 'skill' })
  }

  // 意向：先按方向族折叠成一个通用词
  for (const role of extractResumeRoles(input.intent)) {
    const first = role.keywords[0]
    if (first) out.push({ word: first, origin: 'intent' })
  }

  // 行业词只从经历/项目上取：`domain` 是模型单独抽出来的字段，
  // 已经是短语（「web3」「电商」），不需要再从正文里切词
  for (const fact of input.analysis?.facts ?? []) {
    if (!fact.domain) continue
    out.push({ word: fact.domain, origin: 'domain' })
  }

  return out
}

/**
 * 同一个方向族只留一个词。
 *
 * 模型给的标题词里经常同时出现「前端」与「Frontend」——同一批岗位的两种写法，
 * 各搜一遍只是把同样的结果抓两次。按来源优先级保留第一个出现的：
 * 排在前面的来源预期命中率高，且模型通常先写中文。
 *
 * 不属于任何已知族的词（「工程化」「构建」）不参与折叠：判断不了是否同义，
 * 宁可多搜一次也不要误合——误合会静默丢掉一整类岗位。
 */
function foldSameFamily(
  items: { word: string; origin: KeywordOrigin }[]
): { word: string; origin: KeywordOrigin }[] {
  const order: KeywordOrigin[] = ['title', 'intent', 'skill', 'domain']
  // sort 是稳定的：同一来源内保持模型给出的先后顺序
  const sorted = [...items].sort((a, b) => order.indexOf(a.origin) - order.indexOf(b.origin))
  const taken = new Set<string>()
  const out: { word: string; origin: KeywordOrigin }[] = []

  for (const item of sorted) {
    const family = roleFamilyIdOf(item.word)
    if (family) {
      if (taken.has(family)) continue
      taken.add(family)
    }
    out.push(item)
  }
  return out
}

/**
 * 构建词表。
 *
 * 同一个词被多个人用到时合并成一行，`candidateIds` 记住是谁——
 * 这正是「一次请求服务多人」的依据，也是选人时反查岗位的依据。
 *
 * `usage` 传入实测数据后，`stats` 会被填上并把排序从「猜的来源优先级」
 * 切换到「实测命中率」。同一份数据既用于展示，也用于选词，不另存一份。
 */
export function buildKeywordTable(
  inputs: CandidateKeywordInput[],
  usage: WordUsage[] = []
): KeywordEntry[] {
  const table = new Map<string, KeywordEntry>()

  for (const input of inputs) {
    for (const { word, origin } of foldSameFamily(wordsOfCandidate(input))) {
      if (!isUsableWord(word)) continue
      const key = normalizeWord(word)
      const existing = table.get(key)
      if (existing) {
        if (!existing.origins.includes(origin)) existing.origins.push(origin)
        if (!existing.candidateIds.includes(input.candidateId)) {
          existing.candidateIds.push(input.candidateId)
        }
        continue
      }
      table.set(key, {
        word: key,
        raw: word.trim(),
        origins: [origin],
        candidateIds: [input.candidateId],
        stats: null
      })
    }
  }

  return rankKeywords(withUsageStats([...table.values()], usage))
}

/** 把实测数据贴到词上。没跑过的词保持 `stats: null`，排序时会被优先选中 */
function withUsageStats(entries: KeywordEntry[], usage: WordUsage[]): KeywordEntry[] {
  if (usage.length === 0) return entries
  const byWord = new Map(usage.map((u) => [u.word, u]))
  return entries.map((entry) => {
    const seen = byWord.get(entry.word)
    if (!seen || seen.runs === 0) return entry
    return {
      ...entry,
      stats: { runs: seen.runs, fetched: seen.returned, kept: seen.titled }
    }
  })
}

/**
 * 排序：先按来源优先级，同来源按服务人数，最后按词长。
 *
 * 「服务人数」放在来源之后而不是之前，是因为来源差一个档意味着命中率差一个量级；
 * 一个被 3 个人共用的技能词，仍然不如只被 1 个人用的标题词值钱。
 *
 * 有实测数据时改用命中率：`kept / fetched`。没抓过的词排在有数据的词前面——
 * 冷启动阶段必须先把每个词试一遍，否则永远不知道它好不好。
 */
export function rankKeywords(entries: KeywordEntry[]): KeywordEntry[] {
  const rankOf = (entry: KeywordEntry): number =>
    Math.min(...entry.origins.map((o) => ORIGIN_RANK[o]))

  const rateOf = (entry: KeywordEntry): number | null => {
    if (!entry.stats || entry.stats.fetched === 0) return null
    return entry.stats.kept / entry.stats.fetched
  }

  return [...entries].sort((a, b) => {
    const ra = rateOf(a)
    const rb = rateOf(b)
    // 没试过的先试，试过的按命中率从高到低
    if (ra === null && rb !== null) return -1
    if (ra !== null && rb === null) return 1
    if (ra !== null && rb !== null && ra !== rb) return rb - ra

    const byOrigin = rankOf(a) - rankOf(b)
    if (byOrigin !== 0) return byOrigin
    const byReach = b.candidateIds.length - a.candidateIds.length
    if (byReach !== 0) return byReach
    return a.word.length - b.word.length
  })
}

/**
 * 某个求职者能看到的词。
 *
 * 选人时用它去 join `job_keywords`：岗位只要被其中任意一个词抓过，就算这个人可见。
 */
export function wordsOf(table: KeywordEntry[], candidateId: string): string[] {
  return table.filter((e) => e.candidateIds.includes(candidateId)).map((e) => e.word)
}

// ---------------------------------------------------------------- 按轮选词

/**
 * 一个词在某个渠道上的实测使用情况。
 *
 * `cursor` 放在这里而不是渠道上：带上关键词之后返回的是「命中该词的最新 N 条」，
 * 与全量序列不是同一条时间线。共用一个断点会让第二个词一上来就判定「都见过了」。
 */
export interface WordUsage {
  word: string
  runs: number
  /** 累计返回条数 */
  returned: number
  /** 累计标题或标签真正命中的条数 */
  titled: number
  lastUsedAt: number | null
  cursor: string | null
}

/** 连续这么多轮零命中就不再重试。留 3 轮是给渠道搜索抖动留的余地 */
const RETIRE_AFTER_RUNS = 3

/**
 * 本轮该用哪个词。
 *
 * 排序分三档，而不是单纯按得分：额度是稀缺资源（DeJob 一轮 429 就是 4 小时），
 * 所以「还没试过的词」必须排在有数据的词前面，否则冷启动阶段热门词会永远占住
 * 每一轮，剩下的词一次都跑不到，也就永远没有数据证明它们好不好。
 *
 * 三档依次是：
 * 1. 没跑过的 —— 按词表既定顺序（来源优先级 + 服务人数），把覆盖铺开；
 * 2. 跑过的 —— 最久没用的先跑，同刻按命中率高的先跑，形成轮转；
 * 3. 连续 {@link RETIRE_AFTER_RUNS} 轮零命中的 —— 排到最后，只在不缺词时才用。
 *
 * 返回的是槽位而不是「一个词」：调用方可能允许一轮跑多个词（渠道支持多关键词时），
 * 但今天所有渠道都只支持单值，所以实际只会取第一个。
 */
export function pickWordsForRun(
  entries: KeywordEntry[],
  usage: WordUsage[],
  limit: number
): KeywordEntry[] {
  if (limit <= 0 || entries.length === 0) return []
  const byWord = new Map(usage.map((u) => [u.word, u]))

  const fresh: KeywordEntry[] = []
  const active: { entry: KeywordEntry; usage: WordUsage }[] = []
  const retired: { entry: KeywordEntry; usage: WordUsage }[] = []

  for (const entry of entries) {
    const seen = byWord.get(entry.word)
    if (!seen || seen.runs === 0) {
      fresh.push(entry)
      continue
    }
    if (seen.titled === 0 && seen.runs >= RETIRE_AFTER_RUNS) {
      retired.push({ entry, usage: seen })
      continue
    }
    active.push({ entry, usage: seen })
  }

  // 最久没用的先跑；`lastUsedAt` 为空表示有记录但没写时间，按最久处理
  active.sort((a, b) => {
    const ta = a.usage.lastUsedAt ?? 0
    const tb = b.usage.lastUsedAt ?? 0
    if (ta !== tb) return ta - tb
    const ra = a.usage.returned === 0 ? 0 : a.usage.titled / a.usage.returned
    const rb = b.usage.returned === 0 ? 0 : b.usage.titled / b.usage.returned
    return rb - ra
  })
  retired.sort((a, b) => (a.usage.lastUsedAt ?? 0) - (b.usage.lastUsedAt ?? 0))

  return [
    ...fresh,
    ...active.map((x) => x.entry),
    ...retired.map((x) => x.entry)
  ].slice(0, limit)
}

/** 一轮结束后累计统计。纯函数，避免调用方各自写一份加法 */
export function usageAfterRun(
  previous: WordUsage | null,
  run: { returned: number; titled: number; cursor: string | null; at: number },
  word: string
): WordUsage {
  return {
    word,
    runs: (previous?.runs ?? 0) + 1,
    returned: (previous?.returned ?? 0) + Math.max(0, run.returned),
    titled: (previous?.titled ?? 0) + Math.max(0, run.titled),
    lastUsedAt: run.at,
    // 本轮没算出新断点就保留旧的：清空会让下一轮从头再抓一遍
    cursor: run.cursor ?? previous?.cursor ?? null
  }
}

/**
 * 判断一条岗位是否「标题或标签真的命中」某个词。
 *
 * 用来衡量词的实测效果。渠道的搜索多为全文匹配，正文里提一句「配合前端」也会
 * 被返回；只按返回条数算命中率，会把「构建」「工程化」这类泛词当成高质量词，
 * 让它们长期霸占额度。展开同族词是因为中文搜回来的岗位标题常写英文。
 */
export function hitsWord(
  job: { title: string; tags?: string[] },
  word: string
): boolean {
  const hay = `${job.title} ${(job.tags ?? []).join(' ')}`.toLowerCase()
  const self = normalizeWord(word)
  if (self && hay.includes(self)) return true
  return roleSynonymsOf(self).some((synonym) => hay.includes(synonym))
}

/** 一轮里有多少条岗位的标题/标签真的命中了这个词 */
export function countTitleHits(
  jobs: { title: string; tags?: string[] }[],
  word: string
): number {
  return jobs.reduce((sum, job) => sum + (hitsWord(job, word) ? 1 : 0), 0)
}
