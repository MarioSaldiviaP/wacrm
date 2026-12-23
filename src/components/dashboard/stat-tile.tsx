import type { ReactNode } from 'react'
import { Info, type LucideIcon } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** One figure: what it is, its value, and optionally a chart and a note. */
export function StatTile({
  icon: Icon,
  title,
  info,
  value,
  chart,
  foot,
  warn = false,
  flat = false,
  index = 0,
  onSelect,
  pressed = false,
}: {
  icon: LucideIcon
  title: string
  /** How the figure is worked out. */
  info?: string
  value: ReactNode
  chart?: ReactNode
  foot?: string
  warn?: boolean
  /** Already inside a card. */
  flat?: boolean
  /** Its place in the row, so tiles arrive one after the other. */
  index?: number
  /** Makes the tile a switch for what the page lists. */
  onSelect?: () => void
  pressed?: boolean
}) {
  return (
    <div
      style={{ animationDelay: `${index * 40}ms` }}
      className={cn(
        'rise relative flex min-w-0 flex-col gap-2 rounded-xl p-4 ring-1 ring-foreground/10 last:odd:max-lg:col-span-2',
        flat ? 'bg-card-2' : 'bg-card',
        onSelect && 'transition-[translate,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md',
        pressed && 'ring-2 ring-primary',
      )}
    >
      {onSelect && (
        <button type="button" onClick={onSelect} aria-pressed={pressed} aria-label={title} className="absolute inset-0 cursor-pointer rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" />
      )}
      <div className="flex items-start justify-between gap-2">
        <p className="flex min-h-7 flex-wrap items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <span className="flex items-center gap-1.5">
            {title}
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
          </span>
        </p>
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-lg',
            warn ? 'bg-status-warning/14 text-status-warning' : 'bg-primary-soft text-primary',
          )}
        >
          <Icon className="size-3.5" />
        </span>
      </div>
      <p className="text-2xl leading-none font-semibold tracking-tight text-foreground tabular-nums">
        {value}
      </p>
      <div className="mt-auto space-y-2">
        {chart}
        {foot && <p className="text-xs text-muted-foreground">{foot}</p>}
      </div>
    </div>
  )
}

/** Parts of a whole, side by side: a value and its bg class, or a hex color. */
export function Bar({ parts, total }: { parts: [number, string][]; total: number }) {
  return (
    <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-muted" aria-hidden>
      {parts.map(([value, color], i) => (
        <span
          key={i}
          className={cn('transition-[width] duration-500 ease-out', !color.startsWith('#') && color)}
          style={{
            width: `${total ? Math.min(100, (value / total) * 100) : 0}%`,
            ...(color.startsWith('#') && { backgroundColor: color }),
          }}
        />
      ))}
    </div>
  )
}
