/**
 * V2EX 文本清洗。
 *
 * 论坛帖子的正文是人写的，格式完全不受控：有人用 `---` 分节，有人用 emoji 当字段名，
 * 有人直接把整段 markdown 粘进来。所有「把脏文本变成可判定字符串」的动作都收在这里，
 * 解析逻辑只面对干净的文本，不再重复处理 HTML 实体与全角空格。
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·'
}

/** 解 HTML 实体。不引解析库：这里只需要把常见的几个还原，未知实体保留原样 */
export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole
  })
}

/**
 * HTML → 纯文本。
 *
 * 块级元素与 `<br>` 落成换行而不是空串：V2EX 的正文段落语义全靠这几个标签表达，
 * 直接剥标签会把「任职要求」和后面的正文粘成一句，后面的分节抽取就失效了。
 */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section)>/gi, '\n')
    .replace(/<(p|div|li|tr|h[1-6]|blockquote|section)(\s[^>]*)?>/gi, '\n')
    .replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, ' $1 ')
    .replace(/<[^>]+>/g, '')
  return collapse(decodeEntities(text))
}

/**
 * 折叠空白。
 *
 * 全角空格（U+3000）与不换行空格一起处理：中文帖子里「薪资标准： 18-35K」这类
 * 手打空格很常见，不折叠的话下面的正则要写两套。
 */
export function collapse(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[\u3000\u00a0]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 单行化：标题里常有人塞换行，展示层只能是一行 */
export function oneLine(input: string): string {
  return collapse(input).replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

/** 按行切，丢掉空行 */
export function lines(input: string): string[] {
  return collapse(input)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
}

/**
 * 长句再切一层。
 *
 * 论坛正文的「职责」很少用列表，多数是「负责 A。负责 B。负责 C。」连成一段。
 * 交给界面按行渲染前先按中文句末标点断开，否则一条 bullet 会横跨三件事。
 */
export function sentences(input: string, minLength = 8): string[] {
  return input
    .split(/(?<=[。；;！!？?])\s*/)
    .map((s) => s.trim().replace(/[。；;]$/, ''))
    .filter((s) => s.length >= minLength)
}

/** 视觉长度：中日韩字符按 2 个宽度算，用于截断而不是按码元数截 */
function visualLength(input: string): number {
  let n = 0
  for (const ch of input) n += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1
  return n
}

/** 按视觉宽度截断，超出补省略号。标题与摘要在界面上都有固定高度 */
export function truncate(input: string, maxWidth: number): string {
  if (visualLength(input) <= maxWidth) return input
  let out = ''
  let width = 0
  for (const ch of input) {
    width += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1
    if (width > maxWidth - 1) break
    out += ch
  }
  return `${out.trimEnd()}…`
}

// ---------------------------------------------------------------- 联系方式混淆

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

/** 明显的邮箱 */
export function findEmails(input: string): string[] {
  const hits = input.match(EMAIL_RE) ?? []
  return unique(
    hits
      .map((e) => e.toLowerCase().replace(/[.。]+$/, ''))
      // 图片文件名常被误判成邮箱（foo@2x.png），按 TLD 白名单挡掉
      .filter((e) => !/\.(png|jpe?g|gif|webp|svg|css|js)$/i.test(e))
  )
}

/**
 * 全角与「at/dot」写法还原。
 *
 * `name＠gmail.com`、`name (#) gmail.com` 这类是为了躲站内反爬，人一眼能看懂，
 * 正则看不出来。只做确定性的替换，不做猜测。
 */
export function normalizeObscuredEmails(input: string): string {
  return input
    .replace(/[＠﹫]/g, '@')
    .replace(/[．。]/g, (m) => (m === '．' ? '.' : m))
    .replace(/\s*[（(]\s*(?:at|AT|艾特)\s*[)）]\s*/g, '@')
    .replace(/\s+(?:at|AT)\s+/g, '@')
    .replace(/\s*[（(]\s*(?:dot|DOT|点)\s*[)）]\s*/g, '.')
    .replace(/\s+dot\s+/g, '.')
}

/** 看起来像 base64 的片段。长度门槛 12，太短的几乎都是普通单词 */
const BASE64_RE = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{12,}={0,2}(?![A-Za-z0-9+/=])/g

/** 解码后的内容必须命中其中之一，才认这是「被编码的联系方式」 */
const CONTACT_HINTS = /@|微信|wechat|weixin|tg|telegram|qq|电话|手机|1[3-9]\d{9}/i

export interface DecodedHint {
  /** 原文片段 */
  raw: string
  /** 解码结果 */
  text: string
}

/**
 * 解 base64 混淆。
 *
 * 酷工作里 `TG: QEFuZHJld19IQkYK` 这种写法很常见（真实样本，解出来是 @Andrew_HBKF）。
 * 难点不是解码而是**别把普通内容解错**：正文里任何长单词都能被 base64 解出一串乱码。
 * 所以只在解码结果是合法 UTF-8 且含联系方式特征时才采纳，宁可漏也不判错。
 */
export function decodeBase64Hints(input: string): DecodedHint[] {
  const out: DecodedHint[] = []
  for (const raw of input.match(BASE64_RE) ?? []) {
    // 纯小写或纯字母的长串多是普通英文单词（internationalization），先排掉明显不可能的解码
    const text = tryDecodeBase64(raw)
    if (!text) continue
    if (!CONTACT_HINTS.test(text)) continue
    out.push({ raw, text })
  }
  return out
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64ToBytes(raw: string): Uint8Array | null {
  const clean = raw.replace(/=+$/, '')
  if (clean.length % 4 === 1) return null
  const out: number[] = []
  let buffer = 0
  let bits = 0
  for (const ch of clean) {
    const value = BASE64_ALPHABET.indexOf(ch)
    if (value < 0) return null
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >> bits) & 0xff)
    }
  }
  return Uint8Array.from(out)
}

/**
 * 严格 UTF-8 解码：遇到非法序列返回 null。
 *
 * 这一段自己写是为了不依赖 atob / TextDecoder：core 同时被主进程与渲染层引用，
 * 两边的 lib 配置不同（一份带 DOM 一份不带），用平台 API 会让类型与运行时各差一次。
 * 非法序列一律判失败，正是因为「随便一串字符都能解出点东西」——宽松解码等于把噪音当联系方式。
 */
function utf8Decode(bytes: Uint8Array): string | null {
  let out = ''
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i]
    if (b0 < 0x80) {
      out += String.fromCharCode(b0)
      i += 1
      continue
    }
    const more = b0 >= 0xf0 ? 3 : b0 >= 0xe0 ? 2 : b0 >= 0xc0 ? 1 : -1
    if (more < 0 || i + more >= bytes.length) return null
    let code = b0 & (0x3f >> more)
    for (let k = 1; k <= more; k += 1) {
      const bk = bytes[i + k]
      if ((bk & 0xc0) !== 0x80) return null
      code = (code << 6) | (bk & 0x3f)
    }
    if (code > 0x10ffff) return null
    out += String.fromCodePoint(code)
    i += more + 1
  }
  return out
}

function tryDecodeBase64(raw: string): string | null {
  const bytes = base64ToBytes(raw)
  if (!bytes || bytes.length === 0) return null
  const text = utf8Decode(bytes)
  if (text === null) return null
  // 解码出控制字符说明这串本来不是 base64 文本
  if (/[\u0000-\u0008\u000e-\u001f]/.test(text)) return null
  return text.trim()
}

export function unique<T>(list: T[]): T[] {
  return [...new Set(list)]
}
