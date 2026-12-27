'use client'

import { useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, HeartHandshake } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { DueLine, KIND_ICON } from '@/components/clients/care-panel'
import { ClientThread } from '@/components/clients/client-thread'
import { EmptyState } from '@/components/dashboard/empty-state'
import { Skeleton } from '@/components/dashboard/skeleton'
import { StatRow, StatTile } from '@/components/dashboard/stat-tile'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { useInAddress } from '@/hooks/use-in-address'
import { useOpened } from '@/hooks/use-opened'
import { useVisits } from '@/hooks/use-visits'
import { CARE_STATUS, isDue, momentOf, moveItem, type CareItem, type CareKind } from '@/lib/clients/care'
import { loadService, type ClientFile } from '@/lib/clients/file'
import { morph } from '@/lib/morph'
import { createClient } from '@/lib/supabase/client'
import { cn, UNDO_MS } from '@/lib/utils'
import { Title } from '@/components/layout/title'

const TILES = ['order', 'visit', 'claim', 'delivery', 'task'] as const
type View = CareKind | 'late'

export default function ServicePage() {
  return (
    <Suspense fallback={null}>
      <Service />
    </Suspense>
  )
}

/** What is owed to every customer, and how it is going. */
function Service() {
  const t = useTranslations('Care')
  const tClients = useTranslations('Clients')
  const { canSendMessages: canWrite } = useAuth()
  const { visits } = useVisits()
  const [data, setData] = useState<(Awaited<ReturnType<typeof loadService>> & { now: number }) | null>(null)
  const [failed, setFailed] = useState(false)
  const [asked, setView] = useInAddress('kind')
  const view: View | null = asked === 'late' ? 'late' : (TILES.find((k) => k === asked) ?? null)
  const { openId, setOpenId, close } = useOpened('open')
  const moving = useRef('')

  // The list changes place in sight: a card travels to its next column.
  const load = useCallback(
    (moving = false) =>
      loadService(createClient())
        .then((d) => {
          const put = () => {
            setData({ ...d, now: Date.now() })
            setFailed(false)
          }
          if (moving) morph(put)
          else put()
        })
        .catch((err) => {
          console.error('[service]', err)
          setFailed(true)
        }),
    [],
  )
  useEffect(() => void load(), [load])

  if (!data) {
    return failed ? (
      <div className="flex flex-col items-center gap-3 py-16 text-sm text-muted-foreground">
        {tClients('loadFailed')}
        <Button variant="outline" size="sm" onClick={() => void load()}>{tClients('retry')}</Button>
      </div>
    ) : (
      <div className="space-y-6">
        <Skeleton className="h-14 w-72" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>
        <div className="grid gap-3 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-64 rounded-xl" />)}</div>
      </div>
    )
  }

  const { files, stages, now } = data
  const all = files.flatMap((file) => file.care_items.map((item) => ({ file, item })))
  const open = all.filter(({ item }) => item.status !== 'done')
  const file = files.find((f) => f.id === openId)
  const late = open.filter(({ item }) => isDue(item, now))
  const shown = all.filter(({ item }) => (!view ? true : view === 'late' ? isDue(item, now) : item.kind === view))
  const pick = (next: View) => morph(() => setView(view === next ? null : next))

  const move = async (item: CareItem, to: CareItem['status'] = item.status === 'todo' ? 'doing' : 'done', undo = true) => {
    // The second click of a double one is the same change.
    if (undo && moving.current === item.id) return
    moving.current = item.id
    window.setTimeout(() => (moving.current = ''), 700)
    try {
      await moveItem(createClient(), item.id, to)
      await load(true)
      if (undo) toast.success(t('movedTo', { title: item.title, status: t(`status.${to}`) }), { action: { label: t('undo'), onClick: () => void move(item, item.status, false) }, duration: UNDO_MS })
    } catch (err) {
      console.error('[service]', err)
      toast.error(t('failed'))
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Title>{t('title')}</Title>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      {file ? (
        <ClientThread
          who={{ file, stages }}
          now={now}
          onClose={close}
          onStep={(by) => setOpenId(files[(files.indexOf(file) + by + files.length) % files.length].id)}
          onChanged={() => void load()}
        />
      ) : all.length === 0 ? (
        <EmptyState icon={HeartHandshake} title={t('empty')} hint={t('emptyHint')} className="min-h-[50dvh]" />
      ) : (
        <>
          <StatRow className="sm:grid-cols-3 lg:grid-cols-6">
            <StatTile lead={!view || view === 'late'} title={t('tiles.late')} value={late.length} pressed={view === 'late'} onSelect={() => pick('late')} />
            {TILES.map((k, i) => (
              <StatTile key={k} index={i + 1} lead={view === k} title={t(`tiles.${k}`)} value={open.filter(({ item }) => item.kind === k).length} pressed={view === k} onSelect={() => pick(k)} />
            ))}
          </StatRow>
          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-3">
            {CARE_STATUS.map((status) => {
              const column = shown
                .filter(({ item }) => item.status === status)
                .sort((a, b) => status === 'done'
                  ? (b.item.done_at ?? '').localeCompare(a.item.done_at ?? '')
                  : momentOf(a.item).localeCompare(momentOf(b.item)))
              return (
                <section key={status} className="rounded-2xl bg-(--fill) p-3">
                  <h2 className="mb-3 flex px-1 items-center justify-between text-sm font-medium">{t(`status.${status}`)}<span className="text-muted-foreground tabular-nums">{column.length}</span></h2>
                  <ul className="space-y-2">
                    {column.map(({ file, item }) => {
                      const open = () => setOpenId(file.id)
                      // A visit needs its hour or its result: both are in the file.
                      const visit = item.kind === 'visit' && (visits?.on || !!item.starts_at)
                      return <ItemCard key={item.id} file={file} item={item} visit={visit} now={now} onOpen={open} onMove={canWrite ? (visit ? open : () => void move(item)) : undefined} />
                    })}
                  </ul>
                  {column.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t('none')}</p>}
                </section>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

function ItemCard({ file, item, visit, now, onOpen, onMove }: { file: ClientFile; item: CareItem; visit: boolean; now: number; onOpen: () => void; onMove?: () => void }) {
  const t = useTranslations('Care')
  const tVisits = useTranslations('Visits')
  const Icon = KIND_ICON[item.kind]
  const seller = item.seller ?? file.customer_care?.seller
  return (
    <li
      style={{ viewTransitionName: `care-${item.id}` }}
      className={cn('group relative rounded-lg bg-card p-3 ring-1 ring-foreground/10 transition-shadow hover:shadow-md', item.status === 'done' && 'bg-transparent')}
    >
      <button type="button" data-who={file.id} onClick={onOpen} className="flex w-full items-start gap-3 rounded-md text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full', item.kind === 'claim' && item.status !== 'done' ? 'bg-status-warning/14 text-status-warning' : item.status === 'doing' ? 'bg-primary-soft text-primary' : 'bg-muted text-muted-foreground')} title={t(`kinds.${item.kind}`)}>
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-foreground">{item.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{[file.name ?? file.phone, file.company].filter(Boolean).join(' · ')}</span>
          <span className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground *:empty:hidden"><DueLine item={item} now={now} />{seller && <span>{seller}</span>}</span>
        </span>
      </button>
      {onMove && item.status !== 'done' && (
        // Whose turn it is to decide is whoever comes near: the board itself stays quiet.
        <div className="absolute right-1.5 bottom-1.5 z-10 flex justify-end rounded-full bg-card opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:static pointer-coarse:mt-2 pointer-coarse:opacity-100">
          <Button size="xs" variant="outline" className="rounded-full pointer-coarse:h-11 pointer-coarse:px-4 pointer-coarse:text-sm" onClick={onMove}>{visit ? tVisits(item.status === 'todo' ? 'confirm' : momentOf(item) > new Date(now).toISOString() ? 'change' : 'result') : t(item.status === 'todo' ? 'start' : 'finish')}<ArrowRight /></Button>
        </div>
      )}
    </li>
  )
}
