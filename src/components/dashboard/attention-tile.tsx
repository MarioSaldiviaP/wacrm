import type { ComponentType, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'

import { cn } from '@/lib/utils'

export type Tone = 'critical' | 'waiting' | 'calm'

const TONE_CLASS: Record<Tone, string> = {
  critical: 'text-status-critical',
  waiting: 'text-primary',
  calm: 'text-muted-foreground',
}

export const TILE_CLASS = 'group flex w-full items-center gap-3 rounded-xl bg-card px-3 py-2.5 text-left'

/** Inside a tile of what needs somebody: how much, of what, and a word about it. */
export function TileBody({
  icon: Icon,
  tone,
  value,
  label,
  meta,
}: {
  icon: ComponentType<{ className?: string }>
  tone: Tone
  value?: ReactNode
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
          {value !== undefined && <span className={cn('shrink-0 text-2xl leading-none font-light tabular-nums', TONE_CLASS[tone])}>{value}</span>}
          <span className="truncate text-sm text-foreground/90">{label}</span>
        </span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">{meta}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </>
  )
}
