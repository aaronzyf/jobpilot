import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpDown, Check, ChevronDown, Clock, Columns3, Filter, Search, X } from 'lucide-react'
import { Mark } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form'
import { Empty } from '@/components/ui/misc'
import { MenuItem, MenuLabel, MenuSeparator, Popover } from '@/components/ui/overlay'
import { ROW_FOCUS, rowActivation } from '@/lib/a11y'
import { Segmented } from '@/components/ui/switch'
import { AnalysisBadge } from '@/components/jobs/AnalysisBadge'
import { JobDetail } from '@/components/jobs/JobDetail'
import { EmailComposer } from '@/components/mail/EmailComposer'
import {
  FilterSheet,
  activeFilterCount,
  defaultFilters,
  type Filters
} from '@/components/jobs/FilterSheet'
import { useI18n } from '@/i18n'
import { scoreFor, verdictFor } from '@/lib/match'
import { POSTED_OPTIONS, postedOption, postedSinceOf } from '@/lib/posted'
import {
  channelMeta,
  employmentMeta,
  fullLabel,
  matchDotClass,
  postedLabel,
  scoreBarClass,
  workModeMeta
} from '@/lib/meta'
import type { Job } from '@/lib/types'
import { useApp } from '@/lib/store'
import { useMediaQuery } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import type { Verdict } from '@core'

type Tab = Verdict | 'all'
type Sort = 'score' | 'posted'

const allColumns = {
  location: 'jobs.colLocation',
  salary: 'jobs.colSalary',
  score: 'jobs.colScore',
  channel: 'jobs.colChannel',
  source: 'jobs.colSource'
} as const

type ColumnKey = keyof typeof allColumns

