/**
 * 自带接口 `/models` 响应的解码。
 *
 * OpenAI 兼容服务最常见的形状是 `{ data: [{ id }] }`，也有返回字符串数组或
 * `{ models: [...] }` 的；部分网关用 `name` 代替 `id`。这里统一折成一串模型名，
 * 让界面不必知道供应商到底遵守了哪一套约定。
 */

const MAX_MODELS = 200

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseLlmModelIds(body: string): string[] {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    return []
  }

  const rows = Array.isArray(json)
    ? json
    : isRecord(json)
      ? Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.models)
          ? json.models
          : []
      : []

  const out: string[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const raw = typeof row === 'string' ? row : isRecord(row) ? (row.id ?? row.name) : ''
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= MAX_MODELS) break
  }
  return out
}
