'use client'

import { useId, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Pause, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { usePicked, WaysIn, type WayIn } from '@/components/stream/origins'
import { Button } from '@/components/ui/button'
import type { Share } from '@/lib/engine/origin'
import { cn } from '@/lib/utils'

export interface FunnelStage {
  key: string
  label: string
  value: number
  /** One more fact under the name, e.g. the money in it: of everybody or of those who came in one way. */
  note?: string | ((way: Share | undefined) => string)
  /** Where the stage leads: a page, or something to do on this one. */
  href?: string
  onSelect?: () => void
  /** What it leads to is open. */
  selected?: boolean
}

const HIT = 'absolute inset-0 cursor-pointer rounded-2xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset'

const W = 100
/** Half the height the body takes when everyone got there; the halos need the rest. */
const FULL = 23
/** What surrounds the body, and the body. */
const LAYERS = [[1.24, 0.18], [1.12, 0.32], [1, 1]] as const

/** Every stage against the first, 0 to 1. A later stage can't exceed it. */
export const funnelShares = (values: number[]) => values.map((v) => (values[0] ? Math.min(1, v / values[0]) : 0))

/** One body from end to end, by how thick it is at the start of each stage. */
export function bodyOf(half: number[]) {
  const at = (i: number) => half[Math.min(i, half.length - 1)]
  const over = half.map((h, i) => `C${(i + 0.5) * W} ${50 - h} ${(i + 0.5) * W} ${50 - at(i + 1)} ${(i + 1) * W} ${50 - at(i + 1)}`)
  const under = half.map((h, i) => `C${(i + 0.5) * W} ${50 + at(i + 1)} ${(i + 0.5) * W} ${50 + h} ${i * W} ${50 + h}`).reverse()
  return `M0 ${50 - at(0)}${over.join('')}V${50 + at(half.length)}${under.join('')}Z`
}

/**
 * How many make it from one stage to the next, read left to right. One
 * body and nothing inside it: what brought people in is said beside it,
 * and pointing at one leaves in the light only the part that came by it.
 * It keeps moving: that is our mark. `children`: the figures at its foot.
 */
export function FlowFunnel({ title, hint, stages, ways = [], className = 'h-76', children }: { title: string; hint?: string; stages: FunnelStage[]; ways?: WayIn[]; /** The height of the body. */ className?: string; children?: ReactNode }) {
  const id = useId()
  const t = useTranslations('Engine')
  const [paused, setPaused] = useState(false)
  const picked = usePicked(ways)
  const { way } = picked
  const all = stages.map((s) => s.value)
  const shares = funnelShares(all)
  // Of a way in: how far its own got.
  const own = way ? way.reached.map((n) => n / way.count) : shares
  // A thread when nobody got there.
  const thick = (share: number) => Math.max(0.7, share * FULL)
  const whole = shares.map(thick)
  const lit = way ? way.reached.map((n) => thick(n / all[0])) : whole
  return (
    <section className="rise rounded-xl bg-card p-4 sm:p-5">
      <div className="mb-4 flex min-h-8 items-center gap-x-4">
        <h2 className="text-base font-medium">{title}</h2>
        {hint && <p className="min-w-0 text-sm text-(--ink-2)">{hint}</p>}
        <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={() => setPaused(!paused)} aria-label={t(paused ? 'play' : 'pause')} title={t(paused ? 'play' : 'pause')}>
          {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
        </Button>
      </div>
      <div className="flex gap-x-6">
        {ways.length > 0 && <WaysIn ways={ways} picked={picked} className={cn('w-44 shrink-0 max-sm:w-6', className)} />}
        <div className="min-w-0 flex-1 overflow-x-auto">
          <div className={cn('relative isolate min-w-fit', className)}>
            <ol className="flex h-full">
              {stages.map((s, i) => (
                <li
                  key={s.key}
                  data-stage
                  data-picked={s.selected || undefined}
                  className={cn(
                    'group/stage relative flex min-w-12 flex-1 flex-col items-center justify-between rounded-2xl py-4 text-center transition-colors duration-200 hover:bg-(--fill-2) sm:min-w-24 sm:px-2',
                    i % 2 === 0 && 'bg-(--fill)',
                    s.selected && 'bg-(--fill-2)',
                  )}
                >
                  <span className="relative z-2 flex max-w-full flex-col items-center gap-1.5">
                  <span className="flex min-h-[1.25em] items-end max-sm:h-[2.5em] text-sm leading-tight max-sm:text-[10px]"><span className="line-clamp-2" title={s.label}>{s.label}</span></span>
                  <span className={cn('text-2xl leading-none font-light tabular-nums transition-opacity duration-200 sm:text-[28px]', !(way?.reached[i] ?? s.value) && 'text-(--ink-3)')}>
                    {(way?.reached[i] ?? s.value).toLocaleString()}
                  </span>
                  </span>
                  <span className="absolute top-1/2 z-2 -translate-y-1/2 rounded-full bg-foreground px-2.5 py-0.5 text-xs font-semibold text-background tabular-nums dark:bg-background/85 dark:text-foreground">
                    {Math.round(own[i] * 100)}%
                  </span>
                  <span className="relative z-2 block min-h-4 max-w-full truncate text-xs text-(--ink-2) tabular-nums max-sm:text-[10px]">{typeof s.note === 'function' ? s.note(way) : s.note}</span>
                  {(s.href || s.onSelect) && (
                    <ArrowUpRight aria-hidden className={cn('absolute top-2 right-2 z-2 size-4 translate-y-1 text-foreground opacity-0 transition duration-200 group-hover/stage:translate-y-0 group-hover/stage:opacity-100', s.selected && 'translate-y-0 rotate-90 opacity-100')} />
                  )}
                  {s.href ? (
                    <Link href={s.href} className={cn(HIT, 'z-3')} aria-label={`${s.label}: ${s.value}`} />
                  ) : s.onSelect ? (
                    <button type="button" onClick={s.onSelect} aria-pressed={s.selected} className={cn(HIT, 'z-3')} aria-label={`${s.label}: ${s.value}`} />
                  ) : null}
                </li>
              ))}
            </ol>
            <svg viewBox={`0 0 ${stages.length * W} 100`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 z-1 size-full" aria-hidden>
              <linearGradient id={id} data-aurora x1="0" x2="1" y1="0" y2="0">
                {['--flow-1', '--flow-2', '--flow-3'].map((flow, i) => <stop key={flow} offset={`${i * 50}%`} style={{ stopColor: `var(${flow})` }} />)}
              </linearGradient>
              {LAYERS.map(([grow, light], i) => (
                <path
                  key={grow}
                  d={bodyOf((grow === 1 ? lit : whole).map((h) => h * grow))}
                  fill={`url(#${id})`}
                  fillOpacity={light}
                  className="funnel-band"
                  style={{ animationDelay: `${(2 - i) * 70}ms` }}
                />
              ))}
            </svg>
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 z-1 h-1 -translate-y-1/2 overflow-hidden">
              <span className="engine-track block h-full w-[200%]" style={{ animationPlayState: paused ? 'paused' : 'running' }} />
            </span>
          </div>
        </div>
      </div>
      {children && <div className="mt-5 border-t border-(--rim) pt-4">{children}</div>}
    </section>
  )
}
