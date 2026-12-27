'use client'

import { Children, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import type { Medium } from '@/lib/contacts/media'
import type { Share, WayKey } from '@/lib/engine/origin'
import { GATE, HUB, OUT, type Traveler } from '@/lib/stream'
import { useSettled } from '@/hooks/use-settled'
import { cn } from '@/lib/utils'
import { AgentNode, type AgentWork } from './agent-node'
import { usePicked, WaysIn, type WayIn } from './origins'
import { ProcessStream } from './process-stream'
import { StageHead } from './stage-head'

export interface MapStage {
  key: string
  name: string
  /** How many are here, when each line stands for several or some have none. */
  here?: number
  /** What stands in the place of how many: what happened there. */
  mark?: string
  /** One more fact, of everybody or of those who came in one way. */
  note?: string | ((from: Share | undefined) => string)
  /** What getting here starts. */
  sets?: string
  open?: boolean
  href?: string
  onSelect?: () => void
}

/** On a phone five stages share the screen, their names as big as it lets them; with more, the current runs past it and what is under it stays in sight. */
const STAY = 'min-w-0 max-sm:sticky max-sm:left-0 max-sm:col-span-full max-sm:w-[100cqw]'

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
  chosen,
  onPick,
  tell,
  went,
  min = '10rem',
  told = false,
  className,
  children,
}: {
  stages: MapStage[]
  /** In the order each stage lists them. */
  people: Traveler[]
  /** What the agent has done, null while it loads. Without it, the process has no beginning to tell. */
  agent?: AgentWork | null
  /** What brings people in, from top to bottom, and how many came in all or, for one person, when. */
  ways?: WayIn[]
  came?: number | string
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
  /** The way in that was touched, when the page has something to open for it. */
  chosen?: [WayKey | null, (key: WayKey | null) => void]
  onPick?: (id: string) => void
  /** What to say about one of them under their name. */
  tell?: (id: string) => ReactNode
  /** When one of them got to each stage: with them in front, the stages tell their way instead of how many there are. */
  went?: (id: string) => readonly (string | undefined)[]
  /** The narrowest a stage can be. */
  min?: string
  /** One person's: each stage is to be read, so on a phone it keeps its room and the page follows the line to its end. */
  told?: boolean
  /** The height of the current. */
  className?: string
  /** One cell per stage. */
  children?: ReactNode
}) {
  const t = useTranslations('Origins')
  const format = useFormatter()
  const lead = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => void box.current?.scrollTo({ left: told ? box.current.scrollWidth : 0, behavior: 'smooth' }), [told, stages.length])
  const [at, setAt] = useState<number | null>(null)
  const idsOf = (media: Medium[] | null) => media && new Set(people.filter((p) => media.includes(p.medium as Medium)).map((p) => p.id))
  const picked = usePicked(ways, (media) => onFrom?.(idsOf(media)), chosen)
  // One person came in one way: there is nothing to choose.
  const way = told ? undefined : picked.way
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
  // Looking at a stage asks about everybody in it; at a line or a name, about them.
  const [heads, setHeads] = useState<string | null>(null)
  const settleHeads = useSettled(setHeads)
  // Only while that stage is still there: a line of somebody else changes them all.
  const one = went && !stages.some((s) => s.key === heads) && lit?.size === 1 ? people.find((p) => lit.has(p.id)) : undefined
  const days = one && went!(one.id)
  const far = one && (one.at === OUT ? days!.findLastIndex(Boolean) : one.at)
  const front = one ? (one.at === OUT ? null : one.at) : (at ?? rest ?? null)
  const back = (i: number) => (far !== undefined ? i > far && 'opacity-35' : at !== null && at !== i && 'opacity-55')
  /** What a stage says of them: the day they got there, that they went through it, or that it is still to come. */
  const stamp = (i: number) => (far === undefined ? undefined : i > far ? '–' : days![i] ? format.dateTime(new Date(days![i]), { day: 'numeric', month: 'short' }) : '✓')

  const total = typeof came === 'number' ? came : people.length
  return (
    <div ref={box} className={cn('@container overflow-x-auto [scrollbar-width:thin]', work && 'goes-on')}>
      <div
        className={cn('relative grid min-w-fit', work ? '[--lead:4.75rem] sm:[--lead:20rem]' : '[--lead:0px]', work && !told && (columns > 5 ? 'max-sm:[--min:4.25rem]!' : 'max-sm:[--min:0px]! max-sm:[--name:2.4vw] max-sm:[--side:2px]'),
          // Two whole ones at a time: where it ends, nothing is cut.
          told && 'max-sm:[--min:50cqw]!')}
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
            className={cn('pl-0', one && 'opacity-35')}
            name={way?.name ?? cameAs ?? t('title')}
            here={way?.count ?? total}
            mark={typeof came === 'string' ? came : undefined}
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
              {...(one && { mark: stamp(i), sets: undefined })}
              quiet
              className={cn(!work && i === 0 && 'pl-0', back(i))}
              focus={front === i}
              here={way ? way.here[i] : (here ?? inside.length)}
              stopped={told || one ? 0 : inside.filter((p) => !p.moving && (!way || group?.has(p.id))).length}
              note={one ? '' : typeof note === 'function' ? note(way) : note}
              onLit={(on) => {
                const them = on && inside.length ? new Set(inside.map((p) => p.id)) : null
                // In this order, so its people never pass for one looked at on their own.
                if (on) settleHeads(key)
                onLit(them)
                if (!on) settleHeads(null)
              }}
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
            onPick={onPick}
            onLit={onLit}
            tell={tell}
          />
          {work && (
            <div ref={lead} className="pointer-events-none absolute inset-y-0 left-0 w-(--lead)">
              <WaysIn ways={ways} picked={told ? undefined : picked} own={own} onOwn={onOwn} className="pointer-events-auto h-full pr-3" style={{ width: `${GATE * 100}%` }} />
              <div className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${HUB.x * 100}%`, top: `${HUB.y * 100}%` }}>
                <AgentNode work={agent} />
              </div>
            </div>
          )}
        </div>
        {work && (out || foot || children) && <div className={cn(!told && STAY, !told && !out && 'max-sm:hidden')}>{out}</div>}
        {foot && <div className={cn(STAY, '-col-end-1', work ? 'sm:col-start-2' : 'sm:col-start-1')}>{foot}</div>}
        {Children.map(children, (cell, i) => (
          <div className={cn('relative grid min-w-0 transition-opacity duration-220', work && !told && 'max-sm:hidden', one ? i !== front && 'opacity-35' : back(i))}>{cell}</div>
        ))}
      </div>
    </div>
  )
}
