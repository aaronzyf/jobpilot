import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type {
  AppSnapshot,
  AuthStatus,
  ApplicationStatus,
  CandidateDraft,
  CandidateProfilePatch,
  InterviewStatus,
  JobView,
  JobRoleOption,
  LlmSettings,
  CandidateView,
  ConversationView,
  LoadResult,
  MatchRunView,
  ResumeAnalysis,
  ResumeAnalyzeOutcome,
  ResumeView,
  SidebarSnapshot,
  SourceConfigValues,
  SourceRefreshResult,
  ViewQuery,
  ViewSnapshot
} from '@core'
import { useI18n } from '@/i18n'
import type { NavKey } from '@/lib/nav'
import { dbService } from '@/services/db'
import { ipc } from '@/services/ipc'
import { jobsService } from '@/services/jobs'
import { subscribeMatchRuns } from '@/services/matching'
import { resumeService } from '@/services/resume'

type ToastTone = 'default' | 'success' | 'warning' | 'danger'

interface Toast {
  id: number
  text: string
  tone: ToastTone
}

const EMPTY_SIDEBAR: SidebarSnapshot = {
  candidates: [],
  sources: [],
  activeCandidateId: '',
  unreadTotal: 0,
  pendingInterviews: 0,
  pendingApply: 0,
  pendingConfirm: 0,
  matchRuns: {},
  revision: 0
}

/**
 * 全新空库里一个档案都没有。UI 各处只依赖 candidate.id 做比较，
 * 用一个 id 为空串的占位档案顶上，让空状态也能进入主界面；
 * 真实档案一旦出现就会立刻替换掉它。
 */
const EMPTY_CANDIDATE: CandidateView = {
  id: '',
  name: '',
  headline: '',
  years: 0,
  location: '',
  hue: 0,
  resumeFile: '',
  resumeUpdatedAt: '',
  resumePages: 0,
  hasAnalysis: false,
  email: '',
  smtp: null,
  pop3: null,
  note: '',
  languages: [],
  thresholds: { auto: 0, reject: 0 },
  dailyCap: 0,
  enabled: false,
  stats: { applied: 0, replied: 0, pending: 0, interview: 0 },
  resumeFacts: { projects: 0, experiences: 0, skills: 0 }
}

const EMPTY_VIEW: ViewSnapshot = {
  jobs: [],
  applications: [],
  conversations: [],
  interviews: [],
  savedViews: [],
  llmUsage: [],
  metrics: { trend: [], commTrend: [], hourly: [] },
  jobRoles: []
}

/** 只有页面真正用到的字段留在 AppState，页面不必知道数据分两次回来 */
interface AppState {
  ready: boolean
  error: string | null

  /** 内置服务登录态，登录浮层结束后由主进程事件同步 */
  auth: AuthStatus
  /** 模型配置：顶栏据此决定显示账号面板还是自带模型指示器 */
  llmSettings: LlmSettings
  page: NavKey
  go: (page: NavKey, jobId?: string, convId?: string) => void
  focusJobId: string | null
  clearFocusJob: () => void
  focusConvId: string | null
  /** 从侧栏小按钮进入档案配置时，携带目标档案 id 与初始分组 */
  focusCandidateId: string | null
  focusCandidateSection: string | null
  clearFocusCandidate: () => void
  openCandidateConfig: (id: string, section?: string) => void
  /** 引导弹窗直达设置页某个分组 */
  focusSettingsSection: string | null
  clearSettingsSection: () => void
  openSettingsSection: (section: string) => void

  // ---------------------------------------------------------------- 数据
  jobs: JobView[]
  /** 岗位方向筛选项：从当前求职者简历的求职意向提取，带命中数 */
  jobRoles: JobRoleOption[]
  /** 岗位池相关度过滤的实际生效情况；未生效说明简历里没抽出可用搜索词 */
  jobScope: { applied: boolean; words: number } | null
  candidates: CandidateView[]
  applications: AppSnapshot['applications']
  sources: AppSnapshot['sources']
  conversations: AppSnapshot['conversations']
  interviews: AppSnapshot['interviews']
  savedViews: AppSnapshot['savedViews']
  llmUsage: AppSnapshot['llmUsage']
  metrics: AppSnapshot['metrics']
  /** 列表页筛选命中的 id；null 表示当前页没有下发筛选，不收窄 */
  filterIds: string[] | null

