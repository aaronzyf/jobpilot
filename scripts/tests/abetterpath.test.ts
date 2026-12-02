/**
 * abetterpath 适配器回归测试。
 *
 * 这里不联网：假 fetch 按 URL 返回脱敏过的接口形状。重点覆盖三类容易悄悄错的地方：
 * 额度敏感参数（一页 20 条、一轮一页）、游标语义、以及令牌/额度错误的区分。
 */

import assert from 'node:assert/strict'
import {
  AbpHttpError,
  createAbetterpathSource,
  pollConnection,
  type AbpJob,
  type HttpGet
} from '../../src/packages/core/src/index.ts'
import { employmentTypeOf, remoteTypeOf, salaryOf, submitOf } from '../../src/packages/core/src/source/abetterpath/parse.ts'
import type { SourceContext } from '../../src/packages/core/src/source/types.ts'
import type { ListQuery, RawJobSummary } from '../../src/packages/core/src/domain/types.ts'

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
    config: { sourceId: 'abetterpath', enabled: true, refreshIntervalMin: 360, credentials },
    logger: { info() {}, warn() {}, error() {} },
    signal: new AbortController().signal
  }
}

const JOB: AbpJob = {
  id: '11111111-1111-4111-8111-111111111111',
  company_id: '22222222-2222-4222-8222-222222222222',
  title: 'Senior AI Engineer',
  description: 'Build agents.\n- Ship features\n- Review code',
  categories: ['开发'],
  work_types: ['full_time'],
  work_modes: ['remote'],
  locations: ['Shenzhen'],
  experience: '3-5',
  salary_text: 'USD 12,000–18,000 / 月',
  salary_min: 12000,
  salary_max: 18000,
  salary_currency: 'USD',
  salary_period: 'month',
  apply: 'https://example.com/jobs/1',
  posted_at: '2026-12-01T10:00:00.000Z'
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): {
  ok: boolean
  status: number
  text: () => Promise<string>
  headers: { get: (name: string) => string | null }
} {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null }
  }
}

async function collect(
  fetchImpl: HttpGet,
  query: ListQuery = {}
): Promise<RawJobSummary[]> {
  const source = createAbetterpathSource({ fetchImpl })
  const out: RawJobSummary[] = []
  for await (const item of source.list!.fetchList(
    ctxOf({ accessToken: 'abpa_test' }),
    query
  )) {
    out.push(item)
  }
  return out
}

