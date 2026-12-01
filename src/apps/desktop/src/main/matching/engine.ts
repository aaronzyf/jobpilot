import { BrowserWindow } from 'electron'
import {
  LOCAL_MATCH_MODEL,
  type MatchCandidate as Candidate,
  type MatchJob as Job,
  type MatchRunDraft,
  type MatchScoreDraft,
  type Verdict
} from '@core'
import { store } from '../data'
import { createTaskQueue } from '../lib/taskQueue'
import { emit } from '../ipc'
import { MatchApiError, assess } from './api'

/**
 * 后台匹配调度。
 *
 * 只活在主进程：窗口关掉、切页、换筛选都不影响它。每轮扫描全部「启用」的档案，
 * 与当前选中的人无关；禁用的人直接跳过，历史分数保留但不再更新。
 *
 * 打分分两层：
 * 1. 本地启发式先算一遍（零成本，只看结构化字段：标题、地点、年限、标签）。
 *    它判「不通过」的岗位到此为止——不值得为一个明显不沾边的岗位花额度。
 * 2. 过了初筛的交给服务端模型精算。只有模型能读懂简历正文和求职者的
 *    自然语言说明（「薪资不低于 25K」「不投外包」），这些不是关键词能覆盖的。
 *
 * 额度不够、没登录、请求失败时一律退回本地分，并把来源如实写进 `model` 列，
 * 界面据此告诉用户这个分数该不该信。
 */

const INTERVAL_MS = 30_000
/**
 * 每日精算条数上限。
 *
 * 一次 digest 模式的分析约 4k input tokens，免费额度总共 20 万，全量 78 条
 * 一轮就烧光。20 条是「够看完当天新增的高分岗位」与「不至于一天耗完」之间的
 * 折中，按天累计、存在库里，重启不会重置。
 *
 * 允许用环境变量覆盖，只为了联调时用小额度验证分层逻辑——生产路径不应设置它。
 */
const DAILY_LLM_LIMIT = Number(process.env.JOBPILOT_MATCH_LLM_LIMIT ?? '') || 20
/** 同时打分的档案数上限，也是并发模型请求数上限 */
const CONCURRENCY = 4


type Reason = { label: string; weight: number; detail: string }
type Draft = {
  score: number
  verdict: Verdict
  reasons: Reason[]
  gaps: string[]
  /** 模型起的展示标题；本地估算没有这一项 */
  displayTitle?: string
}

/**
 * 送进模型的 JD 上限。
 *
 * 证据层存的是渠道原文，长帖能到一两万字。全塞进去不会让判断更准——
 * 岗位要求的核心信息都在开头——只会让每次调用的输入 token 线性上涨，
 * 而这个上游本来就会因为内容触发 5.7k 的固定注入。
 */
const MAX_JD_CHARS = 6_000

function clipJd(text: string): string {
  if (text.length <= MAX_JD_CHARS) return text
  return `${text.slice(0, MAX_JD_CHARS)}\n…（后文已截断）`
}


const clamp = (n: number) => Math.max(15, Math.min(97, n))

/**
 * 从档案与岗位文本里取重合的技术关键词。
 *
 * 只看 `headline`：求职者的额外说明（`note`）不参与。那里写的是偏好与约束，
 * 不是技能清单，拿它去撞技术栈名字只会撞出巧合——「不看外包」里没有技术栈，
 * 但「不投 Go 岗位」会被误判成具备 Go 经验。
 */
function sharedSkills(candidate: Candidate, job: Job): string[] {
  const profile = candidate.headline.toLowerCase()
  const text = `${job.title} ${job.tags.join(' ')} ${job.jdSummary}`.toLowerCase()
  const tokens = [
    'react',
    'typescript',
    'javascript',
    'electron',
    'node',
    'go',
    'java',
    'python',
    'vue',
    '设计',
    '产品',
    '全栈',
    '前端',
    '架构'
  ]
  return tokens.filter((token) => profile.includes(token) && text.includes(token))
}

/**
 * 本地启发式打分。
 *
 * **刻意不读 `candidate.note`。** 那里是自然语言：「薪资不低于 25K」「不投外包」
 * 「只看远程」。用 `includes` 去匹配只能覆盖写得恰好和关键词一样的那几种说法，
 * 换个说法就失效，还会给出「地点可接受」这种看起来有理由、实际是猜的结论。
 * 这类判断交给模型，本地只处理结构化的确定性事实。
 */
