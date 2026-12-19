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
import { STATIONS, whereClientsAre, type EngineData, type PieceKey } from '@/lib/engine/flow'
import { cn } from '@/lib/utils'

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

/**
 * The system at work: clients passing from one station to the next, and
 * the parts that move them. The motion is constant and slow; what it
 * carries are the account's real events, repeated until new ones come.
 */
export function EngineCard() {
  const t = useTranslations('Engine')
  const format = useFormatter()
  const [data, setData] = useState<EngineData | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    let alive = true
    const load = async () => {
      const res = await fetch('/api/engine').catch(() => null)
      if (!alive || !res?.ok) return
      const next = (await res.json()) as EngineData
      if (!alive) return
      setData(next)
      setNow(new Date())
    }
    void load()
    const timer = window.setInterval(() => {
      if (!document.hidden) void load()
    }, 15_000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  if (!data) return null
  const at = whereClientsAre(data.events)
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

      <ol className="relative grid grid-cols-2 gap-y-4 px-4 pt-5 pb-4 sm:grid-cols-5">
        <li aria-hidden className="pointer-events-none absolute inset-x-0 top-[38px] hidden h-1 overflow-hidden sm:block">
          <span className="engine-track block h-full w-[200%]" style={motion} />
        </li>
        {STATIONS.map((s) => (
          <li key={s} className="relative min-w-0 text-center">
            <span className="mx-auto flex h-10 min-w-10 w-fit items-center justify-center rounded-full border border-border bg-card px-3 text-base font-semibold tabular-nums">
              {data.counts[s]}
            </span>
            <p className="mt-2 text-xs font-medium">{t(`stations.${s}`)}</p>
            <div className="mt-2 flex flex-wrap justify-center gap-1 px-1">
              {at[s].slice(0, 3).map((e) => (
                <Link key={e.id} href={e.href} title={`${e.name} · ${ago(e.at)}`}
                  className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-xs duration-700 animate-in fade-in slide-in-from-left-4 hover:bg-accent motion-reduce:animate-none">
                  {e.name.split(' ')[0]}
                </Link>
              ))}
              {at[s].length > 3 && <span className="px-1 py-0.5 text-xs text-muted-foreground">+{at[s].length - 3}</span>}
            </div>
          </li>
        ))}
      </ol>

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