async function main(): Promise<void> {
  console.log('abetterpath 适配器')

  await it('年薪/时薪折算成月薪，原文保留', () => {
    const yearly = salaryOf({
      ...JOB,
      salary_text: '',
      salary_min: 120000,
      salary_max: 180000,
      salary_period: 'year'
    })
    assert.equal(yearly?.min, 10000)
    assert.equal(yearly?.max, 15000)
    assert.match(yearly?.text ?? '', /年/)

    const monthly = salaryOf(JOB)
    assert.equal(monthly?.text, 'USD 12,000–18,000 / 月')
    assert.equal(monthly?.min, 12000)
  })

  await it('枚举与投递方式按站点原值翻译', () => {
    assert.equal(remoteTypeOf({ ...JOB, work_modes: ['remote', 'onsite'] }), 'hybrid')
    assert.equal(remoteTypeOf(JOB), 'remote')
    assert.equal(employmentTypeOf(JOB), 'fulltime')
    assert.equal(submitOf(JOB).channel, 'ats-form')
    assert.equal(submitOf({ ...JOB, apply: 'hr@example.com' }).email, undefined)
    assert.deepEqual(submitOf({ ...JOB, apply: 'hr@example.com' }).emails, ['hr@example.com'])
  })

  await it('连接码只在 authorized 时返回令牌', async () => {
    const impl = (async () =>
      json({ status: 'authorized', token: 'abpa_once', tier: 'free' })) as HttpGet
    const result = await pollConnection(impl, 'abpc_test')
    assert.equal(result.status, 'authorized')
    assert.equal(result.token, 'abpa_once')

    const pending = (async () => json({ status: 'pending' })) as HttpGet
    assert.equal((await pollConnection(pending, 'abpc_test')).status, 'pending')
  })

  await it('一轮只请求一页，关键词与天数下推', async () => {
    const calls: string[] = []
    const impl = (async (url: string) => {
      calls.push(url)
      return json({ items: [JOB], companies: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Acme' }] })
    }) as HttpGet
    const items = await collect(impl, {
      keywords: ['工程师'],
      since: new Date('2026-11-20T00:00:00.000Z'),
      cities: ['深圳']
    })
    assert.equal(items.length, 1)
    assert.equal(items[0].company, 'Acme')
    assert.equal(calls.length, 1)
    const url = new URL(calls[0])
    assert.equal(url.searchParams.get('page_size'), '20')
    assert.equal(url.searchParams.get('page'), '1')
    assert.equal(url.searchParams.get('q'), '工程师')
    assert.equal(url.searchParams.get('location'), 'Shenzhen')
    assert.equal(url.searchParams.get('since'), '13')
    assert.equal(url.searchParams.get('sort'), 'new')
  })

  await it('短关键词不下推（站点要求至少 2 字）', async () => {
    let seen = ''
    const impl = (async (url: string) => {
      seen = url
      return json({ items: [] })
    }) as HttpGet
    await collect(impl, { keywords: ['AI'] })
    assert.equal(new URL(seen).searchParams.has('q'), true)
    seen = ''
    await collect(impl, { keywords: ['a'] })
    assert.equal(new URL(seen).searchParams.has('q'), false)
  })

  await it('游标用发布时间，旧条目不再返回', async () => {
    const old = { ...JOB, id: '33333333-3333-4333-8333-333333333333', posted_at: '2026-11-01T00:00:00.000Z' }
    const impl = (async () => json({ items: [old, JOB] })) as HttpGet
    const items = await collect(impl, { cursor: '2026-11-15T00:00:00.000Z' })
    assert.equal(items.length, 1)
    assert.equal(items[0].externalId, JOB.id)

    const source = createAbetterpathSource()
    assert.equal(
      source.list!.nextCursor!([
        { externalId: 'a', company: '', title: '', postedAt: new Date('2026-11-01T00:00:00Z') },
        { externalId: 'b', company: '', title: '', postedAt: new Date('2026-12-01T00:00:00Z') }
      ]),
      '2026-12-01T00:00:00.000Z'
    )
  })

  await it('详情命中列表缓存时不额外出网，证据层存整条 JSON', async () => {
    let calls = 0
    const impl = (async () => {
      calls += 1
      return json({ items: [JOB], companies: [{ id: JOB.company_id!, name: 'Acme' }] })
    }) as HttpGet
    const source = createAbetterpathSource({ fetchImpl: impl })
    for await (const _ of source.list!.fetchList(ctxOf({ accessToken: 'abpa_test' }), {})) {
      // 消费迭代器，填充缓存
    }
    const detail = await source.detail!.fetchDetail(ctxOf({ accessToken: 'abpa_test' }), {
      externalId: JOB.id
    })
    assert.equal(calls, 1)
    const normalized = source.normalizer.normalize(detail)
    assert.equal(normalized.company, 'Acme')
    const evidence = source.evidence!(detail)
    assert.equal(JSON.parse(evidence.body).job.id, JOB.id)
  })

  await it('401 保留状态码，402 区分额度，429 带重试秒数', async () => {
    const source = createAbetterpathSource({
      fetchImpl: (async () =>
        json({ error: 'invalid_token', message: 'revoked' }, 401)) as HttpGet
    })
    await assert.rejects(
      source.list!.fetchList(ctxOf({ accessToken: 'abpa_bad' }), {}).next(),
      (error: unknown) => error instanceof AbpHttpError && error.status === 401
    )

    const quota = createAbetterpathSource({
      fetchImpl: (async () => json({ error: 'quota_exceeded' }, 402)) as HttpGet
    })
    await assert.rejects(
      quota.list!.fetchList(ctxOf({ accessToken: 'abpa_ok' }), {}).next(),
      /额度已用完/
    )

    const limited = createAbetterpathSource({
      fetchImpl: (async () => json({ error: 'rate_limited' }, 429, { 'retry-after': '42' })) as HttpGet
    })
    await assert.rejects(
      limited.list!.fetchList(ctxOf({ accessToken: 'abpa_ok' }), {}).next(),
      /42 秒/
    )
  })

  console.log(`\n通过 ${passed} 项，失败 ${failed} 项`)
  if (failed > 0) process.exitCode = 1
}

await main()
