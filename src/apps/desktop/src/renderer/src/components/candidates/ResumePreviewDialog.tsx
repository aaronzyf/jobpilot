import { useCallback, useEffect, useState } from 'react'
import {
  Award,
  Briefcase,
  FileText,
  Globe,
  GraduationCap,
  Languages,
  Lightbulb,
  Mail,
  Phone,
  ScrollText,
  Send,
  Target,
  User
} from 'lucide-react'
import type {
  ResumeAnalysis,
  ResumeDirection,
  ResumeEntryKind,
  ResumeFact,
  ResumeFactKind,
  ResumeItemView,
  ResumeView
} from '@core'
import { Badge } from '@/components/ui/badge'
import { Dialog } from '@/components/ui/overlay'
import { useI18n } from '@/i18n'
import type { TKey } from '@/i18n'
import { relativeLabel } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import { ResumeUploadButton } from './ResumeUploadButton'

/** 条目类型 → 图标。分组标题在各个 Section 上单独写 */
const KIND_ICON: Record<ResumeEntryKind, typeof Briefcase> = {
  experience: Briefcase,
  project: Lightbulb,
  education: GraduationCap
}

/** 事实类别 → 图标 */
const FACT_ICON: Partial<Record<ResumeFactKind, typeof Briefcase>> = {
  experience: Briefcase,
  project: Lightbulb,
  education: GraduationCap,
  certificate: Award,
  award: Award,
  publication: ScrollText,
  oss: Globe,
  language: Languages
}

/** 「其他」分组里按这个顺序渲染，没列到的类别不显示 */
const EXTRA_KINDS: { kind: ResumeFactKind; key: TKey }[] = [
  { kind: 'certificate', key: 'resume.kindCertificate' },
  { kind: 'award', key: 'resume.kindAward' },
  { kind: 'language', key: 'resume.kindLanguage' },
  { kind: 'publication', key: 'resume.kindPublication' },
  { kind: 'oss', key: 'resume.kindOss' }
]

function Section({
  title,
  icon: Icon,
  children
}: {
  title: string
  icon?: typeof FileText
  children: React.ReactNode
}) {
  return (
    <section className="border-t border-line px-6 py-4 first:border-t-0">
      <div className="mb-2.5 flex items-center gap-1.5">
        {Icon ? <Icon size={13} className="text-fg-subtle" /> : null}
        <h3 className="text-[11.5px] font-medium uppercase tracking-wider text-fg-muted">
          {title}
        </h3>
      </div>
      {children}
    </section>
  )
}

/** 时间区间。日期不补全，原文写到哪一位就显示到哪一位 */
function periodOf(fact: ResumeFact, nowLabel: string): string {
  const start = fact.startAt ?? ''
  const end = fact.isCurrent ? nowLabel : (fact.endAt ?? '')
  if (!start && !end) return ''
  if (!start) return end
  if (!end) return start
  return `${start} – ${end}`
}

