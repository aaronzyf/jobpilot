/**
 * DeJob 适配器的回归测试。
 *
 * 与 V2EX 那份的分工：那边测的是「从人写文本里抽字段抽得准不准」，这边测的是
 * 「结构化字段翻译对不对」——枚举映射、薪资折算、base 这个混合字段的判读。
 * 这两类错误的表现完全不同：抽取错是少个字段，翻译错是显示成看起来合理的
 * 错误值（把「面议」显示成 0、把「远程」当成城市），后者更难被用户发现。
 *
 * 网络全部用注入的假实现，不依赖站点在线。
 */

import assert from 'node:assert/strict'
import { createDejobSource } from '../../src/packages/core/src/index.ts'
import type { HttpGet } from '../../src/packages/core/src/source/dejob/feed.ts'
import {
  bullets,
  cityOf,
  employmentTypeOf,
  remoteTypeOf,
  salaryOf
} from '../../src/packages/core/src/source/dejob/parse.ts'
import type { SourceContext } from '../../src/packages/core/src/source/types.ts'
import type { NormalizedJob, RawJobDetail, RawJobSummary } from '../../src/packages/core/src/domain/types.ts'

let passed = 0
let failed = 0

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

function ctxOf(credentials: Record<string, string> = {}): SourceContext {
  return {
    config: { sourceId: 'dejob', enabled: true, refreshIntervalMin: 120, credentials },
    logger: { info() {}, warn() {}, error() {} },
    signal: new AbortController().signal
  }
}

/** 线上真实一条（topicId 7678），字段名照接口原文 */
const SAMPLE = {
  topicId: 7678,
  user: { id: 52225, nickname: 'juli JU', score: 1 },
  isTopJob: false,
  content: '1. 负责产品核心流程的交互与界面设计\n2. 建立并维护产品整体视觉风格与设计规范',
  content2: '1. 统招本科及以上学历\n2. 3年以上 UI 或产品设计经验',
  content3: '项目分红，绩效奖励',
  content5: '',
  email: '',
  phone: '',
  wechat: '',
  telegram: '',
  positionName: 'UI/UX Interface Designer',
  positionId: 78,
  viewCount: 11,
  applied: false,
  contactRevealed: false,
  createTime: 1796106013232,
  url: 'https://dejob.ai/jobDetail?id=7678',
  workTypeName: 'Full Time',
  officeModeName: 'On-site',
  company: 'DeAgentAI',
  companyIntroduction: 'Building the Agent Economic Layer.',
  companyWebsite: 'https://deagent.ai/',
  minSalary: 0,
  maxSalary: 0,
  compensationMode: 'negotiable',
  currency: 'USD',
  payPeriod: 'per_month',
  compensationType: 'salary',
  leverName: 'Normal',
  base: '深圳',
  tags: [{ tagId: 2799, tagName: 'UI设计' }],
  status: 0
}

function envelope(results: unknown[], page = 1, total = 100): string {
  return JSON.stringify({ errorCode: 0, message: '', data: { page, limit: 60, total, results } })
}

/** 记录调用次数的假 fetch：按 page 参数返回对应数据 */
function fakeFetch(pages: Record<number, unknown[]>) {
  const calls: string[] = []
  const impl = (async (url: string) => {
    calls.push(url)
    const page = Number(url.match(/page=(\d+)/)?.[1] ?? 1)
    return { ok: true, status: 200, text: async () => envelope(pages[page] ?? [], page) }
  }) as HttpGet
  return { impl, calls }
}

