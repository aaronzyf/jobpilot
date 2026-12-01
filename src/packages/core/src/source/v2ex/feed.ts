/**
 * V2EX 取数。
 *
 * 三条通道，各有各的位置（实测于 2026-12-01）：
 *
 * - v1 JSON：`/api/topics/show.json?node_name=jobs` 返回最近 10 条**含全文**，
 *   不需要 token，也没有分页。日常轮询用它。
 * - RSS：`/feed/jobs.xml` 返回最近 50 条，同样含全文，跨约五周。
 *   断档时用它回补，避免为了几条历史去申请 key。
 * - v2：需要 Personal Access Token，才有真正的分页。只在「RSS 也不够」时考虑，
 *   当前实现不使用——把一个可选凭据塞进渠道配置，会让免登录渠道多一步操作。
 *
 * 三个通道都不需要登录态，所以这个渠道的 auth 是 'none'。
 */

import { decodeEntities } from './text'

/** 最小 HTTP 接口。只声明用到的部分，测试里注入一个假实现即可 */
export interface HttpResponse {
  ok: boolean
  status: number
  text(): Promise<string>
}

export type HttpGet = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<HttpResponse>

/** 归一后的帖子。v1 与 RSS 两条来源在这里汇成同一形状 */
export interface V2exPost {
  id: number
  title: string
  /** 纯文本正文，解析用 */
  body: string
  /** 原始 HTML，作为证据层存档：抽取规则改了可以重放，不必重新抓 */
  bodyHtml: string
  url: string
  author: string
  createdAt: Date
  replies: number
}

const BASE = 'https://www.v2ex.com'

/** 带上 UA 而不是默认值：出问题时要能从对方日志里认出这台客户端 */
const HEADERS: Record<string, string> = {
  'User-Agent': 'jobpilot/0.1 (+https://github.com/jobpilot)',
  Accept: 'application/json, application/xml, text/xml, */*'
}

function request(fetchImpl: HttpGet, url: string, signal?: AbortSignal): Promise<HttpResponse> {
  return fetchImpl(url, { headers: HEADERS, signal })
}

export class V2exHttpError extends Error {
  readonly status: number
  constructor(status: number, url: string) {
    super(`V2EX 请求失败：${status} ${url}`)
    this.name = 'V2exHttpError'
    this.status = status
  }
}

// ---------------------------------------------------------------- v1 JSON

interface V1Topic {
  id: number
  title: string
  url: string
  content?: string
  content_rendered?: string
  created?: number
  replies?: number
  member?: { username?: string }
}

function toDate(seconds?: number): Date {
  // v1 的 created 是秒级时间戳；缺失时用当前时间，宁可显示「刚刚」也不要显示 1970
  return seconds && seconds > 0 ? new Date(seconds * 1000) : new Date()
}

function fromV1(topic: V1Topic, htmlToText: (html: string) => string): V2exPost {
  const html = topic.content_rendered ?? ''
  return {
    id: topic.id,
    // 站方会把标题里的 & 编码成 &amp;，不解实体的话公司名会带着尾巴进库
    title: decodeEntities(topic.title ?? ''),
    // content 是站方已经转好的纯文本，优先用它；没有再从 HTML 剥
    body: topic.content ? decodeEntities(topic.content) : htmlToText(html),
    bodyHtml: html || (topic.content ?? ''),
    url: topic.url || `${BASE}/t/${topic.id}`,
    author: topic.member?.username ?? '',
    createdAt: toDate(topic.created),
    replies: topic.replies ?? 0
  }
}

/** 最近 10 条 */
export async function fetchLatest(
  fetchImpl: HttpGet,
  htmlToText: (html: string) => string,
  options: { nodeName: string; signal?: AbortSignal }
): Promise<V2exPost[]> {
  const url = `${BASE}/api/topics/show.json?node_name=${encodeURIComponent(options.nodeName)}`
  const res = await request(fetchImpl, url, options.signal)
  if (!res.ok) throw new V2exHttpError(res.status, url)
  const raw = await res.text()

  let parsed: V1Topic[]
  try {
    parsed = JSON.parse(raw) as V1Topic[]
  } catch {
    // 被风控时会返回 HTML 页面而不是 JSON，报错要说清是「响应不是 JSON」
    throw new Error('V2EX 返回的不是 JSON，可能被风控拦截')
  }
  if (!Array.isArray(parsed)) throw new Error('V2EX 返回结构异常：期望数组')
  return parsed.filter((t) => t && typeof t.id === 'number').map((t) => fromV1(t, htmlToText))
}

/** 单帖详情。列表已含全文，这里只在「补一条被截断的帖子」时用 */
export async function fetchTopic(
  fetchImpl: HttpGet,
  htmlToText: (html: string) => string,
  id: number,
  signal?: AbortSignal
): Promise<V2exPost | null> {
  const url = `${BASE}/api/topics/show.json?id=${id}`
  const res = await request(fetchImpl, url, signal)
  if (!res.ok) throw new V2exHttpError(res.status, url)
  const raw = await res.text()
  try {
    const parsed = JSON.parse(raw) as V1Topic[]
    const topic = Array.isArray(parsed) ? parsed[0] : undefined
    return topic ? fromV1(topic, htmlToText) : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- RSS

const CDATA_RE = /<!\[CDATA\[([\s\S]*?)\]\]>/g

function stripCdata(input: string): string {
  return input.replace(CDATA_RE, (_, inner: string) => inner)
}

function pick(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'))
  return m ? stripCdata(m[1]).trim() : ''
}

/**
 * 解析 RSS。
 *
 * 不引 XML 库：这份 feed 的形状多年没变，用到的只有五个固定标签，
 * 而一台随依赖树带进 XML 解析器只为读五个标签并不划算。真出现嵌套同名标签
 * 时这份实现会退化，但退化方式是「少几条」，不会静默写错内容。
 */
export function parseRss(xml: string, htmlToText: (html: string) => string): V2exPost[] {
  const out: V2exPost[] = []
  for (const match of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const block = match[1]
    const idMatch = block.match(/\/t\/(\d+)/)
    if (!idMatch) continue
    const id = Number(idMatch[1])
    const html = pick(block, 'content')
    const published = pick(block, 'published') || pick(block, 'updated')
    out.push({
      id,
      title: decodeEntities(pick(block, 'title')),
      body: htmlToText(html),
      bodyHtml: html,
      url: `${BASE}/t/${id}`,
      author: pick(block, 'name'),
      createdAt: published ? new Date(published) : new Date(),
      replies: 0
    })
  }
  return out
}

/** 最近 50 条 */
export async function fetchRecent(
  fetchImpl: HttpGet,
  htmlToText: (html: string) => string,
  options: { nodeName: string; signal?: AbortSignal }
): Promise<V2exPost[]> {
  const url = `${BASE}/feed/${encodeURIComponent(options.nodeName)}.xml`
  const res = await request(fetchImpl, url, options.signal)
  if (!res.ok) throw new V2exHttpError(res.status, url)
  return parseRss(await res.text(), htmlToText)
}
