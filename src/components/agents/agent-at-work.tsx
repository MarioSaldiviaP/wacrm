'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { Skeleton } from '@/components/dashboard/skeleton'
import { StatRow, StatTile } from '@/components/dashboard/stat-tile'
import { useFormatDuration } from '@/components/dashboard/use-format-duration'
import { PARTS } from '@/components/settings/settings-sections'
import { AgentMark, isAgentOff } from '@/components/stream/agent-node'
import { usePolled } from '@/hooks/use-polled'
import { browserTimeZone, loadOverview, ratio, type DashboardOverview } from '@/lib/dashboard/overview'
import type { EngineData } from '@/lib/engine/flow'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

const STATUS = {
  good: { icon: CheckCircle2, className: 'text-primary' },
  warning: { icon: AlertTriangle, className: 'text-status-warning' },
  critical: { icon: XCircle, className: 'text-status-critical' },
} as const

/** The agent, first on its page: whether it is on, what it did in a month and what runs by itself beside it. */
export function AgentAtWork() {
  const { data: work } = usePolled<EngineData>('/api/engine?range=30', 60_000)
  const [data, setData] = useState<DashboardOverview | null>(null)
  useEffect(() => {
    loadOverview(createClient(), 30, browserTimeZone())
      .then(setData)
      .catch((err) => console.error('[agent at work]', err))
  }, [])
  const t = useTranslations('Dashboard.overview.campaigns')
  const tEngine = useTranslations('Engine')
  const tAgents = useTranslations('Agents')
  const format = useFormatter()
  const formatDuration = useFormatDuration()

  if (!work || !data) return <Skeleton className="h-14 w-96 max-w-full" />
  const off = isAgentOff(work)
  const whatsapp = work.pieces.find((p) => p.key === 'whatsapp')
  const median = data.replies.ai.medianMinutes
  const c = data.campaigns
  const flows = work.pieces.find((p) => p.key === 'flows')?.count ?? 0
  // Only what there is: a part nobody uses says nothing, and a template speaks up if it was turned down.
  const rows = [
    c.automationRuns > 0 && {
      label: t('automations', { count: c.automationRuns }),
      status: t('succeeded', { percent: format.number(ratio(c.automationRuns - c.automationFailed, c.automationRuns) ?? 0, { style: 'percent', maximumFractionDigits: 1 }) }),
      tone: c.automationFailed > 0 ? ('warning' as const) : ('good' as const),
    },
    (flows > 0 || c.flowFailed > 0) && {
      label: c.topFailingFlow ? t('flowNamed', { name: c.topFailingFlow.name }) : t('flows'),
      status: c.flowFailed > 0 ? t('flowFailed', { count: c.flowFailed }) : t('flowsOk'),
      tone: c.flowFailed > 0 ? ('warning' as const) : ('good' as const),
    },
    c.templatesRejected > 0 && {
      label: t('templates', { count: c.templatesApproved }),
      status: t('templatesRejected', { count: c.templatesRejected }),
      tone: 'critical' as const,
    },
  ].filter((r) => r !== false)

  return (
    <>
      <div className="flex items-center gap-4">
        <AgentMark off={off} />
        <div className="min-w-0">
          <p className="text-base">
            {tEngine(off ? 'off' : 'on')}
            {!whatsapp?.configured && (
              <Link href={PARTS.whatsapp.href} className="ml-3 rounded text-sm text-(--ink-2) underline underline-offset-4 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                {tEngine('toSet')}: {tEngine('pieces.whatsapp')}
              </Link>
            )}
          </p>
          <p className="max-w-prose text-sm text-(--ink-2) tabular-nums">
            {off ? tAgents('description') : tAgents('stats.range')}
          </p>
        </div>
      </div>
      {!off && (
        <StatRow>
          {[
            { key: 'replies', value: work.byAgent },
            { key: 'followUps', value: work.counts.followUp },
            { key: 'calls', value: work.counts.call },
            { key: 'time', value: median == null ? '—' : formatDuration(median) },
          ].map(({ key, value }, i) => <StatTile key={key} index={i} title={tAgents(`stats.${key}`)} value={value} />)}
        </StatRow>
      )}
      {rows.length > 0 && (
        <section className="rounded-xl bg-card p-4 sm:px-5">
          <h2 className="text-base font-medium">{t('title')}</h2>
          <ul className={cn('mt-3 grid gap-x-12 text-sm', rows.length > 1 && 'sm:grid-cols-2')}>
            {rows.map(({ label, status, tone }) => {
              const { icon: Icon, className } = STATUS[tone]
              return (
                <li key={label} className="flex items-center justify-between gap-3 border-t border-border py-2.5">
                  <span className="min-w-0 truncate">{label}</span>
                  <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-xs', className)}>
                    <Icon className="size-3.5" aria-hidden />
                    {status}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </>
  )
}
