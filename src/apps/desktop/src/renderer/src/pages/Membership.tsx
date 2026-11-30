import { Cloud, Crown, Info, Sparkles, Users } from 'lucide-react'
import { PersonAvatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Card, SectionTitle } from '@/components/ui/card'
import { useI18n, type TKey } from '@/i18n'
import { useApp } from '@/lib/store'

const benefits: { icon: typeof Cloud; titleKey: TKey; descKey: TKey }[] = [
  { icon: Cloud, titleKey: 'membership.benefitSync', descKey: 'membership.benefitSyncDesc' },
  { icon: Users, titleKey: 'membership.benefitProfiles', descKey: 'membership.benefitProfilesDesc' },
  { icon: Sparkles, titleKey: 'membership.benefitQuota', descKey: 'membership.benefitQuotaDesc' }
]

/** 会员中心：先展示当前账号与权益规划，真实套餐服务接入后再替换占位信息 */
export function Membership() {
  const { auth } = useApp()
  const { t } = useI18n()
  const account = auth.account || t('membership.accountFallback')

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
                {t('membership.planFree')}
              </Badge>
            </div>
            <div className="flex items-center gap-3 px-4 py-4">
              <PersonAvatar name={account} hue={262} size={38} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-fg">{account}</div>
                <div className="mt-0.5 text-[10.5px] text-fg-subtle">
                  {t('membership.method')}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line px-4 py-3">
              <div>
                <div className="text-[10.5px] text-fg-subtle">{t('membership.statusLabel')}</div>
                <div className="mt-1 text-[11.5px] text-fg">{t('membership.statusSignedIn')}</div>
              </div>
              <div>
                <div className="text-[10.5px] text-fg-subtle">{t('membership.planLabel')}</div>
                <div className="mt-1 text-[11.5px] text-fg">{t('membership.planFree')}</div>
              </div>
            </div>
          </Card>

          <Card className="flex flex-col gap-2.5 px-4 py-3.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface-2 text-accent-strong">
              <Info size={14} strokeWidth={1.8} />
            </span>
            <div className="text-[12px] font-medium text-fg">{t('membership.noticeTitle')}</div>
            <p className="text-[11px] leading-relaxed text-fg-muted">{t('membership.noticeDesc')}</p>
          </Card>
        </div>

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
