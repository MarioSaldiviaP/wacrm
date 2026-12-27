'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Briefcase, Plus, Radio, UserPlus, Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Title } from '@/components/layout/title'
import { buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  OVERVIEW_RANGES,
  needsSetup,
  type DashboardOverview,
  type OverviewRange,
} from '@/lib/dashboard/overview'
import { dayOf } from '@/lib/clients/care'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { FailedMessagesDialog } from './failed-messages-dialog'
import { Skeleton } from './skeleton'
import { WhatsAppHealthChip } from './whatsapp-health-chip'

const NEW_ITEMS = [
  { key: 'newContact', href: '/contacts', icon: UserPlus },
  { key: 'newDeal', href: '/pipelines', icon: Briefcase },
  { key: 'newBroadcast', href: '/broadcasts/new', icon: Radio },
  { key: 'newAutomation', href: '/automations/new', icon: Zap },
] as const

const FACT = 'rounded underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/** One headline, how many chats wait, and under it only what fails: what is fine says nothing, and who waits comes below. */
export function OverviewHeader({
  data,
  range,
  onRangeChange,
}: {
  data: DashboardOverview | null
  range: OverviewRange
  onRangeChange: (range: OverviewRange) => void
}) {
  const t = useTranslations('Dashboard.overview.header')
  const router = useRouter()

  return (
    <div className="flex items-start justify-between gap-x-6 gap-y-3 max-sm:flex-wrap">
      <div className="min-w-0">
        {data ? (
          <Headline data={data} />
        ) : (
          <>
            <Skeleton className="h-9 w-80 max-w-full" />
            <Skeleton className="mt-2 h-5 w-96 max-w-full" />
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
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
          <DropdownMenuTrigger aria-label={t('new')} title={t('new')} className={buttonVariants({ variant: 'outline', size: 'icon' })}>
            <Plus aria-hidden />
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

/** What is owed by today, by its name: nobody waiting isn't the same as nothing to do. */
function DueToday() {
  const t = useTranslations('Dashboard.overview.header')
  const [due, setDue] = useState<{ count: number; id: string; title: string; name: string } | null>(null)
  useEffect(() => {
    void createClient()
      .from('care_items')
      .select('title, contact_id, contact:contacts(name)', { count: 'exact' })
      .neq('status', 'done')
      .lte('due_at', dayOf(Date.now()))
      .order('due_at')
      .limit(1)
      .then(({ data, count, error }) => {
        if (error) return console.error('[dashboard] due', error.message)
        const first = data?.[0] as unknown as { title: string; contact_id: string; contact: { name: string | null } | null } | undefined
        setDue(first ? { count: count ?? 1, id: first.contact_id, title: first.title, name: first.contact?.name ?? '' } : null)
      })
  }, [])
  if (!due) return null
  return (
    <Link href={due.count > 1 ? '/service?kind=late' : `/service?open=${due.id}`} className={cn(FACT, 'text-base text-foreground')}>
      {t('due', { count: due.count, title: due.title, name: due.name })}
    </Link>
  )
}

function Headline({ data }: { data: DashboardOverview }) {
  const t = useTranslations('Dashboard.overview.header')
  const [failedOpen, setFailedOpen] = useState(false)
  const { waiting, failed, failedMessages } = data.attention

  if (needsSetup(data.setup)) {
    return (
      <>
        <Title>{t('hero.setup')}</Title>
        <p className="mt-2 text-sm text-(--ink-2)">{t('contextSetup')}</p>
      </>
    )
  }
  // "Cinco", not "5" — up to twelve; past that the figure reads faster.
  const word = t('hero.words').split('|')[waiting - 2] ?? String(waiting)
  return (
    <>
      <Title>{t('hero.waiting', { count: waiting, word })}</Title>
      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm text-(--ink-2) tabular-nums">
        <DueToday />
        <WhatsAppHealthChip className={FACT} />
        {failed > 0 && (
          <button type="button" title={t('failedMeta')} onClick={() => setFailedOpen(true)} className={cn(FACT, 'text-status-critical hover:text-status-critical')}>
            {t('failed', { count: failed })}
          </button>
        )}
      </div>
      <FailedMessagesDialog open={failedOpen} onOpenChange={setFailedOpen} messages={failedMessages} total={failed} />
    </>
  )
}
