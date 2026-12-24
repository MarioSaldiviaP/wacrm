'use client'

import { useId, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Pause, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { usePicked, type WayIn } from '@/components/stream/origins'
import { Button } from '@/components/ui/button'
import type { Share } from '@/lib/engine/origin'
import { cn } from '@/lib/utils'

export interface FunnelStage {
  key: string
  label: string
  value: number
  /** One more fact under the name, e.g. the money in it: of everybody or of those who came in one way. */
  note?: string | ((way: Share | undefined) => string)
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

/** A band that crosses a cell, from the edges it has on one side to the ones it has on the other. */
const river = (a: number, b: number, c: number, d: number) =>
  `M0 ${a}C${W / 2} ${a} ${W / 2} ${c} ${W} ${c}V${d}C${W / 2} ${d} ${W / 2} ${b} 0 ${b}Z`
/** The band from one stage's height to the next one's. */
const band = (from: number, to: number) => river(50 - from, 50 + from, 50 - to, 50 + to)

/** The stretch of light that falls on a cell: one light runs through all of them. */
function Light({ id, at, of }: { id: string; at: number; of: number }) {
  return (
    <linearGradient id={id} data-aurora gradientUnits="userSpaceOnUse" x1={-at * W} x2={(of - at) * W} y1="0" y2="0">
      {['--flow-1', '--flow-2', '--flow-3'].map((flow, i) => <stop key={flow} offset={`${i * 50}%`} style={{ stopColor: `var(${flow})` }} />)}
    </linearGradient>
  )
}

/**
 * How many make it from one stage to the next, read left to right, and
 * what brought them in. Pointing at a way in fills only its part of every
 * stage; below, each one goes on its own to the end. It keeps moving: that
 * is our mark. On a phone the stages take the whole width, so the end is
 * in sight, and what brought them in is read below.
 */
export function FlowFunnel({ title, hint, stages, ways = [] }: { title: string; hint?: string; stages: FunnelStage[]; ways?: WayIn[] }) {
  const t = useTranslations('Engine')
  const [paused, setPaused] = useState(false)
  return (
    <section className="rise rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div className="mb-3 flex items-center gap-x-4">
        <h2 className="text-base font-medium">{title}</h2>
        {hint && <p className="ml-auto text-right text-xs text-muted-foreground">{hint}</p>}
        <Button variant="ghost" size="icon-sm" className={cn(!hint && 'ml-auto')} onClick={() => setPaused(!paused)} aria-label={t(paused ? 'play' : 'pause')} title={t(paused ? 'play' : 'pause')}>
          {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
        </Button>
      </div>
      <FunnelBands stages={stages} ways={ways} flow={paused ? 'paused' : 'running'} />
    </section>
  )
}

function FunnelBands({ stages, ways, flow }: { stages: FunnelStage[]; ways: WayIn[]; flow: 'running' | 'paused' }) {
  const id = useId()
  const t = useTranslations('Origins')
  const { way, handles, forward } = usePicked(ways)
  const all = funnelShares(stages)
  const thick = (share: number) => Math.max(share * FULL, 0.7)
  const half = all.map(thick)
  // Of a way in: how far its own got, and the part they are of everybody.
  const shares = way ? way.reached.map((n) => n / way.count) : all
  const part = way ? way.reached.map((n) => (n ? thick(n / Math.max(1, stages[0].value)) : 0)) : half
  const cells = stages.length + Number(ways.length > 0)
  const total = ways.reduce((sum, w) => sum + w.count, 0)
  const before = ways.map((_, i) => ways.slice(0, i).reduce((sum, w) => sum + w.count, 0) / total)
  return (
    <div className="overflow-x-auto">
      <ol className="group/funnel flex min-w-full gap-1">
        {ways.length > 0 && (
          <li className="w-48 shrink-0 max-sm:hidden" aria-label={t('title')}>
            <div className="relative h-64">
              <svg viewBox={`0 0 ${W} 100`} preserveAspectRatio="none" className="absolute inset-y-0 right-0 h-full w-16" aria-hidden>
                <Light id={`${id}ways`} at={0} of={cells} />
                {ways.map((w, i) => {
                  const slot = 100 / ways.length
                  const wide = (w.count / total) * FULL * 2
                  const top = 50 - FULL + before[i] * FULL * 2
                  const y = slot * (i + 0.5)
                  const thin = Math.max(0.6, Math.min(wide / 2, slot * 0.28))
                  return (
                    <path
                      key={w.key}
                      d={river(y - thin, y + thin, top + 0.35, Math.max(top + 0.7, top + wide - 0.35))}
                      fill={`url(#${id}ways)`}
                      className="funnel-band transition-[fill-opacity] duration-220"
                      fillOpacity={!way ? 0.75 : w.media.some((m) => way.media.includes(m)) ? 1 : 0.14}
                      style={{ animationDelay: `${i * 60}ms` }}
                    />
                  )
                })}
              </svg>
              <ul className="flex h-full w-32 flex-col">
                {ways.map((w) => (
                  <li key={w.key} className="flex min-h-0 flex-1 items-center">
                    <button
                      {...handles(w.key)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-(--ink-2) transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        forward(w.media),
                      )}
                    >
                      <w.icon aria-hidden className="size-3.5 shrink-0" />
                      <span className="truncate">{w.name}</span>
                      <span className="ml-auto font-mono tabular-nums">{w.count}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        )}
        {stages.map((s, i) => (
          <li key={s.key} className="min-w-12 flex-1 transition-opacity sm:min-w-24 duration-200 group-has-[[data-stage]:hover]/funnel:opacity-55 hover:opacity-100!" data-stage>
            <div
              className={cn(
                'group/stage relative flex h-64 flex-col items-center justify-between overflow-hidden rounded-lg py-3 text-center sm:px-2 transition-colors duration-200 hover:bg-muted',
                i % 2 === 0 && 'bg-muted/50',
                s.selected && 'bg-muted',
              )}
              data-picked={s.selected || undefined}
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
                className={cn('absolute inset-0 size-full transition-transform duration-300 ease-out', (s.href || s.onSelect) && 'group-hover/stage:scale-y-110', s.value === 0 && 'opacity-35')}
                aria-hidden
              >
                <Light id={`${id}${i}`} at={i + cells - stages.length} of={cells} />
                {[1.24, 1.12, 1].map((grow, layer) => (
                  <path
                    key={grow}
                    d={band(half[i] * grow, (half[i + 1] ?? half[i]) * grow)}
                    fill={`url(#${id}${i})`}
                    fillOpacity={(way ? [0.06, 0.1, 0.16] : [0.18, 0.32, 0])[layer]}
                    className="funnel-band transition-[fill-opacity] duration-320"
                    style={{ animationDelay: `${i * 110 + (2 - layer) * 70}ms` }}
                  />
                ))}
                <path d={band(part[i], part[i + 1] ?? part[i])} fill={`url(#${id}${i})`} className="funnel-band transition-[d] duration-420 ease-out" style={{ animationDelay: `${i * 110}ms` }} />
              </svg>
              {s.value > 0 && (
                <span aria-hidden className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden">
                  <span className="engine-track block h-full w-[200%]" style={{ animationPlayState: flow }} />
                </span>
              )}
              <span className="relative rounded-full bg-card/85 px-2 text-lg font-semibold tabular-nums">{(way?.reached[i] ?? s.value).toLocaleString()}</span>
              <span className="absolute top-1/2 -translate-y-1/2 rounded-full bg-foreground px-2.5 py-0.5 text-xs font-semibold text-background tabular-nums dark:bg-background/85 dark:text-foreground">
                {Math.round(shares[i] * 100)}%
              </span>
              <span className="relative max-w-full rounded-md bg-card/85 text-xs max-sm:text-[10px] max-sm:leading-tight sm:px-1.5">
                <span className="line-clamp-2 font-medium" title={s.label}>{s.label}</span>
                {s.note && <span className="block truncate text-muted-foreground tabular-nums">{typeof s.note === 'function' ? s.note(way) : s.note}</span>}
              </span>
            </div>
            {s.foot}
          </li>
        ))}
      </ol>
      {ways.length > 0 && (
        <ul className="mt-4 min-w-full space-y-1" aria-label={t('journeys')}>
          {ways.map((w) => (
            <li key={w.key} className={cn('flex gap-1 transition max-sm:flex-wrap', forward(w.media))}>
              <div className="flex w-full shrink-0 justify-between gap-1 sm:w-48 sm:flex-col sm:justify-center sm:pr-4">
                <span className="flex items-center gap-2 px-2 text-xs">
                  <w.icon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate font-medium">{w.name}</span>
                </span>
                <span className="flex min-w-0 flex-wrap gap-x-1 sm:pl-6">
                  {/* The one put forward says which ones brought them; a system, its media. */}
                  {w.parts[0]?.key === w.key ? (
                    <span className="truncate px-1.5 text-[11px] text-muted-foreground" title={w.parts[0].which.map((one) => `${one.what} ${one.count}`).join(' · ')}>
                      {w.parts[0].which.map((one) => one.what).join(' · ')}
                    </span>
                  ) : w.parts.map((p) => (
                    <button
                      key={p.key}
                      {...handles(p.key)}
                      title={[p.name, ...p.which.map((one) => `${one.what} ${one.count}`)].join(' · ')}
                      aria-label={`${p.name}: ${p.count}`}
                      className={cn('flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] text-(--ink-2) tabular-nums transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', forward(p.media))}
                    >
                      <p.icon aria-hidden className="size-3.5" />
                      {p.count}
                    </button>
                  ))}
                </span>
              </div>
              {stages.map((s, i) => {
                const [here, next] = [w.reached[i], w.reached[i + 1] ?? w.reached[i]].map((n) => (n ? thick(n / w.count) : 0))
                const money = i === stages.length - 1 && (typeof s.note === 'function' ? s.note(w) : s.note)
                return (
                  <div key={s.key} className="relative grid h-15 min-w-12 flex-1 place-items-center sm:min-w-24" title={s.label}>
                    <svg viewBox={`0 0 ${W} 100`} preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
                      <path d={band(here, next)} fill={`url(#${id}${i})`} className="funnel-band" style={{ animationDelay: `${i * 110}ms` }} />
                    </svg>
                    <span className={cn('relative rounded-full px-2 text-xs font-medium tabular-nums', w.reached[i] ? 'bg-card/85' : 'text-muted-foreground')}>{w.reached[i]}</span>
                    {money && <span className="absolute inset-x-0 bottom-0 truncate text-center text-xs font-medium text-primary tabular-nums">{money}</span>}
                  </div>
                )
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
