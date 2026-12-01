import type { ResumeAnalysis } from '@core'
import { databaseTarget, localHandle, store } from '../data'
import { bumpRevision, upsertJobAnalysis } from '../data/local/repositories'
import { saveResumeAnalysis } from '../data/local/services/write.service'
import { enqueueJobAnalyses } from '../jobs/analyzer'
import { requestMatching } from '../matching/engine'
import { collectSource } from '../sources/collector'
import * as lab from './store'

/**
 * 面板上每个按钮对应的动作。
 *
 * 动作 id 是字符串而不是联合类型：渲染层与主进程分属两个构建入口，
 * 共享一个字面量联合得把类型塞进 `@core`——那是产品契约，不该为调试工具开口子。
 * 代价是拼错不会在编译期报错，所以未知 id 一律返回明确的失败信息，
 * 点一下就知道对不上，不至于静默无反应。
 *
 * 实现上尽量复用已有的主进程函数（采集、入队、匹配、落库），
 * 不复制业务逻辑：面板要模拟的是「真实发生的事」，不是另一套平行实现。
 */

export type TestLabResult = {
  ok: boolean
  /** 一句话结论，面板直接显示 */
  message: string
  /** 补充细节；多行用 \n 分隔 */
  detail?: string
}

/**
 * 需要窗口能力的那两个动作交给调用方做：主进程的窗口工厂在 `main/index.ts`，
 * 面板模块不该反过来去 import 它（会形成循环）。
 */
export type TestLabContext = {
  openSqlLog: () => void
  openWindow: () => void
}

const ok = (message: string, detail?: string): TestLabResult => ({ ok: true, message, detail })
const fail = (message: string): TestLabResult => ({ ok: false, message })

/** 后台匹配的入口是「请求一轮」，不等结果；面板也不需要等 */
function nudgeMatching(): void {
  try {
    requestMatching()
  } catch {
    /* 云端模式下匹配引擎可能未启动，不是面板要关心的事 */
  }
}

/**
 * 一份手写的分析结果。
 *
 * 目的是在不花模型额度的前提下看完整展示：真相分开、项目挂经历、
 * 技能分组、方向带置信度——这些渲染分支靠种子数据是覆盖不到的
 * （种子那份是 `LegacyBody`，走的是另一条路）。
 */
