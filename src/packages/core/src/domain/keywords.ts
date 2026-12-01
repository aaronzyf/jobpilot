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

import type { ResumeAnalysis } from './resumeAnalysis'
import { extractResumeRoles, roleFamilyIdOf } from './jobRoles'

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

/** 一个求职者能提供的词源 */
export interface CandidateKeywordInput {
  candidateId: string
  /** 简历结构化分析；没上传或没解析过就是 null */
  analysis: ResumeAnalysis | null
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
 */
export function buildKeywordTable(inputs: CandidateKeywordInput[]): KeywordEntry[] {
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

  return rankKeywords([...table.values()])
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
