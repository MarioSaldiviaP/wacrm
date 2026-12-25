'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { minutesBetween, type DashboardOverview } from '@/lib/dashboard/overview'
import { initialsOf } from './initials'
import { Skeleton } from './skeleton'
import { useFormatDuration } from './use-format-duration'

const WINDOW_WARNING_MINUTES = 120
/** One row under the headline; the rest is in the inbox. */
const SHOWN = 3

/** Who the headline counts, whoever has waited longest first. When nobody does, it already says so. */
export function ReplyQueueCard({ data, now }: { data: DashboardOverview | null; now: number }) {
  const t = useTranslations('Dashboard.overview.queue')
  const formatDuration = useFormatDuration()
  const names = new Map((data?.replies.team ?? []).map((m) => [m.userId, m.name]))
  if (!data) return <Skeleton className="h-20 w-full rounded-3xl" />
  const { queue, waiting } = data.attention
  if (queue.length === 0) return null

  return (
    <section className="rounded-xl bg-card p-2">
      <ul aria-label={t('title')} className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">
        {queue.slice(0, SHOWN).map((q) => {
          const windowLeft = (new Date(q.windowClosesAt).getTime() - now) / 60_000
          const closing = windowLeft > 0 && windowLeft <= WINDOW_WARNING_MINUTES
          const name = q.contactName || q.contactPhone || t('unknownContact')
          const assignee = q.assignedAgentId ? names.get(q.assignedAgentId) : null
          return (
            <li key={q.conversationId}>
              <Link
                href={`/inbox?c=${q.conversationId}`}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2 hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Avatar>
                  {q.avatarUrl ? <AvatarImage src={q.avatarUrl} alt="" /> : null}
                  <AvatarFallback className="text-xs">{initialsOf(name)}</AvatarFallback>
                </Avatar>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{name}</span>
                  <span className="block truncate text-xs text-(--ink-2)">
                    {closing ? (
                      <b className="font-medium text-status-serious">{t('windowLeft', { time: formatDuration(windowLeft) })} · </b>
                    ) : (
                      q.handedOff && <b className="font-medium text-foreground">{t('handedOff')} · </b>
                    )}
                    {q.preview || t('noPreview')}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block text-sm tabular-nums">{formatDuration(minutesBetween(q.waitingSince, now))}</span>
                  <span className="block truncate text-xs text-(--ink-2)">{assignee ?? (q.assignedAgentId ? t('assigned') : t('unassigned'))}</span>
                </span>
              </Link>
            </li>
          )
        })}
        {waiting > SHOWN && (
          <li>
            <Link href="/inbox?filter=waiting" className="mx-2 rounded text-xs text-(--ink-2) underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              {t('rest', { count: waiting - SHOWN })}
            </Link>
          </li>
        )}
      </ul>
    </section>
  )
}
