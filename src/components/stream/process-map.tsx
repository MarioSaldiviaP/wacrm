'use client'

import { Children, useRef, useState, type ReactNode } from 'react'
import { Star } from 'lucide-react'
import { useTranslations } from 'next-intl'

import type { Medium } from '@/lib/contacts/media'
import type { Share } from '@/lib/engine/origin'
import { MIX, type Traveler } from '@/lib/stream'
import { cn } from '@/lib/utils'
import { usePicked, type WayIn } from './origins'
import { ProcessStream } from './process-stream'
import { StageHead } from './stage-head'

export interface MapStage {
  key: string
  name: string
  /** How many are here, when each line stands for several or some have none. */
  here?: number
  /** One more fact, of everybody or of those who came in one way. */
  note?: string | ((from: Share | undefined) => string)
  /** How many of those who came in got this far, 0 to 1. */
  share?: number
  open?: boolean
  href?: string
  onSelect?: () => void
}

/**
 * A process, whatever it moves: what brings people in, its stages on top,
 * the current that carries everybody through them, and below each stage
 * whatever the page wants to say about who is there. One grid, so a line
 * falls on its own. One column is in front at a time: the one the hand is
 * on or, with nobody there, the one that needs somebody.
 */
export function ProcessMap({
  stages,
  people,
  ways = [],
  own,
  onOwn,
  rest,
  lit,
  onLit,
  onFrom,
  onPick,
  tell,
  paused,
  min = '10rem',
  className,
  children,
}: {
  stages: MapStage[]
  /** In the order each stage lists them. */
  people: Traveler[]
  /** What brings people in, from top to bottom. */
  ways?: WayIn[]
  /** The medium the account puts forward and, for whoever may, how to choose it. */
  own?: Medium | null
  onOwn?: (medium: Medium | null) => void
  /** The stage in front when nobody points at one. */
  rest?: number
  lit: ReadonlySet<string> | null
  onLit: (ids: ReadonlySet<string> | null) => void
  /** Who came in the way picked, to bring them forward elsewhere too. */
  onFrom?: (ids: ReadonlySet<string> | null) => void
  onPick?: (id: string) => void
  /** What to say about one of them under their name. */
  tell?: (id: string) => ReactNode
  paused?: boolean
  /** The narrowest a stage can be. */
  min?: string
  /** The height of the current. */
  className?: string
  /** One cell per stage. */
  children?: ReactNode
}) {
  const t = useTranslations('Origins')
  const lead = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<number | null>(null)
  const idsOf = (media: Medium[] | null) => media && new Set(people.filter((p) => media.includes(p.medium as Medium)).map((p) => p.id))
  const { way, pin, parts, handles, forward } = usePicked(ways, (media) => onFrom?.(idsOf(media)))
  const group = idsOf(way?.media ?? null)

  const columns = Math.max(1, stages.length)
  /** The column at a point of the screen. */
  const see = (grid: HTMLElement, x: number) => {
    const box = grid.getBoundingClientRect()
    const left = lead.current?.offsetWidth ?? 0
    const i = Math.floor(((x - box.left - left) / (box.width - left)) * columns)
    setAt(i < 0 ? null : Math.min(i, columns - 1))
  }
  const front = at ?? rest ?? null
  const back = (i: number) => at !== null && at !== i && 'opacity-55'

  const total = ways.reduce((sum, w) => sum + w.count, 0)
  const main = way ?? [...ways].sort((a, b) => b.count - a.count)[0]

  return (
    <div className="overflow-x-auto [scrollbar-width:thin]">
      <div
        className={cn('relative grid min-w-fit', ways.length ? '[--lead:7.5rem] sm:[--lead:13rem]' : '[--lead:0px]')}
        style={{ gridTemplateColumns: `${ways.length ? 'var(--lead) ' : ''}repeat(${columns}, minmax(${min}, 1fr))` }}
        onPointerMove={(e) => see(e.currentTarget, e.clientX)}
        onPointerLeave={() => setAt(null)}
        onFocus={(e) => see(e.currentTarget, e.target.getBoundingClientRect().left + 1)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setAt(null)}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-(--lead) bg-linear-to-b from-(--fill-2) to-transparent transition duration-320 ease-out"
          style={{ width: `calc((100% - var(--lead)) / ${columns})`, transform: `translateX(${(front ?? 0) * 100}%)`, opacity: front === null ? 0 : 1 }}
        />
        {main && (
          <div ref={lead} className="min-w-0 pt-4 pr-3 pb-3 pl-4">
            <span className="block truncate text-sm font-medium">{t('title')}</span>
            <span key={main.key} className={cn('rise mt-1 block truncate text-lg leading-8 font-light tracking-tight sm:text-2xl sm:leading-8', way && 'w-fit max-w-full text-primary')}>{main.name}</span>
            <span className="mt-1.5 block truncate text-xs text-muted-foreground tabular-nums">
              {t('share', { count: main.count, total, percent: Math.round((main.count / total) * 100) })}
            </span>
          </div>
        )}
        {stages.map(({ key, here, note, share, ...stage }, i) => {
          const inside = people.filter((p) => p.at === i)
          return (
            <StageHead
              key={key}
              {...stage}
              className={cn(back(i))}
              focus={front === i}
              here={way ? way.here[i] : (here ?? inside.length)}
              stopped={inside.filter((p) => !p.moving && (!way || group?.has(p.id))).length}
              note={typeof note === 'function' ? note(way) : note}
              share={share !== undefined && way ? way.reached[i] / way.count : share}
              onLit={(on) => onLit(on && inside.length ? new Set(inside.map((p) => p.id)) : null)}
            />
          )
        })}
        <div className="relative col-span-full">
          <ProcessStream
            className={className}
            people={people}
            stages={stages.length}
            gates={ways.length}
            gateRef={lead}
            lit={lit ?? group}
            paused={paused}
            onPick={onPick}
            onLit={onLit}
            tell={tell}
          />
          {ways.length > 0 && (
            <ul className="absolute inset-y-0 left-0 z-10 flex flex-col" style={{ width: `calc(var(--lead) - ${MIX + 8}px)` }}>
              {ways.map((w) => (
                <li key={w.key} className="flex min-h-0 flex-1 items-center pl-2">
                  <button
                    {...handles(w.key)}
                    title={[w.name, ...w.parts.map((p) => `${p.name} ${p.count}`)].join(' · ')}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-(--ink-2) transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      forward(w.media),
                    )}
                  >
                    <w.icon aria-hidden className="size-3.5 shrink-0" />
                    <span className="truncate max-sm:sr-only">{w.name}</span>
                    <span className="ml-auto font-mono tabular-nums">{w.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {children && ways.length > 0 && (
          <ul className="min-w-0 space-y-0.5 pr-2 pb-3 pl-2 max-sm:invisible">
            {parts.map((p) => (
              <li key={p.key} className="group/medium relative min-w-0">
                <button
                  {...handles(p.key)}
                  title={[p.name, ...p.which.map((one) => `${one.what} ${one.count}`)].join(' · ')}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-muted-foreground transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    onOwn && 'pr-7',
                    forward(p.media),
                  )}
                >
                  <p.icon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{p.name}</span>
                  <span className="ml-auto font-mono tabular-nums">{p.count}</span>
                </button>
                {onOwn && (
                  <button
                    type="button"
                    aria-pressed={p.key === own}
                    aria-label={t(p.key === own ? 'unstar' : 'star', { medium: p.name })}
                    title={t(p.key === own ? 'unstar' : 'star', { medium: p.name })}
                    onClick={() => onOwn(p.key === own ? null : p.key)}
                    className={cn(
                      'absolute top-0 right-0 grid size-6 place-items-center rounded-lg transition hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      p.key === own ? 'text-primary' : 'text-muted-foreground opacity-0 group-hover/medium:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-60',
                    )}
                  >
                    <Star aria-hidden className="size-3.5" />
                  </button>
                )}
                {/* Chosen, it says which ones. */}
                {pin === p.key && p.which.length > 0 && (
                  <ul className="rise space-y-0.5 pt-0.5 pr-7 pb-1.5 pl-7.5 text-xs text-(--ink-3)">
                    {p.which.slice(0, 4).map((one) => (
                      <li key={one.what} className="flex gap-2" title={one.what}>
                        <span className="truncate">{one.what}</span>
                        <span className="ml-auto font-mono tabular-nums">{one.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
        {Children.map(children, (cell, i) => (
          <div className={cn('relative grid min-w-0 transition-opacity duration-220', back(i))}>{cell}</div>
        ))}
      </div>
    </div>
  )
}
