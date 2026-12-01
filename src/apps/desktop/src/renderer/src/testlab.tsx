import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@/index.css'

/**
 * 测试面板的前端。
 *
 * 只有中文：这是开发期工具，不进正式包（`testlab.html` 与这个入口只在
 * `__TESTLAB__` 为真时才出现在构建输入里），也就不必为它维护第二套文案。
 *
 * 面板不复制任何业务逻辑——按钮只发一个动作 id，实现在主进程，
 * 尽量调用产品自己的函数（采集器、解析队列、匹配引擎、落库服务）。
 * 这里唯一自有的东西是「动作清单」和结果日志：动作 id 与主进程 `switch`
 * 的分支一一对应，写错会立刻收到「未知动作」而不是静默失败。
 */

type Stats = {
  dbFile: string
  revision: number
  jobs: number
  jobsToday: number
  raws: number
  analyzed: number
  inFlight: number
  failed: number
  scores: number
  resumes: number
  unread: number
}

type RunResult = { ok: boolean; message: string; detail?: string }

declare global {
  interface Window {
    testlab: {
      state: () => Promise<Stats>
      run: (action: string) => Promise<RunResult>
    }
  }
}

type Action = {
  id: string
  label: string
  hint: string
  /** 会删数据：第一次点击只进入确认态 */
  danger?: boolean
}

const GROUPS: { title: string; actions: Action[] }[] = [
  {
    title: '采集',
    actions: [
      {
        id: 'source:fetch',
        label: '拉取 V2EX 岗位',
        hint: '真实跑一轮采集：列表 → 详情 → 归一化 → 入库。十几秒；期间主窗口列表不动（入库是单事务），跑完一起出现。'
      },
      {
        id: 'source:reset-cursor',
        label: '重置 V2EX 游标',
        hint: '只把游标退回起点，不动已有数据。下一轮从最早的帖子重扫，用来复现「首轮全量」。'
      },
      {
        id: 'source:clear',
        label: '清空 V2EX 数据',
        hint: '删该渠道的岗位与原文并退回游标，等于从零重来。',
        danger: true
      }
    ]
  },
  {
    title: '岗位',
    actions: [
      {
        id: 'jobs:clear-today',
        label: '清空今天新增的岗位',
        hint: '按入库时间删今天发现的那批，关联的分数、收藏、解析记录、投递一起级联删除。想再抓回来得先重置游标。',
        danger: true
      },
      {
        id: 'jobs:analyze-some',
        label: '解析 3 条岗位',
        hint: '入队 3 条还没解析过的，串行执行。列表上的徽标会逐条从「排队中」变成「已解析」，不是一起变。'
      },
      {
        id: 'jobs:fail-one',
        label: '制造一条解析失败',
        hint: '把一条未解析的岗位直接标成失败，用来看失败态的样式与错误文案。'
      },
      {
        id: 'jobs:reanalyze-all',
        label: '重跑全部已解析',
        hint: '换引擎之后要重算的就是这批；已在队列里的会跳过，不会重复排。'
      },
      {
        id: 'jobs:shuffle-dates',
        label: '打乱 5 条发布时间',
        hint: '散到最近 7 天内，验证列表排序、「N 天前」和日期分组。'
      },
      {
        id: 'jobs:clear-all',
        label: '清空全部岗位',
        hint: '只删岗位，渠道与求职者档案保留。',
        danger: true
      }
    ]
  },
  {
    title: '匹配',
    actions: [
      {
        id: 'match:run',
        label: '立即跑一轮匹配',
        hint: '不等定时器，直接请求一轮。结果是异步的，等几秒看岗位池的匹配度列与侧栏角标。'
      },
      {
        id: 'match:clear',
        label: '清空匹配分数',
        hint: '岗位回到「待匹配」状态，后台下一轮会重新补算。',
        danger: true
      }
    ]
  },
  {
    title: '简历',
    actions: [
      {
        id: 'resume:fake',
        label: '写入一份示例分析',
        hint: '不调模型，直接落一份结构化结果。用来核对展示分支：真相分开、项目挂在经历下、技能按类别分组、方向带置信度。'
      },
      {
        id: 'resume:clear',
        label: '清空简历分析',
        hint: '档案卡与预览弹窗退回标注「示例数据」的种子内容。',
        danger: true
      }
    ]
  },
  {
    title: '数据与窗口',
    actions: [
      {
        id: 'data:bump',
        label: '只推一次版本号',
        hint: '不改数据，只让版本号 +1。主窗口应当重读一次；没反应说明广播链路断了。'
      },
      {
        id: 'window:new',
        label: '再开一个主窗口',
        hint: '两个窗口订阅同一个广播，在任一窗口里操作，另一个也会跟着刷新。'
      },
      {
        id: 'sql:open',
        label: '打开 SQL 日志',
        hint: '刚才这些动作发出的语句都在里面，带参数，可以核对到底改了什么。'
      },
      {
        id: 'data:reset',
        label: '清空全部业务数据',
        hint: '清业务表并重灌种子：渠道、档案、投递全部回到初始状态，模型配置保留。',
        danger: true
      }
    ]
  }
]

