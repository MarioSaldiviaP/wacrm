'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Pause, Play } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { CameFrom, useWaysIn } from '@/components/stream/origins'
import { ProcessMap } from '@/components/stream/process-map'
import { StreamSummary } from '@/components/stream/stream-legend'
import { usePolled } from '@/hooks/use-polled'
import { stepHref, type FunnelStep } from '@/lib/engine/funnel'
import type { EngineData } from '@/lib/engine/flow'
import type { Source } from '@/lib/engine/origin'
import { needleOf, OUT, paceOf, perLine, type Traveler } from '@/lib/stream'
import { cn, shortAge } from '@/lib/utils'
import { Skeleton } from './skeleton'

/** A step with its first names: how many are there in all, and how many left the path from it. */
type Step = FunnelStep & { waiting: number; left: number }

const LINK = 'rounded underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/**
 * The system at work, and the first thing on the dashboard: what brings
 * clients in, the agent that attends them all, how far each one gets and,
 * in one line, how it goes and the last thing that happened. Who is in
 * each stage is for the pipeline to say.
 */
export function EngineCard({ range }: { range: number }) {
  const t = useTranslations('Engine')
  const tStream = useTranslations('Stream')
  const tBoard = useTranslations('Pipelines.board')
  const tCard = useTranslations('Pipelines.card')
  const { data, now } = usePolled<EngineData>(`/api/engine?range=${range}`, 15_000)
  const { data: funnel } = usePolled<{ steps: Step[]; sources: Source[] }>(`/api/engine/funnel?range=${range}`, 60_000)
  const [paused, setPaused] = useState(false)
  const [lit, setLit] = useState<ReadonlySet<string> | null>(null)
  const router = useRouter()
  const ways = useWaysIn(funnel?.sources ?? [])
  const people = useMemo<Traveler[]>(
    () =>
      (funnel?.steps ?? []).flatMap((s, at, all) => [
        ...s.here.map((p) => {
          const pace = paceOf(p.at, now.getTime())
          // As in the pipeline: a deal stops, unless it got to the end.
          return { id: p.id, name: p.name, at, moving: pace > 0 || !p.deal || !!all[at].customers, pace, medium: p.origin?.key }
        }),
        ...s.out.map((p) => ({ id: p.id, name: p.name, at: OUT, moving: false, pace: 0, medium: p.origin?.key })),
      ]),
    [funnel, now],
  )

  if (!data || !funnel) return <Skeleton className="h-[60dvh] w-full rounded-3xl" />
  const { steps } = funnel
  const label = (s: Step) => s.name ?? t('talking')
  const onPath = people.filter((p) => p.at !== OUT)
  const needle = needleOf(onPath)
  const left = steps.reduce((sum, s) => sum + s.left, 0)
  const personOf = (id: string) => steps.flatMap((s) => [...s.here, ...s.out]).find((p) => p.id === id)
  const last = data.events[0]

  return (
    <section aria-label={t('title')} className="rounded-xl bg-card p-3 sm:px-5 sm:py-4">
      {steps[0]?.count ? (
        <ProcessMap
          className="h-64 sm:h-[clamp(13.5rem,31dvh,25rem)]"
          min="6.75rem"
          agent={data}
          ways={ways}
          came={steps[0].count}
          cameAs={t('wrote')}
          rest={needle?.at}
          stages={steps.map((s, i) => ({
            key: s.key,
            name: label(s),
            here: s.waiting,
            note: (from) => {
              const [count, all] = from ? [from.reached[i], from.count] : [s.count, steps[0].count]
              return i ? tStream('reached', { percent: Math.round((count / all) * 100) }) : ''
            },
            href: stepHref(s, range),
          }))}
          people={people}
          lit={lit}
          onLit={setLit}
          paused={paused}
          tell={(id) => {
            const person = personOf(id)
            return person && (
              <>
                {person.last && <span className="line-clamp-2"><b className="font-medium text-foreground/85">{tCard('next.said')}: </b>{person.last}</span>}
                {person.origin && <CameFrom origin={person.origin} className="mt-1 flex text-foreground/85" />}
              </>
            )
          }}
          went={(id) => steps.map((s) => personOf(id)?.went?.[s.key])}
          onPick={(id) => {
            const person = personOf(id)
            if (person) router.push(person.href)
          }}
          out={
            /* How many, right under the thread they go down as. */
            left > 0 && (
              <Link
                href="/pipelines"
                onPointerEnter={() => setLit(new Set(people.filter((p) => p.at === OUT).map((p) => p.id)))}
                onPointerLeave={() => setLit(null)}
                className="mt-2 grid grid-cols-[1fr_calc(var(--lead)*0.4)] items-center rounded-xl py-1.5 text-sm transition-colors hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:flex max-sm:justify-between"
              >
                <span className="truncate text-right text-(--ink-2)">{tBoard('aside')}</span>
                <span className="text-center tabular-nums">{left}</span>
              </Link>
            )
          }
          foot={
            <div className="mt-2 flex min-h-8 items-center gap-x-6 gap-y-1 px-3 text-sm text-(--ink-2) max-sm:flex-wrap max-sm:px-0">
              <StreamSummary
                className="shrink-0 max-sm:shrink"
                moving={onPath.filter((p) => p.moving).length}
                stopped={onPath.filter((p) => !p.moving).length}
                each={perLine(people.length)}
              />
              {last && (
                <Link href={last.href} title={t('latest')} className={cn(LINK, 'min-w-0 truncate max-sm:order-1')}>
                  <span className="text-foreground">{last.name}</span> {t(`events.${last.station}`)} · <span className="tabular-nums">{shortAge(last.at, now.getTime())}</span>
                </Link>
              )}
              <Link href="/pipelines?view=report" className={cn(LINK, 'ml-auto shrink-0 max-sm:order-1')}>{t('report')}</Link>
              <Button variant="ghost" size="icon-sm" className="max-sm:ml-auto" onClick={() => setPaused(!paused)} aria-label={t(paused ? 'play' : 'pause')} title={t(paused ? 'play' : 'pause')}>
                {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
              </Button>
            </div>
          }
        />
      ) : (
        <p className="py-16 text-center text-sm text-(--ink-2)">{t('quiet')}</p>
      )}
    </section>
  )
}
