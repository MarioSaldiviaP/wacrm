'use client'

import { useRouter } from 'next/navigation'
import { Briefcase, ChevronDown, Plus, Radio, UserPlus, Zap } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'

import { buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useBrand } from '@/hooks/use-brand'
import {
  OVERVIEW_RANGES,
  minutesBetween,
  needsSetup,
  type DashboardOverview,
  type OverviewRange,
} from '@/lib/dashboard/overview'
import { Skeleton } from './skeleton'
import { useFormatDuration } from './use-format-duration'
import { WhatsAppHealthChip } from './whatsapp-health-chip'

const NEW_ITEMS = [
  { key: 'newContact', href: '/contacts', icon: UserPlus },
  { key: 'newDeal', href: '/pipelines', icon: Briefcase },
  { key: 'newBroadcast', href: '/broadcasts/new', icon: Radio },
  { key: 'newAutomation', href: '/automations/new', icon: Zap },
] as const

function partOfDay(date: Date): 'morning' | 'afternoon' | 'evening' {
  const h = date.getHours()
  if (h < 12) return 'morning'
  if (h < 18) return 'afternoon'
  return 'evening'
}

export function OverviewHeader({
  data,
  now,
  name,
  range,
  onRangeChange,
}: {
  data: DashboardOverview | null
  now: number
  name: string | null
  range: OverviewRange
  onRangeChange: (range: OverviewRange) => void
}) {
  const t = useTranslations('Dashboard.overview.header')
  const locale = useLocale()
  const { brand } = useBrand()
  const router = useRouter()
  const formatDuration = useFormatDuration()
  const firstName = name?.trim().split(/\s+/)[0] || null

  let context: string | null = null
  if (data) {
    const a = data.attention
    if (needsSetup(data.setup)) context = t('contextSetup')
    else if (a.waiting > 0 && a.oldestWaitingSince)
      context = t('contextWaiting', {
        count: a.waiting,
        wait: formatDuration(minutesBetween(a.oldestWaitingSince, now)),
      })
    else context = t('contextClear')
  }

  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {data && brand.hero ? (
          <Hero
            waiting={needsSetup(data.setup) ? null : data.attention.waiting}
            context={context}
            now={now}
            locale={locale}
          />
        ) : data ? (
          <>
            <h2 className="text-xl font-semibold tracking-tight text-foreground">
              {firstName
                ? t(`greeting.${partOfDay(new Date(now))}`, { name: firstName })
                : t(`greetingNoName.${partOfDay(new Date(now))}`)}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{context}</p>
          </>
        ) : (
          <>
            <Skeleton className="h-6 w-56" />
            <Skeleton className="mt-2 h-4 w-80" />
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <WhatsAppHealthChip />
        <Tabs value={String(range)} onValueChange={(v) => onRangeChange(Number(v) as OverviewRange)}>
          <TabsList aria-label={t('rangeLabel')}>
            {OVERVIEW_RANGES.map((r) => (
              <TabsTrigger key={r} value={String(r)} className="px-2.5 text-xs">
                {t(`range.${r}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonVariants({ size: 'sm' })}>
            <Plus aria-hidden />
            {t('new')}
            <ChevronDown className="opacity-70" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {NEW_ITEMS.map(({ key, href, icon: Icon }) => (
              <DropdownMenuItem key={key} onClick={() => router.push(href)}>
                <Icon aria-hidden />
                {t(key)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

/**
 * The opening of the Bossmaker One home screen, for the brand that
 * shares its look: the date in a quiet pill, then one light headline
 * that says how many chats are waiting — the count as a word, in the
 * aurora — and the usual context line under it.
 */
function Hero({
  waiting,
  context,
  now,
  locale,
}: {
  /** Chats waiting for a reply; null while the account is still being set up. */
  waiting: number | null
  context: string | null
  now: number
  locale: string
}) {
  const t = useTranslations('Dashboard.overview.header')
  const date = new Date(now)
  const day = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date)
  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)

  // "Cinco", not "5" — up to twelve; past that the figure reads faster.
  const words = t('hero.words').split('|')
  const word =
    waiting !== null && waiting >= 2 ? (words[waiting - 2] ?? String(waiting)) : String(waiting ?? '')
  const aurora = (chunks: React.ReactNode) => <span className="bm-aurora-text">{chunks}</span>

  return (
    <>
      <span className="bm-eyebrow">
        <i aria-hidden />
        {day} · {time}
      </span>
      <h2 className="bm-h1">
        {waiting === null
          ? t.rich('hero.setup', { n: aurora })
          : t.rich('hero.waiting', { count: waiting, word, n: aurora })}
      </h2>
      {context && <p className="mt-2.5 text-[15px] text-muted-foreground">{context}</p>}
    </>
  )
}
