#!/usr/bin/env node
/**
 * 联调用的最小服务端。
 *
 * 只实现「迁移」与「按页读取」两组接口，内存存数据、不校验令牌，
 * 用于在没有真实后端时验证云端存储路径：切到云端、搬数据、切回本地。
 *
 * 启动：node scripts/mock-api.cjs [port]
 * 客户端指向它：JOBPILOT_API_BASE=http://127.0.0.1:8791/v1
 *
 * 它不是产品后端，接口形状以 docs/04、docs/05 为准；这里只保证形状一致。
 */
const http = require('node:http')

const port = Number(process.argv[2] ?? 8791)
const state = {
  tables: {},
  locked: false,
  direction: null,
  deletedAt: null
}

const EMPTY_METRICS = { trend: [], commTrend: [], hourly: [] }
const EMPTY_SIDEBAR = {
  candidates: [],
  sources: [],
  activeCandidateId: '',
  unreadTotal: 0,
  pendingInterviews: 0,
  matchRuns: {},
  revision: 0
}

const json = (res, status, body) => {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text)
  })
  res.end(text)
}

const fail = (res, status, code, message) =>
  json(res, status, { error: { code, message, requestId: `mock-${Date.now()}` } })

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  const path = url.pathname.replace(/^\/v1/, '')
  console.log(`[mock] ${req.method} ${path}${url.search}`)

  const parts = path.split('/').filter(Boolean)

  try {
    // ---------------------------------------------------------------- 迁移
    if (path === '/migrate/begin' && req.method === 'POST') {
      if (state.locked) return fail(res, 409, 'migration_in_progress', '已有迁移在进行')
      const body = await readBody(req)
      state.locked = true
      state.direction = body.direction ?? null
      // 只有「去云端」才是重新写入；「回本地」要把已有数据导出去，不能清
      if (body.direction === 'to-cloud') state.tables = {}
      return json(res, 200, { startedAt: new Date().toISOString() })
    }

    if (parts[0] === 'migrate' && parts[1] === 'import' && req.method === 'POST') {
      if (!state.locked) return fail(res, 409, 'migration_not_started', '先调用 begin')
      const table = parts[2]
      const body = await readBody(req)
      const rows = Array.isArray(body.rows) ? body.rows : []
      const offset = Number(body.offset ?? 0)
      state.tables[table] = state.tables[table] ?? []
      // 按 offset 落位，重试同一批不会重复累加
      for (let i = 0; i < rows.length; i += 1) state.tables[table][offset + i] = rows[i]
      state.tables[table] = state.tables[table].filter(Boolean)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ received: state.tables[table].length, table }))
    }

    if (parts[0] === 'migrate' && parts[1] === 'export' && req.method === 'GET') {
      const table = parts[2]
      const rows = state.tables[table] ?? []
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const limit = Number(url.searchParams.get('limit') ?? 500)
      const slice = rows.slice(offset, offset + limit)
      const next = offset + slice.length
      return json(res, 200, {
        rows: slice,
        total: rows.length,
        nextOffset: next >= rows.length ? null : next
      })
    }

    if (path === '/migrate/status' && req.method === 'GET') {
      const counts = {}
      for (const [table, rows] of Object.entries(state.tables)) counts[table] = rows.length
      return json(res, 200, { tables: counts, locked: state.locked, deletedAt: state.deletedAt })
    }

    if (path === '/migrate/purge' && req.method === 'POST') {
      state.tables = {}
      state.deletedAt = new Date().toISOString()
      return json(res, 200, { deletedAt: state.deletedAt })
    }

    if (path === '/migrate/finish' && req.method === 'POST') {
      state.locked = false
      state.direction = null
      return json(res, 200, { ok: true })
    }

    if (path === '/migrate/abort' && req.method === 'POST') {
      state.locked = false
      state.direction = null
      return json(res, 200, { ok: true })
    }

    // ---------------------------------------------------------------- 读取
    if (parts[0] === 'views' && req.method === 'GET') {
      return json(res, 200, {
        sidebar: { ...EMPTY_SIDEBAR, revision: Date.now() },
        view: {
          jobs: [],
          applications: [],
          conversations: [],
          interviews: [],
          savedViews: [],
          llmUsage: [],
          metrics: EMPTY_METRICS
        }
      })
    }

    if (path === '/snapshot' && req.method === 'GET') {
      return json(res, 200, {
        ...EMPTY_SIDEBAR,
        jobs: [],
        applications: [],
        conversations: [],
        interviews: [],
        savedViews: [],
        llmUsage: [],
        metrics: EMPTY_METRICS
      })
    }

    // ---------------------------------------------------------------- 匹配
    if (path === '/match/input' && req.method === 'GET') {
      return json(res, 200, { candidates: [], jobs: [], scoredKeys: [] })
    }

    if (path === '/match-runs' && req.method === 'POST') {
      const body = await readBody(req)
      console.log(
        `[mock] 收到匹配结果：${(body.scores ?? []).length} 条分数 / ${Object.keys(body.runs ?? {}).length} 份摘要`
      )
      return json(res, 200, {})
    }

    return fail(res, 404, 'not_found', `没有这个接口：${req.method} ${path}`)
  } catch (err) {
    console.error('[mock] 处理失败', err)
    return fail(res, 500, 'internal', String(err))
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[mock] listening on http://127.0.0.1:${port}/v1`)
})
