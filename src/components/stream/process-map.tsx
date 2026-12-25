'use client'

import { Children, Fragment, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Star } from 'lucide-react'
import { useTranslations } from 'next-intl'

import type { Medium } from '@/lib/contacts/media'
import type { Share } from '@/lib/engine/origin'
import { GATE, HUB, type Traveler } from '@/lib/stream'
import { cn } from '@/lib/utils'
import { AgentNode, type AgentWork } from './agent-node'
import { usePicked, type PartIn, type WayIn } from './origins'
import { ProcessStream } from './process-stream'
import { StageHead } from './stage-head'

export interface MapStage {
  key: string
  name: string
  /** How many are here, when each line stands for several or some have none. */
  here?: number
  /** One more fact, of everybody or of those who came in one way. */
  note?: string | ((from: Share | undefined) => string)
  open?: boolean
  href?: string
  onSelect?: () => void
}

/** On a phone five stages share the screen; with more, the current runs past it and what is under it stays in sight. */
const STAY = 'min-w-0 max-sm:sticky max-sm:left-0 max-sm:col-span-full max-sm:w-[calc(100vw-2rem)]'

/**
 * A process, whatever it moves: its stages on top, the current that
 * carries everybody through them, and below each stage whatever the page
 * wants to say about who is there. With an `agent`, it starts where it
 * really does: each medium that brings people in, and the one who attends
 * them all, where every line goes through. One grid, so a line falls on
 * its own. Nothing else is on it: one figure per stage, and the rest for
 * the column the hand is on or, with nobody there, the one that needs
 * somebody.
 */
