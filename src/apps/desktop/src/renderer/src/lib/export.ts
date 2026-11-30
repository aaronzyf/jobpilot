import type { ApplicationView, InterviewView, JobView, SaveResult } from '@core'
import type { TKey } from '@/i18n'
import { channelMeta, employmentMeta, statusMeta, workModeMeta } from '@/lib/meta'
import { ipc } from '@/services/ipc'

/**
 * 导出与日历。
 *
 * 内容在这里拼，落盘交给主进程（`file:save-text` 会弹系统另存对话框）。
 * 渲染层不碰绝对路径，导出失败也只可能有两种：用户取消，或者写盘报错。
 */

type Cell = string | number | boolean | null | undefined
type Translate = (key: TKey, vars?: Record<string, string | number>) => string

/**
 * CSV 转义。
 *
 * 逗号、引号、换行都必须进引号，否则 Excel 会多切一列；
 * 换行压成空格而不是保留——表格里一个单元格跨行，重新导入时行数会错。
 */
function csvCell(value: Cell): string {
  if (value === null || value === undefined) return ''
  const text = String(value).replace(/\r?\n/g, ' ')
  return /[",;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(header: string[], rows: Cell[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
}

/** 落盘：取消返回 canceled，界面据此静默 */
export async function saveText(name: string, content: string): Promise<SaveResult> {
  return ipc.call('file:save-text', { name, content })
}

/** 文件名用本地日期：UTC 在东八区凌晨会显示成前一天 */
const stamp = (): string => {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function jobsCsv(jobs: JobView[], candidateId: string, t: Translate): string {
  const header = [
    t('export.jobCompany'),
    t('export.jobTitle'),
    t('export.jobLocation'),
    t('export.jobWorkMode'),
    t('export.jobEmployment'),
    t('export.jobSalary'),
    t('export.jobSource'),
    t('export.jobPostedAt'),
    t('export.jobScore'),
    t('export.jobApplicants'),
    t('export.jobSaved')
  ]
  const rows = jobs.map((job) => [
    job.company,
    job.title,
    [job.city, job.country].filter(Boolean).join(', '),
    t(workModeMeta[job.workMode].labelKey),
    t(employmentMeta[job.employment]),
    job.salaryText,
    job.sourceName,
    job.postedAt,
    job.matches[candidateId]?.score ?? '',
    job.applicants,
    job.saved ? t('export.yes') : t('export.no')
  ])
  return toCsv(header, rows)
}

export function applicationsCsv(
  applications: ApplicationView[],
  jobs: JobView[],
  t: Translate
): string {
  const byId = new Map(jobs.map((job) => [job.id, job]))
  const header = [
    t('export.appCompany'),
    t('export.appTitle'),
    t('export.appStatus'),
    t('export.appChannel'),
    t('export.appSubmittedAt'),
    t('export.appScore'),
    t('export.appTo'),
    t('export.appSubject'),
    t('export.appError')
  ]
  const rows = applications.map((item) => {
    const job = byId.get(item.jobId)
    return [
      job?.company ?? '',
      job?.title ?? '',
      t(statusMeta[item.status].labelKey),
      t(channelMeta[item.channel].labelKey),
      item.submittedAt,
      item.score,
      item.to ?? '',
      item.subject ?? '',
      item.error ?? ''
    ]
  })
  return toCsv(header, rows)
}

export function jobsFileName(): string {
  return `jobpilot-jobs-${stamp()}.csv`
}

export function applicationsFileName(): string {
  return `jobpilot-applications-${stamp()}.csv`
}

/**
 * iCalendar 文本。
 *
 * 只生成单事件：面试时间、时长、形式、地点与面试官进 description，
 * 另加提前 15 分钟提醒。时间是 UTC（`Z` 结尾），不写 VTIMEZONE——
 * 少一段容易写错的时区定义，各日历客户端都能正确换算成本地时间。
 */
export function interviewIcs(
  interview: InterviewView,
  job: JobView | undefined,
  t: Translate,
  labels: { round: string; format: string }
): string {
  const start = new Date(interview.startsAt)
  const end = new Date(start.getTime() + interview.durationMin * 60_000)
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(
      d.getUTCDate()
    ).padStart(2, '0')}T${String(d.getUTCHours()).padStart(2, '0')}${String(
      d.getUTCMinutes()
    ).padStart(2, '0')}${String(d.getUTCSeconds()).padStart(2, '0')}Z`

  const summary = t('export.icsSummary', {
    company: job?.company ?? '',
    title: job?.title ?? ''
  })
  const people = interview.interviewers.map((p) => `${p.name}（${p.title}）`).join('、')
  // 文本字段里的逗号、分号、反斜杠在 iCalendar 里都是分隔符，必须先转义；
  // 换行是两字符的 `\n` 字面量，所以先转义各段再拼，不能整体转义一遍
  // （整体转会把它变成 `\\n`，日历里就显示成反斜杠加 n）
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1')
  const description = [
    t('export.icsRound', { round: labels.round, index: interview.roundIndex }),
    t('export.icsFormat', { format: labels.format }),
    people ? t('export.icsInterviewers', { people }) : '',
    interview.note ? t('export.icsNote', { note: interview.note }) : '',
    job ? t('export.icsJobLink', { company: job.company, title: job.title }) : ''
  ]
    .filter(Boolean)
    .map((line) => esc(line.replace(/\r?\n/g, ' ')))
    .join('\\n')

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//jobpilot//interview//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${interview.id}@jobpilot`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(summary)}`,
    `DESCRIPTION:${description}`,
    `LOCATION:${esc(interview.place || '')}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(summary)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].join('\r\n')
}

export function interviewFileName(interview: InterviewView): string {
  const day = interview.startsAt.slice(0, 10)
  return `jobpilot-interview-${day}.ics`
}
