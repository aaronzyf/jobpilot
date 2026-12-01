import type { KeywordEntry, WordUsage } from '@core'
import { buildKeywordTable, pickWordsForRun, wordsOf } from '@core'
import type { DatabaseHandle } from '../data/local'
import {
  getResumeAnalysis,
  getResumeDocument,
  listAllKeywordStats,
  listCandidates,
  listKeywordStats
} from '../data/local/repositories'

/**
 * 抓取词表的装配层。
 *
 * 词表本身是纯函数（`@core` 的 `buildKeywordTable`），这里只负责把库里的
 * 「所有求职者的分析结果 + 求职意向」拼成它的输入。**采集与读取共用同一份**：
 * 采集按它选词，读取按它决定谁能看见哪条岗位。两处各拼一次迟早会不同步，
 * 那会导致「用 A 词抓的岗位，按 B 词过滤时看不到」这种查不出原因的洞。
 */
export function keywordTableOf(handle: DatabaseHandle): KeywordEntry[] {
  const inputs = listCandidates(handle).map((candidate) => {
    const analysis = getResumeAnalysis(handle, candidate.id)
    return {
      candidateId: candidate.id,
      // 只取用得上的两段：方向（标题词 + 技能词）与事实上的行业字段
      analysis: analysis
        ? { directions: analysis.directions, facts: analysis.facts }
        : null,
      intent: getResumeDocument(handle, candidate.id)?.intent ?? null
    }
  })
  // 统计按词存、不分渠道：选词时想知道的是「这个词整体好不好用」，
  // 逐渠道分开算会让 11 个词 × N 个渠道的样本各自薄到没有意义
  return buildKeywordTable(inputs, allUsage(handle))
}

/** 全部渠道的使用记录，按词合并成一行 */
function allUsage(handle: DatabaseHandle): WordUsage[] {
  const merged = new Map<string, WordUsage>()
  for (const row of listAllKeywordStats(handle)) {
    const prev = merged.get(row.word)
    merged.set(row.word, {
      word: row.word,
      runs: (prev?.runs ?? 0) + row.runs,
      returned: (prev?.returned ?? 0) + row.returned,
      titled: (prev?.titled ?? 0) + row.titled,
      lastUsedAt: Math.max(prev?.lastUsedAt ?? 0, row.lastUsedAt?.getTime() ?? 0) || null,
      // 词级合并时游标没有意义，选词也不用它；真正的游标按 (词, 渠道) 单独读
      cursor: null
    })
  }
  return [...merged.values()]
}

/**
 * 某个渠道上每轮的用词计划。
 *
 * 渠道不支持按词检索（`keywordsPerRun` 为 0）时返回空数组，采集器据此
 * 退回「整节点拉」，而不是硬塞一个用不上的词。
 */
export function planWords(
  handle: DatabaseHandle,
  sourceId: string,
  limit: number
): { entry: KeywordEntry; cursor: string | null }[] {
  if (limit <= 0) return []
  const table = keywordTableOf(handle)
  const usage = listKeywordStats(handle, sourceId).map(toUsage)
  return pickWordsForRun(table, usage, limit).map((entry) => ({
    entry,
    // 游标属于词：带关键词之后返回序列换了，沿用渠道级断点会立刻判定「都见过」
    cursor: usage.find((u) => u.word === entry.word)?.cursor ?? null
  }))
}

/** 归一化后的词 → 该求职者可见的岗位依据 */
export function wordsForCandidate(handle: DatabaseHandle, candidateId: string): string[] {
  if (!candidateId) return []
  return wordsOf(keywordTableOf(handle), candidateId)
}

function toUsage(row: {
  word: string
  runs: number
  returned: number
  titled: number
  lastUsedAt: Date | null
  cursor: string | null
}): WordUsage {
  return {
    word: row.word,
    runs: row.runs,
    returned: row.returned,
    titled: row.titled,
    lastUsedAt: row.lastUsedAt?.getTime() ?? null,
    cursor: row.cursor
  }
}
