import { useEffect, useState } from 'react'
import {
  Check,
  FileText,
  Inbox,
  Mail,
  MoreHorizontal,
  Pencil,
  Power,
  Plus,
  Sparkles,
  UserRound
} from 'lucide-react'
import { CandidateEditorDialog } from '@/components/candidates/CandidateEditorDialog'
import { NewCandidateDialog } from '@/components/candidates/NewCandidateDialog'
import { ResumeTrigger } from '@/components/candidates/ResumePreviewDialog'
import { PersonAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { MenuItem, Popover } from '@/components/ui/overlay'
import { useI18n } from '@/i18n'
import { relativeLabel } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="tnum text-[14px] leading-none text-fg">{value}</div>
      <div className="mt-1 text-[10px] text-fg-subtle">{label}</div>
    </div>
  )
}

export function Candidates() {
  const { candidate, setCandidateId, setCandidateEnabled, matchRuns, toast, candidates } = useApp()
  const { t, lang } = useI18n()
  /**
   * 只存 id 不存对象。
   *
   * 存对象的话，弹窗开着时上传简历、后台匹配等写入刷新了 candidates，
   * 弹窗手里还是那份旧快照：文件传完了界面上仍写着「还没有上传简历」，
   * 除非关掉重开。按 id 现取，弹窗内容随数据一起更新。
   */
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  /** 刚建好的档案：等候选人列表刷新到位再打开它的配置弹窗 */
  const [openingId, setOpeningId] = useState<string | null>(null)

  const editing = editingId ? (candidates.find((c) => c.id === editingId) ?? null) : null

  useEffect(() => {
    if (!openingId) return
    const fresh = candidates.find((c) => c.id === openingId)
    if (!fresh) return
    setEditingId(openingId)
    setOpeningId(null)
  }, [openingId, candidates])

  return (
    <div className="h-full overflow-y-auto [scrollbar-gutter:stable]">
      <div className="page-enter mx-auto w-full max-w-[1180px] px-6 py-5">
      <div className="mb-3.5 flex items-end justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-medium">{t('candidates.pageTitle')}</h2>
            <Badge tone="neutral">{t('candidates.people', { n: candidates.length })}</Badge>
          </div>
          <p className="mt-1 text-[11px] text-fg-subtle">
            {t('candidates.pageDesc')}
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          className="gap-1.5"
          onClick={() => setCreating(true)}
        >
          <Plus size={12.5} />
          {t('candidates.newCandidate')}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2.5 min-[1180px]:grid-cols-3">
        {candidates.map((c) => {
          const isCurrent = c.id === candidate.id
          const run = matchRuns[c.id]
          const toggleEnabled = () => {
            if (isCurrent && c.enabled) return
            setCandidateEnabled(c.id, !c.enabled)
            toast(
              t(c.enabled ? 'candidates.toastDisabled' : 'candidates.toastEnabled', {
                name: c.name
              }),
              c.enabled ? 'warning' : 'success'
            )
          }
          return (
            <Card
              key={c.id}
              className={cn(
                'flex flex-col p-3.5 transition-colors',
                isCurrent && 'border-accent/35 bg-accent/[0.04]'
              )}
            >
              <div className="flex items-start gap-2.5">
                <PersonAvatar name={c.name} hue={c.hue} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium">{c.name}</span>
                    {isCurrent ? (
                      <Badge tone="accent">{t('candidates.current')}</Badge>
                    ) : null}
                    <Badge tone={c.enabled ? 'success' : 'neutral'} dot>
                      {c.enabled ? t('candidates.matching') : t('candidates.disabled')}
                    </Badge>
                  </div>
                  <div className="mt-0.5 truncate text-[10.5px] text-fg-subtle">
                    {t('candidates.yearsOld', { headline: c.headline, n: c.years })}
                  </div>
                </div>
                <Popover
                  align="end"
                  trigger={({ toggle }) => (
                    <button
                      onClick={toggle}
                      className="flex h-6 w-6 items-center justify-center rounded text-fg-subtle hover:bg-surface-3 hover:text-fg"
                    >
                      <MoreHorizontal size={14} />
                    </button>
                  )}
                >
                  <MenuItem onClick={() => setEditingId(c.id)}>{t('candidates.editProfile')}</MenuItem>
                  {!isCurrent || !c.enabled ? (
                    <MenuItem onClick={toggleEnabled}>
                      {c.enabled ? t('candidates.disable') : t('candidates.enable')}
                    </MenuItem>
                  ) : null}
                  <MenuItem onClick={() => toast(t('candidates.toastDuplicated'), 'success')}>
                    {t('candidates.duplicate')}
                  </MenuItem>
                  <MenuItem onClick={() => toast(t('candidates.toastArchived'), 'default')}>
                    {t('candidates.archive')}
                  </MenuItem>
                </Popover>
              </div>

              <div className="mt-3 flex items-center justify-between border-y border-line py-2">
                <Stat label={t('candidates.statApplied')} value={c.stats.applied} />
                <Stat label={t('candidates.statPending')} value={c.stats.pending} />
                <Stat label={t('candidates.statReplied')} value={c.stats.replied} />
                <Stat label={t('candidates.statInterview')} value={c.stats.interview} />
                <div className="shrink-0 text-right">
                  <div className="tnum text-[14px] leading-none text-fg">
                    {c.thresholds.reject}
                    <span className="mx-1 text-[11px] text-fg-subtle">/</span>
                    {c.thresholds.auto}
                  </div>
                  <div className="mt-1 whitespace-nowrap text-[9.5px] text-fg-subtle">
                    {t('candidates.thresholdOrder')}
                  </div>
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between text-[9.5px] text-fg-subtle">
                <span>
                  {c.enabled
                    ? t('candidates.matchScan', { n: run?.scanned ?? 0 })
                    : t('candidates.matchPaused')}
                </span>
                <span>
                  {run ? relativeLabel(lang, new Date(run.at).toISOString()) : t('candidates.notScanned')}
                </span>
              </div>

              <div className="mt-2.5 space-y-1.5">
                {/* 新建的档案还没有简历：显示占位而不是一个点开空白的链接 */}
                {c.resumeFile ? (
                  <div className="flex items-center gap-1.5">
                    <FileText size={11} className="shrink-0 text-danger/70" />
                    <ResumeTrigger candidateId={c.id} fileName={c.resumeFile} />
                    <span className="shrink-0 text-[9.5px] text-fg-subtle">
                      {relativeLabel(lang, c.resumeUpdatedAt)}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <FileText size={11} className="shrink-0 text-fg-subtle" />
                    <span className="min-w-0 flex-1 truncate text-[10.5px] text-warning">
                      {t('candidates.resumeMissing')}
                    </span>
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                  <Mail size={11} className="shrink-0 text-fg-subtle" />
                  <span className="min-w-0 flex-1 truncate text-[10.5px] text-fg-muted">
                    {c.smtp ? `${c.email} · ${c.smtp.host}` : t('candidates.smtpNotConfigured')}
                  </span>
                  {c.smtp ? (
                    <Badge tone={c.smtp.verified ? 'success' : 'warning'}>
                      {c.smtp.verified ? t('candidates.smtpVerified') : t('candidates.smtpUnverified')}
                    </Badge>
                  ) : (
                    <Badge tone="danger">{t('candidates.cannotSend')}</Badge>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Inbox size={11} className="shrink-0 text-fg-subtle" />
                  <span className="min-w-0 flex-1 truncate text-[10.5px] text-fg-muted">
                    {c.pop3 ? `${c.pop3.host}:${c.pop3.port}` : t('candidates.pop3NotConfigured')}
                  </span>
                  {c.pop3 ? (
                    <Badge tone={c.pop3.enabled ? 'success' : 'neutral'}>
                      {c.pop3.enabled ? t('candidates.pop3Enabled') : t('candidates.pop3Paused')}
                    </Badge>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <Sparkles size={11} className="shrink-0 text-fg-subtle" />
                  <span className="text-[10.5px] text-fg-subtle">
                    {t('candidates.facts', {
                      projects: c.resumeFacts.projects,
                      experiences: c.resumeFacts.experiences,
                      skills: c.resumeFacts.skills
                    })}
                  </span>
                </div>
              </div>

              <div className="mt-2.5 rounded-md border border-dashed border-line-strong px-2 py-1.5">
                <div className="mb-0.5 text-[9.5px] uppercase tracking-wider text-fg-subtle">
                  {t('candidates.requirement')}
                </div>
                <p className="line-clamp-3 text-[10.5px] leading-relaxed text-fg-muted">{c.note}</p>
              </div>

              <div className="mt-auto flex items-center gap-1.5 pt-3">
                <Button
                  variant={isCurrent ? 'subtle' : 'outline'}
                  size="sm"
                  className="flex-1 gap-1.5"
                  disabled={isCurrent}
                  onClick={() => {
                    setCandidateId(c.id)
                    toast(t('candidates.toastSwitched', { name: c.name }), 'success')
                  }}
                >
                  {isCurrent ? <Check size={11} /> : <UserRound size={11} />}
                  {isCurrent ? t('candidates.inUse') : t('candidates.switchTo')}
                </Button>
                <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setEditingId(c.id)}>
                  <Pencil size={11} />
                  {t('common.edit')}
                </Button>
                <span
                  title={
                    isCurrent && c.enabled
                      ? t('candidates.currentCannotDisable')
                      : c.enabled
                        ? t('candidates.disableHint')
                        : t('candidates.enableHint')
                  }
                >
                  <Button
                    variant={c.enabled ? 'ghost' : 'outline'}
                    size="sm"
                    className="gap-1.5"
                    disabled={isCurrent && c.enabled}
                    onClick={toggleEnabled}
                  >
                    <Power size={11} />
                    {c.enabled ? t('candidates.disable') : t('candidates.enable')}
                  </Button>
                </span>
              </div>
            </Card>
          )
        })}

        <button
          onClick={() => setCreating(true)}
          className="flex min-h-[240px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong text-fg-subtle transition-colors hover:border-accent/40 hover:bg-accent/[0.03] hover:text-fg-muted"
        >
          <Plus size={18} />
          <span className="text-[11.5px]">{t('candidates.newHint')}</span>
          <span className="text-[10px]">{t('candidates.newSubHint')}</span>
        </button>
      </div>

      <div className="mt-3 flex items-start gap-2 rounded-lg border border-line bg-surface/60 px-3.5 py-2.5 text-[10.5px] leading-relaxed text-fg-subtle">
        <Sparkles size={11} className="mt-0.5 shrink-0" />
        <span>
          {t('candidates.footerNote')}
        </span>
      </div>

      {creating ? (
        <NewCandidateDialog
          open
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false)
            // 建完直接把他打开在「简历与诉求」：用户新建档案就是要传简历，
            // 让他在列表里再找一次新卡片纯属多余动作
            setOpeningId(id)
          }}
        />
      ) : null}

      {editing ? (
        <CandidateEditorDialog
          key={editing.id}
          candidate={editing}
          open
          initialSection={editing.resumeFile ? undefined : 'resume'}
          onClose={() => setEditingId(null)}
        />
      ) : null}
      </div>
    </div>
  )
}