function fakeAnalysis(candidateId: string): ResumeAnalysis {
  const started = Date.now()
  const fact = (
    seq: number,
    kind: ResumeAnalysis['facts'][number]['kind'],
    patch: Partial<ResumeAnalysis['facts'][number]> = {}
  ): ResumeAnalysis['facts'][number] => ({
    id: `fake-f${seq}`,
    seq,
    parentSeq: null,
    kind,
    org: null,
    title: null,
    location: null,
    startAt: null,
    endAt: null,
    isCurrent: false,
    seniority: null,
    domain: null,
    periodPrecision: null,
    detail: {},
    highlights: [],
    ...patch
  })

  return {
    candidateId,
    documentId: 'fake-document',
    fileName: '示例简历（面板植入）.pdf',
    mime: 'application/pdf',
    sizeBytes: 248_311,
    pageCount: 2,
    charCount: 1_842,
    parser: 'testlab',
    model: 'testlab-fake',
    summary:
      '五年 Web 前端，近两年做 B 端数据看板与设计系统，主导过构建链路从 Webpack 迁到 Vite，首屏从 4.1s 降到 1.6s。',
    quality: { suspectedScanned: false, applied: { dedupe: 3 }, warnings: [] },
    facts: [
      fact(1, 'person', { detail: { name: '示例候选人', city: '杭州' } }),
      fact(2, 'experience', {
        org: '示例科技',
        title: '高级前端工程师',
        location: '杭州',
        startAt: '2022-03',
        endAt: null,
        isCurrent: true,
        seniority: 'senior',
        domain: 'B 端 SaaS',
        periodPrecision: 'month',
        highlights: ['首屏加载从 4.1s 降到 1.6s', '设计系统被 6 条业务线接入']
      }),
      fact(3, 'project', {
        parentSeq: 2,
        title: '数据看板重构',
        highlights: ['拆掉 12 个重复图表组件，包体减 38%']
      }),
      fact(4, 'experience', {
        org: '示例网络',
        title: '前端工程师',
        location: '杭州',
        startAt: '2019-07',
        endAt: '2022-02',
        periodPrecision: 'month',
        highlights: ['负责活动页搭建平台，产出页面 200+']
      }),
      fact(5, 'education', {
        org: '示例大学',
        title: '计算机科学与技术',
        startAt: '2015-09',
        endAt: '2019-06',
        periodPrecision: 'month',
        detail: { degree: '本科' }
      })
    ],
    skills: [
      { id: 'fake-s1', seq: 1, canonical: 'TypeScript', category: '语言', rawText: 'TypeScript', claimedLevel: 'proficient', years: 4, evidence: 'F2' },
      { id: 'fake-s2', seq: 2, canonical: 'React', category: '框架', rawText: 'React', claimedLevel: 'expert', years: 5, evidence: 'F2' },
      { id: 'fake-s3', seq: 3, canonical: 'Vite', category: '工程化', rawText: 'Vite', claimedLevel: null, years: 2, evidence: 'F3' },
      { id: 'fake-s4', seq: 4, canonical: 'Webpack', category: '工程化', rawText: 'Webpack', claimedLevel: null, years: 3, evidence: 'F3' }
    ],
    directions: [
      {
        id: 'fake-d1',
        label: '前端开发',
        labelKey: 'frontend',
        kind: 'declared',
        titleKeywords: ['前端', 'Frontend'],
        skillKeywords: ['React', 'TypeScript'],
        basis: ['fake-f2'],
        seniorityHint: '高级',
        confidence: 0.92,
        state: 'candidate'
      },
      {
        id: 'fake-d2',
        label: '前端工程化',
        labelKey: 'frontend-infra',
        kind: 'inferred',
        titleKeywords: ['工程化', '构建'],
        skillKeywords: ['Vite', 'Webpack'],
        basis: ['fake-f3'],
        seniorityHint: null,
        confidence: 0.61,
        state: 'candidate'
      }
    ],
    extractedAt: new Date(started).toISOString(),
    syncedAt: started
  }
}

/**
 * 执行一个动作。
 *
 * 每个分支都尽量把「动了多少东西」说清楚：面板上的结果日志是唯一的反馈，
 * 只写「完成」等于什么也没说。
 */