export function Jobs() {
  const {
    candidate,
    candidateId,
    focusJobId,
    clearFocusJob,
    go,
    toast,
    jobs,
    jobRoles,
    jobScope,
    sources,
    savedIds,
    toggleSaved,
    setViewFilter,
    analyzeJobs
  } = useApp()
  const { t, lang } = useI18n()
  const wide = useMediaQuery('(min-width: 1260px)')
  const [tab, setTab] = useState<Tab>('all')
  const [sort, setSort] = useState<Sort>('score')
  const [filters, setFilters] = useState<Filters>(defaultFilters)
  const [filterOpen, setFilterOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [checked, setChecked] = useState<string[]>([])
  const [mailJob, setMailJob] = useState<Job | null>(null)
  const [columns, setColumns] = useState<ColumnKey[]>(Object.keys(allColumns) as ColumnKey[])
  const [analyzing, setAnalyzing] = useState(false)

  /**
   * 发布时间下界：档位按本地自然日折算成绝对时间点再下推。
   * 只依赖档位，同一天内值不变，不会因为每次渲染都新造时间戳而反复查库。
   */
  const postedSince = useMemo(() => postedSinceOf(filters.postedPreset), [filters.postedPreset])

  useEffect(() => {
    if (focusJobId) {
      setSelectedId(focusJobId)
      clearFocusJob()
    }
  }, [focusJobId, clearFocusJob])

  // 筛选条件变化就重新查库：岗位列表由 SQL 下推筛选，标签计数仍用返回的全量
  useEffect(() => {
    setViewFilter({
      tab,
      jobs: {
        workModes: filters.workModes,
        region: filters.region,
        employment: filters.employment,
        minScore: filters.minScore,
        postedSince: postedSince ?? undefined,
        keyword: filters.keyword,
        excludeOutsource: filters.excludeOutsource,
        visa: filters.visa,
        sourceIds: filters.sourceIds,
        roleIds: filters.roleIds,
        scope: filters.scope,
        candidateId,
        auto: candidate.thresholds.auto,
        reject: candidate.thresholds.reject
      }
    })
  }, [
    tab,
    filters,
    postedSince,
    candidateId,
    candidate.thresholds.auto,
    candidate.thresholds.reject,
    setViewFilter
  ])

  /**
   * 换求职者后简历不同，方向 id 可能已经失效。
   * 不清理会留下一个「选了但筛不出东西」的隐形条件，这里对齐一次。
   */
  useEffect(() => {
    if (filters.roleIds.length === 0) return
    const alive = new Set(jobRoles.map((r) => r.id))
    const next = filters.roleIds.filter((id) => alive.has(id))
    if (next.length !== filters.roleIds.length) {
      setFilters((f) => ({ ...f, roleIds: next }))
    }
  }, [jobRoles, filters.roleIds])

  const rows = useMemo(() => {
    const base = jobs.map((job) => ({
      job,
      score: scoreFor(job, candidate.id),
      verdict: verdictFor(scoreFor(job, candidate.id), candidate.thresholds.auto, candidate.thresholds.reject)
    }))

    const filtered = base.filter(({ job, score, verdict }) => {
      if (tab !== 'all' && verdict !== tab) return false
      if (filters.workModes.length && !filters.workModes.includes(job.workMode)) return false
      if (filters.region !== 'all' && job.region !== filters.region) return false
      if (filters.employment !== 'all' && job.employment !== filters.employment) return false
      if (filters.minScore > 0 && score < filters.minScore) return false
      // 库里已经按同一条下界筛过，这里保留一次同样的判断，防止别的读取路径漏带条件
      if (postedSince && Date.parse(job.postedAt) < Date.parse(postedSince)) return false
      if (filters.visa && !job.companyMeta.visa) return false
      if (filters.excludeOutsource && (job.tags.includes('外包') || job.tags.includes('驻场'))) return false
      if (filters.keyword.trim()) {
        const kw = filters.keyword.trim().toLowerCase()
        // 把 AI 标题也算进来：用户看到列表上写的是它，搜不到就会以为筛选坏了
        const aiTitle = job.matches[candidate.id]?.displayTitle ?? ''
        const hay =
          `${job.title} ${aiTitle} ${job.company} ${job.jdSummary} ${job.tags.join(' ')}`.toLowerCase()
        if (!hay.includes(kw)) return false
      }
      return true
    })

    return filtered.sort((a, b) =>
      sort === 'score' ? b.score - a.score : a.job.postedHours - b.job.postedHours
    )
  }, [tab, filters, sort, candidate, postedSince])

  const counts = useMemo(() => {
    const base = jobs
      .map((j) => ({
        job: j,
        verdict: verdictFor(scoreFor(j, candidate.id), candidate.thresholds.auto, candidate.thresholds.reject)
      }))
      .filter(({ job }) => {
        if (filters.excludeOutsource && (job.tags.includes('外包') || job.tags.includes('驻场'))) return false
        return true
      })
    return {
      all: base.length,
      auto: base.filter((b) => b.verdict === 'auto').length,
      confirm: base.filter((b) => b.verdict === 'confirm').length,
      reject: base.filter((b) => b.verdict === 'reject').length
    }
  }, [candidate, filters.excludeOutsource])

  const selected = rows.find((r) => r.job.id === selectedId)?.job ?? null
  // 并排显示详情时表格变窄，只收起渠道列；发布时间是判断「值不值得点开」的关键信息，任何宽度下都留
  const cols = wide && selected ? columns.filter((c) => c !== 'source') : columns
  const filterCount = activeFilterCount(filters)
  /** 渠道 / 岗位方向不生成 chip，由两个下拉自己显示，这里只用于判断是否已有筛选 */
  const facetActive = filters.sourceIds.length + filters.roleIds.length > 0

  const chips: { label: string; onClear: () => void }[] = []
  if (filters.keyword.trim())
    chips.push({ label: `“${filters.keyword.trim()}”`, onClear: () => setFilters((f) => ({ ...f, keyword: '' })) })
  filters.workModes.forEach((m) =>
    chips.push({
      label: t(workModeMeta[m].labelKey),
      onClear: () => setFilters((f) => ({ ...f, workModes: f.workModes.filter((x) => x !== m) }))
    })
  )
  if (filters.region !== 'all')
    chips.push({
      label: filters.region === 'cn' ? t('meta.regionCn') : t('meta.regionGlobal'),
      onClear: () => setFilters((f) => ({ ...f, region: 'all' }))
    })
  if (filters.employment !== 'all')
    chips.push({
      label: t(employmentMeta[filters.employment]),
      onClear: () => setFilters((f) => ({ ...f, employment: 'all' }))
    })
  if (filters.minScore > 0)
    chips.push({
      label: t('jobs.shipChipScore', { n: filters.minScore }),
      onClear: () => setFilters((f) => ({ ...f, minScore: 0 }))
    })
  if (filters.postedPreset !== 'any')
    chips.push({
      label: t(postedOption(filters.postedPreset).labelKey),
      onClear: () => setFilters((f) => ({ ...f, postedPreset: 'any' }))
    })
  if (filters.excludeOutsource)
    chips.push({
      label: t('jobs.chipExcludeOutsource'),
      onClear: () => setFilters((f) => ({ ...f, excludeOutsource: false }))
    })
  if (filters.visa)
    chips.push({ label: t('jobs.chipVisa'), onClear: () => setFilters((f) => ({ ...f, visa: false })) })

  const allChecked = rows.length > 0 && checked.length === rows.length

  /** 解析进度：只统计有解析记录的岗位，没解析过的不进分母 */
  const analysisSummary = useMemo(() => {
    let done = 0
    let total = 0
    let inFlight = 0
    for (const job of jobs) {
      if (!job.analysis) continue
      total += 1
      if (job.analysis.status === 'done') done += 1
      if (job.analysis.status === 'queued' || job.analysis.status === 'running') inFlight += 1
    }
    return { done, total, inFlight }
  }, [jobs])

  /**
   * 发起解析。
   *
   * 只负责入队并把结果说清楚：真正的进度在后台一条条跑，
   * 列表上的状态由主进程推送后自动刷新，这里不等结果、不轮询。
   */
  const runAnalysis = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return
      setAnalyzing(true)
      try {
        const result = await analyzeJobs(ids)
        if (result.queued > 0) {
          toast(t('jobAnalysis.toastQueued', { n: result.queued }), 'success')
        } else if (result.skipped > 0) {
          toast(t('jobAnalysis.toastSkipped', { n: result.skipped }), 'default')
        }
        setChecked([])
      } catch {
        toast(t('jobAnalysis.toastFailed'), 'danger')
      } finally {
        setAnalyzing(false)
      }
    },
    [analyzeJobs, t, toast]
  )

  return (
    <div className="relative flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 工具栏：窄窗口下一行放不下就折成两行，搜索框始终保留 */}
        <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line px-5 py-2">
          <Segmented<Tab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: t('jobs.tabAll'), badge: counts.all },
              { value: 'auto', label: t('jobs.tabAuto'), badge: counts.auto },
              { value: 'confirm', label: t('jobs.tabConfirm'), badge: counts.confirm },
              { value: 'reject', label: t('jobs.tabReject'), badge: counts.reject }
            ]}
          />

          <div className="ml-auto flex items-center gap-1.5">
            {/*
              发布时间快捷筛选。
              按钮上直接写当前档位（默认「发布时间」），点开一点即中，
              不为了省地方缩成一个看不出含义的图标。
            */}
            <Popover
              closeOnItemClick
              trigger={({ toggle }) => (
                <Button
                  variant={filters.postedPreset === 'any' ? 'ghost' : 'subtle'}
                  size="sm"
                  className="gap-1.5"
                  onClick={toggle}
                >
                  <Clock size={12} strokeWidth={1.8} />
                  {filters.postedPreset === 'any'
                    ? t('filters.posted')
                    : t(postedOption(filters.postedPreset).labelKey)}
                </Button>
              )}
            >
              <MenuLabel>{t('filters.posted')}</MenuLabel>
              {POSTED_OPTIONS.map((o) => (
                <MenuItem
                  key={o.value}
                  selected={filters.postedPreset === o.value}
                  onClick={() => setFilters((f) => ({ ...f, postedPreset: o.value }))}
                >
                  {t(o.labelKey)}
                </MenuItem>
              ))}
            </Popover>

            <div className="relative">
              <Search
                size={12}
                className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-fg-subtle"
              />
              <Input
                value={filters.keyword}
                onChange={(e) => setFilters((f) => ({ ...f, keyword: e.target.value }))}
                placeholder={t('jobs.searchPlaceholder')}
                className="h-7 w-[128px] pl-7 text-[11.5px] min-[1140px]:w-[144px]"
              />
            </div>

            <Button
              variant={filterCount > 0 ? 'subtle' : 'ghost'}
              size="sm"
              className="gap-1.5"
              onClick={() => setFilterOpen(true)}
            >
              <Filter size={12} strokeWidth={1.8} />
              {t('jobs.filter')}
              {filterCount > 0 ? (
                <span className="rounded bg-accent/18 px-1 text-[10px] leading-4 text-accent">
                  {filterCount}
                </span>
              ) : null}
            </Button>

            <Popover
              trigger={({ toggle }) => (
                <Button variant="ghost" size="sm" className="gap-1.5" onClick={toggle}>
                  <ArrowUpDown size={12} strokeWidth={1.8} />
                  {sort === 'score' ? t('jobs.sortScore') : t('jobs.sortNewest')}
                </Button>
              )}
            >
              <MenuLabel>{t('jobs.sortLabel')}</MenuLabel>
              <MenuItem selected={sort === 'score'} onClick={() => setSort('score')}>
                {t('jobs.sortScoreDesc')}
              </MenuItem>
              <MenuItem selected={sort === 'posted'} onClick={() => setSort('posted')}>
                {t('jobs.sortNewestDesc')}
              </MenuItem>
              <MenuSeparator />
              <MenuLabel>{t('jobs.savedViews')}</MenuLabel>
              <MenuItem hint="18">{t('jobs.viewRemoteHigh')}</MenuItem>
              <MenuItem hint="26">{t('jobs.viewBigTech')}</MenuItem>
              <MenuItem hint="9">{t('jobs.viewVisa')}</MenuItem>
            </Popover>

            <Popover
              trigger={({ toggle }) => (
                <Button variant="ghost" size="icon" onClick={toggle} title={t('jobs.columnsTitle')}>
                  <Columns3 size={13} strokeWidth={1.8} />
                </Button>
              )}
            >
              <MenuLabel>{t('jobs.columnsTitle')}</MenuLabel>
              {(Object.keys(allColumns) as ColumnKey[]).map((k) => (
                <button
                  key={k}
                  onClick={() =>
                    setColumns((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))
                  }
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-fg-muted hover:bg-surface-3 hover:text-fg"
                >
                  <span
                    className={cn(
                      'flex h-3 w-3 items-center justify-center rounded-[3px] border',
                      columns.includes(k)
                        ? 'border-accent bg-accent text-white'
                        : 'border-line-strong'
                    )}
                  >
                    {columns.includes(k) ? <Check size={8} strokeWidth={3} /> : null}
                  </span>
                  {t(allColumns[k])}
                </button>
              ))}
            </Popover>
          </div>
        </div>

        {/* 条件与批量操作 */}
        <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line bg-surface/50 px-5">
          {checked.length > 0 ? (
            <>
              <span className="text-[11px] text-fg">
                {t('common.selectedCount', { n: checked.length })}
              </span>
              <Button
                size="xs"
                variant="primary"
                onClick={() => {
                  toast(t('jobs.toastBatch', { n: checked.length }), 'warning')
                  setChecked([])
                }}
              >
                {t('jobs.batchApply')}
              </Button>
              <Button
                size="xs"
                variant="subtle"
                disabled={analyzing}
                onClick={() => {
                  void runAnalysis(checked)
                }}
              >
                {analyzing ? t('jobAnalysis.enqueueing') : t('jobAnalysis.analyze')}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  toast(t('jobs.toastIgnore', { n: checked.length }), 'default')
                  setChecked([])
                }}
              >
                {t('jobs.ignore')}
              </Button>
              <button
                onClick={() => setChecked([])}
                className="ml-1 text-[10.5px] text-fg-subtle hover:text-fg-muted"
              >
                {t('common.clearSelection')}
              </button>
            </>
          ) : (
            <>
              {/* 渠道与岗位方向是这一页最常用的两个维度，放在外面一步可达 */}
              <MultiPick
                label={t('jobs.filterSource')}
                allLabel={t('jobs.filterSourceAll')}
                options={sources.map((s) => ({ value: s.id, label: s.name }))}
                selected={filters.sourceIds}
                onChange={(ids) => setFilters((f) => ({ ...f, sourceIds: ids }))}
              />
              <MultiPick
                label={t('jobs.filterRole')}
                allLabel={t('jobs.filterRoleAll')}
                options={jobRoles.map((r) => ({
                  value: r.id,
                  label: r.label,
                  count: r.count
                }))}
                selected={filters.roleIds}
                onChange={(ids) => setFilters((f) => ({ ...f, roleIds: ids }))}
                emptyHint={t('jobs.filterRoleEmpty')}
                hint={t('jobs.filterRoleFromResume')}
              />
              <span className="mx-0.5 h-3 w-px shrink-0 bg-line-strong" />
              {/* 相关度口径：池子是多人共用的，这两种看法必须一眼可辨 */}
              <div
                className="flex shrink-0 items-center rounded border border-line-strong p-0.5"
                title={jobScope?.applied ? t('jobs.scopeHint') : t('jobs.scopeUnavailable')}
              >
                {(['resume', 'all'] as const).map((value) => (
                  <button
                    key={value}
                    onClick={() => setFilters((f) => ({ ...f, scope: value }))}
                    className={cn(
                      'h-5 rounded px-1.5 text-[10.5px] transition-colors',
                      filters.scope === value
                        ? 'bg-surface-3 text-fg'
                        : 'text-fg-subtle hover:text-fg-muted'
                    )}
                  >
                    {value === 'resume' ? t('jobs.scopeResume') : t('jobs.scopeAll')}
                  </button>
                ))}
              </div>
              <span className="mx-0.5 h-3 w-px shrink-0 bg-line-strong" />
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                {chips.map((c) => (
                  <span
                    key={c.label}
                    className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-line-strong bg-surface-2 px-1.5 text-[10.5px] text-fg-muted"
                  >
                    {c.label}
                    <button onClick={c.onClear} className="text-fg-subtle hover:text-fg">
                      <X size={9} />
                    </button>
                  </span>
                ))}
                {chips.length === 0 && !facetActive ? (
                  <span className="truncate text-[10.5px] text-fg-subtle">
                    {filters.scope === 'resume' && jobScope && !jobScope.applied
                      ? t('jobs.scopeUnavailable')
                      : t('jobs.emptyFilterNote')}
                  </span>
                ) : null}
              </div>
              {chips.length > 0 || facetActive ? (
                <button
                  onClick={() => setFilters(defaultFilters)}
                  className="shrink-0 text-[10.5px] text-fg-subtle hover:text-fg-muted"
                >
                  {t('common.clear')}
                </button>
              ) : null}
            </>
          )}
        </div>

        {/* 表格 */}
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[764px] table-fixed border-collapse text-[12px]">
            <thead className="sticky top-0 z-10 bg-bg/95 backdrop-blur">
              <tr className="border-b border-line text-left text-[10.5px] text-fg-subtle">
                <th className="w-9 py-2 pl-4 pr-1 font-normal">
                  <span className="flex justify-center">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      onChange={() => setChecked(allChecked ? [] : rows.map((r) => r.job.id))}
                      className="h-3 w-3 accent-[var(--accent)]"
                    />
                  </span>
                </th>
                <th className="py-2 pr-2 font-normal">{t('jobs.colCompany')}</th>
                {cols.includes('location') ? (
                  <th className="w-[122px] px-2 font-normal">{t(allColumns.location)}</th>
                ) : null}
                {cols.includes('salary') ? (
                  <th className="w-[120px] whitespace-nowrap px-2 font-normal">
                    {t(allColumns.salary)}
                  </th>
                ) : null}
                {cols.includes('score') ? (
                  <th className="w-[92px] px-2 font-normal">{t(allColumns.score)}</th>
                ) : null}
                {cols.includes('channel') ? (
                  <th className="w-[58px] px-2 font-normal">{t(allColumns.channel)}</th>
                ) : null}
                {cols.includes('source') ? (
                  <th className="w-[84px] px-2 font-normal">{t(allColumns.source)}</th>
                ) : null}
                {/* 发布时间固定展示，不进列开关：判断一条岗位还值不值得看，先看它多久之前发的 */}
                <th className="w-[104px] px-2 font-normal">{t('jobs.colPosted')}</th>
                <th className="w-8 pr-4" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ job, score }) => {
                const active = job.id === selectedId
                // 评估过的岗位显示模型概括的标题，没评估过的仍是渠道原标题。
                // 两者混排是刻意接受的代价：拼一个本地标题出来会把「原文」和
                // 「概括」搅成同一种东西，而这恰恰是要分清的。
                const aiTitle = job.matches[candidate.id]?.displayTitle
                const shownTitle = aiTitle || job.title
                return (
                  <tr
                    key={job.id}
                    onClick={() => setSelectedId(job.id)}
                    {...rowActivation(active, () => setSelectedId(job.id))}
                    className={cn(
                      'group cursor-default border-b border-line/70 transition-colors',
                      ROW_FOCUS,
                      active ? 'bg-accent/[0.07]' : 'hover:bg-surface-2/70'
                    )}
                  >
                    <td className="py-2 pl-4 pr-1" onClick={(e) => e.stopPropagation()}>
                      <span className="flex justify-center">
                        <input
                          type="checkbox"
                          checked={checked.includes(job.id)}
                          onChange={() =>
                            setChecked((c) =>
                              c.includes(job.id) ? c.filter((x) => x !== job.id) : [...c, job.id]
                            )
                          }
                          className="h-3 w-3 accent-[var(--accent)]"
                        />
                      </span>
                    </td>
                    <td className="py-2 pr-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'h-1.5 w-1.5 shrink-0 rounded-full',
                            matchDotClass(score, candidate.thresholds)
                          )}
                        />
                        <Mark text={job.company} hue={job.hue} size={22} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              title={aiTitle ? `${aiTitle}\n原标题：${job.title}` : job.title}
                              className={cn(
                                'truncate text-[12px]',
                                active ? 'text-fg' : 'text-fg/95'
                              )}
                            >
                              {shownTitle}
                            </span>
                            {savedIds.includes(job.id) ? (
                              <span className="shrink-0 whitespace-nowrap text-[10px] text-accent">
                                · {t('jobs.favorited')}
                              </span>
                            ) : null}
                            <AnalysisBadge analysis={job.analysis} className="ml-auto" />
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-fg-subtle">
                            <span className="truncate">{job.company}</span>
                            <span className="text-fg-subtle/50">|</span>
                            <span className="truncate">
                              {t(employmentMeta[job.employment])} ·{' '}
                              {t(workModeMeta[job.workMode].labelKey)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>
                    {cols.includes('location') ? (
                      <td className="px-2 text-[11.5px] text-fg-muted">
                        <span className="truncate">
                          {job.city}
                          {job.region === 'global' ? ` · ${job.country}` : ''}
                        </span>
                      </td>
                    ) : null}
                    {cols.includes('salary') ? (
                      <td className="tnum whitespace-nowrap px-2 text-[11.5px] text-fg-muted">{job.salaryText}</td>
                    ) : null}
                    {cols.includes('score') ? (
                      <td className="px-2">
                        <div className="flex items-center gap-2">
                          <div className="h-[3px] w-9 overflow-hidden rounded-full bg-surface-3">
                            <div
                              className={cn('h-full rounded-full', scoreBarClass(score, candidate.thresholds))}
                              style={{ width: `${score}%` }}
                            />
                          </div>
                          <span className="tnum text-[11px] text-fg-muted">{score}</span>
                        </div>
                      </td>
                    ) : null}
                    {cols.includes('channel') ? (
                      <td className="px-2">
                        <span className="text-[11px] text-fg-muted">
                          {t(channelMeta[job.channel].shortKey)}
                        </span>
                      </td>
                    ) : null}
                    {cols.includes('source') ? (
                      <td className="px-2">
                        <span className="truncate text-[11px] text-fg-subtle">{job.sourceName}</span>
                      </td>
                    ) : null}
                    <td
                      className="whitespace-nowrap px-2 text-[10.5px] text-fg-subtle"
                      title={fullLabel(lang, job.postedAt)}
                    >
                      {postedLabel(lang, job.postedAt)}
                    </td>
                    <td className="pr-3" />
                  </tr>
                )
              })}
            </tbody>
          </table>

          {rows.length === 0 ? (
            <Empty
              title={t('jobs.emptyTitle')}
              hint={t('jobs.emptyHint')}
              action={
                <Button variant="outline" size="sm" onClick={() => setFilters(defaultFilters)}>
                  {t('common.clearFilters')}
                </Button>
              }
            />
          ) : null}
        </div>

        {/* 状态栏 */}
        <div className="flex h-7 shrink-0 items-center gap-3 overflow-hidden border-t border-line px-5 text-[10.5px] text-fg-subtle">
          <span className="truncate">
            {t('jobs.footerCount', { n: rows.length, name: candidate.name })}
          </span>
          {analysisSummary.total > 0 ? (
            <span className="shrink-0 whitespace-nowrap">
              {t('jobAnalysis.summary', {
                done: analysisSummary.done,
                total: analysisSummary.total
              })}
              {analysisSummary.inFlight > 0
                ? ` · ${t('jobAnalysis.inFlight', { n: analysisSummary.inFlight })}`
                : ''}
            </span>
          ) : null}
          <span className="ml-auto shrink-0 whitespace-nowrap">
            {t('jobs.footerSync', {
              reject: candidate.thresholds.reject,
              auto: candidate.thresholds.auto
            })}
          </span>
        </div>
      </div>

      {selected && !wide ? (
        <div className="absolute inset-0 z-10 bg-scrim-soft" onClick={() => setSelectedId(null)} />
      ) : null}

      {selected ? (
        <div
          className={cn(
            !wide &&
              'absolute inset-y-0 right-0 z-20 shadow-[-20px_0_60px_-20px_rgba(0,0,0,0.8)]'
          )}
        >
        <JobDetail
          job={selected}
          candidate={candidate}
          saved={savedIds.includes(selected.id)}
          onClose={() => setSelectedId(null)}
          onCompose={() => setMailJob(selected)}
          onToggleSave={() => toggleSaved(selected.id)}
          onAnalyze={() => {
            void runAnalysis([selected.id])
          }}
          onApply={() => {
            if (selected.channel === 'email') {
              setMailJob(selected)
              return
            }
            toast(
              t('jobs.toastSubmitted', { company: selected.company, title: selected.title }),
              'success'
            )
            go('applications')
          }}
        />
        </div>
      ) : null}

      <FilterSheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        filters={filters}
        onApply={setFilters}
        candidate={candidate}
      />

      <EmailComposer
        open={mailJob !== null}
        onClose={() => setMailJob(null)}
        job={mailJob}
        candidate={candidate}
        onSend={() => {
          if (!mailJob) return
          toast(t('jobs.toastMailSent', { email: mailJob.contactEmail ?? '' }), 'success')
          go('applications')
        }}
      />
    </div>
  )
}

