import { ArrowUpRight, TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { KeyValue } from '@/components/ui/misc'
import { ScoreRing } from '@/components/ui/viz'
import { useI18n } from '@/i18n'
import type { Candidate, Job } from '@/lib/types'
import { scoreFor, verdictFor } from '@/lib/match'
import {
  channelMeta,
  employmentMeta,
  relativeLabel,
  verdictMeta,
  workModeMeta
} from '@/lib/meta'

/**
 * 面试详情里的岗位信息。
 *
 * 与岗位池的详情面板同一份数据，但只取「面到这里需要回看的信息」：
 * 公司规模、薪资、JD 要求、当前匹配档位。投递动作不在这一屏做，
 * 收藏、发信仍在岗位池。
 */
export function JobBrief({
  job,
  candidate,
  onOpen
}: {
  job: Job
  candidate: Candidate | null
  onOpen: () => void
}) {
  const { t, lang } = useI18n()
  const match = candidate ? job.matches[candidate.id] : undefined
  const score = candidate ? scoreFor(job, candidate.id) : null
  const verdict =
    candidate && score !== null
      ? verdictFor(score, candidate.thresholds.auto, candidate.thresholds.reject)
      : null
  const gaps = match?.gaps ?? []
  const reasons = match?.reasons ?? []

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-gutter:stable]">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={workModeMeta[job.workMode].tone}>{t(workModeMeta[job.workMode].labelKey)}</Badge>
          <Badge tone="neutral">{t(employmentMeta[job.employment])}</Badge>
          <Badge tone="neutral">{job.salaryText}</Badge>
          <Badge tone="neutral">{job.sourceName}</Badge>
          {job.companyMeta.visa ? <Badge tone="success">{t('jobDetail.visa')}</Badge> : null}
        </div>

        {score !== null && verdict ? (
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5">
            <ScoreRing
              score={score}
              size={48}
              auto={candidate?.thresholds.auto ?? 85}
              reject={candidate?.thresholds.reject ?? 40}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <Badge tone={verdictMeta[verdict].tone}>{t(verdictMeta[verdict].labelKey)}</Badge>
                <span className="tnum text-[10px] text-fg-subtle">
                  {t('jobDetail.thresholdLine', {
                    auto: candidate?.thresholds.auto ?? 85,
                    reject: candidate?.thresholds.reject ?? 40
                  })}
                </span>
              </div>
              <div className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed text-fg-muted">
                {reasons[0]?.detail ?? t(verdictMeta[verdict].hintKey)}
              </div>
            </div>
          </div>
        ) : null}

        <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] text-fg-subtle">
          <span className="truncate">
            {job.city}
            {job.country ? ` · ${job.country}` : ''}
          </span>
          <span className="shrink-0">·</span>
          <span className="shrink-0">
            {t('jobDetail.postedAt', { date: relativeLabel(lang, job.postedAt) })}
          </span>
          <span className="shrink-0">·</span>
          <span className="shrink-0">{t('jobDetail.applicants', { n: job.applicants })}</span>
        </div>

        <div className="mt-2">
          <KeyValue label={t('jobDetail.method')}>{t(channelMeta[job.channel].labelKey)}</KeyValue>
          {job.contactEmail ? (
            <KeyValue label={t('jobDetail.email')}>
              <span className="break-all">{job.contactEmail}</span>
            </KeyValue>
          ) : null}
        </div>

        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-medium text-fg">{t('jobDetail.description')}</div>
          <p className="text-[11px] leading-relaxed text-fg-muted">{job.jdSummary}</p>

          <div className="mt-2.5 mb-1 text-[10.5px] text-fg-subtle">
            {t('jobDetail.responsibilities')}
          </div>
          <ul className="space-y-1">
            {job.responsibilities.map((r) => (
              <li key={r} className="flex gap-1.5 text-[10.5px] leading-relaxed text-fg-muted">
                <span className="mt-[6px] h-[3px] w-[3px] shrink-0 rounded-full bg-fg-subtle" />
                {r}
              </li>
            ))}
          </ul>

          <div className="mt-2.5 mb-1 text-[10.5px] text-fg-subtle">
            {t('jobDetail.requirements')}
          </div>
          <ul className="space-y-1">
            {job.requirements.map((r) => (
              <li key={r} className="flex gap-1.5 text-[10.5px] leading-relaxed text-fg-muted">
                <span className="mt-[6px] h-[3px] w-[3px] shrink-0 rounded-full bg-fg-subtle" />
                {r}
              </li>
            ))}
          </ul>
        </div>

        {gaps.length > 0 ? (
          <div className="mt-2.5 rounded-md border border-warning/20 bg-warning/6 px-2 py-1.5">
            <div className="mb-0.5 flex items-center gap-1 text-[10px] text-warning/90">
              <TriangleAlert size={10} />
              {t('jobDetail.gaps')}
            </div>
            {gaps.map((g) => (
              <div key={g} className="text-[10.5px] leading-relaxed text-fg-muted">
                · {g}
              </div>
            ))}
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap gap-1">
          {job.tags.map((tag) => (
            <span
              key={tag}
              className="rounded border border-line bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-subtle"
            >
              {tag}
            </span>
          ))}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-0.5 border-t border-line pt-2 text-[10.5px] text-fg-subtle">
          <span className="truncate">{t('jobDetail.companySize', { v: job.companyMeta.size })}</span>
          <span className="truncate">{t('jobDetail.funding', { v: job.companyMeta.stage })}</span>
          <span className="truncate">{t('jobDetail.industry', { v: job.companyMeta.industry })}</span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-line bg-surface-2/50 px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[10px] text-fg-subtle">
          {t('interviews.jobBriefHint')}
        </span>
        <Button variant="ghost" size="xs" className="shrink-0 gap-1" onClick={onOpen}>
          {t('interviews.jobOpenInPool')}
          <ArrowUpRight size={10} />
        </Button>
      </div>
    </div>
  )
}
