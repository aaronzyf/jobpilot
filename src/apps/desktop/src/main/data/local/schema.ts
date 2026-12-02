import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type {
  ApplicationStatus,
  CommStage,
  EmploymentType,
  InterviewFormat,
  InterviewRound,
  InterviewStatus,
  MessageDirection,
  RemoteType,
  Region,
  ResumeContact,
  ResumeDirection,
  ResumeEntryKind,
  ResumeFact,
  ResumeQuality,
  ResumeSkill,
  ResumeSkillGroup,
  SubmitChannel,
  Verdict,
  JobAnalysisResult,
  JobAnalysisStatus,
  ThrottleReason
} from '@core'

// 表结构即契约：列名 snake_case（给 SQL 看），TS 字段 camelCase（给代码看）。
// 时间一律存毫秒时间戳，不存「2 小时前」这类文案——文案是渲染层按语言现算的。

// ---------------------------------------------------------------- 求职者

export const candidates = sqliteTable('candidates', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  headline: text('headline').notNull(),
  years: integer('years').notNull(),
  location: text('location').notNull(),
  /** 头像色相。只是视觉参数，不参与业务判断 */
  hue: integer('hue').notNull(),
  email: text('email').notNull(),
  languages: text('languages', { mode: 'json' }).$type<string[]>().notNull(),
  /** R9：给匹配模型看的自然语言补充要求 */
  note: text('note').notNull(),
  thresholdAuto: integer('threshold_auto').notNull(),
  thresholdReject: integer('threshold_reject').notNull(),
  dailyCap: integer('daily_cap').notNull(),
  resumeFile: text('resume_file').notNull(),
  resumeUpdatedAt: integer('resume_updated_at', { mode: 'timestamp_ms' }).notNull(),
  resumePages: integer('resume_pages').notNull(),
  smtpHost: text('smtp_host'),
  smtpPort: integer('smtp_port'),
  smtpVerified: integer('smtp_verified', { mode: 'boolean' }).notNull().default(false),
  /** POP3 收信配置：用于拉取招聘方回复。host/port 为空表示未配置 */
  pop3Host: text('pop3_host'),
  pop3Port: integer('pop3_port'),
  pop3Enabled: integer('pop3_enabled', { mode: 'boolean' }).notNull().default(false),
  /** 简历事实库规模。真实实现里应来自 fact_base 表，这里先按求职者汇总 */
  factProjects: integer('fact_projects').notNull().default(0),
  factExperiences: integer('fact_experiences').notNull().default(0),
  factSkills: integer('fact_skills').notNull().default(0),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  /** 禁用后不参与后台匹配；历史分数与投递记录保留 */
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
})

// ---------------------------------------------------------------- 简历正文

/**
 * 简历解析结果。
 *
 * candidates 上的 resume_file / resume_pages 只是「这份简历叫什么、几页」，
 * 这里存的是解析出来的内容本身：个人简介、求职意向、技术栈分组与时间线。
 * 两者按 candidate_id 一一对应，档案换简历就整份替换。
 */
