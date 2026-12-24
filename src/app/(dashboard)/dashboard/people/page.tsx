'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ClientGrid } from '@/components/clients/client-grid'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Button, buttonVariants } from '@/components/ui/button'
import { loadFiles, loadStages, type ClientFile, type Stage } from '@/lib/clients/file'
import { parseOverviewRange } from '@/lib/dashboard/overview'
import { isCustomerStep, stepHref, type FunnelStep } from '@/lib/engine/funnel'
import { morph } from '@/lib/morph'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { Title } from '@/components/layout/title'

type Step = Pick<FunnelStep, 'key' | 'name' | 'count' | 'reached'>
interface Data {
  steps: Step[]
  files: ClientFile[]
  stages: Stage[]
  now: number
}

export default function PeoplePage() {
  return (
    <Suspense fallback={null}>
      <People />
    </Suspense>
  )
}

/** Who is behind each step of the dashboard's funnel. */
function People() {
  const t = useTranslations('Clients')
  const tEngine = useTranslations('Engine')
  const params = useSearchParams()
  const range = parseOverviewRange(params.get('range'))
  const [key, setKey] = useState(params.get('step') ?? 'wrote')
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/engine/funnel?range=${range}&people=1`)
      if (!res.ok) throw new Error(`funnel ${res.status}`)
      const { steps } = (await res.json()) as { steps: Step[] }
      const db = createClient()
      const [files, stages] = await Promise.all([loadFiles(db, steps[0]?.reached ?? []), loadStages(db)])
      setData({ steps, files, stages, now: Date.now() })
      setFailed(false)
    } catch (err) {
      console.error('[people]', err)
      setFailed(true)
    }
  }, [range])
  useEffect(() => {
    void load()
  }, [load])

  const label = (s: Step) => s.name ?? tEngine(`steps.${s.key as 'wrote'}`)
  const back = (
    <Link href={`/dashboard?range=${range}`} className={buttonVariants({ variant: 'ghost', size: 'icon' })} aria-label={t('back')} title={t('back')}>
      <ArrowLeft />
    </Link>
  )
  if (!data) {
    return failed ? (
      <div className="flex flex-col items-center gap-3 py-16 text-sm text-muted-foreground">
        {t('loadFailed')}
        <Button variant="outline" size="sm" onClick={() => void load()}>{t('retry')}</Button>
      </div>
    ) : (
      <div className="space-y-6">
        <Skeleton className="h-14 w-72" />
        <Skeleton className="h-16 rounded-xl" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>
      </div>
    )
  }

  const { steps, files, stages, now } = data
  const current = Math.max(0, steps.findIndex((s) => s.key === key))
  const step = steps[current]
  const furthest = (id: string) => steps.reduce((far, s, i) => (s.reached.includes(id) ? i : far), 0)
  // Those who stopped here come first: they are the ones to move.
  const shown = files.filter((f) => step.reached.includes(f.id)).sort((a, b) => furthest(a.id) - furthest(b.id))

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        {back}
        <div>
          <Title>{label(step)}</Title>
          <p className="mt-1 text-sm text-muted-foreground">{t('reached', { count: step.count, days: range })}</p>
        </div>
      </div>

      <nav aria-label={t('steps')} className="overflow-x-auto">
        <ol className="flex min-w-full gap-1 rounded-xl bg-card p-1 ring-1 ring-foreground/10">
          {steps.map((s, i) => {
            const cls = cn(
              'relative flex w-full min-w-24 flex-col items-center rounded-lg px-3 py-2 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              i === current ? 'text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )
            const body = (
              <>
                {i === current && <span aria-hidden data-picked className="absolute inset-0 rounded-lg bg-primary-soft" style={{ viewTransitionName: 'people-step' }} />}
                <span className={cn('relative text-lg leading-tight font-semibold tabular-nums', i === current && 'text-primary')}>{s.count}</span>
                <span className="relative max-w-full truncate text-xs">{label(s)}</span>
              </>
            )
            return (
              <li key={s.key} className="flex-1">
                {isCustomerStep(steps, i) ? (
                  <Link href="/customers" className={cls}>{body}</Link>
                ) : (
                  <button
                    type="button"
                    className={cls}
                    aria-current={i === current ? 'step' : undefined}
                    onClick={() => {
                      morph(() => setKey(s.key))
                      window.history.replaceState(null, '', stepHref(steps, i, range))
                    }}
                  >
                    {body}
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      </nav>

      {shown.length ? (
        <ClientGrid
          files={shown}
          stages={stages}
          now={now}
          onChanged={() => void load()}
          side={(f) => {
            const at = furthest(f.id)
            return (
              <span className={cn('max-w-40 truncate rounded-full px-2 py-0.5 text-xs font-medium', at === current ? 'bg-primary-soft text-primary' : 'bg-muted text-muted-foreground')}>
                {label(steps[at])}
              </span>
            )
          }}
        />
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">{t('nobody')}</p>
      )}
      {step.count > shown.length && shown.length > 0 && (
        <p className="text-center text-xs text-muted-foreground">{t('newest', { shown: shown.length, total: step.count })}</p>
      )}
    </div>
  )
}
