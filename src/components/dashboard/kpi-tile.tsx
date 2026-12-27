'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, Info, Minus } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Change } from '@/lib/dashboard/overview'
import { cn } from '@/lib/utils'
import { Skeleton } from './skeleton'

const TONE_CLASS = {
  good: 'text-foreground',
  bad: 'text-status-critical',
  neutral: 'text-(--ink-3)',
} as const

export function DeltaBadge({ change }: { change: Change }) {
  const t = useTranslations('Dashboard.overview.kpi')
  const Icon = change.trend === 'up' ? ArrowUp : change.trend === 'down' ? ArrowDown : Minus
  const label =
    change.percent == null
      ? change.trend === 'flat'
        ? t('noComparison')
        : t('new')
      : `${Math.abs(change.percent)}%`
  const srLabel =
    change.tone === 'good' ? t('better') : change.tone === 'bad' ? t('worse') : t('unchanged')
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 text-xs tabular-nums',
        TONE_CLASS[change.tone],
      )}
    >
      <Icon className="size-3" aria-hidden />
      {label}
      <span className="sr-only">{srLabel}</span>
    </span>
  )
}

export function KpiTile({
  href,
  title,
  info,
  value,
  unit,
  change,
  comparisonLabel,
  footer,
}: {
  /** What is behind the figure. */
  href: string
  title: string
  info: string
  value: ReactNode
  unit?: ReactNode
  change: Change
  comparisonLabel: string
  footer: ReactNode
}) {
  return (
    <div className="group relative min-w-0">
      <div className="flex items-center gap-1.5 text-sm text-(--ink-2) transition-colors group-hover:text-foreground">
        <Link href={href} className="truncate after:absolute after:-inset-3 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
          {title}
        </Link>
        <Tooltip>
          <TooltipTrigger
            className="relative z-10 inline-flex shrink-0 rounded-full text-muted-foreground/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={info}
          >
            <Info className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent>{info}</TooltipContent>
        </Tooltip>
      </div>
      <p className="mt-2 text-[28px] leading-none font-light tracking-tight tabular-nums">
        {value}
        {unit ? <span className="ml-2 text-sm font-normal text-(--ink-2)">{unit}</span> : null}
      </p>
      <p className="mt-2 mb-3 flex items-center gap-1.5 text-xs text-(--ink-3)">
        <DeltaBadge change={change} />
        <span className="truncate">{comparisonLabel}</span>
      </p>
      {footer}
    </div>
  )
}

export function KpiTileSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-7 w-16" />
      <Skeleton className="h-4 w-28" />
      <Skeleton className="h-9 w-full" />
    </div>
  )
}

export function TargetBar({ value, target }: { value: number | null; target: number }) {
  const t = useTranslations('Dashboard.overview.kpi')
  const max = target * 2
  const fill = value == null ? 0 : Math.min(100, (value / max) * 100)
  const onTarget = value != null && value <= target
  return (
    <div className="pt-1.5" role="img" aria-label={t('target', { minutes: target })}>
      <div className="relative h-2 rounded-full bg-muted">
        <div
          className={cn('absolute inset-y-0 left-0 rounded-full', onTarget ? 'bg-foreground/80' : 'bg-(--ink-3)')}
          style={{ width: `${fill}%` }}
        />
        <div className="absolute -inset-y-1 left-1/2 w-0.5 rounded-full bg-foreground/70" />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>0</span>
        <span>{t('target', { minutes: target })}</span>
        <span>{value != null && value > max ? t('over', { minutes: Math.round(value - target) }) : t('targetMax', { minutes: max })}</span>
      </div>
    </div>
  )
}
