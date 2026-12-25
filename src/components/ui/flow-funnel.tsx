'use client'

import { useId, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Pause, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { usePicked, type WayIn } from '@/components/stream/origins'
import { Button } from '@/components/ui/button'
import type { Medium } from '@/lib/contacts/media'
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
const FULL = 26
/** The least a layer shows, and what parts one way in from the next. */
const THIN = 1
const GAP = 0.7

/** Every stage against the first, 0 to 1. A later stage can't exceed it. */
export const funnelShares = (stages: FunnelStage[]) =>
  stages.map((s) => (stages[0]?.value ? Math.min(1, s.value / stages[0].value) : 0))

type Edges = [top: number, bottom: number]
export interface Layer {
  /** What brought them in; null, nobody knows. */
  key: string | null
  media: Medium[]
  /** Which of the ways in it belongs to, counting from the top. */
  way: number
  /** From where to where it goes at the start of each stage. */
  edges: Edges[]
}

/**
 * One funnel, whatever brought people in: each medium is a layer of the
 * same body, as thick as the people it still has against everybody who
 * came in, and those of a system go together. All of them add up to it.
 * `whole`: how many came in, when these are only some of them.
 */
export function funnelLayers(values: number[], ways: Pick<WayIn, 'parts'>[], whole = values[0]): Layer[] {
  const known = ways.flatMap((w, way) => w.parts.map((p) => ({ key: p.key as string | null, media: p.media, way, counts: p.reached })))
  const rest = values.map((value, i) => Math.max(0, value - known.reduce((sum, p) => sum + p.counts[i], 0)))
  const all = rest.some(Boolean) ? [...known, { key: null, media: [], way: ways.length, counts: rest }] : known
  const layers = all.map(({ key, media, way }): Layer => ({ key, media, way, edges: [] }))
  values.forEach((_, i) => {
    const wide = all.map((p) => (p.counts[i] ? Math.max(THIN, (p.counts[i] / whole) * FULL * 2) : 0))
    const gaps = new Set(all.filter((_, k) => wide[k]).map((p) => p.way)).size - 1
    let y = 50 - (wide.reduce((sum, w) => sum + w, 0) + Math.max(0, gaps) * GAP) / 2
    let last = -1
    all.forEach((p, k) => {
      if (wide[k] && last >= 0 && last !== p.way) y += GAP
      if (wide[k]) last = p.way
      layers[k].edges.push([y, (y += wide[k])])
    })
  })
  return layers
}

/** A band that crosses a cell, from the edges it has on one side to the ones it has on the other. */
const river = ([a, b]: Edges, [c, d]: Edges) =>
  `M0 ${a}C${W / 2} ${a} ${W / 2} ${c} ${W} ${c}V${d}C${W / 2} ${d} ${W / 2} ${b} 0 ${b}Z`
/** The same around the middle. */
const band = (from: number, to: number) => river([50 - from, 50 + from], [50 - to, 50 + to])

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
 * what brought them in: one body, made of what came by each way. Pointing
 * at a way in takes its people out of the pile and runs them down the
 * middle, to the end. It keeps moving: that is our mark.
 */
export function FlowFunnel({ title, hint, stages, ways = [], className }: { title: string; hint?: string; stages: FunnelStage[]; ways?: WayIn[]; /** The height of the body. */ className?: string }) {
  const t = useTranslations('Engine')
  const [paused, setPaused] = useState(false)
  return (
    <section className="rise flex flex-col">
      <div className={cn('flex min-h-7 items-center gap-x-4', hint ? 'order-last mt-4' : 'mb-4')}>
        <h2 className={cn('text-base', hint && 'sr-only')}>{title}</h2>
        {hint && <p className="text-sm text-(--ink-2)">{hint}</p>}
        <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={() => setPaused(!paused)} aria-label={t(paused ? 'play' : 'pause')} title={t(paused ? 'play' : 'pause')}>
          {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
        </Button>
      </div>
      <FunnelBands stages={stages} ways={ways} flow={paused ? 'paused' : 'running'} className={className} />
    </section>
  )
}

/** The first way in carries the light whole; the next ones, less of it. */
const SHADE = [1, 0.62, 0.42, 0.3]

function FunnelBands({ stages, ways, flow, className = 'h-64' }: { stages: FunnelStage[]; ways: WayIn[]; flow: 'running' | 'paused'; className?: string }) {
  const id = useId()
  const t = useTranslations('Origins')
  const { way, handles, forward } = usePicked(ways)
  const values = stages.map((s) => s.value)
  const layers = funnelLayers(values, ways)
  const alone = way ? funnelLayers(way.reached, [{ parts: 'parts' in way ? way.parts : [way] }], values[0]) : []
  const picked = (w: Share) => !!way && w.media.some((m) => way.media.includes(m))
  /** What everybody takes at a stage: a thread when nobody got there. */
  const half = stages.map((_, i) => Math.max(0.5, ...layers.map((l) => l.edges[i][1] - 50)))
  // Of a way in: how far its own got.
  const shares = way ? way.reached.map((n) => n / way.count) : funnelShares(stages)
  const cells = stages.length + Number(ways.length > 0)
  const strength = (at: number) => (way ? 0.12 : SHADE[Math.min(at, SHADE.length - 1)])
  const origins = ways.map((w) => (
    <li key={w.key} className="flex min-h-0 flex-1 flex-col justify-center gap-1">
      <button
        {...handles(w.key)}
        className={cn('flex items-baseline gap-2 rounded-md text-left text-sm transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', forward(w.media))}
      >
        <span className="truncate">{w.name}</span>
        <span className="tabular-nums sm:ml-auto">{w.count}</span>
      </button>
      {/* The one put forward says which ones brought them; a system, its media. */}
      {w.parts[0]?.key === w.key ? (
        <span className="truncate text-xs text-(--ink-2)">{w.parts[0].which.map((one) => one.what).join(' · ')}</span>
      ) : (
        <span className="-ml-1.5 flex flex-wrap gap-x-1">
          {w.parts.map((p) => (
            <button
              key={p.key}
              {...handles(p.key)}
              title={[p.name, ...p.which.map((one) => `${one.what} ${one.count}`)].join(' · ')}
              aria-label={`${p.name}: ${p.count}`}
              className={cn('flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-(--ink-2) tabular-nums transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', forward(p.media))}
            >
              <p.icon aria-hidden className="size-4" />
              {p.count}
            </button>
          ))}
        </span>
      )}
    </li>
  ))
  return (
    <div className="overflow-x-auto">
      {ways.length > 0 && <ul aria-label={t('title')} className="mb-4 flex gap-6 sm:hidden">{origins}</ul>}
      <ol className="group/funnel flex min-w-full gap-1">
        {ways.length > 0 && (
          <li className="w-52 shrink-0 max-sm:hidden" aria-label={t('title')}>
            <div className={cn('relative', className)}>
              <svg viewBox={`0 0 ${W} 100`} preserveAspectRatio="none" className="absolute inset-y-0 right-0 h-full w-20" aria-hidden>
                <Light id={`${id}ways`} at={0} of={cells} />
                {ways.map((w, i) => {
                  const mine = picked(w) ? alone : layers.filter((l) => l.way === i)
                  const to: Edges = [mine[0].edges[0][0], mine[mine.length - 1].edges[0][1]]
                  const y = (100 / ways.length) * (i + 0.5)
                  // As thick beside its name as where it comes in, if it fits.
                  const half = Math.min((to[1] - to[0]) / 2, 50 / ways.length - 3)
                  return (
                    <path
                      key={picked(w) ? `${w.key} ${way!.key}` : w.key}
                      d={river([y - half, y + half], to)}
                      fill={`url(#${id}ways)`}
                      className="funnel-band transition-[fill-opacity] duration-220"
                      fillOpacity={picked(w) ? 0.85 : strength(i) * 0.75}
                      style={{ animationDelay: `${i * 60}ms` }}
                    />
                  )
                })}
              </svg>
              <ul className="flex h-full w-30 flex-col">{origins}</ul>
            </div>
          </li>
        )}
        {stages.map((s, i) => (
          <li key={s.key} className="min-w-12 flex-1 transition-opacity sm:min-w-24 duration-200 group-has-[[data-stage]:hover]/funnel:opacity-55 hover:opacity-100!" data-stage>
            <div
              className={cn(
                'group/stage relative flex flex-col items-center justify-between overflow-hidden rounded-2xl py-4 text-center sm:px-2 transition-colors duration-200 hover:bg-(--fill-2)',
                i % 2 === 0 && 'bg-(--fill)',
                s.selected && 'bg-(--fill-2)',
                className,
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
                className={cn('absolute inset-0 size-full transition-transform duration-300 ease-out', (s.href || s.onSelect) && 'group-hover/stage:scale-y-110')}
                aria-hidden
              >
                <Light id={`${id}${i}`} at={i + cells - stages.length} of={cells} />
                {[1.24, 1.12].map((grow, halo) => (
                  <path
                    key={grow}
                    d={band(half[i] * grow, (half[i + 1] ?? half[i]) * grow)}
                    fill={`url(#${id}${i})`}
                    fillOpacity={(way ? [0.05, 0.08] : [0.16, 0.28])[halo]}
                    className="funnel-band transition-[fill-opacity] duration-320"
                    style={{ animationDelay: `${i * 110 + (2 - halo) * 70}ms` }}
                  />
                ))}
                {layers.map((l) => (
                  <path
                    key={l.key ?? 'rest'}
                    d={river(l.edges[i], l.edges[i + 1] ?? l.edges[i])}
                    fill={l.key || !ways.length ? `url(#${id}${i})` : 'var(--ink-3)'}
                    fillOpacity={strength(l.way)}
                    className="funnel-band transition-[fill-opacity] duration-320"
                    style={{ animationDelay: `${i * 110}ms` }}
                  />
                ))}
                {alone.map((l) => (
                  <path
                    key={`${way!.key} ${l.key}`}
                    d={river(l.edges[i], l.edges[i + 1] ?? l.edges[i])}
                    fill={`url(#${id}${i})`}
                    className="funnel-band"
                    style={{ animationDelay: `${i * 50}ms` }}
                  />
                ))}
              </svg>
              {s.value > 0 && (
                <span aria-hidden className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden">
                  <span className="engine-track block h-full w-[200%]" style={{ animationPlayState: flow }} />
                </span>
              )}
              <span className={cn('relative text-2xl leading-none font-light tabular-nums sm:text-[28px]', !(way?.reached[i] ?? s.value) && 'text-(--ink-3)')}>{(way?.reached[i] ?? s.value).toLocaleString()}</span>
              <span className="absolute top-1/2 -translate-y-1/2 rounded-full bg-foreground px-2.5 py-0.5 text-xs font-semibold text-background tabular-nums dark:bg-background/85 dark:text-foreground">
                {Math.round(shares[i] * 100)}%
              </span>
              <span className="relative max-w-full text-sm max-sm:text-[10px] max-sm:leading-tight">
                <span className="line-clamp-2" title={s.label}>{s.label}</span>
                {s.note && <span className="block min-h-4 truncate text-xs text-(--ink-2) tabular-nums">{typeof s.note === 'function' ? s.note(way) : s.note}</span>}
              </span>
            </div>
            {s.foot}
          </li>
        ))}
      </ol>
    </div>
  )
}
