/*
 * 用证据层重放 DeJob 的归一化，验证字段规则改动。
 *
 * 存在的理由：站点限流按小时算（429 的 Retry-After 是四小时量级），
 * 改一条「城市怎么判」的规则不该换四小时的等待。`raw_posts` 存的正是接口原始
 * JSON，所以规则改动可以离线重放——这也是当初选择存整条 JSON 而不是解析后字段
 * 的原因。它不是回归测试，是一次性的对照工具：
 *
 *   sqlite3 -json <库路径> "select external_id, body from raw_posts where source_id='dejob'" > /tmp/dj-raw.json
 *   DJ_RAW=/tmp/dj-raw.json node scripts/run-tests.mjs tests/dejob-replay.ts
 *
 * 只读：不写库、不出网。
 */
import { readFileSync } from 'node:fs'
import { createDejobSource } from '../../src/packages/core/src/index.ts'
import type { RawJobDetail } from '../../src/packages/core/src/domain/types.ts'

interface Row {
  external_id: string
  body: string
}

async function main(): Promise<void> {
  const path = process.env.DJ_RAW ?? '/tmp/dj-raw.json'
  const rows = JSON.parse(readFileSync(path, 'utf8')) as Row[]
  const source = createDejobSource()

  let cityKept = 0
  let cityDropped = 0
  let cn = 0
  const cities = new Map<string, number>()
  const samples: string[] = []

  for (const row of rows) {
    const topic = JSON.parse(row.body) as Record<string, unknown>
    const job = source.normalizer.normalize({
      externalId: row.external_id,
      raw: topic
    } as unknown as RawJobDetail)

    if (job.city) {
      cityKept += 1
      cities.set(job.city, (cities.get(job.city) ?? 0) + 1)
      if (job.country === '中国') cn += 1
    } else {
      cityDropped += 1
      const base = String(topic.base ?? '')
      if (base.trim()) samples.push(`  #${row.external_id}  base=${JSON.stringify(base)}`)
    }
  }

  console.log(`\n重放 ${rows.length} 条`)
  console.log(`  有城市 ${cityKept} / 留空 ${cityDropped}`)
  console.log(`  判为中国 ${cn}（其余留空，不猜）`)
  console.log('\n城市分布：')
  for (const [name, n] of [...cities].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(3)}  ${name}`)
  }
  console.log('\nbase 有值但判为留空的：')
  for (const line of samples) console.log(line)

  // 回写用：逐条给出新规则下的 city / country，交给外部脚本比对与更新
  if (process.env.DJ_TSV) {
    console.log('\n===TSV===')
    for (const row of rows) {
      const topic = JSON.parse(row.body) as Record<string, unknown>
      const job = source.normalizer.normalize({
        externalId: row.external_id,
        raw: topic
      } as unknown as RawJobDetail)
      console.log(`${row.external_id}\t${job.city ?? ''}\t${job.country ?? ''}`)
    }
  }
}

void main()
