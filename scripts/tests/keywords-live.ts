/**
 * 用本机真实数据看词表长什么样。
 *
 * 不进 `pnpm test`：它依赖 `~/Library/Application Support/jobpilot/jobpilot.db`，
 * 别的机器上没有。作用是把「三份简历能抽出多少词、谁在共用什么」直接打出来，
 * 免得靠推算。
 *
 *   node scripts/run-tests.mjs tests/keywords-live.ts
 */

import Database from 'better-sqlite3'
import { buildKeywordTable } from '../../src/packages/core/src/index.ts'
import type { CandidateKeywordInput, ResumeAnalysis } from '../../src/packages/core/src/index.ts'

const DB = `${process.env.HOME}/Library/Application Support/jobpilot/jobpilot.db`

interface Row {
  id: string
  name: string
  enabled: number
  intent: string | null
  directions: string | null
}

const db = new Database(DB, { readonly: true, fileMustExist: true })
const rows = db
  .prepare(
    `select c.id, c.name, c.enabled, d.intent, a.directions
       from candidates c
       left join resume_documents d on d.candidate_id = c.id
       left join resume_analyses a on a.candidate_id = c.id
      where c.archived = 0
      order by c.created_at`
  )
  .all() as Row[]

const inputs: CandidateKeywordInput[] = rows.map((row) => ({
  candidateId: row.id,
  intent: row.intent,
  // 库里只存了 directions / facts / skills 这几段，其余字段词表用不到，
  // 这里按需拼一个够用的对象，不把整行反序列化成完整 ResumeAnalysis
  analysis: row.directions
    ? ({
        directions: JSON.parse(row.directions),
        facts: [],
        skills: []
      } as unknown as ResumeAnalysis)
    : null
}))

const table = buildKeywordTable(inputs)

console.log(`库：${DB}`)
console.log(`档案：${rows.length}，其中启用 ${rows.filter((r) => r.enabled === 1).length}`)
for (const row of rows) {
  const hasAnalysis = Boolean(row.directions)
  const count = hasAnalysis ? (JSON.parse(row.directions as string) as unknown[]).length : 0
  console.log(
    `  ${row.id} ${row.name}  意向=${row.intent ? '有' : '无'}  分析=${hasAnalysis ? `${count} 个方向` : '无'}`
  )
}

console.log(`\n去重后 ${table.length} 个词：`)
console.log('序号  词              来源            服务人数  谁')
table.forEach((entry, i) => {
  console.log(
    `${String(i + 1).padStart(2)}    ${entry.raw.padEnd(16)}${entry.origins.join('+').padEnd(16)}${String(
      entry.candidateIds.length
    ).padEnd(10)}${entry.candidateIds.join(',')}`
  )
})

const shared = table.filter((e) => e.candidateIds.length > 1)
console.log(`\n多人共用的词：${shared.length} 个${shared.length ? ' → ' + shared.map((e) => e.raw).join('、') : ''}`)