const STAT_FIELDS: { key: keyof Stats; label: string }[] = [
  { key: 'jobs', label: '岗位' },
  { key: 'jobsToday', label: '今日新增' },
  { key: 'analyzed', label: '已解析' },
  { key: 'inFlight', label: '解析中' },
  { key: 'failed', label: '解析失败' },
  { key: 'scores', label: '匹配分数' },
  { key: 'resumes', label: '简历分析' },
  { key: 'raws', label: '证据原文' },
  { key: 'unread', label: '未读消息' },
  { key: 'revision', label: '数据版本' }
]

const clock = (at: number): string => {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

type LogEntry = { seq: number; at: number; label: string; result: RunResult }

function TestLabApp() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const seq = useRef(0)
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = useCallback(async () => {
    try {
      setStats(await window.testlab.state())
    } catch {
      /* 主进程还没注册通道时保持上一份，不必报错 */
    }
  }, [])

  useEffect(() => {
    void refresh()
    // 主窗口里做的事也会改数字，定时拉一次比订阅更简单；
    // 面板只在开发时开，这点轮询没有成本
    const timer = setInterval(() => {
      if (!busy) void refresh()
    }, 1500)
    return () => clearInterval(timer)
  }, [refresh, busy])

  useEffect(
    () => () => {
      if (confirmTimer.current) clearTimeout(confirmTimer.current)
    },
    []
  )

  const run = async (action: Action) => {
    // 会删数据的动作点一次只进确认态：这类按钮挨得近，误触代价太大
    if (action.danger && confirming !== action.id) {
      setConfirming(action.id)
      if (confirmTimer.current) clearTimeout(confirmTimer.current)
      confirmTimer.current = setTimeout(() => setConfirming(null), 4000)
      return
    }

    setConfirming(null)
    setBusy(action.id)
    try {
      const result = await window.testlab.run(action.id)
      seq.current += 1
      setLogs((prev) =>
        [{ seq: seq.current, at: Date.now(), label: action.label, result }, ...prev].slice(0, 40)
      )
    } catch (error) {
      seq.current += 1
      setLogs((prev) =>
        [
          {
            seq: seq.current,
            at: Date.now(),
            label: action.label,
            result: { ok: false, message: error instanceof Error ? error.message : String(error) }
          },
          ...prev
        ].slice(0, 40)
      )
    } finally {
      setBusy(null)
      // 动作改的是库里的东西，统计要自己重取一次——主窗口靠广播，这里靠主动读
      void refresh()
    }
  }

  return (
    <div className="flex h-screen flex-col bg-bg text-fg">
      <header className="drag win-inset flex h-11 shrink-0 items-center gap-3 border-b border-line px-4">
        <span className="text-[12.5px] font-medium">测试面板</span>
        <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10px] text-warning">
          仅开发构建
        </span>
        <span className="truncate text-[10.5px] text-fg-subtle" title={stats?.dbFile ?? ''}>
          {stats?.dbFile ?? ''}
        </span>
        <button
          type="button"
          className="no-drag ml-auto shrink-0 rounded-md border border-line bg-surface-2 px-2 py-1 text-[10.5px] text-fg-muted transition-colors hover:text-fg"
          onClick={() => void refresh()}
        >
          刷新统计
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="grid grid-cols-2 gap-2 px-4 pt-3 sm:grid-cols-3 md:grid-cols-5">
          {STAT_FIELDS.map((field) => (
            <div
              key={field.key}
              className="rounded-md border border-line bg-surface-2 px-2.5 py-1.5"
            >
              <div className="text-[10px] text-fg-subtle">{field.label}</div>
              <div className="tnum text-[15px] leading-tight text-fg">
                {stats ? stats[field.key] : '—'}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-4 px-4 py-4">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h2 className="mb-1.5 text-[11px] font-medium tracking-wide text-fg-muted">
                {group.title}
              </h2>
              <div className="space-y-1.5">
                {group.actions.map((action) => {
                  const isBusy = busy === action.id
                  const waiting = confirming === action.id
                  return (
                    <div
                      key={action.id}
                      className="flex flex-col gap-1 rounded-md border border-line bg-surface px-2.5 py-2 md:flex-row md:items-start md:gap-3"
                    >
                      <button
                        type="button"
                        data-action={action.id}
                        disabled={!!busy}
                        onClick={() => void run(action)}
                        className={[
                          'w-fit shrink-0 rounded-md border px-2 py-1 text-left text-[11px] transition-colors md:w-[148px]',
                          'disabled:cursor-not-allowed disabled:opacity-50',
                          waiting
                            ? 'border-danger bg-danger/15 text-danger'
                            : action.danger
                              ? 'border-line bg-surface-2 text-fg-muted hover:border-danger/60 hover:text-danger'
                              : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
                        ].join(' ')}
                      >
                        {isBusy ? '执行中…' : waiting ? '再点一次确认' : action.label}
                      </button>
                      <p className="min-w-0 flex-1 text-[10.5px] leading-[1.6] text-fg-subtle">
                        {action.hint}
                      </p>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      </div>

      <footer className="shrink-0 border-t border-line">
        <div className="flex h-7 items-center gap-2 px-4 text-[10.5px] text-fg-subtle">
          <span>动作结果</span>
          {logs.length > 0 ? (
            <button
              type="button"
              className="ml-auto rounded px-1.5 py-0.5 transition-colors hover:text-fg"
              onClick={() => setLogs([])}
            >
              清空
            </button>
          ) : null}
        </div>
        <div className="max-h-[132px] min-h-[52px] overflow-y-auto border-t border-line">
          {logs.length === 0 ? (
            <p className="px-4 py-3 text-[10.5px] text-fg-subtle">
              还没有执行过动作。点左边的按钮，结果会按时间倒序出现在这里。
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {logs.map((entry) => (
                <li key={entry.seq} className="flex items-start gap-3 px-4 py-1.5">
                  <span className="tnum shrink-0 pt-px text-[10px] text-fg-subtle">
                    {clock(entry.at)}
                  </span>
                  <span
                    className={[
                      'shrink-0 text-[10px]',
                      entry.result.ok ? 'text-success' : 'text-danger'
                    ].join(' ')}
                  >
                    {entry.result.ok ? '成功' : '失败'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] text-fg-muted">
                      {entry.label}
                      <span className="text-fg"> · {entry.result.message}</span>
                    </div>
                    {entry.result.detail ? (
                      <div className="whitespace-pre-wrap text-[10px] leading-[1.5] text-fg-subtle">
                        {entry.result.detail}
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </footer>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<TestLabApp />)