function FactItem({ fact, children }: { fact: ResumeFact; children?: React.ReactNode }) {
  const { t } = useI18n()
  const Icon = FACT_ICON[fact.kind] ?? Lightbulb
  const period = periodOf(fact, t('resume.periodNow'))
  const heading = fact.org ?? fact.title ?? ''

  return (
    <div className="border-l border-line pl-4">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-fg">
          <Icon size={12} className="shrink-0 text-fg-subtle" />
          {heading}
        </span>
        {fact.org && fact.title ? (
          <span className="text-[11.5px] text-fg-muted">{fact.title}</span>
        ) : null}
        {fact.location ? (
          <span className="text-[10.5px] text-fg-subtle">{fact.location}</span>
        ) : null}
        {period ? <span className="tnum text-[10.5px] text-fg-subtle">{period}</span> : null}
        {fact.seniority ? <Badge tone="neutral">{fact.seniority}</Badge> : null}
      </div>
      {fact.domain ? (
        <div className="mt-1 text-[10.5px] text-fg-subtle">{fact.domain}</div>
      ) : null}
      {fact.highlights.length ? (
        <ul className="mt-1.5 space-y-1">
          {fact.highlights.map((line, i) => (
            <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-fg-muted">
              <span className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-fg-subtle" />
              <span className="min-w-0 flex-1">{line}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {children}
    </div>
  )
}

function DirectionRow({ direction }: { direction: ResumeDirection }) {
  const { t } = useI18n()
  const kindKey =
    direction.kind === 'declared'
      ? 'resume.directionDeclared'
      : direction.kind === 'lateral'
        ? 'resume.directionLateral'
        : 'resume.directionInferred'
  const percent = Math.round(direction.confidence * 100)

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-[12px] font-medium text-fg">{direction.label}</span>
      <Badge tone={direction.kind === 'declared' ? 'accent' : 'neutral'}>{t(kindKey)}</Badge>
      <span className="tnum text-[10px] text-fg-subtle">{percent}%</span>
      {direction.titleKeywords.length ? (
        <span className="min-w-0 truncate text-[10px] text-fg-subtle">
          {t('resume.directionKeywords')}: {direction.titleKeywords.join(' / ')}
        </span>
      ) : null}
    </div>
  )
}

/** 有真实分析结果时的正文：事实、技能、可投方向 */
function AnalysisBody({ analysis }: { analysis: ResumeAnalysis }) {
  const { t, lang } = useI18n()

  const experiences = analysis.facts
    .filter((f) => f.kind === 'experience')
    .sort((a, b) => a.seq - b.seq)
  const projects = analysis.facts.filter((f) => f.kind === 'project')
  const educations = analysis.facts.filter((f) => f.kind === 'education')
  const extras = EXTRA_KINDS.map((entry) => ({
    ...entry,
    items: analysis.facts.filter((f) => f.kind === entry.kind)
  })).filter((group) => group.items.length > 0)

  /** 项目挂在父经历下；指向不存在的父级时当独立项目展示，不要静默丢掉 */
  const experienceSeqs = new Set(experiences.map((e) => e.seq))
  const orphans = projects.filter((p) => p.parentSeq === null || !experienceSeqs.has(p.parentSeq))

  /**
   * 技能按类别分组，并按展示文案去重。
   *
   * 服务端的技能是逐条从原文抽的，同一项会在不同段落里反复出现
   * （HTML/CSS/JavaScript 在一份简历里出现四次很常见）；
   * 不去重的话这一屏会变成同一排徽章重复四遍，看起来像解析坏了。
   */
  const byCategory = new Map<string, string[]>()
  const seen = new Set<string>()
  for (const skill of analysis.skills) {
    const key = skill.category ?? t('resume.skillOther')
    const label = (skill.rawText ?? skill.canonical).trim()
    if (!label) continue
    const dedupeKey = label.toLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    const list = byCategory.get(key) ?? []
    list.push(label)
    byCategory.set(key, list)
  }

  return (
    <div className="-mx-4 -my-3.5">
      <div className="px-6 pb-4 pt-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-fg-subtle">
          <span className="flex items-center gap-1">
            <FileText size={10} />
            {analysis.fileName}
          </span>
          {analysis.pageCount > 0
            ? t('candidates.resumePages', { n: analysis.pageCount })
            : null}
          <span className="tnum">{t('resume.chars', { n: analysis.charCount })}</span>
          <span>{analysis.parser}</span>
          {analysis.model ? <span>{t('resume.model', { v: analysis.model })}</span> : null}
          <span>{t('resume.analyzedAt', { v: relativeLabel(lang, analysis.extractedAt) })}</span>
        </div>
      </div>

      {analysis.quality.warnings.length ? (
        <div className="mx-6 mb-4 rounded-md border border-warning/30 bg-warning/8 px-3 py-2">
          <div className="mb-1 text-[10.5px] font-medium text-warning">{t('resume.warnings')}</div>
          <ul className="space-y-0.5">
            {analysis.quality.warnings.map((w, i) => (
              <li key={i} className="text-[10.5px] leading-relaxed text-fg-muted">
                {w}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {analysis.summary ? (
        <Section title={t('resume.summary')} icon={User}>
          <p className="text-[11.5px] leading-relaxed text-fg-muted">{analysis.summary}</p>
        </Section>
      ) : null}

      {analysis.directions.length ? (
        <Section title={t('resume.directions')} icon={Target}>
          <div className="space-y-1.5">
            {analysis.directions.map((d) => (
              <DirectionRow key={d.id} direction={d} />
            ))}
          </div>
        </Section>
      ) : null}

      {byCategory.size ? (
        <Section title={t('resume.skills')} icon={Lightbulb}>
          <div className="space-y-2.5">
            {[...byCategory.entries()].map(([group, items]) => (
              <div key={group}>
                <div className="mb-1 text-[10.5px] text-fg-subtle">{group}</div>
                <div className="flex flex-wrap gap-1">
                  {items.slice(0, 40).map((item, i) => (
                    <Badge key={`${group}-${i}`} tone="neutral">
                      {item}
                    </Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {experiences.length ? (
        <Section title={t('resume.kindExperience')} icon={Briefcase}>
          <div className="space-y-4">
            {experiences.map((fact) => {
              const children = projects
                .filter((p) => p.parentSeq === fact.seq)
                .sort((a, b) => a.seq - b.seq)
              return (
                <FactItem key={fact.id} fact={fact}>
                  {children.length ? (
                    <div className="mt-2.5 space-y-3 border-l border-line/60 pl-3">
                      {children.map((child) => (
                        <FactItem key={child.id} fact={child} />
                      ))}
                    </div>
                  ) : null}
                </FactItem>
              )
            })}
          </div>
        </Section>
      ) : null}

      {orphans.length ? (
        <Section title={t('resume.kindProject')} icon={Lightbulb}>
          <div className="space-y-4">
            {orphans.map((fact) => (
              <FactItem key={fact.id} fact={fact} />
            ))}
          </div>
        </Section>
      ) : null}

      {educations.length ? (
        <Section title={t('resume.kindEducation')} icon={GraduationCap}>
          <div className="space-y-4">
            {educations.map((fact) => (
              <FactItem key={fact.id} fact={fact} />
            ))}
          </div>
        </Section>
      ) : null}

      {extras.map((group) => (
        <Section key={group.kind} title={t(group.key)} icon={Award}>
          <div className="space-y-1.5">
            {group.items.map((fact) => (
              <div key={fact.id} className="text-[11.5px] text-fg-muted">
                {fact.title ?? fact.org ?? ''}
                {periodOf(fact, t('resume.periodNow')) ? (
                  <span className="tnum ml-2 text-[10.5px] text-fg-subtle">
                    {periodOf(fact, t('resume.periodNow'))}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </Section>
      ))}
    </div>
  )
}

/** 老数据（种子里的示例简历）仍按原样展示，只是顶部说明它是示例 */
function LegacyBody({
  resume,
  email
}: {
  resume: ResumeView
  email: string | undefined
}) {
  const { t } = useI18n()
  const experiences = resume.items.filter((i) => i.kind === 'experience')
  const projects = resume.items.filter((i) => i.kind === 'project')
  const educations = resume.items.filter((i) => i.kind === 'education')

  const timeline = (items: ResumeItemView[]) => (
    <div className="space-y-4">
      {items.map((item) => {
        const Icon = KIND_ICON[item.kind]
        return (
          <div key={item.id} className="border-l border-line pl-4">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-fg">
                <Icon size={12} className="shrink-0 text-fg-subtle" />
                {item.title}
              </span>
              {item.subtitle ? (
                <span className="text-[11.5px] text-fg-muted">{item.subtitle}</span>
              ) : null}
              {item.period ? (
                <span className="tnum text-[10.5px] text-fg-subtle">{item.period}</span>
              ) : null}
            </div>
            {item.stack ? (
              <div className="mt-1 text-[10.5px] leading-relaxed text-fg-subtle">{item.stack}</div>
            ) : null}
            {item.highlights.length ? (
              <ul className="mt-1.5 space-y-1">
                {item.highlights.map((line, i) => (
                  <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-fg-muted">
                    <span className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-fg-subtle" />
                    <span className="min-w-0 flex-1">{line}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )
      })}
    </div>
  )

  return (
    <div className="-mx-4 -my-3.5">
      <div className="mx-6 mb-4 rounded-md border border-line bg-surface-2 px-3 py-2 text-[10.5px] leading-relaxed text-fg-muted">
        {t('resume.sampleNotice')}
      </div>

      <div className="px-6 pb-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {resume.contact.phone ? (
            <span className="flex items-center gap-1 text-[10.5px] text-fg-subtle">
              <Phone size={10} />
              {resume.contact.phone}
            </span>
          ) : null}
          {email ? (
            <span className="flex items-center gap-1 text-[10.5px] text-fg-subtle">
              <Mail size={10} />
              {email}
            </span>
          ) : null}
          {resume.contact.telegram ? (
            <span className="flex items-center gap-1 text-[10.5px] text-fg-subtle">
              <Send size={10} />
              {resume.contact.telegram}
            </span>
          ) : null}
          <span className="flex items-center gap-1 text-[10.5px] text-fg-subtle">
            <FileText size={10} />
            {resume.file} · {t('candidates.resumePages', { n: resume.pages })}
          </span>
        </div>
      </div>

      {resume.profile ? (
        <Section title={t('resume.profile')} icon={User}>
          <div className="space-y-2">
            {resume.profile.split('\n\n').map((para, i) => (
              <p key={i} className="text-[11.5px] leading-relaxed text-fg-muted">
                {para}
              </p>
            ))}
          </div>
        </Section>
      ) : null}

      {resume.intent ? (
        <Section title={t('resume.intent')} icon={Target}>
          <p className="text-[11.5px] leading-relaxed text-fg-muted">{resume.intent}</p>
        </Section>
      ) : null}

      {resume.skills.length ? (
        <Section title={t('resume.skills')} icon={Lightbulb}>
          <div className="space-y-2.5">
            {resume.skills.map((group) => (
              <div key={group.group}>
                <div className="mb-1 text-[10.5px] text-fg-subtle">{group.group}</div>
                <div className="flex flex-wrap gap-1">
                  {group.items.map((item) => (
                    <Badge key={item} tone="neutral">
                      {item}
                    </Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {experiences.length ? (
        <Section title={t('resume.kindExperience')} icon={Briefcase}>
          {timeline(experiences)}
        </Section>
      ) : null}

      {projects.length ? (
        <Section title={t('resume.kindProject')} icon={Lightbulb}>
          {timeline(projects)}
        </Section>
      ) : null}

      {educations.length ? (
        <Section title={t('resume.kindEducation')} icon={GraduationCap}>
          {timeline(educations)}
        </Section>
      ) : null}
    </div>
  )
}

/**
 * 简历预览。
 *
 * 两条数据源：本机缓存的结构化分析（真实上传过）优先，没有才回退到种子里的
 * 示例数据。回退时明确标注「示例」，否则用户会把示例里的技能当成自己的。
 */
export function ResumePreviewDialog({
  candidateId,
  open,
  onClose
}: {
  candidateId: string
  open: boolean
  onClose: () => void
}) {
  const { loadResume, loadResumeAnalysis, candidates } = useApp()
  const { t } = useI18n()
  const [analysis, setAnalysis] = useState<ResumeAnalysis | null>(null)
  const [resume, setResume] = useState<ResumeView | null>(null)
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  /** 重新分析后自增，触发重新读取 */
  const [revision, setRevision] = useState(0)

  /** 被查看的档案：不一定是当前选中的求职者 */
  const owner = candidates.find((c) => c.id === candidateId) ?? null

  useEffect(() => {
    if (!open) {
      setLoaded(false)
      return
    }
    let alive = true
    setLoading(true)
    // 两个都读：分析结果可能为空，这时仍要能展示示例内容
    void Promise.all([loadResumeAnalysis(candidateId), loadResume(candidateId)])
      .then(([a, r]) => {
        if (!alive) return
        setAnalysis(a)
        setResume(r)
        setLoaded(true)
      })
      .catch(() => {
        if (!alive) return
        setAnalysis(null)
        setResume(null)
        setLoaded(true)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open, candidateId, loadResume, loadResumeAnalysis, revision])

  const onAnalyzed = useCallback(() => setRevision((n) => n + 1), [])

  const hasAnalysis = analysis !== null

  return (
    <Dialog
      open={open}
      onClose={onClose}
      width="lg"
      title={t('resume.previewTitle', { name: owner?.name ?? '' })}
      desc={hasAnalysis ? t('resume.previewDesc') : t('resume.uploadHint')}
      footer={
        <div className="flex items-center justify-end">
          <ResumeUploadButton
            candidateId={candidateId}
            hasAnalysis={hasAnalysis}
            size="sm"
            onDone={onAnalyzed}
          />
        </div>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-[12px] text-fg-subtle">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
          {t('resume.loading')}
        </div>
      ) : null}

      {!loading && analysis ? <AnalysisBody analysis={analysis} /> : null}

      {!loading && !analysis && resume ? <LegacyBody resume={resume} email={owner?.email} /> : null}

      {!loading && loaded && !analysis && !resume ? (
        <div className="py-14 text-center">
          <div className="text-[12px] font-medium text-fg">{t('resume.emptyTitle')}</div>
          <div className="mt-1 text-[11px] text-fg-subtle">{t('resume.emptyHint')}</div>
        </div>
      ) : null}
    </Dialog>
  )
}

/** 列表里的简历入口：显示文件名，点击打开预览 */
export function ResumeTrigger({
  candidateId,
  fileName,
  className
}: {
  candidateId: string
  fileName: string
  className?: string
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title={t('resume.openPreview')}
        className={cn(
          'min-w-0 flex-1 truncate text-left text-[10.5px] text-fg-muted',
          'hover:text-fg hover:underline decoration-line-strong underline-offset-2',
          className
        )}
      >
        {fileName}
      </button>
      <ResumePreviewDialog
        candidateId={candidateId}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  )
}
