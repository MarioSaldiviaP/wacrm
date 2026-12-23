'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Clock, Handshake, DollarSign, MoonStar, Search } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ClientGrid } from '@/components/clients/client-grid'
import { EmptyState } from '@/components/dashboard/empty-state'
import { Skeleton } from '@/components/dashboard/skeleton'
import { StatTile } from '@/components/dashboard/stat-tile'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { clientState, customerValue, loadCustomers, type ClientFile } from '@/lib/clients/file'
import { formatCurrency } from '@/lib/currency'
import { morph } from '@/lib/morph'
import { createClient } from '@/lib/supabase/client'

type View = 'all' | 'value' | 'waiting' | 'quiet'

/** The people who already bought: what each one needs and what comes next. */
export default function CustomersPage() {
  const t = useTranslations('Clients')
  const { defaultCurrency } = useAuth()
  const [data, setData] = useState<(Awaited<ReturnType<typeof loadCustomers>> & { now: number }) | null>(null)
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState<View>('all')
  const [search, setSearch] = useState('')

  const load = useCallback(() => {
    loadCustomers(createClient())
      .then((d) => {
        setData({ ...d, now: Date.now() })
        setFailed(false)
      })
      .catch((err) => {
        console.error('[customers]', err)
        setFailed(true)
      })
  }, [])
  useEffect(load, [load])

  if (!data) {
    return failed ? (
      <div className="flex flex-col items-center gap-3 py-16 text-sm text-muted-foreground">
        {t('loadFailed')}
        <Button variant="outline" size="sm" onClick={load}>{t('retry')}</Button>
      </div>
    ) : (
      <div className="space-y-6">
        <Skeleton className="h-14 w-72" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>
      </div>
    )
  }

  const { files, stages, now, total } = data
  const valueOf = (f: ClientFile) => customerValue(f, stages)
  const inState = (state: 'waiting' | 'quiet') => files.filter((f) => clientState(f, now) === state)
  const words = search.trim().toLowerCase()
  const picked = view === 'waiting' || view === 'quiet' ? inState(view)
    : view === 'value' ? [...files].sort((a, b) => valueOf(b) - valueOf(a))
    : files
  const shown = picked.filter((f) => `${f.name ?? ''} ${f.company ?? ''} ${f.phone ?? ''}`.toLowerCase().includes(words))
  const tiles = [
    { key: 'all', icon: Handshake, value: total },
    { key: 'value', icon: DollarSign, value: formatCurrency(files.reduce((sum, f) => sum + valueOf(f), 0), defaultCurrency) },
    { key: 'waiting', icon: Clock, value: inState('waiting').length, warn: inState('waiting').length > 0 },
    { key: 'quiet', icon: MoonStar, value: inState('quiet').length },
  ] as const

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {total > 0 && (
          <div className="relative w-full sm:w-64">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="pl-9" />
          </div>
        )}
      </div>

      {total === 0 ? (
        <div className="flex flex-col items-center gap-4">
          <EmptyState icon={Handshake} title={t('empty')} hint={t('emptyHint')} className="w-full" />
          <Link href="/pipelines" className={buttonVariants({ variant: 'outline' })}>{t('goPipeline')}</Link>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tiles.map(({ key, ...tile }, i) => (
              <StatTile key={key} index={i} title={t(`tiles.${key}`)} pressed={view === key} onSelect={() => morph(() => setView(key))} {...tile} />
            ))}
          </div>
          {shown.length ? (
            <ClientGrid
              files={shown}
              stages={stages}
              now={now}
              onChanged={load}
              side={(f) => <span className="font-semibold text-foreground tabular-nums">{formatCurrency(valueOf(f), defaultCurrency)}</span>}
            />
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">{t('nobody')}</p>
          )}
          {total > files.length && <p className="text-center text-xs text-muted-foreground">{t('newest', { shown: files.length, total })}</p>}
        </>
      )}
    </div>
  )
}