async function main(): Promise<void> {
  console.log('DeJob 适配器')

  await it('面议不能被折算成 0 块钱', () => {
    const salary = salaryOf({ ...SAMPLE, minSalary: 0, maxSalary: 0, compensationMode: 'negotiable' })
    assert.equal(salary?.text, '面议')
    assert.equal(salary?.min, undefined)
    assert.equal(salary?.max, undefined)
  })

  await it('月薪区间保留文本与数值', () => {
    const salary = salaryOf({
      ...SAMPLE,
      compensationMode: 'salary_range',
      minSalary: 1000,
      maxSalary: 6000,
      currency: 'USD',
      payPeriod: 'per_month'
    })
    assert.equal(salary?.text, '$1,000–$6,000 / 月')
    assert.equal(salary?.min, 1000)
    assert.equal(salary?.max, 6000)
    assert.equal(salary?.currency, 'USD')
  })

  await it('年薪折成月薪，文本仍显示年', () => {
    const salary = salaryOf({
      ...SAMPLE,
      compensationMode: 'salary_range',
      minSalary: 180370,
      maxSalary: 212200,
      currency: 'USD',
      payPeriod: 'per_year'
    })
    assert.equal(salary?.text, '$180,370–$212,200 / 年')
    assert.equal(salary?.min, 15031)
    assert.equal(salary?.max, 17683)
  })

  await it('项目制不折月：数值留空而不是硬除', () => {
    const salary = salaryOf({
      ...SAMPLE,
      compensationMode: 'salary_range',
      minSalary: 3000,
      maxSalary: 8000,
      currency: 'USDT',
      payPeriod: 'per_project'
    })
    assert.equal(salary?.text, 'USDT 3,000–USDT 8,000 / 项目')
    assert.equal(salary?.min, undefined)
  })

  await it('办公方式枚举：混合要先于单值判断', () => {
    assert.equal(remoteTypeOf({ ...SAMPLE, officeModeName: 'Remote/On-site' }), 'hybrid')
    assert.equal(remoteTypeOf({ ...SAMPLE, officeModeName: 'Remote' }), 'remote')
    assert.equal(remoteTypeOf({ ...SAMPLE, officeModeName: 'On-site' }), 'onsite')
    // 接口没给办公方式时退回 base 里的关键词
    assert.equal(remoteTypeOf({ ...SAMPLE, officeModeName: '', base: '远程' }), 'remote')
  })

  await it('base 是混合字段：城市取城市，远程标记不进城', () => {
    assert.equal(cityOf({ ...SAMPLE, base: '深圳' }), '深圳')
    assert.equal(cityOf({ ...SAMPLE, base: '远程' }), undefined)
    assert.equal(cityOf({ ...SAMPLE, base: 'online' }), undefined)
    assert.equal(cityOf({ ...SAMPLE, base: 'Remote' }), undefined)
    // 带地区的远程取破折号后面的地区
    assert.equal(cityOf({ ...SAMPLE, base: 'Remote - USA' }), 'USA')
    // 整句描述判不出来就留空，不能塞进 city
    assert.equal(cityOf({ ...SAMPLE, base: 'Remote (Europe) or hybrid from our Paris office.' }), undefined)
  })

  await it('用工类型枚举', () => {
    assert.equal(employmentTypeOf({ ...SAMPLE, workTypeName: 'Full Time' }), 'fulltime')
    assert.equal(employmentTypeOf({ ...SAMPLE, workTypeName: 'Part Time' }), 'parttime')
    assert.equal(employmentTypeOf({ ...SAMPLE, workTypeName: 'Intern' }), 'intern')
    assert.equal(employmentTypeOf({ ...SAMPLE, workTypeName: 'Full/Part' }), 'fulltime')
  })

  await it('正文拆条：去掉各种序号前缀', () => {
    assert.deepEqual(bullets('1. 第一条\n2、第二条\n- 第三条\n\n1️⃣ 第四条'), [
      '第一条',
      '第二条',
      '第三条',
      '第四条'
    ])
    assert.deepEqual(bullets(''), [])
    assert.deepEqual(bullets(undefined), [])
  })

  await it('归一化：公司、城市、薪资、标签、职责都落位', () => {
    const source = createDejobSource()
    const job = source.normalizer.normalize({ ...SAMPLE, raw: SAMPLE } as unknown as RawJobDetail)
    assert.equal(job.sourceId, 'dejob')
    assert.equal(job.externalId, '7678')
    assert.equal(job.company, 'DeAgentAI')
    assert.equal(job.title, 'UI/UX Interface Designer')
    assert.equal(job.city, '深圳')
    assert.equal(job.country, '中国')
    assert.equal(job.remoteType, 'onsite')
    assert.equal(job.employmentType, 'fulltime')
    assert.equal(job.salaryText, '面议')
    assert.deepEqual(job.tags, ['UI设计'])
    assert.equal(job.submitChannel, 'manual')
    assert.equal(job.contactEmails, undefined)
    assert.equal(job.responsibilities?.length, 2)
    assert.equal(job.requirements?.length, 2)
    assert.equal(job.postedAt?.toISOString(), '2026-12-01T06:20:13.232Z')
  })

  await it('有 telegram 但没有邮箱时走站内私信而不是 manual', () => {
    const source = createDejobSource()
    const job = source.normalizer.normalize({
      ...SAMPLE,
      telegram: '@someone',
      email: '',
      raw: { ...SAMPLE, telegram: '@someone' }
    } as unknown as RawJobDetail)
    assert.equal(job.submitChannel, 'platform-message')
    assert.equal(job.contactEmails, undefined)
  })

  await it('列表首次无游标：吐整页并给最大 id 作游标', async () => {
    const { impl } = fakeFetch({
      1: [
        { ...SAMPLE, topicId: 1002 },
        { ...SAMPLE, topicId: 1001 },
        { ...SAMPLE, topicId: 1000 }
      ]
    })
    const source = createDejobSource({ fetchImpl: impl })
    const seen: RawJobSummary[] = []
    for await (const item of source.list!.fetchList(ctxOf(), {})) seen.push(item)

    assert.equal(seen.length, 3)
    assert.equal(seen[0].externalId, '1002')
    assert.equal(source.list!.nextCursor!(seen), '1002')
  })

  await it('有游标时只吐更新的，遇到旧条目就停手', async () => {
    const sixty = Array.from({ length: 60 }, (_, i) => ({ ...SAMPLE, topicId: 2000 - i }))
    const { impl, calls } = fakeFetch({
      1: sixty,
      2: Array.from({ length: 60 }, (_, i) => ({ ...SAMPLE, topicId: 1940 - i }))
    })
    const source = createDejobSource({ fetchImpl: impl })

    const seen: RawJobSummary[] = []
    // 游标 1997：本页从 2000 起倒序，2000/1999/1998 是新的，1997 及以下都算旧
    for await (const item of source.list!.fetchList(ctxOf({ pages: '2' }), { cursor: '1997' })) {
      seen.push(item)
    }

    assert.equal(seen.length, 3)
    assert.deepEqual(seen.map((s) => s.externalId), ['2000', '1999', '1998'])
    // 第一页就撞到旧条目，不该再翻第二页
    assert.equal(calls.length, 1)
  })

  await it('详情命中列表缓存，不再出网', async () => {
    const { impl, calls } = fakeFetch({ 1: [{ ...SAMPLE, topicId: 3001 }] })
    const source = createDejobSource({ fetchImpl: impl })

    for await (const _ of source.list!.fetchList(ctxOf(), {})) void _
    const afterList = calls.length

    const detail = (await source.detail!.fetchDetail(ctxOf(), { externalId: '3001' })) as RawJobDetail
    assert.equal(calls.length, afterList)
    assert.ok(detail.description.includes('负责产品核心流程'))
    // 详情里的 raw 要能继续归一化
    const job = source.normalizer.normalize(detail)
    assert.equal(job.company, 'DeAgentAI')
  })

  await it('证据层存原始 JSON，字段名照接口原文', async () => {
    const source = createDejobSource()
    const evidence = source.evidence!({ externalId: '7678', raw: SAMPLE } as unknown as RawJobDetail)
    assert.equal(evidence.sourceId, 'dejob')
    assert.equal(evidence.url, 'https://dejob.ai/jobDetail?id=7678')
    // 原样保留接口拼写（snake 与 camel 混着），重放时才能对上
    assert.ok(evidence.body.includes('"positionName"'), evidence.body.slice(0, 80))
    assert.ok(evidence.body.includes('"compensationMode"'))
  })

  await it('接口报错时抛出而不是当空结果', async () => {
    const failing = (async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ errorCode: 1, message: 'Error Not Login', data: null })
    })) as unknown as HttpGet
    const source = createDejobSource({ fetchImpl: failing })
    await assert.rejects(async () => {
      for await (const _ of source.list!.fetchList(ctxOf(), {})) void _
    }, /Error Not Login/)
  })

  console.log(`\n${passed} 项通过，${failed} 项失败`)
  if (failed > 0) process.exitCode = 1
}

void main()