function draftOf(candidate: Candidate, job: Job): Draft {
  const reasons: Reason[] = []
  const gaps: string[] = []
  let points = 52

  const skills = sharedSkills(candidate, job)
  if (skills.length) {
    const bonus = Math.min(18, skills.length * 6)
    points += bonus
    reasons.push({
      label: '技术栈重合',
      weight: Number((bonus / 18).toFixed(2)),
      detail: skills.slice(0, 3).join(' / ')
    })
  } else {
    gaps.push('技术栈重合度低')
  }

  if (job.workMode === 'remote') {
    points += 12
    reasons.push({ label: '远程岗位', weight: 0.8, detail: job.workMode })
  } else if (job.city === candidate.location) {
    points += 14
    reasons.push({ label: '地点匹配', weight: 0.9, detail: `${job.city} · ${candidate.location}` })
  } else if (!job.city) {
    // 城市未标注时既不加分也不判死：不知道不能等同于不在期望地点
    gaps.push('岗位未标注城市')
  } else {
    gaps.push(`${job.city} 不在期望地点`)
  }

  if (candidate.years >= 6 && /senior|资深|架构|lead/i.test(job.title)) {
    points += 8
    reasons.push({ label: '资历匹配', weight: 0.6, detail: `${candidate.years} 年经验` })
  }

  const score = clamp(points)
  const verdict: Verdict =
    score >= candidate.thresholdAuto
      ? 'auto'
      : score >= candidate.thresholdReject
        ? 'confirm'
        : 'reject'
  return { score, verdict, reasons, gaps }
}

let timer: NodeJS.Timeout | null = null
let running = false

/** 本轮的额度预算。并发任务共享，同步递减所以不需要锁 */
type Budget = { left: number; reason: string | null; failures: number }

/**
 * 连续失败几次就放弃模型，本轮剩下的全走本地。
 *
 * 不设这个上限的话，一个失效的 documentId（比如服务端清了库）会让整轮
 * 按上限重试 20 次同样的 404——既不花额度也不产出，只是白等。
 */
const MAX_FAILURES = 3

/**
 * 一条待算的组合，以及本地初筛的结论。
 *
 * 本地先算完再决定谁进模型：这样额度能按分数从高到低分配，
 * 而不是按岗位表顺序先到先得——后者会把限额砸在当天最先入库的岗位，
 * 而不是最值得看的那些。
 */
type Pending = { candidate: Candidate; job: Job; local: Draft }

/**
 * 把一条本地结论交给模型重算。
 *
 * 调用方已经决定这条要精算，所以这里不重复判断「值不值得」，
 * 只负责失败的降级：任何异常都退回本地结论并把原因记在 `Budget` 上，
 * 同一轮里不该为同一个 401 再打 19 次。
 */
async function refine(pending: Pending, budget: Budget): Promise<Draft & { model: string }> {
  const { candidate, job, local } = pending
  if (budget.reason) return { ...local, model: LOCAL_MATCH_MODEL }
  if (budget.left <= 0) {
    budget.reason ??= 'daily_limit'
    return { ...local, model: LOCAL_MATCH_MODEL }
  }
  budget.left -= 1

  try {
    const result = await assess({
      resume: {
        documentId: candidate.documentId ?? undefined,
        // 求职者的额外说明：这条路径存在的全部理由就是让它进模型
        note: candidate.note.trim() || undefined
      },
      job: {
        id: job.id,
        title: job.title,
        company: job.company || undefined,
        city: job.city || undefined,
        salaryText: job.salaryText || undefined,
        workMode: job.workMode,
        tags: job.tags,
        // 优先用证据层全文：摘要只有 120～260 字，判断技术栈与年限基本靠猜，
        // 而起展示标题更需要看到岗位到底在做什么。没有原文的岗位退回摘要。
        description: clipJd(job.description || job.jdSummary || job.title)
      },
      thresholds: { auto: candidate.thresholdAuto, reject: candidate.thresholdReject }
    })
    return {
      score: result.score,
      verdict: result.verdict,
      // 模型的维度天然就是「带权重的理由」，正好填进现有读模型，不必改表
      reasons: result.dimensions.map((d) => ({
        label: d.label,
        weight: d.weight,
        detail: d.comment
      })),
      gaps: result.gaps.map((g) => `${g.label}：${g.detail}`),
      // 空串会落成「没有标题」，界面退回渠道原标题，不要在这里编一个
      displayTitle: result.displayTitle || undefined,
      model: result.model
    }
  } catch (error) {
    const code = error instanceof MatchApiError ? error.code : 'server'
    budget.failures += 1
    // 未登录与额度不足是全局性的，后面每一条都会以同样方式失败，直接停手
    if (code === 'unauthenticated' || code === 'quota_exceeded') budget.reason = code
    else if (budget.failures >= MAX_FAILURES) budget.reason = `failures:${code}`
    // message 不能省：'server' 覆盖了 400/404/422/5xx 一大片，只留错误码等于没留线索
    const detail = error instanceof Error ? error.message : String(error)
    console.warn(`[matching] 模型精算失败（${code}: ${detail}），退回本地估算：${job.id}`)
    return { ...local, model: LOCAL_MATCH_MODEL }
  }
}