export const resumeDocuments = sqliteTable(
  'resume_documents',
  {
    candidateId: text('candidate_id')
      .primaryKey()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    /** 个人简介 */
    profile: text('profile').notNull().default(''),
    /** 求职意向 */
    intent: text('intent').notNull().default(''),
    /** 技术栈分组 */
    skills: text('skills', { mode: 'json' }).$type<ResumeSkillGroup[]>().notNull(),
    /** 联系方式：电话、Telegram、主页 */
    contact: text('contact', { mode: 'json' }).$type<ResumeContact>().notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [index('idx_resume_docs_candidate').on(t.candidateId)]
)

/** 简历时间线：工作经历、项目、教育背景 */
export const resumeItems = sqliteTable(
  'resume_items',
  {
    id: text('id').primaryKey(),
    candidateId: text('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<ResumeEntryKind>().notNull(),
    /** 公司 / 项目 / 学校 */
    title: text('title').notNull(),
    /** 职位 */
    subtitle: text('subtitle').notNull().default(''),
    /** 时间区间，如 2024.01 – 2025.04 */
    period: text('period').notNull().default(''),
    /** 技术栈 */
    stack: text('stack').notNull().default(''),
    /** 要点，逐条列出 */
    highlights: text('highlights', { mode: 'json' }).$type<string[]>().notNull(),
    position: integer('position').notNull().default(0)
  },
  (t) => [index('idx_resume_items_candidate').on(t.candidateId, t.position)]
)

// ---------------------------------------------------------------- 简历分析

/**
 * 服务端简历分析的本地快照。
 *
 * 真源在服务端（`biz` 下的四层表），这里只存一份投影，原因有两个：
 * 一是离线时预览还能看，二是每次打开弹窗不必再打一次网络。
 *
 * 与上面的 `resume_documents` / `resume_items` 并存而不是替换：那两张表存的是
 * 早期直接写在种子里的展示数据，用来保住示例档案的预览；有真实分析时以本表为准。
 * 两份数据不合并——一个是示例，一个是真实结论，混在一起没法判断哪条可信。
 */
export const resumeAnalyses = sqliteTable(
  'resume_analyses',
  {
    candidateId: text('candidate_id')
      .primaryKey()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    /** 服务端文档 id：重拉与回查都用它 */
    documentId: text('document_id').notNull(),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull().default(''),
    sizeBytes: integer('size_bytes').notNull().default(0),
    pageCount: integer('page_count').notNull().default(0),
    charCount: integer('char_count').notNull().default(0),
    /** 形如 pdfjs/1；换解析器后可据此判断要不要重抽 */
    parser: text('parser').notNull().default(''),
    model: text('model'),
    summary: text('summary').notNull().default(''),
    quality: text('quality', { mode: 'json' }).$type<ResumeQuality>().notNull(),
    facts: text('facts', { mode: 'json' }).$type<ResumeFact[]>().notNull(),
    skills: text('skills', { mode: 'json' }).$type<ResumeSkill[]>().notNull(),
    directions: text('directions', { mode: 'json' }).$type<ResumeDirection[]>().notNull(),
    /** 服务端完成抽取的时刻，ISO 字符串 */
    extractedAt: text('extracted_at').notNull(),
    syncedAt: integer('synced_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [index('idx_resume_analyses_doc').on(t.documentId)]
)

// ---------------------------------------------------------------- 渠道

export const sources = sqliteTable('sources', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  region: text('region').$type<Region>().notNull(),
  intervalMin: integer('interval_min').notNull(),
  lastRunAt: integer('last_run_at', { mode: 'timestamp_ms' }),
  nextRunAt: integer('next_run_at', { mode: 'timestamp_ms' }),
  foundCount: integer('found_count').notNull().default(0),
  state: text('state').$type<'ok' | 'running' | 'error' | 'paused'>().notNull().default('ok'),
  auth: text('auth')
    .$type<'password' | 'cookie' | 'connection' | 'none'>()
    .notNull()
    .default('none'),
  account: text('account').notNull().default(''),
  /** 能力声明。列表/详情/投递方式由适配器上报，UI 只读 */
  capabilities: text('capabilities', { mode: 'json' }).$type<string[]>().notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  sort: integer('sort').notNull().default(0),
  /**
   * 抓取游标：该渠道已见过的最大 external_id。
   *
   * 与 lastRunAt 分开存：断点续爬要靠「上次看到哪一条」，而不是「上次什么时候跑的」。
   * 时间戳无法区分「这一轮没新帖」和「这一轮漏了帖」。
   */
  cursor: text('cursor'),
  /**
   * 冷却截止时刻：这段时间内任何刷新都不出网。
   *
   * 与 nextRunAt 分开存，两者语义完全不同：nextRunAt 是「计划下次何时跑」，
   * 由用户设的频率推出来；cooldownUntil 是「不许跑」，由站点限流或连续失败推出来。
   * 混用一个字段会让界面把「被限流锁住 4 小时」显示成「计划 4 小时后刷新」，
   * 用户以为等一会儿就会自动跑，其实是撞了墙。
   */
  cooldownUntil: integer('cooldown_until', { mode: 'timestamp_ms' }),
  /** 冷却成因：区分「站点让等」和「我们在退避」，前者只能等，后者值得查日志 */
  cooldownReason: text('cooldown_reason').$type<ThrottleReason>(),
  /** 连续失败次数。成功清零，退避时长按它取 2 的幂 */
  failStreak: integer('fail_streak').notNull().default(0)
})

/**
 * 渠道原文（证据层）。
 *
 * 与 jobs 分开的核心理由：抽取规则一定会改，原文却不可重建——帖子会被编辑、被删、
 * 会被作者关闭。先落原文再落抽取产物，规则升级时可以对着原文重跑，不必重新抓；
 * 抓不到了也还能复盘「当时这条信息是怎么被理解成那个岗位的」。
 *
 * 主键用 (source_id, external_id)：这是渠道内的唯一标识，与 jobs 的去重键一致。
 */
export const rawPosts = sqliteTable(
  'raw_posts',
  {
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    url: text('url').notNull().default(''),
    title: text('title').notNull().default(''),
    body: text('body').notNull().default(''),
    fetchedAt: integer('fetched_at', { mode: 'timestamp_ms' }).notNull(),
    /** 最近一次从这个原文抽取出岗位的时间；重跑抽取时据此判断是否需要更新 */
    extractedAt: integer('extracted_at', { mode: 'timestamp_ms' })
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.externalId] })]
)

