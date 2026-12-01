/**
 * 岗位方向（JobRole）。
 *
 * 岗位池要能「按岗位筛选」，但一个人投的从来不是一个 title：
 * 一份简历里往往写着好几个方向（全栈工程师 / 前端架构师 / RN 高级开发）。
 * 所以筛选维度不是岗位名去重，而是**从简历求职意向里提取出的方向**，
 * 每个方向再落成一组关键词，用来判断一个岗位属于哪些方向。
 *
 * 两边共用同一套规则：
 * - 主进程用它把方向解析成 SQL 关键词条件、并给每个方向算命中数；
 * - 渲染层拿同一份结果渲染筛选项。
 * 纯函数、无 IO，改词表不影响调用方。
 */

/** 方向族的词表：aliases 识别简历写法，keywords 判断岗位归属 */
interface RoleFamily {
  id: string
  aliases: string[]
  keywords: string[]
}

/**
 * 内置方向族。
 *
 * aliases 与 keywords 分开：简历里写「大前端负责人」，岗位标题写「前端工程师」，
 * 两者都要归到 frontend，但不能要求字面一致。
 * 顺序即优先级：同一段文字命中多个族时，取最靠前出现、且更长的那个。
 */
const ROLE_FAMILIES: RoleFamily[] = [
  {
    id: 'frontend',
    aliases: ['前端', 'frontend', 'front-end', 'front end', '大前端'],
    keywords: ['前端', 'frontend', 'front-end', 'front end']
  },
  {
    id: 'fullstack',
    aliases: ['全栈', 'full stack', 'fullstack', '全链路'],
    // Product Engineer 在国内多为全栈 / 产品向工程岗，归到这里
    keywords: ['全栈', 'full stack', 'fullstack', 'product engineer']
  },
  {
    id: 'backend',
    aliases: ['后端', '服务端', 'backend', 'back-end', 'back end'],
    keywords: ['后端', '服务端', 'backend', 'back-end', 'server engineer']
  },
  {
    id: 'mobile',
    aliases: ['react native', 'rn', 'flutter', '移动端', 'ios', 'android', '客户端'],
    keywords: ['react native', 'flutter', '移动端', 'ios', 'android', '客户端']
  },
  {
    id: 'design',
    aliases: ['产品设计', 'ui 设计', 'ux', '设计', 'design'],
    // 顺序有意义：抓取时取本族第一个词下推，第一个必须是中文渠道真能搜到东西的写法。
    // 之前把 `design engineer` 放第一位，结果中文简历的方向被折成英文词，
    // 拿去搜基本零命中。
    // 单字「设计」仍刻意不进关键词：会命中「架构设计」「系统设计」这类岗位。
    keywords: ['设计师', 'designer', '设计工程师', 'design engineer', 'design systems', '设计系统']
  },
  {
    id: 'architect',
    aliases: ['架构师', '架构', 'architect', '技术专家', 'principal', 'staff engineer'],
    keywords: ['架构', 'architect', '技术专家', 'tech lead', 'principal', 'staff engineer']
  },
  {
    id: 'data',
    aliases: ['数据工程', '数据分析', '算法', '机器学习', 'data', 'machine learning'],
    keywords: ['数据工程', '数据分析', '算法', 'machine learning', 'data engineer']
  },
  {
    id: 'qa',
    aliases: ['测试', 'qa', 'quality'],
    keywords: ['测试', 'qa engineer', 'quality assurance']
  },
  {
    id: 'devops',
    aliases: ['运维', 'sre', 'devops', '基础设施'],
    keywords: ['运维', 'sre', 'devops', '基础设施']
  },
  {
    id: 'product',
    aliases: ['产品经理', 'product manager'],
    keywords: ['产品经理', 'product manager']
  }
]

/** 一个方向：id 稳定，展示名取简历原话 */
export interface JobRole {
  id: string
  /** 展示名，直接用简历里的写法，不翻译也不改写 */
  label: string
  /** 同一方向在简历里的其它写法，用于提示 */
  phrasings: string[]
  /** 判断岗位是否属于该方向的关键词（小写） */
  keywords: string[]
}

