import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'

import { cn } from '@/lib/utils'

export interface FunnelStage {
  key: string
  label: string
  value: number
  /** One more fact under the name, e.g. the money in it. */
  note?: string
  /** Shown under the band, e.g. who is waiting there. */
  foot?: ReactNode
  /** Where the stage leads: a page, or something to do on this one. */
  href?: string
  onSelect?: () => void
  /** What it leads to is open. */
  selected?: boolean
}

const HIT = 'peer absolute inset-0 z-10 cursor-pointer rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset'

const W = 100
/** Half the height a band takes when everyone got there; the halos need the rest. */
const FULL = 23

/** Every stage against the first, 0 to 1. A later stage can't exceed it. */
export const funnelShares = (stages: FunnelStage[]) =>
  stages.map((s) => (stages[0]?.value ? Math.min(1, s.value / stages[0].value) : 0))

/** The band from one stage's height to the next one's, as an SVG path. */
function band(from: number, to: number) {
  return `M0 ${50 - from}C${W / 2} ${50 - from} ${W / 2} ${50 - to} ${W} ${50 - to}V${50 + to}C${W / 2} ${50 + to} ${W / 2} ${50 + from} 0 ${50 + from}Z`
}

/** How many make it from one stage to the next, read left to right. */
export function FlowFunnel({ title, hint, stages }: { title: string; hint?: string; stages: FunnelStage[] }) {
  return (
    <section className="rise rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-base font-medium">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <FunnelBands stages={stages} />
    </section>
  )
}

/** The bands alone, for a card that has its own header. `flow`: dots travel along them. */
export function FunnelBands({ stages, flow }: { stages: FunnelStage[]; flow?: 'running' | 'paused' }) {
  const shares = funnelShares(stages)
  const half = shares.map((s) => Math.max(s * FULL, 0.7))
  return (
    <div className="overflow-x-auto">
      <ol className="group/funnel flex min-w-full gap-1">
        {stages.map((s, i) => (
          <li key={s.key} className="min-w-24 flex-1 transition-opacity duration-200 group-hover/funnel:opacity-55 hover:opacity-100!">
            <div
              className={cn(
                'group/stage relative flex h-64 flex-col items-center justify-between overflow-hidden rounded-lg px-2 py-3 text-center transition-colors duration-200 hover:bg-muted',
                i % 2 === 0 && 'bg-muted/50',
                s.selected && 'bg-muted ring-2 ring-primary ring-inset',
              )}
            >
              {s.href ? (
                <Link href={s.href} className={HIT} aria-label={`${s.label}: ${s.value}`} />
              ) : s.onSelect ? (
                <button type="button" onClick={s.onSelect} aria-pressed={s.selected} className={HIT} aria-label={`${s.label}: ${s.value}`} />
              ) : null}
              {(s.href || s.onSelect) && (
                <ArrowUpRight aria-hidden className="absolute top-2 right-2 size-4 translate-y-1 text-foreground opacity-0 transition duration-200 group-hover/stage:translate-y-0 group-hover/stage:opacity-100 peer-focus-visible:opacity-100" />
              )}
              <svg
                viewBox={`0 0 ${W} 100`}
                preserveAspectRatio="none"
                className={cn('absolute inset-0 size-full text-primary transition-transform duration-300 ease-out', (s.href || s.onSelect) && 'group-hover/stage:scale-y-110', s.value === 0 && 'opacity-35')}
                aria-hidden
              >
                {[1.24, 1.12, 1].map((grow, layer) => (
                  <path
                    key={grow}
                    d={band(half[i] * grow, (half[i + 1] ?? half[i]) * grow)}
                    fill="currentColor"
                    fillOpacity={[0.18, 0.32, 1][layer]}
                    className="funnel-band"
                    style={{ animationDelay: `${i * 110 + (2 - layer) * 70}ms` }}
                  />
                ))}
              </svg>
              {flow && s.value > 0 && (
                <span aria-hidden className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden">
                  <span className="engine-track block h-full w-[200%]" style={{ animationPlayState: flow }} />
                </span>
              )}
              <span className="relative rounded-full bg-card/85 px-2 text-lg font-semibold tabular-nums">{s.value.toLocaleString()}</span>
              <span className="absolute top-1/2 -translate-y-1/2 rounded-full bg-foreground px-2.5 py-0.5 text-xs font-semibold text-background tabular-nums">
                {Math.round(shares[i] * 100)}%
              </span>
              <span className="relative max-w-full rounded-md bg-card/85 px-1.5">
                <span className="block truncate text-xs font-medium" title={s.label}>{s.label}</span>
                {s.note && <span className="block truncate text-xs text-muted-foreground tabular-nums">{s.note}</span>}
              </span>
            </div>
            {s.foot}
          </li>
        ))}
      </ol>
    </div>
  )
}
