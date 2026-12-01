/**
 * 抓取词表的测试。
 *
 * 测的是「合并」与「排序」两件事，因为它们错了都不会报错、只会静默丢岗位：
 * 词合错了 → 某些人的岗位永远抓不到；排错了 → 额度先花在没用的词上。
 * 单条词怎么抽是模型的事，不在这一层测。
 */

import assert from 'node:assert/strict'
import {
  buildKeywordTable,
  isUsableWord,
  normalizeWord,
  rankKeywords,
  wordsOf
} from '../../src/packages/core/src/index.ts'
import type { KeywordEntry, ResumeAnalysis } from '../../src/packages/core/src/index.ts'

let passed = 0
let failed = 0

/** 与 dejob / throttle 两份测试同一套极简运行器：不引第三方框架 */
function it(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1
      console.log(`  ✓ ${name}`)
    })
    .catch((error: unknown) => {
      failed += 1
      console.log(`  ✗ ${name}`)
      console.log(`    ${error instanceof Error ? error.message : String(error)}`)
    })
}

/** 只造本次要用的字段，其余留空——测的是词表，不是简历完整性 */
function analysisOf(
  directions: { label: string; title: string[]; skills: string[] }[],
  domains: string[] = []
): ResumeAnalysis {
  return {
    candidateId: 'x',
    documentId: 'doc',
    fileName: 'cv.pdf',
    mime: 'application/pdf',
    sizeBytes: 1,
    pageCount: 1,
    charCount: 1,
    parser: 'pdfjs/1',
    model: null,
    summary: '',
    quality: { suspectedScanned: false, applied: {}, warnings: [] },
    facts: domains.map((domain, i) => ({
      id: `f${i}`,
      seq: i,
      parentSeq: null,
      kind: 'experience' as const,
      org: null,
      title: null,
      location: null,
      startAt: null,
      endAt: null,
      isCurrent: false,
      seniority: null,
      domain,
      periodPrecision: null,
      detail: {},
      highlights: []
    })),
    skills: [],
    directions: directions.map((d, i) => ({
      id: `d${i}`,
      label: d.label,
      labelKey: `k${i}`,
      kind: 'declared' as const,
      titleKeywords: d.title,
      skillKeywords: d.skills,
      basis: [],
      seniorityHint: null,
      confidence: 0.9,
      state: 'candidate' as const
    })),
    extractedAt: '2026-12-01T00:00:00.000Z',
    syncedAt: 0
  }
}

