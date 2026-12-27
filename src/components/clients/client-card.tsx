'use client'

import type { ReactNode } from 'react'
import { ArrowUpRight, Clock, MoonStar, TrendingDown } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { initialsOf } from '@/components/dashboard/initials'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { clientState, lastContact, latestCall, latestChat, type ClientFile } from '@/lib/clients/file'
import { cn } from '@/lib/utils'

/** What a person needs now. Nothing to say when all is well. */
export function StateChip({ file, now }: { file: ClientFile; now: number }) {
  const t = useTranslations('Clients')
  const state = clientState(file, now)
  if (state === 'ok') return null
  const Icon = state === 'waiting' ? Clock : state === 'lapsed' ? TrendingDown : MoonStar
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-xs',
        state === 'waiting' ? 'rounded-full bg-status-warning/14 px-2 py-0.5 font-medium text-status-warning' : state === 'lapsed' ? 'text-status-warning' : 'text-muted-foreground',
      )}
    >
      <Icon className="size-3" aria-hidden />
      {t(`state.${state}`)}
    </span>
  )
}

/** One person at a glance. */
export function ClientCard({
  file,
  now,
  index,
  needy = false,
  onOpen,
  side,
}: {
  file: ClientFile
  now: number
  index: number
  /** This list says they need something, besides what their file says. */
  needy?: boolean
  onOpen: () => void
  /** The figure or stage that matters in this list. */
  side: ReactNode
}) {
  const t = useTranslations('Clients')
  const tCare = useTranslations('Care')
  const format = useFormatter()
  const next = latestCall(file)?.next_step
  const why = file.customer_care?.no_buy_reason
  const at = lastContact(file)
  // Full ink for whoever needs something; the rest are there to be found.
  const state = clientState(file, now)
  const asks = needy || state === 'waiting' || state === 'lapsed'
  return (
    <button
      type="button"
      data-who={file.id}
      onClick={onOpen}
      style={{ viewTransitionName: `client-${file.id}`, animationDelay: `${Math.min(index, 12) * 35}ms` }}
      className={cn(
        'client-morph rise group flex h-full w-full flex-col gap-3 rounded-xl p-4 text-left ring-1 transition-[translate,box-shadow,background-color] duration-200 hover:-translate-y-1 hover:bg-card-2 hover:shadow-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:translate-y-0',
        asks ? 'bg-card ring-foreground/10' : 'text-(--ink-2) ring-foreground/6',
      )}
    >
      <span className="flex w-full items-center gap-3">
        <Avatar>
          <AvatarFallback>{initialsOf(file.name)}</AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate', asks && 'font-medium text-foreground')}>{file.name || file.phone}</span>
          <span className="block truncate text-xs text-muted-foreground">{file.company || file.phone}</span>
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-[translate,color] duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary" aria-hidden />
      </span>
      <span className="line-clamp-2 min-h-10 text-sm text-muted-foreground">
        {next ? <><b className={cn('font-medium', asks && 'text-foreground')}>{t('next')}:</b> {next}</> : why ? <><b className={cn('font-medium', asks && 'text-foreground')}>{tCare('why')}:</b> {why}</> : latestChat(file)?.last_message_text || t('noMessages')}
      </span>
      <span className="mt-auto flex w-full flex-wrap items-center justify-between gap-2">
        <span className={cn('min-w-0', asks && 'font-semibold text-foreground')}>{side}</span>
        <StateChip file={file} now={now} />
        {at > 0 && <span className="text-xs text-muted-foreground tabular-nums">{format.relativeTime(new Date(at), new Date(now))}</span>}
      </span>
    </button>
  )
}
