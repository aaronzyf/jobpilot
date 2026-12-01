import type { JobAnalysisResult, RemoteType } from '@core'

/**
 * 岗位正文的本地结构化抽取。
 *
 * 为什么先做本地规则：服务端的 JD 解析接口还没实现，而「岗位解析」这条链路
 * 要验证的是队列、逐条状态与界面刷新，不是抽取质量。规则版跑在真实文本上，
 * 产出可核对，也不会花掉模型额度。接上模型后只需换掉这一个函数，
 * 上层（队列、状态表、界面）一行都不用改——`engine` 字段就是为此留的。
 *
 * 刻意不做的事：
 * - 不猜。薪资只认带 k / 千 / 万的写法，裸数字一律当 null，避免把「3 人」当 3k；
 * - 不合并同义技能成一张大表，只做归一化与去重，词表就是事实本身。
 */

export const LOCAL_ENGINE = 'local-rule-v1'

export interface AnalyzeInput {
  title: string
  company: string
  city: string
  salaryText: string
  tags: string[]
  jdSummary: string
  responsibilities: string[]
  requirements: string[]
  workMode: RemoteType
}

/** 技能词表：左边是规范名，右边是能命中它的写法 */
const SKILLS: [string, string[]][] = [
  ['JavaScript', ['javascript', 'js']],
  ['TypeScript', ['typescript', ' ts ']],
  ['React', ['react']],
  ['Vue', ['vue']],
  ['Angular', ['angular']],
  ['Next.js', ['next.js', 'nextjs']],
  ['Node.js', ['node.js', 'nodejs', 'node ']],
  ['Electron', ['electron']],
  ['Webpack', ['webpack']],
  ['Vite', ['vite']],
  ['CSS', ['css']],
  ['HTML', ['html']],
  ['Tailwind', ['tailwind']],
  ['小程序', ['小程序']],
  ['Flutter', ['flutter']],
  ['Android', ['android']],
  ['iOS', ['ios', 'swift']],
  ['Java', ['java']],
  ['Kotlin', ['kotlin']],
  ['Spring', ['spring']],
  ['Go', ['golang', ' go ']],
  ['Python', ['python']],
  ['Django', ['django']],
  ['Rust', ['rust']],
  ['C++', ['c++']],
  ['C#', ['.net', 'c#']],
  ['PHP', ['php']],
  ['Ruby', ['ruby']],
  ['MySQL', ['mysql']],
  ['PostgreSQL', ['postgres', 'pgsql']],
  ['Redis', ['redis']],
  ['MongoDB', ['mongo']],
  ['Kafka', ['kafka']],
  ['Elasticsearch', ['elasticsearch', ' es ']],
  ['Docker', ['docker']],
  ['Kubernetes', ['kubernetes', 'k8s']],
  ['CI/CD', ['ci/cd', '持续集成']],
  ['AWS', ['aws']],
  ['阿里云', ['阿里云']],
  ['Git', ['git ']],
  ['Linux', ['linux']],
  ['Nginx', ['nginx']],
  ['GraphQL', ['graphql']],
  ['gRPC', ['grpc']],
  ['Web3', ['web3', '区块链']],
  ['机器学习', ['机器学习', 'machine learning']],
  ['大模型', ['大模型', 'llm']],
  ['数据分析', ['数据分析']],
  ['测试', ['自动化测试', '测试用例']],
  ['UI设计', ['ui 设计', 'ui设计']],
  ['产品', ['产品经理']]
]

/** 拉丁字母用词边界，避免 `go` 命中 `google`、`java` 命中 `javascript` */
function hit(text: string, needle: string): boolean {
  const n = needle.toLowerCase()
  if (/^[a-z0-9+#./ ]+$/.test(n)) {
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').trim()
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(text)
  }
  return text.includes(n)
}

function extractSkills(text: string): string[] {
  const lower = text.toLowerCase()
  const found: string[] = []
  for (const [canonical, aliases] of SKILLS) {
    if (aliases.some((alias) => hit(lower, alias))) found.push(canonical)
  }
  return found
}

/**
 * 最低年限。
 *
 * 一段 JD 里常同时出现「3 年经验」和「5 年以上优先」，取最小值：
 * 前者是门槛、后者是加分项，把加分项当门槛会让筛选直接筛掉合适的人。
 */
function extractYears(text: string): number | null {
  const years: number[] = []
  const patterns = [
    /(\d+)\s*年(?:以上|及以上|\+)?(?:的)?(?:相关)?(?:工作)?经验/g,
    /经验\s*(\d+)\s*年/g,
    /(\d+)\s*[-~至到]\s*\d+\s*年.{0,6}经验/g,
    /(\d+)\+?\s*years?(?:\s+of)?\s+experience/gi
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = Number(match[1])
      if (Number.isFinite(value) && value > 0 && value <= 20) years.push(value)
    }
  }
  return years.length > 0 ? Math.min(...years) : null
}

/** 把「30k-50k」「2-3万」「15K·14薪」这类写法读成千元/月；读不准就留空 */
function extractSalary(salaryText: string): { min: number | null; max: number | null } {
  const text = salaryText.replace(/[¥￥]/g, '')
  const match = text.match(/(\d+(?:\.\d+)?)\s*(k|K|千|万)?\s*[-~至到]\s*(\d+(?:\.\d+)?)\s*(k|K|千|万)?/)
  if (!match) return { min: null, max: null }
  const unit = (match[4] ?? match[2] ?? '').toLowerCase()
  // 没有单位时，四位数以上按「元」理解（如 15000-25000），其余按千
  const scale = (raw: string): number | null => {
    const n = Number(raw)
    if (!Number.isFinite(n)) return null
    if (unit === '万') return n * 10
    if (unit === 'k' || unit === '千') return n
    return n >= 1000 ? n / 1000 : n
  }
  const min = scale(match[1])
  const max = scale(match[3])
  if (min === null || max === null || min > max) return { min: null, max: null }
  return { min, max }
}

const SENIORITY = ['实习', '初级', '中级', '高级', '资深', '专家', '架构师', '负责人', '总监']

function extractSeniority(input: AnalyzeInput): string | null {
  // 先看标题：标题里的职级是招聘方最想强调的，正文里常混着「团队有资深工程师」
  for (const level of SENIORITY) {
    if (input.title.includes(level)) return level
  }
  const text = [input.jdSummary, ...input.requirements].join('\n')
  for (const level of SENIORITY) {
    if (text.includes(level)) return level
  }
  return null
}

function extractRemote(input: AnalyzeInput, text: string): boolean | null {
  if (input.workMode === 'remote') return true
  if (/远程|remote|居家办公|在家办公/i.test(text)) return true
  return null
}

/** 一句话概括：优先用职责首条，它是招聘方对「你每天做什么」最凝练的描述 */
function extractSummary(input: AnalyzeInput): string {
  const first = input.responsibilities.find((item) => item.trim().length > 0)
  const source = first ?? input.jdSummary
  const line = source.replace(/\s+/g, ' ').trim()
  return line.length > 80 ? `${line.slice(0, 80)}…` : line
}

export function analyzeJob(input: AnalyzeInput): JobAnalysisResult {
  const text = [
    input.title,
    input.company,
    input.city,
    input.tags.join(' '),
    input.jdSummary,
    ...input.responsibilities,
    ...input.requirements
  ].join('\n')

  const { min, max } = extractSalary(input.salaryText)
  return {
    skills: extractSkills(text),
    yearsMin: extractYears(text),
    salaryMin: min,
    salaryMax: max,
    remote: extractRemote(input, text),
    seniority: extractSeniority(input),
    summary: extractSummary(input)
  }
}
