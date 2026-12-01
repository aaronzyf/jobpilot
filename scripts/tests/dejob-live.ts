/**
 * DeJob 渠道的手工联网验证。
 *
 * 不在 `pnpm test` 里：它真的会请求 dejob.ai，断网就红。
 * 用途是接口改字段、改枚举之后快速看一眼「映射还对不对」，比开一次客户端快。
 *
 *   node scripts/run-tests.mjs tests/dejob-live.ts
 */

import { createDejobSource } from '../../src/packages/core/src/index.ts'
import type { SourceContext } from '../../src/packages/core/src/source/types.ts'
import type { RawJobSummary } from '../../src/packages/core/src/domain/types.ts'

const ctx: SourceContext = {
  config: { sourceId: 'dejob', enabled: true, refreshIntervalMin: 120, credentials: {} },
  logger: { info: (m, meta) => console.log('  ·', m, meta ?? ''), warn() {}, error() {} },
  signal: AbortSignal.timeout(120_000)
}

async function main(): Promise<void> {
  const source = createDejobSource()
  console.log(`渠道：${source.meta.name} (${source.meta.id}) region=${source.meta.region}`)
  console.log(`能力：${JSON.stringify(source.meta.capabilities)}`)
  console.log('')

  const seen: RawJobSummary[] = []
  for await (const item of source.list!.fetchList(ctx, {})) {
    seen.push(item)
    if (seen.length >= 12) break
  }

  console.log(`\n抓到 ${seen.length} 条摘要：\n`)
  for (const item of seen) {
    console.log(
      `  ${item.externalId.padStart(5)} | ${(item.company ?? '').slice(0, 16).padEnd(16)} | ` +
        `${(item.title ?? '').slice(0, 34).padEnd(34)} | ${(item.city ?? '-').padEnd(10)} | ${item.salaryText ?? '-'}`
    )
  }

  console.log(`\n游标：${source.list!.nextCursor!(seen)}`)

  // 取第一条走「详情 → 归一化」，验证缓存与字段映射
  const first = seen[0]
  const detail = await source.detail!.fetchDetail(ctx, { externalId: first.externalId })
  const job = source.normalizer.normalize(detail)
  console.log(`\n归一化样本 #${job.externalId}：`)
  console.log(`  公司    ${job.company}`)
  console.log(`  岗位    ${job.title}`)
  console.log(`  城市    ${job.city ?? '-'}  国别 ${job.country ?? '-'}`)
  console.log(`  办公    ${job.remoteType ?? '-'}   用工 ${job.employmentType ?? '-'}`)
  console.log(`  薪资    ${job.salaryText ?? '-'}  (${job.salaryMin ?? '-'}~${job.salaryMax ?? '-'} ${job.salaryCurrency ?? ''})`)
  console.log(`  投递    ${job.submitChannel}   邮箱 ${job.contactEmails?.join(',') ?? '无'}`)
  console.log(`  标签    ${job.tags?.join(' / ') ?? '-'}`)
  console.log(`  职责    ${job.responsibilities?.length ?? 0} 条`)
  console.log(`  要求    ${job.requirements?.length ?? 0} 条`)
  console.log(`  发布    ${job.postedAt?.toISOString() ?? '-'}`)
  console.log(`  摘要    ${job.jdSummary ?? '-'}`)

  const evidence = source.evidence!(detail)
  console.log(`\n证据层：${evidence.body.length} 字节 JSON，url=${evidence.url}`)
}

void main()
