'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useFormatter, useTranslations } from 'next-intl'
import {
  BookOpen, Bot, GitBranch, ListChecks, MessageSquareReply, MessageSquareText, Pause, Phone,
  Play, Radio, Siren, Smartphone, Workflow, Zap, type LucideIcon,
} from 'lucide-react'

import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { CameFrom, useWaysIn } from '@/components/stream/origins'
import { ProcessMap } from '@/components/stream/process-map'
import { StreamLegend } from '@/components/stream/stream-legend'
import { usePolled } from '@/hooks/use-polled'
import { biggestLeak, isCustomerStep, stepHref, type FunnelStep } from '@/lib/engine/funnel'
import type { EngineData, PieceKey } from '@/lib/engine/flow'
import type { Source } from '@/lib/engine/origin'
import { paceOf, perLine, type Traveler } from '@/lib/stream'
import { cn } from '@/lib/utils'
import { Skeleton } from './skeleton'

export const PARTS: Record<PieceKey, { icon: LucideIcon; href: string }> = {
  whatsapp: { icon: Smartphone, href: '/settings?tab=whatsapp' },
  agent: { icon: Bot, href: '/agents' },
  knowledge: { icon: BookOpen, href: '/agents' },
  sequences: { icon: Zap, href: '/automations' },
  templates: { icon: MessageSquareText, href: '/settings?tab=templates' },
  voice: { icon: Phone, href: '/settings?tab=voice' },
  pipeline: { icon: GitBranch, href: '/pipelines' },
  flows: { icon: Workflow, href: '/flows' },
  broadcasts: { icon: Radio, href: '/broadcasts' },
  quickReplies: { icon: MessageSquareReply, href: '/settings?tab=quick-replies' },
  teamAlert: { icon: Siren, href: '/agents' },
}

/** A step, with its first names and how many are waiting there in all. */
type Step = FunnelStep & { waiting: number }

/**
 * The system at work: clients passing through one funnel, from their
 * first message to the last stage of the pipeline, and the parts that
 * move them. The motion is constant and slow; what it
 * carries are the account's real events, repeated until new ones come.
 */
