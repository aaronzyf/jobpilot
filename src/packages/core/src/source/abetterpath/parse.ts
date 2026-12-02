/** abetterpath 结构化字段 → NormalizedJob。纯函数，离线可测。 */

import type { EmploymentType, RemoteType, SubmitChannel } from '../../domain/types'
import { isChineseCity } from '../v2ex/parse'
import { oneLine, truncate } from '../v2ex/text'
import type { AbpCompany, AbpJob } from './api'

export function cityOf(job: AbpJob): string | undefined {
  const places = (job.locations ?? [])
    .map((place) => oneLine(String(place)))
    .filter((place) => place.length > 0)
  if (places.length === 0) return undefined
  if (places.length === 1) return places[0]
  return `${places.slice(0, 2).join('/')} 等 ${places.length} 城`
}

export function countryOf(job: AbpJob): string | undefined {
  const first = (job.locations ?? []).map((p) => oneLine(String(p))).find(Boolean)
  return first && isChineseCity(first) ? '中国' : undefined
}

export function remoteTypeOf(job: AbpJob): RemoteType | undefined {
  const modes = (job.work_modes ?? []).map((mode) => String(mode).toLowerCase())
  const hasRemote = modes.includes('remote')
  const hasOnsite = modes.includes('onsite')
  if (hasRemote && hasOnsite) return 'hybrid'
  if (hasRemote) return 'remote'
  if (hasOnsite) return 'onsite'
  // 旧字段只表示「含远程」，不作为 hybrid 的证据
  return job.remote === true ? 'remote' : undefined
}

export function employmentTypeOf(job: AbpJob): EmploymentType | undefined {
  const values = (job.work_types ?? []).map((type) => String(type).toLowerCase())
  if (values.includes('full_time') || values.includes('fulltime')) return 'fulltime'
  if (values.includes('part_time') || values.includes('parttime')) return 'parttime'
  if (values.includes('internship') || values.includes('intern')) return 'intern'
  if (values.includes('contract')) return 'contract'
  return undefined
}

export interface AbpSalary {
  text?: string
  min?: number
  max?: number
  currency?: string
}

/** 只折算成「月薪」这一种口径，与项目里其它渠道的可比字段保持一致 */
export function salaryOf(job: AbpJob): AbpSalary | undefined {
  const min = Number(job.salary_min)
  const max = Number(job.salary_max)
  const hasNumber = Number.isFinite(min) && min > 0
  const hasMax = Number.isFinite(max) && max > min
  const text = oneLine(job.salary_text ?? '')
  const currency = oneLine(job.salary_currency ?? '') || undefined

  if (!hasNumber && !text) return undefined
  if (!hasNumber) return { text, currency }

  const period = String(job.salary_period ?? 'month').toLowerCase()
  const factor = period === 'year' ? 1 / 12 : period === 'hour' ? 160 : 1
  const money = (value: number) => `${currency ? `${currency} ` : ''}${Math.round(value).toLocaleString('en-US')}`
  const label = period === 'year' ? '年' : period === 'hour' ? '小时' : '月'
  const built = `${money(min)}${hasMax ? `–${money(max)}` : ''} / ${label}`

  return {
    text: text || built,
    min: Math.round(min * factor),
    ...(hasMax ? { max: Math.round(max * factor) } : {}),
    currency
  }
}

function applyKind(apply: string): { channel: SubmitChannel; email?: string; url?: string } {
  const value = apply.trim()
  if (/^https?:\/\//i.test(value)) return { channel: 'ats-form', url: value }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { channel: 'email', email: value }
  // Telegram / 微信只是联系方式，没有站内投递能力，不能谎称 platform-message
  return { channel: 'manual' }
}

export function submitOf(job: AbpJob): {
  channel: SubmitChannel
  emails?: string[]
  url?: string
} {
  const value = job.apply?.trim()
  if (!value) return { channel: 'manual' }
  const kind = applyKind(value)
  return {
    channel: kind.channel,
    ...(kind.email ? { emails: [kind.email] } : {}),
    ...(kind.url ? { url: kind.url } : {})
  }
}

function labelOfMode(mode: string): string {
  const value = mode.toLowerCase()
  if (value === 'remote') return '远程'
  if (value === 'onsite') return '现场'
  if (value === 'hybrid') return '混合办公'
  return mode
}

export function tagsOf(job: AbpJob): string[] {
  const tags: string[] = (job.categories ?? []).map((tag) => oneLine(String(tag))).filter(Boolean)
  for (const mode of job.work_modes ?? []) tags.push(labelOfMode(String(mode)))
  if (job.experience) tags.push(`经验 ${oneLine(job.experience)}`)
  if (job.token_equity) tags.push('代币激励')
  if (job.headhunter?.name) tags.push('猎头')
  if (job.contact_hidden) tags.push('联系信息隐藏')
  return [...new Set(tags)]
}

export function bullets(description: string): string[] {
  return description
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim())
    .filter((line) => line.length >= 4 && line.length <= 200)
}

export function descriptionOf(job: AbpJob): string {
  return oneLine(job.description ?? '') ? String(job.description ?? '').trim() : ''
}

export function normalizeJob(job: AbpJob, company?: AbpCompany) {
  const salary = salaryOf(job)
  const submit = submitOf(job)
  const description = descriptionOf(job)
  const name = company?.name?.trim() || 'abetterpath'
  const title = oneLine(job.title) || '未命名岗位'

  return {
    sourceId: 'abetterpath',
    externalId: job.id,
    company: name,
    title: truncate(title, 140),
    city: cityOf(job),
    country: countryOf(job),
    remoteType: remoteTypeOf(job),
    employmentType: employmentTypeOf(job),
    salaryMin: salary?.min,
    salaryMax: salary?.max,
    salaryCurrency: salary?.currency,
    salaryText: salary?.text,
    description,
    contactEmails: submit.emails,
    externalUrl: submit.url ?? `https://abetterpath.xyz/jobs/${job.id}`,
    submitChannel: submit.channel,
    postedAt: job.posted_at ? new Date(job.posted_at) : undefined,
    tags: tagsOf(job),
    jdSummary: truncate(oneLine(description) || title, 180)
  }
}