  /** 侧栏角标直接取全库统计，不受当前页筛选影响 */
  unreadTotal: number
  pendingInterviews: number
  pendingApply: number
  pendingConfirm: number

  candidateId: string
  candidate: CandidateView
  setCandidateId: (id: string) => void
  /** 后台匹配每轮摘要，按档案 id 索引 */
  matchRuns: SidebarSnapshot['matchRuns']
  setCandidateEnabled: (id: string, enabled: boolean) => void
  /** 保存档案配置：资料、阈值与邮件设置 */
  saveCandidateProfile: (id: string, patch: CandidateProfilePatch) => void
  /** 新建档案：成功返回新人 id（已自动切成当前档案），校验不过返回 null */
  createCandidate: (draft: CandidateDraft) => Promise<string | null>
  /** 读简历预览：点开才查库，返回 null 表示这份简历还没解析 */
  loadResume: (candidateId: string) => Promise<ResumeView | null>
  /** 读本机缓存的结构化分析结果；没上传过返回 null */
  loadResumeAnalysis: (candidateId: string) => Promise<ResumeAnalysis | null>
  /** 上传简历并分析：几十秒的长任务，成功后自动刷新当前页 */
  analyzeResume: (candidateId: string, force?: boolean) => Promise<ResumeAnalyzeOutcome>
  /** 读单个会话：面试详情切到沟通记录时才查库 */
  loadConversation: (conversationId: string) => Promise<ConversationView | null>
  /** 渠道配置：表单字段值按渠道声明读取与保存 */
  loadSourceConfig: (sourceId: string) => Promise<SourceConfigValues>
  saveSourceConfig: (sourceId: string, values: SourceConfigValues) => Promise<boolean>
  setSourceEnabled: (sourceId: string, enabled: boolean) => void
  /** 立即抓取渠道：返回本轮统计，随后自动刷新当前视图 */
  refreshSource: (sourceId?: string) => Promise<SourceRefreshResult | null>
  /** 岗位解析入队：只入队不等结果，状态由主进程推送后自动刷新 */
  analyzeJobs: (jobIds: string[]) => Promise<{ queued: number; skipped: number }>

  readIds: string[]
  markRead: (ids: string[]) => void
  markAllRead: () => void
  interviewStatus: Record<string, InterviewStatus>
  setInterviewStatus: (id: string, status: InterviewStatus) => void
  savedIds: string[]
  toggleSaved: (jobId: string) => void
  sendMessage: (conversationId: string, text: string) => void
  setApplicationStatus: (id: string, status: ApplicationStatus) => void
  resetData: () => void

  /** 页面上报自己的筛选条件；变化后自动重新查库 */
  setViewFilter: (patch: Partial<ViewQuery>) => void
  /** 手动重新读取当前页面 */
  refresh: () => void

  paletteOpen: boolean
  setPaletteOpen: (open: boolean) => void
  /** 弹提示。提示列表本身走单独的 context，见 useToasts */
  toast: (text: string, tone?: ToastTone) => void
}

const Ctx = createContext<AppState | null>(null)

/**
 * 提示列表单独一层 context。
 *
 * 放在 AppState 里会让每条提示都换掉整个应用的快照引用：弹一句「已复制」，
 * 岗位表、投递表这些读 useApp() 的页面全部跟着重算，长列表上肉眼可见。
 * 拆出来之后，提示变化只惊动真正渲染提示的那一个组件。
 */
const ToastCtx = createContext<Toast[]>([])

/** 只给提示组件用：拿到当前要显示的几条 */
export function useToasts(): Toast[] {
  return useContext(ToastCtx)
}

/** 未登录的初值：首帧就能渲染，不必等 auth:status 回来 */
const EMPTY_AUTH: AuthStatus = {
  signedIn: false,
  account: '',
  email: '',
  userId: null,
  emailVerified: false,
  plan: 'free'
}

/** 首帧按内置服务渲染；读到设备上的真实配置后会立刻替换 */
const EMPTY_LLM_SETTINGS: LlmSettings = {
  mode: 'built-in',
  activeCustomId: null,
  customConfigs: []
}

/** 筛选条件没变就不重复发 IPC，避免输入框每次渲染都触发查询 */
const sameQuery = (a: ViewQuery, b: ViewQuery): boolean =>
  a.page === b.page &&
  a.candidateId === b.candidateId &&
  a.tab === b.tab &&
  a.q === b.q &&
  a.scope === b.scope &&
  JSON.stringify(a.jobs ?? null) === JSON.stringify(b.jobs ?? null)