async function main(): Promise<void> {
  await it('同一份简历里，标题词优先于技能词排在前头', () => {
    const table = buildKeywordTable([
      {
        candidateId: 'c1',
        analysis: analysisOf([{ label: '前端开发', title: ['前端'], skills: ['React'] }]),
        intent: null
      }
    ])
    assert.deepEqual(
      table.map((e) => e.word),
      ['前端', 'react']
    )
    assert.equal(table[0]?.origins[0], 'title')
    assert.equal(table[1]?.origins[0], 'skill')
  })

  await it('同一个词被两个人用到时合并成一行，记住两个人', () => {
    const table = buildKeywordTable([
      {
        candidateId: 'c1',
        analysis: analysisOf([{ label: '全栈', title: ['全栈'], skills: [] }]),
        intent: null
      },
      {
        candidateId: 'c3',
        analysis: analysisOf([{ label: '全栈', title: ['全栈'], skills: [] }]),
        intent: null
      }
    ])
    assert.equal(table.length, 1)
    assert.deepEqual([...(table[0]?.candidateIds ?? [])].sort(), ['c1', 'c3'])
  })

  await it('大小写不同的同一个词合并，展示保留首次出现的写法', () => {
    const table = buildKeywordTable([
      {
        candidateId: 'c1',
        analysis: analysisOf([{ label: 'a', title: ['React'], skills: [] }]),
        intent: null
      },
      {
        candidateId: 'c2',
        analysis: analysisOf([{ label: 'b', title: ['react'], skills: [] }]),
        intent: null
      }
    ])
    assert.equal(table.length, 1)
    assert.equal(table[0]?.word, 'react')
    assert.equal(table[0]?.raw, 'React')
  })

  await it('意向里的方向折成族内第一个词，不会把同义词各搜一遍', () => {
    const table = buildKeywordTable([
      { candidateId: 'c1', analysis: null, intent: '前端工程师 / 全栈工程师' }
    ])
    const words = table.map((e) => e.word).sort()
    assert.deepEqual(words, ['全栈', '前端'].sort())
    // frontend / front-end / front end 这些同义写法都不该单独出现
    assert.ok(!words.includes('frontend'))
  })

  await it('泛词被过滤，但词组内部的泛词不切', () => {
    assert.equal(isUsableWord('工程师'), false)
    assert.equal(isUsableWord('远程'), false)
    assert.equal(isUsableWord('engineer'), false)
    // 「前端工程师」作为整体是有效搜索词，不该因为含「工程师」被丢
    assert.equal(isUsableWord('前端工程师'), true)

    const table = buildKeywordTable([
      {
        candidateId: 'c1',
        analysis: analysisOf([{ label: 'x', title: ['工程师', '前端'], skills: [] }]),
        intent: null
      }
    ])
    assert.deepEqual(
      table.map((e) => e.word),
      ['前端']
    )
  })

  await it('过长的句子、纯数字、纯符号都不当搜索词', () => {
    const long = '负责公司内部中后台系统的前端架构设计与团队管理'
    assert.equal(isUsableWord(long), false)
    assert.equal(isUsableWord('2026'), false)
    assert.equal(isUsableWord('///'), false)
    assert.equal(normalizeWord('  React  '), 'react')
  })

  await it('行业词排在技能词之后（噪音最大）', () => {
    const table = buildKeywordTable([
      {
        candidateId: 'c1',
        analysis: analysisOf([{ label: 'x', title: ['前端'], skills: ['react'] }], ['web3']),
        intent: null
      }
    ])
    assert.deepEqual(
      table.map((e) => e.word),
      ['前端', 'react', 'web3']
    )
  })

  await it('没试过的词排在有命中率数据的词前面', () => {
    const tried: KeywordEntry = {
      word: '前端',
      raw: '前端',
      origins: ['title'],
      candidateIds: ['c1'],
      stats: { runs: 3, fetched: 180, kept: 40 }
    }
    const untried: KeywordEntry = {
      word: '工程化',
      raw: '工程化',
      origins: ['title'],
      candidateIds: ['c1'],
      stats: null
    }
    const ranked = rankKeywords([tried, untried])
    // 冷启动阶段必须先把没试过的词跑一遍，否则永远不知道它好不好
    assert.equal(ranked[0]?.word, '工程化')
  })

  await it('都有数据时按命中率从高到低', () => {
    const good: KeywordEntry = {
      word: '前端',
      raw: '前端',
      origins: ['title'],
      candidateIds: ['c1'],
      stats: { runs: 2, fetched: 120, kept: 30 }
    }
    const bad: KeywordEntry = {
      word: '工程化',
      raw: '工程化',
      origins: ['title'],
      candidateIds: ['c1'],
      stats: { runs: 2, fetched: 120, kept: 2 }
    }
    assert.deepEqual(
      rankKeywords([bad, good]).map((e) => e.word),
      ['前端', '工程化']
    )
  })

  await it('wordsOf 只返回该求职者的词，用于选人时反查岗位', () => {
    const table = buildKeywordTable([
      {
        candidateId: 'c1',
        analysis: analysisOf([{ label: 'x', title: ['前端', '全栈'], skills: [] }]),
        intent: null
      },
      {
        candidateId: 'c2',
        analysis: analysisOf([{ label: 'y', title: ['产品设计师'], skills: [] }]),
        intent: null
      }
    ])
    assert.deepEqual(wordsOf(table, 'c1').sort(), ['全栈', '前端'].sort())
    assert.deepEqual(wordsOf(table, 'c2'), ['产品设计师'])
    assert.deepEqual(wordsOf(table, 'nobody'), [])
  })

  await it('没有分析的求职者只靠意向也能产出词', () => {
    const table = buildKeywordTable([
      { candidateId: 'c9', analysis: null, intent: '产品经理' }
    ])
    assert.deepEqual(
      table.map((e) => e.word),
      ['产品经理']
    )
    assert.deepEqual(table[0]?.origins, ['intent'])
  })

  await it('同一方向族的两种写法只留一个，避免同一批岗位抓两遍', () => {
    const table = buildKeywordTable([
      {
        candidateId: 'c1',
        analysis: analysisOf([{ label: '前端', title: ['前端', 'Frontend'], skills: [] }]),
        intent: null
      }
    ])
    assert.deepEqual(
      table.map((e) => e.word),
      ['前端']
    )
  })

  await it('不属于任何已知族的自定义词不参与折叠', () => {
    // 「工程化」「构建」判断不了是否同义，宁可都搜也不要误合
    const table = buildKeywordTable([
      {
        candidateId: 'c1',
        analysis: analysisOf([{ label: 'x', title: ['工程化', '构建'], skills: [] }]),
        intent: null
      }
    ])
    assert.equal(table.length, 2)
  })

  await it('中文简历的设计方向折出来是中文词，不是 design engineer', () => {
    // 族的第一个词决定了折出来的写法；英文词拿去搜中文渠道等于零命中
    const table = buildKeywordTable([
      { candidateId: 'c2', analysis: null, intent: '产品设计师 / B 端体验设计' }
    ])
    assert.deepEqual(
      table.map((e) => e.word),
      ['设计师']
    )
  })

  console.log(`\n${passed} 项通过，${failed} 项失败`)
  if (failed > 0) process.exitCode = 1
}

void main()