/**
 * 工具栏上的多选筛选。
 *
 * 渠道与岗位方向共用这一套交互：点开是一列复选项，选完不自动收起，
 * 方便连选多个；第一行是「全部」，等价于清空该维度。
 */
function MultiPick({
  label,
  allLabel,
  options,
  selected,
  onChange,
  emptyHint,
  hint
}: {
  label: string
  allLabel: string
  options: { value: string; label: string; count?: number }[]
  selected: string[]
  onChange: (ids: string[]) => void
  emptyHint?: string
  hint?: string
}) {
  const chosen = options.filter((o) => selected.includes(o.value))
  const summary =
    chosen.length === 0
      ? allLabel
      : chosen.length === 1
        ? chosen[0].label
        : `${chosen[0].label} +${chosen.length - 1}`

  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value])

  const box = (on: boolean) =>
    cn(
      'flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border',
      on ? 'border-accent bg-accent text-white' : 'border-line-strong'
    )

  return (
    <Popover
      align="start"
      className="min-w-[188px] max-w-[252px]"
      trigger={({ toggle: open }) => (
        <button
          onClick={open}
          title={`${label}: ${summary}`}
          className={cn(
            'flex h-5 shrink-0 items-center gap-1 rounded border px-1.5 text-[10.5px] transition-colors',
            selected.length > 0
              ? 'border-accent/45 bg-accent/12 text-accent'
              : 'border-line-strong bg-surface-2 text-fg-muted hover:text-fg'
          )}
        >
          <span className={selected.length > 0 ? 'opacity-70' : 'text-fg-subtle'}>{label}</span>
          <span className="max-w-[92px] truncate">{summary}</span>
          <ChevronDown size={9} className="shrink-0 text-fg-subtle" />
        </button>
      )}
    >
      <button
        onClick={() => onChange([])}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-fg-muted hover:bg-surface-3 hover:text-fg"
      >
        <span className={box(selected.length === 0)}>
          {selected.length === 0 ? <Check size={8} strokeWidth={3} /> : null}
        </span>
        <span className="min-w-0 flex-1 truncate">{allLabel}</span>
      </button>
      {options.map((o) => {
        const on = selected.includes(o.value)
        return (
          <button
            key={o.value}
            onClick={() => toggle(o.value)}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-fg-muted hover:bg-surface-3 hover:text-fg"
          >
            <span className={box(on)}>{on ? <Check size={8} strokeWidth={3} /> : null}</span>
            <span className="min-w-0 flex-1 truncate">{o.label}</span>
            {o.count !== undefined ? (
              <span className="tnum shrink-0 text-[10.5px] text-fg-subtle">{o.count}</span>
            ) : null}
          </button>
        )
      })}
      {options.length === 0 && emptyHint ? (
        <div className="px-2.5 py-1.5 text-[10.5px] leading-relaxed text-fg-subtle">{emptyHint}</div>
      ) : null}
      {hint ? (
        <div className="mt-1 border-t border-line px-2.5 pb-1 pt-1.5 text-[10px] leading-relaxed text-fg-subtle">
          {hint}
        </div>
      ) : null}
    </Popover>
  )
}