export function ProcessMap({
  stages,
  people,
  agent,
  ways = [],
  came,
  cameAs,
  out,
  foot,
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
  /** What the agent has done, null while it loads. Without it, the process has no beginning to tell. */
  agent?: AgentWork | null
  /** What brings people in, from top to bottom, and how many came in all. */
  ways?: WayIn[]
  came?: number
  /** What those did, if it isn't just arriving. */
  cameAs?: string
  /** Under the agent: those who left the path. */
  out?: ReactNode
  /** Beside those: what the lines say, in words. */
  foot?: ReactNode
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
  const { way, handles, forward } = usePicked(ways, (media) => onFrom?.(idsOf(media)))
  const group = idsOf(way?.media ?? null)
  const work = agent !== undefined

  // Each one leaves from the row of its medium.
  const rows = ways.flatMap((w) => w.parts.map((p) => p.key)).join()
  const placed = useMemo(() => {
    const order: string[] = rows.split(',')
    return people.map((p) => {
      const from = p.medium ? order.indexOf(p.medium) : -1
      return { ...p, from: from < 0 ? undefined : from }
    })
  }, [people, rows])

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

  const total = came ?? people.length
  const medium = (p: PartIn, first: boolean) => (
    <li key={p.key} data-gate className={cn('group/medium relative flex max-h-9 min-h-0 flex-1 items-center', first && 'font-medium')}>
      <button
        {...handles(p.key)}
        title={[p.name, ...p.which.map((one) => `${one.what} ${one.count}`)].join(' · ')}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-md py-1 text-left text-xs transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          forward(p.media),
        )}
      >
        <p.icon aria-hidden className="size-4.5 shrink-0" />
        <span className="truncate max-sm:sr-only">{p.name}</span>
        <span className="ml-auto tabular-nums max-sm:sr-only">{p.count}</span>
      </button>
      {onOwn && (
        <button
          type="button"
          aria-pressed={p.key === own}
          aria-label={t(p.key === own ? 'unstar' : 'star', { medium: p.name })}
          title={t(p.key === own ? 'unstar' : 'star', { medium: p.name })}
          onClick={() => onOwn(p.key === own ? null : p.key)}
          className="absolute right-6 grid size-6 place-items-center rounded-md bg-background text-(--ink-2) opacity-0 transition group-hover/medium:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:hidden"
        >
          <Star aria-hidden className={cn('size-3.5', p.key === own && 'fill-current')} />
        </button>
      )}
    </li>
  )

  return (
    <div className={cn('overflow-x-auto [scrollbar-width:thin]', work && 'goes-on')}>
      <div
        className={cn('relative grid min-w-fit', work ? '[--lead:4.75rem] sm:[--lead:20rem]' : '[--lead:0px]', work && (columns > 5 ? 'max-sm:[--min:4.25rem]!' : 'max-sm:[--min:0px]!'))}
        style={{ '--min': min, gridTemplateColumns: `${work ? 'var(--lead) ' : ''}repeat(${columns}, minmax(var(--min), 1fr))` } as CSSProperties}
        onPointerMove={(e) => see(e.currentTarget, e.clientX)}
        onPointerLeave={() => setAt(null)}
        onFocus={(e) => see(e.currentTarget, e.target.getBoundingClientRect().left + 1)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setAt(null)}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-(--lead) rounded-2xl bg-linear-to-b from-(--fill-2) to-transparent transition duration-320 ease-out"
          style={{ width: `calc((100% - var(--lead)) / ${columns})`, transform: `translateX(${(front ?? 0) * 100}%)`, opacity: front === null ? 0 : 1 }}
        />
        {work && (
          <StageHead
            quiet
            className="pl-0"
            name={way?.name ?? cameAs ?? t('title')}
            here={way?.count ?? total}
            focus={!!way}
            note={way && t('share', { count: way.count, total, percent: Math.round((way.count / Math.max(1, total)) * 100) })}
          />
        )}
        {stages.map(({ key, here, note, ...stage }, i) => {
          const inside = people.filter((p) => p.at === i)
          return (
            <StageHead
              key={key}
              {...stage}
              quiet
              className={cn(back(i))}
              focus={front === i}
              here={way ? way.here[i] : (here ?? inside.length)}
              stopped={inside.filter((p) => !p.moving && (!way || group?.has(p.id))).length}
              note={typeof note === 'function' ? note(way) : note}
              onLit={(on) => onLit(on && inside.length ? new Set(inside.map((p) => p.id)) : null)}
            />
          )
        })}
        <div className="relative col-span-full">
          <ProcessStream
            className={className}
            people={placed}
            stages={stages.length}
            leadRef={work ? lead : undefined}
            lit={lit ?? group}
            paused={paused}
            onPick={onPick}
            onLit={onLit}
            tell={tell}
          />
          {work && (
            <div ref={lead} className="pointer-events-none absolute inset-y-0 left-0 w-(--lead)">
              <ul className="pointer-events-auto flex h-full flex-col justify-center pr-3" style={{ width: `${GATE * 100}%` }}>
                {ways.map((w) =>
                  w.parts[0]?.key === w.key ? (
                    medium(w.parts[0], true)
                  ) : (
                    <Fragment key={w.key}>
                      <li className="mt-2 flex max-h-7 min-h-0 flex-1 items-center first:mt-0 max-sm:hidden">
                        <button
                          {...handles(w.key)}
                          className={cn('flex w-full items-center rounded-md py-0.5 text-left text-xs text-(--ink-2) transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', forward(w.media))}
                        >
                          <span className="truncate">{w.name}</span>
                          <span className="ml-auto tabular-nums">{w.count}</span>
                        </button>
                      </li>
                      {w.parts.map((p) => medium(p, false))}
                    </Fragment>
                  ),
                )}
              </ul>
              <div className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${HUB.x * 100}%`, top: `${HUB.y * 100}%` }}>
                <AgentNode work={agent} />
              </div>
            </div>
          )}
        </div>
        {work && (out || foot || children) && <div className={cn(STAY, !out && 'max-sm:hidden')}>{out}</div>}
        {foot && <div className={cn(STAY, '-col-end-1', work ? 'sm:col-start-2' : 'sm:col-start-1')}>{foot}</div>}
        {Children.map(children, (cell, i) => (
          <div className={cn('relative grid min-w-0 transition-opacity duration-220', work && 'max-sm:hidden', back(i))}>{cell}</div>
        ))}
      </div>
    </div>
  )
}