export function EngineCard({ range }: { range: number }) {
  const t = useTranslations('Engine')
  const tStream = useTranslations('Stream')
  const format = useFormatter()
  const { data, now } = usePolled<EngineData>(`/api/engine?range=${range}`, 15_000)
  const { data: funnel } = usePolled<{ steps: Step[]; sources: Source[] }>(`/api/engine/funnel?range=${range}`, 60_000)
  const [paused, setPaused] = useState(false)
  const [lit, setLit] = useState<ReadonlySet<string> | null>(null)
  // Who came in the way being looked at.
  const [group, setGroup] = useState<ReadonlySet<string> | null>(null)
  const router = useRouter()
  const ways = useWaysIn(funnel?.sources ?? [])
  const people = useMemo<Traveler[]>(
    () =>
      (funnel?.steps ?? []).flatMap((s, at, all) =>
        s.here.map((p) => {
          const pace = paceOf(p.at, now.getTime())
          const from = funnel!.sources.findIndex((s) => p.origin && s.media.includes(p.origin.key))
          // Customers arrived: they never count as stopped.
          return { id: p.id, name: p.name, at, moving: pace > 0 || isCustomerStep(all, at), pace, from: from < 0 ? undefined : from, medium: p.origin?.key }
        }),
      ),
    [funnel, now],
  )

  if (!data) return <Skeleton className="h-96 w-full rounded-xl" />
  const steps = funnel?.steps ?? []
  const label = (s: Step) => s.name ?? t(`steps.${s.key as 'wrote'}`)
  const leak = biggestLeak(steps)
  const personOf = (id: string) => steps.flatMap((s) => s.here).find((p) => p.id === id)
  const latest = data.events.slice(0, 14)
  const ready = data.pieces.filter((p) => p.configured).length
  const ago = (iso: string) => format.relativeTime(new Date(iso), now)
  const motion = { animationPlayState: paused ? 'paused' : undefined } as const

  return (
    <Card className="gap-0 overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 px-4 pt-4">
        <div>
          <h2 className="text-sm font-medium">{t('title')}</h2>
          <StreamLegend className="mt-1.5" each={perLine(people.length)} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Link href="/pipelines?view=report" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>{t('report')}</Link>
          <Button variant="ghost" size="icon-sm" onClick={() => setPaused(!paused)} aria-label={t(paused ? 'play' : 'pause')} title={t(paused ? 'play' : 'pause')}>
            {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
          </Button>
        </div>
      </div>

      <div className="px-4 pt-4 pb-3">
        {!funnel ? (
          <Skeleton className="h-72 w-full" />
        ) : steps[0]?.count ? (
          <div className="-mx-4 border-t border-border/60">
            <ProcessMap
              min="6.75rem"
              ways={ways}
              rest={leak?.step}
              stages={steps.map((s, i) => ({
                key: s.key,
                name: label(s),
                here: s.waiting,
                share: s.count / steps[0].count,
                note: (from) => {
                  const [count, all] = from ? [from.reached[i], from.count] : [s.count, steps[0].count]
                  return i ? tStream('reached', { percent: Math.round((count / all) * 100) }) : t('all', { count })
                },
                href: stepHref(steps, i, range),
              }))}
              people={people}
              lit={lit}
              onLit={setLit}
              onFrom={setGroup}
              paused={paused}
              tell={(id) => {
                const person = personOf(id)
                return person && (
                  <>
                    {person.origin && <CameFrom origin={person.origin} className="flex text-foreground/85" />}
                    {person.last && <span className="line-clamp-2">{person.last}</span>}
                  </>
                )
              }}
              onPick={(id) => {
                const person = personOf(id)
                if (person) router.push(person.href)
              }}
            >
              {steps.map((s, i) => (
                <div key={s.key} className="flex min-w-0 flex-col items-start gap-0.5 px-1 pb-3">
                  {s.here.slice(0, 3).map((p) => (
                    <Link
                      key={p.id}
                      href={p.href}
                      title={p.last}
                      onPointerEnter={() => setLit(new Set([p.id]))}
                      onPointerLeave={() => setLit(null)}
                      className={cn(
                        'max-w-full truncate rounded-md px-2 py-0.5 text-xs transition hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        (lit ?? group)?.has(p.id) === false && 'opacity-45',
                      )}
                    >
                      {p.name}
                    </Link>
                  ))}
                  {s.waiting > 3 && <Link href={stepHref(steps, i, range)} className={cn('rounded-md px-2 py-0.5 text-xs text-muted-foreground transition hover:text-foreground hover:underline', (lit ?? group) && 'opacity-45')}>+{s.waiting - 3}</Link>}
                </div>
              ))}
            </ProcessMap>
          </div>
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">{t('quiet')}</p>
        )}
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs">
          <p className="font-medium">
            {leak && t('leak', { lost: leak.lost, total: steps[leak.step].count, step: label(steps[leak.step]) })}
          </p>
          <p className="text-muted-foreground tabular-nums">
            {t('moves', { answered: data.counts.answered, followUp: data.counts.followUp, call: data.counts.call })}
          </p>
        </div>
      </div>

      {latest.length > 0 && (
        <div className="engine-ticker overflow-hidden border-y border-border bg-muted/40 py-2">
          <div className="engine-ticker-row flex w-max" style={{ ...motion, animationDuration: `${latest.length * 22}s` }}>
            {/* Four copies: two on screen at any width, two coming. */}
            {[0, 1, 2, 3].map((copy) => (
              <ul key={copy} aria-hidden={copy > 0} className={cn('flex shrink-0', copy > 0 && 'motion-reduce:hidden')}>
                {latest.map((e) => (
                  <li key={e.id} className="flex items-center gap-2 px-4 text-xs whitespace-nowrap">
                    <span className="size-1.5 rounded-full bg-primary" aria-hidden />
                    <Link href={e.href} tabIndex={copy > 0 ? -1 : undefined} className="hover:underline">
                      <span className="font-medium">{e.name}</span> {t(`events.${e.station}`)}
                    </Link>
                    <span className="text-muted-foreground">{ago(e.at)}</span>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </div>
      )}

      {/* What is set up needs nobody: only what is missing shows. */}
      {ready < data.pieces.length && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
          <span className="flex items-center gap-1.5 text-muted-foreground"><ListChecks className="size-4" aria-hidden />{t('toSet')}</span>
          {data.pieces.filter((p) => !p.configured).map((p) => {
            const { icon: Icon, href } = PARTS[p.key]
            return (
              <Link key={p.key} href={href} className="flex items-center gap-1.5 rounded-full border border-dashed border-(--ink-3) px-2.5 py-1 font-medium transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                {t(`pieces.${p.key}`)}
              </Link>
            )
          })}
        </div>
      )}
    </Card>
  )
}
