import type { ReactNode } from 'react'
import { Info } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** The figures of a page, together in one module. They are about everybody: they go while one is open. */
export function StatRow({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn('group/row grid grid-cols-2 gap-x-6 gap-y-5 rounded-xl bg-card p-4 group-has-data-thread/page:hidden sm:px-5 lg:grid-cols-4', className)}>{children}</section>
}

/** One figure and what it counts, as text. Where picking it filters the page, the one that is on is drawn with the light. */
export function StatTile({
  title,
  info,
  value,
  chart,
  foot,
  index = 0,
  onSelect,
  pressed = false,
  lead = false,
}: {
  title: string
  /** How the figure is worked out. */
  info?: string
  value: ReactNode
  chart?: ReactNode
  foot?: string
  /** Its place in the row, so they arrive one after the other. */
  index?: number
  /** Makes it a switch for what the page lists. */
  onSelect?: () => void
  pressed?: boolean
  /** The one figure the page is about: the others give way to it. */
  lead?: boolean
}) {
  return (
    <div
      style={{ animationDelay: `${index * 40}ms` }}
      data-lead={lead || undefined}
      className="rise group relative min-w-0"
    >
      {onSelect && (
        <button type="button" onClick={onSelect} aria-pressed={pressed} aria-label={title} className="absolute -inset-2 rounded-[13px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" />
      )}
      <p className={cn('flex items-center gap-1.5 text-sm transition-colors', pressed ? 'text-foreground' : 'text-muted-foreground', onSelect && 'group-hover:text-foreground')}>
        <span className="truncate">{title}</span>
        {info && (
          <Tooltip>
            <TooltipTrigger
              className="relative z-10 inline-flex shrink-0 rounded-full text-muted-foreground/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={info}
            >
              <Info className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="max-w-xs text-left">{info}</TooltipContent>
          </Tooltip>
        )}
      </p>
      <p className={cn('mt-1 w-fit max-w-full truncate leading-[35px] font-light tracking-tight tabular-nums', lead ? 'text-[40px]' : 'text-[28px] group-has-data-lead/row:text-[22px] group-has-data-lead/row:text-(--ink-2)', pressed && 'text-primary', onSelect && 'group-hover:text-primary')}>{value}</p>
      {onSelect && <FigureLine on={pressed} />}
      {chart && <div className="mt-2">{chart}</div>}
      {foot && <p className="mt-1 text-xs text-muted-foreground">{foot}</p>}
    </div>
  )
}

/** Under a figure you can pick: it draws itself when you are on it, and carries the light while it is the one. */
export function FigureLine({ on }: { on: boolean }) {
  return <span aria-hidden className={cn('mt-1.5 block h-0.5 origin-left rounded-full transition-transform duration-300', on ? 'bg-(image:--aurora)' : 'scale-x-0 bg-(--rim-2) group-hover:scale-x-100')} />
}

/** Parts of a whole, side by side: a value and its bg class. */
export function Bar({ parts, total }: { parts: [number, string][]; total: number }) {
  return (
    <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-muted" aria-hidden>
      {parts.map(([value, color], i) => (
        <span key={i} className={cn('transition-[width] duration-500 ease-out', color)} style={{ width: `${total ? Math.min(100, (value / total) * 100) : 0}%` }} />
      ))}
    </div>
  )
}