export function AppProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const [sidebar, setSidebar] = useState<SidebarSnapshot | null>(null)
  const [view, setView] = useState<ViewSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [auth, setAuth] = useState<AuthStatus>(EMPTY_AUTH)
  const [llmSettings, setLlmSettings] = useState<LlmSettings>(EMPTY_LLM_SETTINGS)
  const [page, setPage] = useState<NavKey>('dashboard')
  const [query, setQuery] = useState<ViewQuery>({ page: 'dashboard' })
  /** 同页重复进入或手动刷新时，靠它强制再读一次 */
  const [reloadKey, setReloadKey] = useState(0)
  const [focusJobId, setFocusJobId] = useState<string | null>(null)
  const [focusConvId, setFocusConvId] = useState<string | null>(null)
  const [focusCandidateId, setFocusCandidateId] = useState<string | null>(null)
  const [focusCandidateSection, setFocusCandidateSection] = useState<string | null>(null)
  const [focusSettingsSection, setFocusSettingsSection] = useState<string | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [matchRuns, setMatchRuns] = useState<Record<string, MatchRunView>>({})
  const seq = useRef(0)
  /**
   * 本地快照对应的数据版本号。
   *
   * 主进程推来的事件只跟它比较：自己发起的写操作已经把新快照带回来了，
   * 事件到达时版本号相同就跳过，不会出现「一次点击读两遍库」。
   */
  const revisionRef = useRef(0)
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const queryRef = useRef(query)
  queryRef.current = query

  /** 后台匹配不受页面读影响：主进程推一轮就更新一轮摘要 */
  useEffect(() => subscribeMatchRuns((runs) => setMatchRuns((prev) => ({ ...prev, ...runs }))), [])

  /**
   * 主进程说数据变了。
   *
   * 不认来源：界面上的写操作、渠道采集、后台匹配、简历分析与岗位解析
   * 最终都走同一条路。这里只做两件事——比版本号去重、合并同一批变更，
   * 然后让当前页重读一次。
   */
  useEffect(() => {
    const off = dbService.onChanged((revision) => {
      if (revision <= revisionRef.current) return
      if (reloadTimer.current) clearTimeout(reloadTimer.current)
      reloadTimer.current = setTimeout(() => {
        reloadTimer.current = null
        setReloadKey((k) => k + 1)
      }, 60)
    })
    return () => {
      off()
      if (reloadTimer.current) {
        clearTimeout(reloadTimer.current)
        reloadTimer.current = null
      }
    }
  }, [])

  /** 账号信息只由主进程维护：启动时读一次，登录或登出后重新读一次 */
  useEffect(() => {
    const reload = () => {
      void ipc
        .call('auth:status')
        .then(setAuth)
        .catch(() => setAuth(EMPTY_AUTH))
    }
    reload()
    // auth:done 是「用户做完了选择」，auth:changed 是「身份变了」：
    // 两者都只需重读一次本地快照，具体是什么状态由主进程说了算
    const offDone = ipc.on('auth:done', reload)
    const offChanged = ipc.on('auth:changed', setAuth)
    return () => {
      offDone()
      offChanged()
    }
  }, [])

  /**
   * 模型配置决定顶栏显示哪一种入口：内置服务看账号与额度，自带接口看配置名。
   * 只在启动时读一次，之后由主进程在保存时推 `llm:changed`；登录选完内置也会
   * 顺带改模式，所以这里也跟一次 `auth:done` 重读。
   */
  useEffect(() => {
    const reload = () => {
      void ipc
        .call('settings:get-llm')
        .then(setLlmSettings)
        .catch(() => setLlmSettings(EMPTY_LLM_SETTINGS))
    }
    reload()
    const offDone = ipc.on('auth:done', reload)
    const offChanged = ipc.on('llm:changed', setLlmSettings)
    return () => {
      offDone()
      offChanged()
    }
  }, [])

  // ------------------------------------------------------------ 按页读
  useEffect(() => {
    let alive = true
    setError(null)
    dbService
      .load(query)
      .then((result) => {
        if (!alive) return
        setSidebar(result.sidebar)
        setView(result.view)
        setMatchRuns(result.sidebar.matchRuns)
        revisionRef.current = result.sidebar.revision
        // 空库没有档案时 activeCandidateId 是空串：若照常写回会产生新对象，
        // 触发 effect 再次读库，形成无限循环而永远停在加载态。
        const activeId = result.sidebar.activeCandidateId
        setQuery((prev) => (prev.candidateId || !activeId ? prev : { ...prev, candidateId: activeId }))
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      alive = false
    }
  }, [query, reloadKey])

  /** 写操作统一入口：落库后回传「侧栏 + 当前页」，不做乐观拼接 */
  const apply = useCallback(async (run: (q: ViewQuery) => Promise<LoadResult | null>) => {
    try {
      const next = await run(queryRef.current)
      if (next) {
        setSidebar(next.sidebar)
        setView(next.view)
        revisionRef.current = next.sidebar.revision
      }
    } catch (e) {
      console.error('[db]', e)
    }
  }, [])

  const snapshotView = view ?? EMPTY_VIEW
  const snapshotSidebar = sidebar ?? EMPTY_SIDEBAR

  const go = useCallback((next: NavKey, jobId?: string, convId?: string) => {
    setPage(next)
    setFocusJobId(jobId ?? null)
    setFocusConvId(convId ?? null)
    // 用户中心与额度页不读业务数据，沿用当前数据切片即可
    if (next === 'membership' || next === 'account') return
    // 进页面就换一套查询条件，切页必然重新读库
    setQuery((prev) => ({
      ...prev,
      page: next,
      tab: undefined,
      q: undefined,
      scope: undefined,
      jobs: undefined
    }))
    // 清掉上一页的筛选命中集，避免它误伤新页面第一帧
    setView((prev) => (prev ? { ...prev, filterIds: undefined } : prev))
    setReloadKey((k) => k + 1)
  }, [])

  const clearFocusJob = useCallback(() => setFocusJobId(null), [])
  const clearFocusCandidate = useCallback(() => {
    setFocusCandidateId(null)
    setFocusCandidateSection(null)
  }, [])
  // 侧栏齿轮只弹配置框，不切换页面；弹窗由 Shell 统一渲染
  const openCandidateConfig = useCallback((id: string, section?: string) => {
    setFocusCandidateId(id)
    setFocusCandidateSection(section ?? null)
  }, [])
  const clearSettingsSection = useCallback(() => setFocusSettingsSection(null), [])
  const openSettingsSection = useCallback((section: string) => {
    setFocusSettingsSection(section)
    setPage('settings')
  }, [])

  const setViewFilter = useCallback((patch: Partial<ViewQuery>) => {
    setQuery((prev) => {
      const next = { ...prev, ...patch }
      return sameQuery(prev, next) ? prev : next
    })
  }, [])

  const refresh = useCallback(() => setReloadKey((k) => k + 1), [])

  /**
   * 上传并分析。
   *
   * 成功后刷新当前页：分析会回填档案抬头上的文件名与页数，
   * 不刷新的话列表里还是旧文件名，看起来像没生效。
   */
  const analyzeResume = useCallback(
    async (candidateId: string, force = false) => {
      const outcome = await resumeService.analyze(candidateId, force)
      if (outcome.ok) refresh()
      return outcome
    },
    [refresh]
  )

  const setCandidateId = useCallback(
    (id: string) => {
      setQuery((prev) => ({ ...prev, candidateId: id }))
      void apply((q) => dbService.setActiveCandidate(q, id))
    },
    [apply]
  )

  const setCandidateEnabled = useCallback(
    (id: string, enabled: boolean) => {
      void apply((q) => dbService.setCandidateEnabled(q, id, enabled))
    },
    [apply]
  )

  const saveCandidateProfile = useCallback(
    (id: string, patch: CandidateProfilePatch) => {
      void apply((q) => dbService.setCandidateProfile(q, id, patch))
    },
    [apply]
  )

  /**
   * 新建档案。
   *
   * 不用 apply：它只回写结果、不管新 id。这里要同时把查询条件里的 candidateId
   * 换成新人，否则后续刷新还挂在旧档案上，新建完看不见新人的岗位。
   */
  const createCandidate = useCallback(async (draft: CandidateDraft) => {
    try {
      const created = await dbService.createCandidate(queryRef.current, draft)
      if (!created) return null
      setSidebar(created.result.sidebar)
      setView(created.result.view)
      revisionRef.current = created.result.sidebar.revision
      setQuery((prev) => ({ ...prev, candidateId: created.id }))
      return created.id
    } catch (e) {
      console.error('[candidate]', e)
      return null
    }
  }, [])

  /** 简历预览按需读取：走统一数据服务，不直接碰 IPC */
  const loadResume = useCallback(
    (candidateId: string) => dbService.loadResume(candidateId),
    []
  )

  /** 结构化分析结果同样按需读，但它存在本机缓存里，不发网络请求 */
  const loadResumeAnalysis = useCallback(
    (candidateId: string) => resumeService.analysis(candidateId),
    []
  )

  /** 单个会话按需读取：只有切到面试详情的「沟通记录」时才走这里 */
  const loadConversation = useCallback(
    (conversationId: string) => dbService.loadConversation(conversationId),
    []
  )

  /** 渠道配置：打开表单才读，保存后回传侧栏与当前页 */
  const loadSourceConfig = useCallback(
    (sourceId: string) => dbService.getSourceConfig(sourceId),
    []
  )

  /** 渠道配置：保存走真实写库，返回是否成功，界面据此提示 */
  const saveSourceConfig = useCallback(
    async (sourceId: string, values: SourceConfigValues): Promise<boolean> => {
      try {
        const next = await dbService.saveSourceConfig(queryRef.current, sourceId, values)
        setSidebar(next.sidebar)
        setView(next.view)
        return true
      } catch (e) {
        console.error('[db]', e)
        return false
      }
    },
    []
  )

  const refreshSource = useCallback(
    async (sourceId?: string): Promise<SourceRefreshResult | null> => {
      try {
        const result = await dbService.refreshSource(sourceId)
        // 采集改的是岗位池与渠道状态，两者都可能出现在当前页，统一重读一次
        await apply((q) => dbService.load(q))
        return result
      } catch (e) {
        console.error('[source]', e)
        return null
      }
    },
    [apply]
  )

  /**
   * 岗位解析入队。
   *
   * 不等结果：解析在后台串行跑，每完成一条主进程就推一次版本号，
   * 列表上的状态自己跟着变。等它返回再刷新就成了「全跑完才更新」。
   */
  const analyzeJobs = useCallback((jobIds: string[]) => jobsService.analyze(jobIds), [])

  const setSourceEnabled = useCallback(
    (sourceId: string, enabled: boolean) => {
      void apply((q) => dbService.setSourceEnabled(q, sourceId, enabled))
    },
    [apply]
  )

  const markRead = useCallback(
    (ids: string[]) => {
      // 串行发：并发写同一批消息时，后返回的快照可能覆盖前一次的已读结果
      void ids.reduce<Promise<void>>(
        (chain, id) =>
          chain.then(() => apply((q) => dbService.markConversationRead(q, id))),
        Promise.resolve()
      )
    },
    [apply]
  )

  const markAllRead = useCallback(() => {
    void apply((q) => dbService.markAllRead(q))
  }, [apply])

  const setInterviewStatus = useCallback(
    (id: string, status: InterviewStatus) => {
      void apply((q) => dbService.setInterviewStatus(q, id, status))
    },
    [apply]
  )

  const toggleSaved = useCallback(
    (jobId: string) => {
      const saved = snapshotView.jobs.find((j) => j.id === jobId)?.saved ?? false
      void apply((q) => dbService.setJobSaved(q, jobId, !saved))
    },
    [apply, snapshotView.jobs]
  )

  const sendMessage = useCallback(
    (conversationId: string, text: string) => {
      void apply((q) => dbService.sendMessage(q, conversationId, text))
    },
    [apply]
  )

  const setApplicationStatus = useCallback(
    (id: string, status: ApplicationStatus) => {
      void apply((q) => dbService.setApplicationStatus(q, id, status))
    },
    [apply]
  )

  const resetData = useCallback(() => {
    void apply((q) => dbService.reset(q))
  }, [apply])

  const toast = useCallback((text: string, tone: ToastTone = 'default') => {
    const id = ++seq.current
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 2400)
  }, [])

  const effectiveCandidateId =
    snapshotSidebar.candidates.find((c) => c.id === query.candidateId)?.id ??
    snapshotSidebar.activeCandidateId ??
    snapshotSidebar.candidates[0]?.id ??
    ''

  const candidate =
    snapshotSidebar.candidates.find((c) => c.id === effectiveCandidateId) ??
    snapshotSidebar.candidates[0] ??
    EMPTY_CANDIDATE

  const readIds = useMemo(
    () => snapshotView.conversations.filter((c) => c.unread === 0).map((c) => c.id),
    [snapshotView.conversations]
  )

  const interviewStatus = useMemo(
    () =>
      Object.fromEntries(snapshotView.interviews.map((i) => [i.id, i.status])) as Record<
        string,
        InterviewStatus
      >,
    [snapshotView.interviews]
  )

  const savedIds = useMemo(
    () => snapshotView.jobs.filter((j) => j.saved).map((j) => j.id),
    [snapshotView.jobs]
  )

  const value = useMemo<AppState | null>(() => {
    if (!candidate) return null
    return {
      ready: sidebar !== null && view !== null,
      error,
      auth,
      llmSettings,
      page,
      go,
      focusJobId,
      clearFocusJob,
      focusConvId,
      focusCandidateId,
      focusCandidateSection,
      clearFocusCandidate,
      openCandidateConfig,
      focusSettingsSection,
      clearSettingsSection,
      openSettingsSection,
      jobs: snapshotView.jobs,
      jobRoles: snapshotView.jobRoles ?? [],
      jobScope: snapshotView.jobScope ?? null,
      candidates: snapshotSidebar.candidates,
      applications: snapshotView.applications,
      sources: snapshotSidebar.sources,
      conversations: snapshotView.conversations,
      interviews: snapshotView.interviews,
      savedViews: snapshotView.savedViews,
      llmUsage: snapshotView.llmUsage,
      metrics: snapshotView.metrics,
      filterIds: snapshotView.filterIds ?? null,
      unreadTotal: snapshotSidebar.unreadTotal,
      pendingInterviews: snapshotSidebar.pendingInterviews,
      pendingApply: snapshotSidebar.pendingApply,
      pendingConfirm: snapshotSidebar.pendingConfirm,
      candidateId: effectiveCandidateId,
      candidate,
      setCandidateId,
      matchRuns,
      setCandidateEnabled,
      saveCandidateProfile,
      createCandidate,
      loadResume,
      loadResumeAnalysis,
      analyzeResume,
      loadConversation,
      loadSourceConfig,
      saveSourceConfig,
      setSourceEnabled,
      refreshSource,
      analyzeJobs,
      readIds,
      markRead,
      markAllRead,
      interviewStatus,
      setInterviewStatus,
      savedIds,
      toggleSaved,
      sendMessage,
      setApplicationStatus,
      resetData,
      setViewFilter,
      refresh,
      paletteOpen,
      setPaletteOpen,
      toast
    }
  }, [
    sidebar,
    view,
    error,
    auth,
    llmSettings,
    matchRuns,
    page,
    go,
    focusJobId,
    clearFocusJob,
    focusConvId,
    focusCandidateId,
    focusCandidateSection,
    clearFocusCandidate,
    openCandidateConfig,
    focusSettingsSection,
    clearSettingsSection,
    openSettingsSection,
    snapshotView,
    snapshotSidebar,
    effectiveCandidateId,
    candidate,
    setCandidateId,
    setCandidateEnabled,
    saveCandidateProfile,
    loadResume,
    loadResumeAnalysis,
    analyzeResume,
    loadConversation,
    loadSourceConfig,
    saveSourceConfig,
    setSourceEnabled,
    analyzeJobs,
    readIds,
    markRead,
    markAllRead,
    interviewStatus,
    setInterviewStatus,
    savedIds,
    toggleSaved,
    sendMessage,
    setApplicationStatus,
    resetData,
    setViewFilter,
    refresh,
    paletteOpen,
    toast
  ])

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <div className="text-[13px] text-fg">{t('common.dbOpenFailed')}</div>
        <div className="max-w-[480px] font-mono text-[11px] leading-relaxed text-fg-subtle">
          {error}
        </div>
      </div>
    )
  }

  if (!value) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="flex items-center gap-2 text-[12px] text-fg-subtle">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
          {t('common.dbLoading')}
        </div>
      </div>
    )
  }

  return (
    <Ctx.Provider value={value}>
      <ToastCtx.Provider value={toasts}>{children}</ToastCtx.Provider>
    </Ctx.Provider>
  )
}

export function useApp(): AppState {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useApp 必须在 AppProvider 内使用')
  return ctx
}