export async function runAction(action: string, ctx: TestLabContext): Promise<TestLabResult> {
  const handle = localHandle()

  switch (action) {
    /* -------------------------------------------------------------- 采集 */

    case 'source:fetch': {
      // 走真实采集器：面板要复现的是「用户点立即刷新」时发生的事
      const outcome = await collectSource('v2ex')
      if (!outcome.ok) return fail(`采集失败：${outcome.error ?? '未知原因'}`)
      return ok(
        `新增 ${outcome.inserted} / 更新 ${outcome.updated} / 未变 ${outcome.unchanged}`,
        `渠道：v2ex`
      )
    }

    case 'source:reset-cursor': {
      const changes = lab.resetSourceCursor(handle, 'v2ex')
      return changes > 0
        ? ok('游标已退回起点，下一轮从最早的帖子重扫', '岗位数据不动；重扫时按 (source, external_id) 判重')
        : fail('没有找到 v2ex 渠道')
    }

    case 'source:clear': {
      const { jobs, raws } = lab.clearSource(handle, 'v2ex')
      nudgeMatching()
      return ok(`清空 v2ex：${jobs} 条岗位 / ${raws} 条原文，游标已退回首轮`)
    }

    /* -------------------------------------------------------------- 岗位 */

    case 'jobs:clear-today': {
      const from = lab.startOfToday()
      const removed = lab.clearJobsSince(handle, from)
      nudgeMatching()
      return removed > 0
        ? ok(`删除今天新增的 ${removed} 条岗位`, '关联的分数、收藏、解析记录、投递随外键级联删除；再抓需要先重置游标')
        : fail('今天没有新增岗位')
    }

    case 'jobs:clear-all': {
      const removed = lab.clearAllJobs(handle)
      return ok(`清空 ${removed} 条岗位`, '渠道与求职者档案保留')
    }

    case 'jobs:analyze-some': {
      const ids = lab.unanalyzedJobIds(handle, 3)
      if (ids.length === 0) return fail('没有未解析的岗位，先抓一轮或清空解析记录')
      const result = enqueueJobAnalyses(ids)
      return ok(`入队 ${result.queued} 条（跳过 ${result.skipped} 条已在队列中）`, '串行执行，每条约 0.6 秒；主窗口的状态徽标会逐条变化')
    }

    case 'jobs:fail-one': {
      const [jobId] = lab.unanalyzedJobIds(handle, 1)
      if (!jobId) return fail('没有未解析的岗位可用来演示失败态')
      upsertJobAnalysis(handle, {
        jobId,
        status: 'failed',
        engine: '',
        result: null,
        error: '测试面板植入的失败：模拟上游超时',
        queuedAt: new Date(),
        startedAt: null,
        finishedAt: new Date()
      })
      bumpRevision(handle)
      return ok('已把 1 条岗位标成「解析失败」', `job = ${jobId}；列表徽标与详情面板都会变成失败态`)
    }

    case 'jobs:reanalyze-all': {
      const ids = lab.analyzedJobIds(handle)
      if (ids.length === 0) return fail('还没有解析完成的岗位')
      const result = enqueueJobAnalyses(ids)
      return ok(`重新入队 ${result.queued} 条（跳过 ${result.skipped} 条）`, '先在队列里的会被跳过，不会重复排')
    }

    case 'jobs:shuffle-dates': {
      const count = lab.shufflePostedAt(handle, 5)
      return ok(`打乱了 ${count} 条岗位的发布时间`, '散到最近 7 天内，用来看排序与「N 天前」的显示')
    }

    /* -------------------------------------------------------------- 匹配 */

    case 'match:run': {
      nudgeMatching()
      return ok('已请求一轮后台匹配', '结果是异步的，等几秒看岗位池的匹配度列与侧栏角标')
    }

    case 'match:clear': {
      const removed = lab.clearScores(handle)
      nudgeMatching()
      return ok(`清空 ${removed} 条匹配分数`, '后台匹配会在下一轮重新补算')
    }

    /* -------------------------------------------------------------- 简历 */

    case 'resume:clear': {
      const removed = lab.clearResumeAnalyses(handle)
      return removed > 0
        ? ok(`清空 ${removed} 份简历分析`, '档案卡与预览弹窗会退回标注「示例数据」的种子内容')
        : fail('本来就没有简历分析结果')
    }

    case 'resume:fake': {
      const candidateId = lab.activeCandidateId(handle)
      if (!candidateId) return fail('没有当前求职者')
      saveResumeAnalysis(handle, fakeAnalysis(candidateId))
      return ok('已写入一份示例分析（5 条事实 / 4 项技能 / 2 个方向）', '不调用模型，用来核对展示：项目挂在经历下、技能按类别分组、方向带置信度')
    }

    /* ---------------------------------------------------------- 数据与窗口 */

    case 'data:bump': {
      bumpRevision(handle)
      return ok('版本号已自增，广播也推了一次', '主窗口应当重读一次库；没反应就说明 broadcast 断了')
    }

    case 'data:reset': {
      // 走产品自己的重置：清业务表 + 重灌种子 + 广播
      await store().reset({ page: 'jobs' })
      nudgeMatching()
      return ok('已清空全部业务数据并重灌种子', '渠道配置、档案、投递全部回到初始状态')
    }

    case 'sql:open': {
      ctx.openSqlLog()
      return ok('已打开 SQL 日志窗口', '刚才这些动作发出的语句都在里面，带参数')
    }

    case 'window:new': {
      ctx.openWindow()
      return ok('已再开一个主界面窗口', '两个窗口都订阅了同一个广播，任一窗口里操作，另一个也会跟着刷新')
    }

    default:
      return fail(`未知动作：${action}`)
  }
}

/** 面板顶部的统计；动作执行后会再取一次 */
export function readState(): lab.TestLabStats {
  return lab.readStats(localHandle(), databaseTarget().file)
}
