'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { Handshake, Search } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ClientGrid } from '@/components/clients/client-grid'
import { PortfolioImport } from '@/components/clients/portfolio-import'
import { ReasonChips } from '@/components/clients/reason-chips'
import { EmptyState } from '@/components/dashboard/empty-state'
import { Skeleton } from '@/components/dashboard/skeleton'
import { StatRow, StatTile } from '@/components/dashboard/stat-tile'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { countReasons } from '@/lib/clients/care'
import { clientState, customerValue, loadCustomers, type ClientFile } from '@/lib/clients/file'
import { formatCurrency, formatCurrencyShort } from '@/lib/currency'
import { morph } from '@/lib/morph'
import { createClient } from '@/lib/supabase/client'
import { Title } from '@/components/layout/title'

/** Whoever needs something goes first; the rest, by the last time we spoke. */
const NEED = { waiting: 0, lapsed: 1, quiet: 2, ok: 2 }
const VIEWS = ['all', 'value', 'waiting', 'lapsed', 'quiet'] as const
type View = (typeof VIEWS)[number]

export default function CustomersPage() {
  return (
    <Suspense fallback={null}>
      <AtAddress />
    </Suspense>
  )
}

/** Going to another view of this page starts it over. */
const AtAddress = () => <Customers key={useSearchParams().toString()} />

/** The people who already bought: what each one needs and what comes next. */
function Customers() {
  const params = useSearchParams()
  const t = useTranslations('Clients')
  const { defaultCurrency } = useAuth()
  const [data, setData] = useState<(Awaited<ReturnType<typeof loadCustomers>> & { now: number }) | null>(null)
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState<View>(VIEWS.find((v) => v === params.get('view')) ?? 'all')
  const [search, setSearch] = useState('')
  const [seller, setSeller] = useState('')
  const [reason, setReason] = useState<string | null>(null)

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

  const { stages, now, total } = data
  const sellers = [...new Set(data.files.flatMap((f) => f.customer_care?.seller ?? []))].sort()
  const files = seller ? data.files.filter((f) => f.customer_care?.seller === seller) : data.files
  // A loaded portfolio is read by how each one buys; without one, by when we last spoke.
  const portfolio = data.files.some((f) => f.customer_care?.last_order_at)
  const away = portfolio ? 'lapsed' : 'quiet'
  const reasons = countReasons(files.map((f) => f.customer_care?.no_buy_reason))
  const valueOf = (f: ClientFile) => customerValue(f, stages)
  const inState = (state: 'waiting' | 'lapsed' | 'quiet') => files.filter((f) => clientState(f, now) === state)
  const words = search.trim().toLowerCase()
  const picked = view === 'waiting' || view === 'lapsed' || view === 'quiet' ? inState(view)
    : view === 'value' ? [...files].sort((a, b) => valueOf(b) - valueOf(a))
    : [...files].sort((a, b) => NEED[clientState(a, now)] - NEED[clientState(b, now)])
  const shown = picked.filter((f) => (!reason || f.customer_care?.no_buy_reason === reason) && `${f.name ?? ''} ${f.company ?? ''} ${f.phone ?? ''}`.toLowerCase().includes(words))
  const worth = files.reduce((sum, f) => sum + valueOf(f), 0)
  const tiles = [
    { key: 'all', value: seller ? files.length : total },
    { key: 'value', value: <><span className="sm:hidden">{formatCurrencyShort(worth, defaultCurrency)}</span><span className="max-sm:hidden">{formatCurrency(worth, defaultCurrency)}</span></> },
    { key: 'waiting', value: inState('waiting').length },
    { key: away, value: inState(away).length },
  ] as const

  return (
    <div className="group/page space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Title>{t('title')}</Title>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <PortfolioImport onImported={load} />
        {sellers.length > 0 && (
          <select value={seller} onChange={(e) => {
            // Read now: by the time the motion starts React has put the old value back.
            const next = e.target.value
            morph(() => {
              setSeller(next)
              setReason(null)
            })
          }} aria-label={t('seller')} className="pill h-9">
            <option value="">{t('allSellers')}</option>
            {sellers.map((s) => <option key={s}>{s}</option>)}
          </select>
        )}
        {total > 0 && (
          <div className="relative w-full sm:w-64">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="pl-9" />
          </div>
        )}
        </div>
      </div>

      {total === 0 ? (
        <EmptyState icon={Handshake} title={t('empty')} hint={t('emptyHint')} className="min-h-[50dvh]">
          <Link href="/pipelines" className={buttonVariants({ variant: 'outline' })}>{t('goPipeline')}</Link>
        </EmptyState>
      ) : (
        <>
          {/* What is about all of them goes while one is open. */}
          <StatRow>
            {tiles.map(({ key, ...tile }, i) => (
              <StatTile key={key} index={i} title={t(key === 'value' && portfolio ? 'tiles.monthly' : `tiles.${key}`)} pressed={view === key} onSelect={() => morph(() => setView(key))} {...tile} />
            ))}
          </StatRow>
          <div className="empty:hidden group-has-data-thread/page:hidden">
            <ReasonChips label={t('whyNot')} reasons={reasons} picked={reason} onPick={(why) => morph(() => setReason(why))} />
          </div>
          {shown.length ? (
            <ClientGrid
              files={shown}
              stages={stages}
              now={now}
              onChanged={load}
              initialOpen={params.get('open')}
              side={(f) => <span className="tabular-nums">{formatCurrency(valueOf(f), defaultCurrency)}</span>}
            />
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">{t('nobody')}</p>
          )}
          {!seller && total > files.length && <p className="text-center text-xs text-muted-foreground">{t('newest', { shown: files.length, total })}</p>}
        </>
      )}
    </div>
  )
}
