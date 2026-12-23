'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import {
  BookOpen, Bot, GitBranch, ListChecks, MessageSquareReply, MessageSquareText, Pause, Phone,
  Play, Radio, Siren, Smartphone, Workflow, Zap, type LucideIcon,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { FunnelBands } from '@/components/ui/flow-funnel'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { biggestLeak, stepHref, type FunnelStep } from '@/lib/engine/funnel'
import type { EngineData, PieceKey } from '@/lib/engine/flow'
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

/** Loads a URL now and every so often while the tab is in view. */
function usePolled<T>(url: string, every: number): { data: T | null; now: Date } {
  const [state, setState] = useState<{ url: string; data: T | null; now: Date }>(() => ({ url, data: null, now: new Date() }))
  useEffect(() => {
    let alive = true
    const load = async () => {
      const res = await fetch(url).catch(() => null)
      if (!alive || !res?.ok) return
      const data = (await res.json()) as T
      if (alive) setState({ url, data, now: new Date() })
    }
    void load()
    const timer = window.setInterval(() => {
      if (!document.hidden) void load()
    }, every)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [url, every])
  // Another period's figures are not this one's.
  return { data: state.url === url ? state.data : null, now: state.now }
}

/**
 * The system at work: clients passing through one funnel, from their
 * first message to the last stage of the pipeline, and the parts that
 * move them. The motion is constant and slow; what it
 * carries are the account's real events, repeated until new ones come.
 */
export function EngineCard({ range }: { range: number }) {
  const t = useTranslations('Engine')
  const format = useFormatter()
  const { data, now } = usePolled<EngineData>(`/api/engine?range=${range}`, 15_000)
  const { data: funnel } = usePolled<{ steps: Step[] }>(`/api/engine/funnel?range=${range}`, 60_000)
  const [paused, setPaused] = useState(false)

  if (!data) return <Skeleton className="h-96 w-full rounded-xl" />
  const steps = funnel?.steps ?? []
  const label = (s: Step) => s.name ?? t(`steps.${s.key as 'wrote'}`)
  const leak = biggestLeak(steps)
  const latest = data.events.slice(0, 14)
  const ready = data.pieces.filter((p) => p.configured).length
  const ago = (iso: string) => format.relativeTime(new Date(iso), now)
  const motion = { animationPlayState: paused ? 'paused' : undefined } as const

  return (
    <Card className="gap-0 overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 px-4 pt-4">
        <div>
          <h2 className="text-sm font-medium">{t('title')}</h2>
          <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={() => setPaused(!paused)} aria-label={t(paused ? 'play' : 'pause')} title={t(paused ? 'play' : 'pause')}>
          {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
        </Button>
      </div>

      <div className="px-4 pt-4 pb-3">
        {!funnel ? (
          <Skeleton className="h-64 w-full" />
        ) : steps[0]?.count ? (
          <FunnelBands
            flow={paused ? 'paused' : 'running'}
            stages={steps.map((s, i) => ({
              key: s.key,
              label: label(s),
              value: s.count,
              href: stepHref(steps, i, range),
              foot: (
                <div className="mt-2 flex flex-wrap justify-center gap-1">
                  {s.here.map((p) => (
                    <Tooltip key={p.id}>
                      <TooltipTrigger render={<Link href={p.href} className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-xs transition-transform hover:-translate-y-0.5 hover:bg-accent" />}>
                        {p.name.split(' ')[0]}
                      </TooltipTrigger>
                      <TooltipContent side="bottom" className="block max-w-64 text-left">
                        <span className="block font-medium">{p.name}</span>
                        {p.last && <span className="line-clamp-3 opacity-80">{p.last}</span>}
                      </TooltipContent>
                    </Tooltip>
                  ))}
                  {s.waiting > s.here.length && <Link href={stepHref(steps, i, range)} className="rounded-full px-1 py-0.5 text-xs text-muted-foreground hover:text-foreground hover:underline">+{s.waiting - s.here.length}</Link>}
                </div>
              ),
            }))}
          />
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

      <div className="p-4">
        <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
          <ListChecks className="size-4" aria-hidden />
          <span>{t('parts', { ready, total: data.pieces.length })}</span>
        </div>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {data.pieces.map((p) => {
            const { icon: Icon, href } = PARTS[p.key]
            return (
              <li key={p.key}>
                <Link href={href} className={cn('flex h-full items-start gap-2 rounded-lg border p-3 hover:bg-muted', p.configured ? 'border-border' : 'border-dashed border-primary')}>
                  <Icon className={cn('mt-0.5 size-4 shrink-0', p.configured ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">
                      {t(`pieces.${p.key}`)}
                      {p.configured && p.count ? <span className="font-normal text-muted-foreground"> · {p.count}</span> : null}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {!p.configured ? t('toSet')
                        : p.setBy && p.setAt ? t('setBy', { name: p.setBy.split(' ')[0], when: ago(p.setAt) })
                        : t('running')}
                    </span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </Card>
  )
}