/**
 * 跑一轮。
 *
 * 读写都经存储端口：云端模式下输入来自接口、结果也写回接口，与本地模式
 * 只有延迟差别，引擎本身不需要知道数据在哪。
 */
async function runOnce(): Promise<void> {
  if (running) return
  running = true
  try {
    const { candidates, jobs, scoredKeys, llmScoresToday } = await store().matchInput()
    const existing = new Set(scoredKeys)
    const at = Date.now()

    // 第一遍：本地初筛。纯同步计算、零成本，先把所有待算组合和本地结论都定下来
    const todo: Pending[] = []
    for (const candidate of candidates) {
      for (const job of jobs) {
        const key = `${job.id}|${candidate.id}`
        if (existing.has(key)) continue
        // 同步占位：同一对 (岗位, 档案) 在本轮里只会被算一次
        existing.add(key)
        todo.push({ candidate, job, local: draftOf(candidate, job) })
      }
    }

    // 第二遍：决定谁值得花额度。过了本地初筛的按本地分从高到低，
    // 只取当天剩余额度那么多条——限额该花在最有希望的岗位上
    const remaining = Math.max(0, DAILY_LLM_LIMIT - llmScoresToday)
    const shortlist = todo
      .filter((p) => p.local.verdict !== 'reject' && p.candidate.documentId)
      .sort((a, b) => b.local.score - a.local.score)
      .slice(0, remaining)
    const chosen = new Set<Pending>(shortlist)

    const budget: Budget = {
      left: remaining,
      reason: remaining <= 0 ? 'daily_limit' : null,
      failures: 0
    }
    const queue = createTaskQueue(CONCURRENCY)
    const scores: MatchScoreDraft[] = []
    const tasks: Promise<void>[] = []
    let llmTotal = 0

    for (const item of todo) {
      tasks.push(
        queue.add(async () => {
          const draft = chosen.has(item)
            ? await refine(item, budget)
            : { ...item.local, model: LOCAL_MATCH_MODEL }
          if (draft.model !== LOCAL_MATCH_MODEL) llmTotal += 1
          scores.push({ jobId: item.job.id, candidateId: item.candidate.id, ...draft })
        })
      )
    }
    await Promise.all(tasks)

    const runDrafts: Record<string, MatchRunDraft> = {}
    for (const candidate of candidates) {
      const mine = todo.filter((p) => p.candidate.id === candidate.id).length
      runDrafts[candidate.id] = { scanned: jobs.length, added: mine }
    }

    const runs = await store().saveMatchRun({
      at,
      // 整轮的缺省来源；逐条分数用自己的 model 覆盖它
      model: LOCAL_MATCH_MODEL,
      scores,
      runs: runDrafts
    })
    for (const win of BrowserWindow.getAllWindows()) {
      emit(win.webContents, 'match:run', { at, runs })
    }
    const note =
      shortlist.length > 0 || llmTotal > 0
        ? `，${llmTotal}/${shortlist.length} 条交给模型`
        : ''
    const skipped =
      budget.reason === 'daily_limit'
        ? `，今日模型额度已用完（上限 ${DAILY_LLM_LIMIT} 条）`
        : budget.reason
          ? `，模型不可用（${budget.reason}）`
          : ''
    console.log(
      `[matching] ${candidates.length} profile(s) scanned, ${jobs.length} job(s) each, ` +
        `${scores.length} new score(s)${note}${skipped}`
    )
  } catch (error) {
    console.error('[matching]', error)
  } finally {
    running = false
  }
}

/** 启动调度：立即跑一轮，之后按固定间隔扫描。窗口还没开也能跑 */
export function startMatching(): void {
  stopMatching()
  void runOnce()
  timer = setInterval(() => void runOnce(), INTERVAL_MS)
  timer.unref?.()
}

export function stopMatching(): void {
  if (timer) clearInterval(timer)
  timer = null
}

/** 写操作（启用/禁用、重置）后立即补一轮，不必等下一个定时器 */
export function requestMatching(): void {
  void runOnce()
}
