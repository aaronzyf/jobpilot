import { useEffect, useState } from 'react'
import { Cloud, Crown, Info, Sparkles, Users } from 'lucide-react'
import type { AuthQuota } from '@core'
import { PersonAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Card, SectionTitle } from '@/components/ui/card'
import { useI18n, type TKey } from '@/i18n'
import { tokenLabel } from '@/lib/meta'
import { useApp } from '@/lib/store'
import { ipc } from '@/services/ipc'
import { cn } from '@/lib/utils'

const benefits: { icon: typeof Cloud; titleKey: TKey; descKey: TKey }[] = [
  { icon: Cloud, titleKey: 'membership.benefitSync', descKey: 'membership.benefitSyncDesc' },
  { icon: Users, titleKey: 'membership.benefitProfiles', descKey: 'membership.benefitProfilesDesc' },
  { icon: Sparkles, titleKey: 'membership.benefitQuota', descKey: 'membership.benefitQuotaDesc' }
]

/**
 * 会员中心。
 *
 * 账号与额度都来自服务端：额度在进页面时读一次，读不到就退化成占位，
 * 不阻塞其余内容——离线时这一页仍然能看清账号状态与权益规划。
 */
export function Membership() {
  const { auth } = useApp()
  const { t, lang } = useI18n()
  const [quota, setQuota] = useState<AuthQuota | null>(null)

  useEffect(() => {
    let alive = true
    void ipc
      .call('auth:quota')
      .catch(() => null)
      .then((next) => {
        if (alive) setQuota(next)
      })
    return () => {
      alive = false
    }
  }, [])

  const account = auth.account
  const nickname = auth.displayName || account || t('membership.accountFallback')
  const total = quota?.grantedTokens ?? 0
  const used = quota?.usedTokens ?? 0
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((used / total) * 100))) : 0
  const exhausted = quota !== null && quota.remainingTokens <= 0
  const planName = quota
    ? quota.plan === 'free'
      ? t('membership.planFree')
      : quota.plan.toUpperCase()
    : t('membership.planFree')

  /** 单价是「分 / 百万 token」，界面上换成元，两位小数足够 */
  const price = (cents: number) => `¥${(cents / 100).toFixed(2)}`

  return (
    <div className="h-full overflow-y-auto [scrollbar-gutter:stable]">
      <div className="mx-auto max-w-[960px] px-6 py-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-strong">
            <Crown size={19} strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <h1 className="text-[16px] font-medium tracking-tight text-fg">
              {t('membership.title')}
            </h1>
            <p className="mt-0.5 text-[11px] text-fg-muted">{t('membership.desc')}</p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3">
          <Card>
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
              <div className="text-[12.5px] font-medium text-fg">{t('membership.accountCard')}</div>
              <Badge tone="accent" dot>
                {planName}
              </Badge>
            </div>
            <div className="flex items-center gap-3 px-4 py-4">
              <PersonAvatar name={nickname} hue={262} size={38} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-fg">{nickname}</div>
                <div className="mt-0.5 truncate text-[10.5px] text-fg-subtle">
                  {account ? `@${account}` : t('membership.method')}
                  {auth.email ? ` · ${auth.email}` : ''}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line px-4 py-3">
              <div>
                <div className="text-[10.5px] text-fg-subtle">{t('membership.statusLabel')}</div>
                <div className="mt-1 text-[11.5px] text-fg">
                  {auth.signedIn ? t('membership.statusSignedIn') : t('membership.statusSignedOut')}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] text-fg-subtle">{t('membership.planLabel')}</div>
                <div className="mt-1 text-[11.5px] text-fg">{planName}</div>
              </div>
            </div>
            <p className="border-t border-line px-4 py-3 text-[10.5px] leading-relaxed text-fg-subtle">
              {t('membership.noticeDesc')}
            </p>
          </Card>

          <Card className="px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12px] font-medium text-fg">{t('membership.quotaCard')}</span>
              <span className="text-[10.5px] text-fg-subtle">
                {quota ? t('membership.quotaNoReset') : ''}
              </span>
            </div>

            {quota ? (
              <>
                <div className="mt-3 flex items-baseline justify-between gap-2">
                  <span className="text-[10.5px] text-fg-subtle">{t('membership.quotaUsedOf')}</span>
                  <span className="text-[15px] font-medium tabular-nums text-fg">
                    {tokenLabel(lang, used)} / {tokenLabel(lang, total)}
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-4">
                  <div
                    className={cn(
                      'h-full rounded-full',
                      exhausted ? 'bg-danger' : pct >= 90 ? 'bg-warning' : 'bg-accent'
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5 text-[10.5px]">
                  <span className="text-fg-subtle">{t('membership.quotaRemaining')}</span>
                  <span className={cn('tabular-nums', exhausted ? 'text-danger' : 'text-fg-muted')}>
                    {exhausted
                      ? t('account.quotaExhausted')
                      : `${tokenLabel(lang, quota.remainingTokens)} token`}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-fg-subtle">{t('membership.quotaDaily')}</span>
                  <span className="tabular-nums text-fg-muted">
                    {t('membership.quotaTimes', {
                      used: quota.dailyUsed,
                      limit: quota.dailyLimit
                    })}
                  </span>
                </div>
              </>
            ) : (
              <div className="mt-3 flex flex-col items-start gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface-2 text-fg-subtle">
                  <Info size={14} strokeWidth={1.8} />
                </span>
                <p className="text-[11px] leading-relaxed text-fg-muted">
                  {t('membership.quotaEmpty')}
                </p>
              </div>
            )}
          </Card>
        </div>

        {quota && quota.rates.length > 0 ? (
          <div className="mt-5">
            <SectionTitle title={t('membership.ratesTitle')} hint={t('membership.ratesHint')} />
            <Card>
              <div className="grid grid-cols-[minmax(0,1fr)_90px_90px] gap-3 border-b border-line px-4 py-2 text-[10.5px] text-fg-subtle">
                <span>{t('membership.rateModel')}</span>
                <span className="text-right">{t('membership.rateInput')}</span>
                <span className="text-right">{t('membership.rateOutput')}</span>
              </div>
              {quota.rates.map((rate) => (
                <div
                  key={rate.model}
                  className="grid grid-cols-[minmax(0,1fr)_90px_90px] gap-3 border-b border-line/60 px-4 py-2 text-[11.5px] last:border-b-0"
                >
                  <span className="truncate font-medium text-fg">{rate.model}</span>
                  <span className="text-right tabular-nums text-fg-muted">
                    {price(rate.inputCentsPerMTok)}
                  </span>
                  <span className="text-right tabular-nums text-fg-muted">
                    {price(rate.outputCentsPerMTok)}
                  </span>
                </div>
              ))}
            </Card>
          </div>
        ) : null}

        <div className="mt-5">
          <SectionTitle
            title={t('membership.benefitsTitle')}
            hint={t('membership.benefitsHint')}
          />
          <div className="grid grid-cols-3 gap-3">
            {benefits.map(({ icon: Icon, titleKey, descKey }) => (
              <Card key={titleKey} className="px-4 py-3.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface-2 text-accent-strong">
                  <Icon size={14} strokeWidth={1.8} />
                </span>
                <div className="mt-2.5 text-[12px] font-medium text-fg">{t(titleKey)}</div>
                <p className="mt-1 text-[10.5px] leading-relaxed text-fg-muted">{t(descKey)}</p>
              </Card>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