/** 页面用的方向选项：多一个当前命中数 */
export interface JobRoleOption {
  id: string
  label: string
  phrasings: string[]
  count: number
}

/** 求职意向里，方向短语之间常见的分隔符 */
const SEGMENT_SPLIT = /[／/、,，·|｜]+/
/** 意向句里「期望城市…」这类补充说明从第一个分号或句号开始 */
const CLAUSE_END = /[；;。\n]/
/** 超过这个长度的片段基本是一句话，不是方向名 */
const MAX_SEGMENT = 24

const normalize = (text: string): string => text.trim().toLowerCase()

/**
 * 从求职意向里提取岗位方向。
 *
 * 只读第一句（分号 / 句号之前），按常见分隔符切开，逐段判断属于哪个方向族：
 * 命中就合并进该族，未命中就当成自定义方向，用这段文字本身做关键词。
 * 同一族的多个写法只出一个选项，展示名取最先出现的那一个。
 */
export function extractResumeRoles(intent: string | null | undefined): JobRole[] {
  if (!intent) return []
  const clause = intent.split(CLAUSE_END)[0] ?? ''
  const segments = clause
    .split(SEGMENT_SPLIT)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= MAX_SEGMENT)

  const roles = new Map<string, JobRole>()
  segments.forEach((segment, index) => {
    const family = matchFamily(segment)
    const id = family?.id ?? `custom:${index}`
    const existing = roles.get(id)
    if (existing) {
      if (!existing.phrasings.includes(segment)) existing.phrasings.push(segment)
      return
    }
    roles.set(id, {
      id,
      label: segment,
      phrasings: [segment],
      keywords: family ? [...family.keywords] : [normalize(segment)]
    })
  })
  return [...roles.values()]
}

/** 取最靠前出现的族；同位置取更长的别名，避免「前端」吃掉「前端架构」这类更具体的写法 */
export function matchFamily(segment: string): RoleFamily | null {
  const hay = normalize(segment)
  let best: { family: RoleFamily; at: number; len: number } | null = null
  for (const family of ROLE_FAMILIES) {
    for (const alias of family.aliases) {
      const at = hay.indexOf(alias)
      if (at < 0) continue
      if (!best || at < best.at || (at === best.at && alias.length > best.len)) {
        best = { family, at, len: alias.length }
      }
    }
  }
  return best?.family ?? null
}

/**
 * 判断一个词属于哪个方向族。
 *
 * 抓取词表用它做同义折叠：模型的标题词里经常同时给出「前端」与「Frontend」，
 * 那是同一批岗位，搜两遍只是把同样的结果抓两次。只暴露族 id，
 * 族的内部结构（aliases / keywords）不外卖。
 */
export function roleFamilyIdOf(word: string): string | null {
  return matchFamily(word)?.id ?? null
}

/**
 * 与某个词同属一个方向族的其它写法（不含它自己）。
 *
 * 判断「这个词真的抓到东西了吗」时要展开同族词：用「前端」搜回来的岗位，
 * 标题常常写的是「Frontend Engineer」。不展开就会把有效命中算成失败，
 * 从而错误地把这个词降级。
 */
export function roleSynonymsOf(word: string): string[] {
  const family = matchFamily(word)
  if (!family) return []
  const self = normalize(word)
  return family.keywords.filter((k) => k !== self)
}

/**
 * 方向 → SQL 关键词组。
 *
 * 传进来的 id 可能来自上一次读取（换了求职者或改了简历），
 * 解析不到就丢掉，最终条件为空表示「不按方向筛」。
 */
export function roleKeywordGroups(roles: JobRole[], ids: string[] | undefined): string[][] {
  if (!ids?.length) return []
  return ids.map((id) => roles.find((r) => r.id === id)?.keywords ?? []).filter((g) => g.length > 0)
}