// ---------------------------------------------------------------- 岗位（池）

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    /** 渠道内的原始 ID，投递幂等键的一部分 */
    externalId: text('external_id'),
    company: text('company').notNull(),
    companyHue: integer('company_hue').notNull().default(220),
    title: text('title').notNull(),
    city: text('city').notNull(),
    country: text('country').notNull(),
    workMode: text('work_mode').$type<RemoteType>().notNull(),
    employmentType: text('employment_type').$type<EmploymentType>().notNull(),
    salaryText: text('salary_text').notNull(),
    salaryMin: integer('salary_min'),
    salaryMax: integer('salary_max'),
    salaryCurrency: text('salary_currency'),
    region: text('region').$type<Region>().notNull(),
    submitChannel: text('submit_channel').$type<SubmitChannel>().notNull(),
    postedAt: integer('posted_at', { mode: 'timestamp_ms' }).notNull(),
    /** 抓取入库时间。与 postedAt 分开：渠道发布时间可能早于我们发现它的时间 */
    discoveredAt: integer('discovered_at', { mode: 'timestamp_ms' }).notNull(),
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull(),
    jdSummary: text('jd_summary').notNull(),
    responsibilities: text('responsibilities', { mode: 'json' }).$type<string[]>().notNull(),
    requirements: text('requirements', { mode: 'json' }).$type<string[]>().notNull(),
    contactEmail: text('contact_email'),
    subjectRuleRaw: text('subject_rule_raw'),
    subjectRuleTemplate: text('subject_rule_template'),
    subjectRuleExample: text('subject_rule_example'),
    companySize: text('company_size').notNull().default(''),
    companyStage: text('company_stage').notNull().default(''),
    companyIndustry: text('company_industry').notNull().default(''),
    companyVisa: integer('company_visa', { mode: 'boolean' }).notNull().default(false),
    applicants: integer('applicants').notNull().default(0),
    status: text('status').$type<'open' | 'closed'>().notNull().default('open'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [
    index('idx_jobs_posted_at').on(t.postedAt),
    index('idx_jobs_source').on(t.sourceId),
    index('idx_jobs_company').on(t.company),
    // 采集去重键：同一渠道的同一条帖子只能有一行。external_id 为空的旧种子数据
    // 不受约束（SQLite 的唯一索引不比较 NULL），正好给没有渠道 id 的样本留了口子。
    uniqueIndex('idx_jobs_source_external').on(t.sourceId, t.externalId)
  ]
)

/**
 * 岗位 × 求职者 的匹配结果（R6：岗位池全局共享，分数按求职者分开存）。
 * 判定理由与缺口都相对这位求职者，所以放这里而不是 jobs。
 */
