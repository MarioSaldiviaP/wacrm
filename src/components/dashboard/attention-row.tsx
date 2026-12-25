'use client'

import Link from 'next/link'
import { useState } from 'react'
import { AlertTriangle, Clock, UserPlus } from 'lucide-react'
import { useTranslations } from 'next-intl'

import type { DashboardOverview } from '@/lib/dashboard/overview'
import { TILE_CLASS, TileBody } from './attention-tile'
import { FailedMessagesDialog } from './failed-messages-dialog'
import { Skeleton } from './skeleton'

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
