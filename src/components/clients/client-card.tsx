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
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        state !== 'quiet' ? 'bg-status-warning/14 text-status-warning' : 'bg-muted text-muted-foreground',
      )}
    >
      <Icon className="size-3" aria-hidden />
      {t(`state.${state}`)}
    </span>
  )
}

/** One person at a glance. It grows into their file when opened. */
export function ClientCard({
  file,
  now,
  index,
  open,
  onOpen,
  side,
}: {
  file: ClientFile
  now: number
  index: number
  /** Its file is on screen: the card lends it its name to travel. */
  open: boolean
  onOpen: () => void
  /** The figure or stage that matters in this list. */
  side: ReactNode
}) {
  const t = useTranslations('Clients')
  const format = useFormatter()
  const next = latestCall(file)?.next_step
  const at = lastContact(file)
  return (
    <button
      type="button"
      onClick={onOpen}
      style={{ viewTransitionName: open ? 'none' : `client-${file.id}`, animationDelay: `${Math.min(index, 12) * 35}ms` }}
      className="client-morph rise group flex h-full w-full flex-col gap-3 rounded-xl bg-card p-4 text-left ring-1 ring-foreground/10 transition-[translate,box-shadow,background-color] duration-200 hover:-translate-y-1 hover:bg-card-2 hover:shadow-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:translate-y-0"
    >
      <span className="flex w-full items-center gap-3">
        <Avatar>
          <AvatarFallback>{initialsOf(file.name)}</AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-foreground">{file.name || file.phone}</span>
          <span className="block truncate text-xs text-muted-foreground">{file.company || file.phone}</span>
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-[translate,color] duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary" aria-hidden />
      </span>
      <span className="line-clamp-2 min-h-10 text-sm text-muted-foreground">
        {next ? <><b className="font-medium text-foreground">{t('next')}:</b> {next}</> : latestChat(file)?.last_message_text || t('noMessages')}
      </span>
      <span className="mt-auto flex w-full flex-wrap items-center justify-between gap-2">
        {side}
        <StateChip file={file} now={now} />
        {at > 0 && <span className="text-xs text-muted-foreground tabular-nums">{format.relativeTime(new Date(at), new Date(now))}</span>}
      </span>
    </button>
  )
}
