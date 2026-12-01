/**
 * V2EX 适配器的回归测试。
 *
 * 没有引测试框架：这个仓库此前零测试，为一个渠道适配器引入 vitest + 配置
 * 换来的只是 `describe` 的语法糖。这里用 node:assert 手搓一个最小 runner，
 * 由 `pnpm test:source` 用 esbuild 打包后直接跑 node，几百毫秒结束。
 *
 * 测的是**规则对真实写法的适应度**，所以样本来自线上帖子（联系方式已替换）：
 * 标题格式、HTML 实体、方括号小标题、base64 混淆、多岗位合集，这几类是最容易
 * 在改动正则时悄悄退化的地方。
 */

import assert from 'node:assert/strict'
import {
  createV2exSource,
  decodeEntities,
  findEmails,
  htmlToText,
  normalizeObscuredEmails,
  parseBody,
  parseSalary,
  parseTitle,
  type HttpGet,
  type RawJobDetail,
  type RawJobSummary
} from '../../src/packages/core/src/index.ts'
// parseRss 是适配器内部实现，不进 core 的公共出口
import { parseRss } from '../../src/packages/core/src/source/v2ex/feed.ts'
import {
  ALL_TOPICS,
  BAR_SPLIT,
  BARE_TITLE,
  CITY_AND_EMAIL,
  LOCATION_SUFFIX,
  MULTI_POSTING,
  rssPayload,
  v1Payload
} from '../fixtures/v2ex.ts'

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
      console.log(`      ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
    })
}

const group = (title: string) => console.log(`\n${title}`)

/**
 * 构造 HTTP 假实现并记录请求过的地址。
 *
 * 按 URL 分流而不是「一律返回同一份」：这个适配器有两条通道（v1 JSON 与 RSS），
 * 混在一起喂同一份内容会让「该走哪条通道」的断言失去意义——上一版正是这样，
 * 结果缺口回补的用例把 JSON 喂给了 RSS 解析器。
 */
function stubFetch(reply: { json?: string; rss?: string }): { impl: HttpGet; urls: string[] } {
  const urls: string[] = []
  const impl: HttpGet = async (url) => {
    urls.push(url)
    const body = url.includes('/feed/') ? (reply.rss ?? reply.json ?? '') : (reply.json ?? reply.rss ?? '')
    return { ok: true, status: 200, text: async () => body }
  }
  return { impl, urls }
}

function ctxOf(credentials: Record<string, string> = {}) {
  return {
    config: { sourceId: 'v2ex', enabled: true, refreshIntervalMin: 60, credentials },
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    signal: new AbortController().signal
  }
}

async function summariesOf(source = createV2exSource(), credentials: Record<string, string> = {}) {
  const out: RawJobSummary[] = []
  for await (const s of source.list!.fetchList(ctxOf(credentials), {})) out.push(s)
  return out
}

async function main(): Promise<void> {
  group('文本层')

  await it('HTML 实体与块级标签还原成有换行的纯文本', () => {
    const text = htmlToText('<p>薪资&nbsp;18-35K</p><p>公司&colon;&amp;团队</p>')
    assert.ok(text.includes('薪资 18-35K'), text)
    assert.ok(text.includes('\n'), '段落之间应当保留换行')
  })

  await it('不猜未知实体，原样保留', () => {
    assert.equal(decodeEntities('a &unknown; b'), 'a &unknown; b')
  })

  await it('从混淆写法里认出邮箱', () => {
    const found = findEmails(normalizeObscuredEmails('请投 hr (at) example.com 或 jobs＠example.org'))
    assert.ok(found.includes('hr@example.com'), found.join(','))
    assert.ok(found.includes('jobs@example.org'), found.join(','))
  })

  await it('不把图片文件名当成邮箱', () => {
    assert.deepEqual(findEmails('logo@2x.png'), [])
  })

  group('薪资')

  await it('K 区间折算成月薪', () => {
    const s = parseSalary('月薪 18-35K，季度奖金')!
    assert.equal(s.min, 18000)
    assert.equal(s.max, 35000)
    assert.equal(s.text, '18-35K')
  })

  await it('年薪区间折算成月薪', () => {
    const s = parseSalary('薪资：35-45W/年')!
    assert.equal(s.min, Math.round((35 * 10000) / 12))
    assert.equal(s.max, Math.round((45 * 10000) / 12))
  })

  await it('日薪按 21.75 个工作日折算', () => {
    const s = parseSalary('实习生 500 元/天')!
    assert.equal(s.min, Math.round(500 * 21.75))
  })

  await it('没有单位时不会把年份当成薪资', () => {
    assert.equal(parseSalary('截止 2027/1/1'), undefined)
  })

  group('标题解析')

  await it('多岗位合集：抽出公司、多城市，并标记多岗位', () => {
    const t = parseTitle(decodeEntities(MULTI_POSTING.title))
    assert.equal(t.company, '某某银行')
    assert.deepEqual(t.cities, ['广州', '天津'])
    assert.equal(t.multiPosting, true)
    assert.ok(t.tags.includes('内推'))
  })

  await it('方括号里的城市与标签分开处理', () => {
    const t = parseTitle(CITY_AND_EMAIL.title)
    assert.deepEqual(t.cities, ['杭州'])
    assert.ok(t.company?.includes('某某实验室'))
    assert.ok(t.jobTitle.includes('工程师'), t.jobTitle)
    assert.ok(t.tags.includes('校招') && t.tags.includes('社招'))
  })

  await it('竖线分栏：左边是公司，右边是岗位', () => {
    const t = parseTitle(BAR_SPLIT.title)
    assert.equal(t.company, '某某 AI')
    assert.equal(t.jobTitle, 'Design Engineer')
    assert.equal(t.employmentType, 'fulltime')
  })

  await it('标题尾巴上的地点：既抽到城市，也不留在岗位名里', () => {
    const t = parseTitle(LOCATION_SUFFIX.title)
    assert.deepEqual(t.cities, ['北京'])
    assert.equal(t.jobTitle, '具身模型算法研究员-世界模型')
  })

  await it('「公司 招聘｜岗位」不会把「招聘」留在公司名里', () => {
    const t = parseTitle(BARE_TITLE.title)
    assert.equal(t.company, 'NVIDIA')
    assert.equal(t.jobTitle, 'AI Networking 软件工程师')
  })

  await it('远程与外包能被识别', () => {
    assert.equal(parseTitle('远程 | 高级后端').remoteType, 'remote')
    assert.equal(parseTitle('混合办公 后端工程师').remoteType, 'hybrid')
    assert.equal(parseTitle('外包驻场 Java').employmentType, 'contract')
  })

  group('正文解析')

  await it('按方括号小标题切出职责与要求', () => {
    const b = parseBody(BAR_SPLIT.content)
    assert.ok(b.responsibilities.length >= 1, JSON.stringify(b.responsibilities))
    assert.ok(b.requirements.length >= 2, JSON.stringify(b.requirements))
    assert.ok(b.requirements.some((r) => r.includes('AI-native')))
  })

  await it('按「岗位职责 / 任职要求」切段，遇到「联系方式」就停', () => {
    const b = parseBody(LOCATION_SUFFIX.content)
    assert.equal(b.responsibilities.length, 2)
    assert.equal(b.requirements.length, 2)
    // 「TG: ...」在联系方式行之后，不该被当成要求
    assert.ok(!b.requirements.some((r) => r.includes('TG')))
  })

  await it('解出 base64 混淆的联系方式', () => {
    const b = parseBody(LOCATION_SUFFIX.content)
    assert.ok(
      b.decodedContacts.some((c) => c.includes('@join_robotics')),
      b.decodedContacts.join(' / ')
    )
  })

  await it('base64 解出的邮箱进入联系人列表', () => {
    const b = parseBody(MULTI_POSTING.content)
    assert.ok(b.decodedContacts.length >= 1)
  })

  await it('普通长单词不会被误判成 base64 联系方式', () => {
    const b = parseBody('我们使用 internationalization 与 observability 体系。')
    assert.deepEqual(b.decodedContacts, [])
  })

  await it('外链里排掉图片与站内链接', () => {
    const b = parseBody('见 https://jobs.example.com/a 与 https://cdn.v2ex.com/x.png')
    assert.deepEqual(b.externalUrls, ['https://jobs.example.com/a'])
  })

  group('取数')

  await it('v1 JSON 解析出帖子与作者', () => {
    const [post] = parseRss(rssPayload([MULTI_POSTING]), htmlToText)
    assert.equal(post.id, MULTI_POSTING.id)
    assert.equal(post.author, MULTI_POSTING.author)
    assert.ok(post.body.includes('广州 25 个'), post.body.slice(0, 40))
    assert.ok(post.createdAt instanceof Date)
  })

  await it('RSS 解析出全部条目', () => {
    const posts = parseRss(rssPayload(), htmlToText)
    assert.equal(posts.length, ALL_TOPICS.length)
    assert.deepEqual(
      posts.map((p) => p.id),
      ALL_TOPICS.map((t) => t.id)
    )
  })

  await it('首次抓取（无游标）走 RSS，一次拿到 50 条量级的基线', async () => {
    const { impl, urls } = stubFetch({ json: v1Payload(), rss: rssPayload() })
    const list = await summariesOf(createV2exSource({ fetchImpl: impl }))
    assert.equal(list.length, ALL_TOPICS.length)
    assert.equal(urls.length, 1, urls.join(','))
    assert.ok(urls[0].includes('/feed/'), urls[0])
  })

  await it('有游标且无缺口时只打 v1，不拉 RSS', async () => {
    const { impl, urls } = stubFetch({ json: v1Payload(), rss: rssPayload() })
    const source = createV2exSource({ fetchImpl: impl })
    const list: RawJobSummary[] = []
    // 游标设在最新 id 之前，v1 页面里全部都比它新 → 不该触发回补
    for await (const s of source.list!.fetchList(ctxOf(), { cursor: String(MULTI_POSTING.id - 1) })) {
      list.push(s)
    }
    assert.equal(urls.length, 1, urls.join(','))
    assert.ok(urls[0].includes('/api/topics/show.json'), urls[0])
    assert.ok(list.length >= 1)
  })

  await it('游标之后还有缺口时改用 RSS 回补', async () => {
    const { impl, urls } = stubFetch({ json: v1Payload(), rss: rssPayload() })
    const source = createV2exSource({ fetchImpl: impl })
    const list: RawJobSummary[] = []
    for await (const s of source.list!.fetchList(ctxOf(), { cursor: '1' })) list.push(s)
    // 先打 v1 发现缺口，再改走 RSS
    assert.ok(urls[0].includes('/api/topics/show.json'), urls.join(','))
    assert.ok(urls.some((u) => u.includes('/feed/')), urls.join(','))
    assert.equal(list.length, ALL_TOPICS.length)
  })

  await it('配置里的节点名会覆盖默认 jobs', async () => {
    const { impl, urls } = stubFetch({ json: v1Payload() })
    const source = createV2exSource({ fetchImpl: impl })
    for await (const _ of source.list!.fetchList(ctxOf({ node: 'remote' }), { cursor: '1' })) void _
    assert.ok(urls[0].includes('node_name=remote'), urls[0])
  })

  group('归一化')

  const source = createV2exSource({
    fetchImpl: stubFetch({ json: v1Payload(), rss: rssPayload() }).impl
  })

  async function normalizedOf(topicId: number) {
    const list = await summariesOf(source)
    const summary = list.find((s) => Number(s.externalId) === topicId)!
    const detail = await source.detail!.fetchDetail(ctxOf(), { externalId: summary.externalId })
    return source.normalizer.normalize(detail)
  }

  await it('多岗位帖：公司抽出、城市合并、投递方式靠联系方式判定', async () => {
    const job = await normalizedOf(MULTI_POSTING.id)
    assert.equal(job.company, '某某银行')
    assert.equal(job.city, '广州/天津')
    assert.equal(job.country, '中国')
    // 正文里只有 base64 的微信，没有邮箱也没有外链以外的东西
    assert.ok(job.tags?.includes('多岗位'))
  })

  await it('有邮箱的帖子投递通道是 email', async () => {
    const job = await normalizedOf(CITY_AND_EMAIL.id)
    assert.equal(job.submitChannel, 'email')
    assert.deepEqual(job.contactEmails, ['hr@example-lab.cn'])
    assert.equal(job.city, '杭州')
  })

  await it('年薪折算后仍保留人写的原文', async () => {
    const job = await normalizedOf(BAR_SPLIT.id)
    assert.equal(job.salaryText, '35-45W/年')
    assert.ok((job.salaryMin ?? 0) > 20000)
  })

  await it('岗位名里不再重复公司名', async () => {
    const job = await normalizedOf(BAR_SPLIT.id)
    assert.ok(!job.title.includes('某某 AI'), job.title)
  })

  await it('摘要去掉小标题，不堆「岗位职责」', async () => {
    const job = await normalizedOf(LOCATION_SUFFIX.id)
    assert.ok(!job.jdSummary?.startsWith('岗位职责'), job.jdSummary)
    assert.ok((job.jdSummary?.length ?? 0) > 10)
  })

  await it('游标取本轮最大 id，且不回退', () => {
    const list = [MULTI_POSTING, BARE_TITLE].map((t) => ({ externalId: String(t.id) }))
    assert.equal(source.list!.nextCursor!(list as RawJobSummary[]), String(MULTI_POSTING.id))
    assert.equal(source.list!.nextCursor!(list as RawJobSummary[], '99999999'), '99999999')
  })

  await it('证据层留存原文 HTML 而不是解析后的纯文本', async () => {
    const detail = (await source.detail!.fetchDetail(ctxOf(), {
      externalId: String(BAR_SPLIT.id)
    })) as RawJobDetail
    const evidence = source.evidence!(detail)
    assert.equal(evidence.externalId, String(BAR_SPLIT.id))
    assert.ok(evidence.body.includes('<p>'), evidence.body.slice(0, 40))
  })

  console.log(`\n${passed} 项通过，${failed} 项失败`)
  if (failed > 0) process.exitCode = 1
}

void main()