export const jobScores = sqliteTable(
  'job_scores',
  {
    jobId: text('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    candidateId: text('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    score: integer('score').notNull(),
    verdict: text('verdict').$type<Verdict>().notNull(),
    reasons: text('reasons', { mode: 'json' })
      .$type<{ label: string; weight: number; detail: string }[]>()
      .notNull(),
    gaps: text('gaps', { mode: 'json' }).$type<string[]>().notNull(),
    /**
     * 模型为这个岗位起的展示标题（相对这份简历）。
     *
     * 存在这里而不是 `jobs`：标题是「这份简历 × 这个岗位」的产物，同一个岗位
     * 对另一个人该叫什么并不一样；`jobs.title` 是渠道原文，不能改也不该改。
     * 空串表示没有（本地估算、或模型没给），读模型据此退回原文标题。
     */
    displayTitle: text('display_title').notNull().default(''),
    model: text('model').notNull().default(''),
    scoredAt: integer('scored_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [
    primaryKey({ columns: [t.jobId, t.candidateId] }),
    index('idx_scores_candidate').on(t.candidateId)
  ]
)

/**
 * 岗位解析（JD 结构化）的状态与产出。
 *
 * 与 `job_scores` 分开：分数是「某份简历 × 某个岗位」的相对判断，换人要重算；
 * 解析是对岗位本身的一次性拆解，谁来看都一样。拆开后解析可以复用到匹配、
 * 筛选、邮件主题规则等多处，不必每次都重新跑一遍模型。
 *
 * 没用上解析的岗位在这里没有行——「没有行」就是「还没解析」，
 * 不再拿一个 idle 字符串占位，省掉一处可能与真实状态不一致的默认值。
 */
export const jobAnalyses = sqliteTable(
  'job_analyses',
  {
    jobId: text('job_id')
      .primaryKey()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    status: text('status').$type<JobAnalysisStatus>().notNull(),
    /** 产出引擎；换实现后可据此判断要不要重跑 */
    engine: text('engine').notNull().default(''),
    result: text('result', { mode: 'json' }).$type<JobAnalysisResult | null>(),
    error: text('error'),
    queuedAt: integer('queued_at', { mode: 'timestamp_ms' }).notNull(),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' })
  },
  (t) => [index('idx_job_analyses_status').on(t.status)]
)

/**
 * 后台匹配的运行摘要。每位启用档案一行，记录最近一轮扫了多少岗位、补了几条分数。
 * 禁用档案不再刷新这里，旧记录保留供回看。
 */
export const matchRuns = sqliteTable('match_runs', {
  candidateId: text('candidate_id')
    .primaryKey()
    .references(() => candidates.id, { onDelete: 'cascade' }),
  scanned: integer('scanned').notNull().default(0),
  added: integer('added').notNull().default(0),
  at: integer('at', { mode: 'timestamp_ms' }).notNull()
})

/** 岗位收藏。属于「这个人想留着看」的动作，与打分解耦 */
export const jobBookmarks = sqliteTable('job_bookmarks', {
  jobId: text('job_id')
    .primaryKey()
    .references(() => jobs.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull()
})

// ---------------------------------------------------------------- 投递

export const applications = sqliteTable(
  'applications',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    candidateId: text('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    channel: text('channel').$type<SubmitChannel>().notNull(),
    status: text('status').$type<ApplicationStatus>().notNull(),
    /** 投递动作发生的时间；草稿态时为最后一次变更时间 */
    submittedAt: integer('submitted_at', { mode: 'timestamp_ms' }).notNull(),
    score: integer('score').notNull(),
    /** 简历快照标识：文件名 + 版本。真实实现应存 PDF 的 hash */
    resumeSnapshot: text('resume_snapshot').notNull(),
    toEmail: text('to_email'),
    subject: text('subject'),
    body: text('body'),
    subjectRuleOk: integer('subject_rule_ok', { mode: 'boolean' }),
    error: text('error'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [
    index('idx_apps_candidate').on(t.candidateId),
    index('idx_apps_status').on(t.status),
    index('idx_apps_submitted').on(t.submittedAt)
  ]
)

/** 投递过程留痕：探测通道、填表、发送、收到回复…… 一条一个时间点 */
export const applicationLogs = sqliteTable(
  'application_logs',
  {
    id: text('id').primaryKey(),
    applicationId: text('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
    label: text('label').notNull(),
    detail: text('detail').notNull()
  },
  (t) => [index('idx_app_logs_app').on(t.applicationId, t.seq)]
)

// ---------------------------------------------------------------- 沟通（R12）

export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    candidateId: text('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    peerName: text('peer_name').notNull(),
    peerTitle: text('peer_title').notNull(),
    stage: text('stage').$type<CommStage>().notNull(),
    /** 冗余的排序键：列表按最近一条消息倒序，不必每行都去聚合 messages */
    lastMessageAt: integer('last_message_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [index('idx_conv_candidate').on(t.candidateId)]
)

/**
 * 消息。未读数不落库：由 read_at IS NULL 且 dir='in' 现算，
 * 否则「已读」要同时改两处，很容易对不上。
 */
export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
    dir: text('dir').$type<MessageDirection>().notNull(),
    text: text('text').notNull(),
    readAt: integer('read_at', { mode: 'timestamp_ms' })
  },
  (t) => [index('idx_msg_conv').on(t.conversationId, t.seq)]
)

// ---------------------------------------------------------------- 面试邀约（R13）

export const interviews = sqliteTable(
  'interviews',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    candidateId: text('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    /** 平台没有对话时为空 */
    conversationId: text('conversation_id').references(() => conversations.id, {
      onDelete: 'set null'
    }),
    round: text('round').$type<InterviewRound>().notNull(),
    roundIndex: integer('round_index').notNull(),
    roundTotal: integer('round_total').notNull(),
    status: text('status').$type<InterviewStatus>().notNull(),
    startsAt: integer('starts_at', { mode: 'timestamp_ms' }).notNull(),
    /** 结束时间由 startsAt + durationMin 推出，不单独存，避免两者打架 */
    durationMin: integer('duration_min').notNull(),
    format: text('format').$type<InterviewFormat>().notNull(),
    place: text('place').notNull(),
    invitedAt: integer('invited_at', { mode: 'timestamp_ms' }).notNull(),
    replyBy: integer('reply_by', { mode: 'timestamp_ms' }),
    note: text('note').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [
    index('idx_itv_starts').on(t.startsAt),
    index('idx_itv_candidate').on(t.candidateId)
  ]
)

export const interviewInterviewers = sqliteTable(
  'interview_interviewers',
  {
    id: text('id').primaryKey(),
    interviewId: text('interview_id')
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    name: text('name').notNull(),
    title: text('title').notNull()
  },
  (t) => [index('idx_itv_people').on(t.interviewId, t.seq)]
)

// ---------------------------------------------------------------- 辅助

/** 岗位池的保存视图。条件存 JSON，命中数每次现算，不存快照 */
export const savedViews = sqliteTable('saved_views', {
  id: text('id').primaryKey(),
  nameKey: text('name_key').notNull(),
  filter: text('filter', { mode: 'json' })
    .$type<{
      remote?: boolean
      companies?: string[]
      minApplicants?: number
      visa?: boolean
      verdict?: Verdict
    }>()
    .notNull(),
  sort: integer('sort').notNull().default(0)
})

/** 大模型调用量按场景汇总。真实实现应由 llm_calls 明细表聚合，这里先存汇总 */
export const llmUsage = sqliteTable('llm_usage', {
  scene: text('scene').primaryKey(),
  model: text('model').notNull(),
  calls: integer('calls').notNull().default(0),
  /** 金额按分存，避免浮点误差 */
  costCents: integer('cost_cents').notNull().default(0),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
})

/**
 * 岗位的检索溯源：这条岗位是被哪个词抓回来的。
 *
 * 存在这一层的理由：岗位池由多个求职者共享，抓取请求却是全局的。如果只用
 * 「谁的简历和这条 JD 像」来判断可见性，就得对每条岗位反复跑文本比对，
 * 而且无法回答「这条是谁的请求换来的」。记住词之后，选人时的过滤变成一次
 * join：岗位被我的词抓过 → 我可以看见。
 *
 * 一个岗位可以有多行（不同词、不同轮次抓到同一条），所以主键是 (job_id, word)，
 * **不能只记第一个词**：只记首个会让后续用到别的词的人永远看不到这条，
 * 而且是静默漏掉，不报错。
 */
export const jobKeywords = sqliteTable(
  'job_keywords',
  {
    jobId: text('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    /** 归一化后的词，与关键词表同一个键 */
    word: text('word').notNull(),
    sourceId: text('source_id').notNull(),
    fetchedAt: integer('fetched_at', { mode: 'timestamp_ms' }).notNull()
  },
  (t) => [
    primaryKey({ columns: [t.jobId, t.word] }),
    // 选人时按词反查岗位，这是唯一的热路径
    index('idx_job_keywords_word').on(t.word),
    index('idx_job_keywords_source').on(t.sourceId)
  ]
)

/**
 * 每个词在每个渠道上的实测效果与游标。
 *
 * **游标必须属于词，不属于渠道**：带上关键词之后，返回序列变成「命中该词的最新
 * N 条」，与全量序列不是同一条时间线。沿用渠道级游标会让第二次搜索直接判定
 * 「全见过了」而立刻停手，看起来像「这个词没岗位」，实际是拿错了断点。
 *
 * `titled` 记的是返回岗位里标题或标签**真的命中**该词（含同族词）的条数。
 * 渠道的搜索常常是全文匹配，正文里提一句「配合前端」就返回，用它算命中率
 * 会发现「构建」「工程化」这类词同样「有效」，从而永远排在前面、持续烧额度。
 */
export const keywordStats = sqliteTable(
  'keyword_stats',
  {
    word: text('word').notNull(),
    sourceId: text('source_id').notNull(),
    /** 已跑轮数 */
    runs: integer('runs').notNull().default(0),
    /** 累计返回条数 */
    returned: integer('returned').notNull().default(0),
    /** 累计标题/标签真正命中的条数 */
    titled: integer('titled').notNull().default(0),
    /** 该词的断点，与渠道游标分开存 */
    cursor: text('cursor'),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' })
  },
  (t) => [primaryKey({ columns: [t.word, t.sourceId] })]
)

/** 应用级键值设置：当前求职者、自动化档位等。value 统一存 JSON */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
})
