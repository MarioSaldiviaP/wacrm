'use client'

import Link from 'next/link'
import { useState, type ComponentType, type ReactNode } from 'react'
import { AlertTriangle, ChevronRight, Clock, UserPlus } from 'lucide-react'
import { useTranslations } from 'next-intl'

import type { DashboardOverview } from '@/lib/dashboard/overview'
import { cn } from '@/lib/utils'
import { FailedMessagesDialog } from './failed-messages-dialog'
import { Skeleton } from './skeleton'

type Tone = 'critical' | 'waiting' | 'calm'

const TONE_CLASS: Record<Tone, string> = {
  critical: 'text-status-critical',
  waiting: 'text-primary',
  calm: 'text-muted-foreground',
}

const TILE_CLASS =
  'group flex w-full items-center gap-3 rounded-xl bg-card px-3 py-2.5 text-left'

function TileBody({
  icon: Icon,
  tone,
  value,
  label,
  meta,
}: {
  icon: ComponentType<{ className?: string }>
  tone: Tone
  value: number
  label: string
  meta: ReactNode
}) {
  return (
    <>
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-(--fill-2)', TONE_CLASS[tone])}>
        <Icon className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn('text-2xl leading-none font-light tabular-nums', TONE_CLASS[tone])}>{value}</span>
          <span className="truncate text-sm text-foreground/90">{label}</span>
        </span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">{meta}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </>
  )
}

export function AttentionRow({
  data,
  onlineCount,
}: {
  data: DashboardOverview | null
  onlineCount: number
}) {
  const t = useTranslations('Dashboard.overview.attention')
  const [failedOpen, setFailedOpen] = useState(false)

  if (!data) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-[66px] rounded-xl" />
        ))}
      </div>
    )
  }

  const a = data.attention

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Link href="/inbox?filter=unassigned" className={TILE_CLASS}>
        <TileBody
          icon={UserPlus}
          tone={a.unassigned > 0 ? 'waiting' : 'calm'}
          value={a.unassigned}
          label={t('unassigned')}
          meta={t('onlineNow', { count: onlineCount })}
        />
      </Link>
      <Link href="/inbox?filter=expiring" className={TILE_CLASS}>
        <TileBody
          icon={Clock}
          tone={a.windowsClosing > 0 ? 'waiting' : 'calm'}
          value={a.windowsClosing}
          label={t('closing')}
          meta={t('closingMeta')}
        />
      </Link>
      <button type="button" className={TILE_CLASS} onClick={() => setFailedOpen(true)}>
        <TileBody
          icon={AlertTriangle}
          tone={a.failed > 0 ? 'critical' : 'calm'}
          value={a.failed}
          label={t('failed')}
          meta={t('failedMeta')}
        />
      </button>
      <FailedMessagesDialog
        open={failedOpen}
        onOpenChange={setFailedOpen}
        messages={a.failedMessages}
        total={a.failed}
      />
    </div>
  )
}
