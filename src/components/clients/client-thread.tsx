'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, MessageSquare, PencilLine, Phone } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { CALL_COLUMNS, CallCard, type VoiceCall } from '@/components/calls/call-card'
import { ContactDetailView } from '@/components/contacts/contact-detail-view'
import { Skeleton } from '@/components/dashboard/skeleton'
import { WAY_ICON } from '@/components/stream/origins'
import { ProcessMap } from '@/components/stream/process-map'
import { Button, buttonVariants } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { lastContact, loadFiles, loadStages, mainDeal, pathOf, story, type ClientFile, type Stage } from '@/lib/clients/file'
import { loadTalks, threadOf, type Knot, type Talk } from '@/lib/clients/thread'
import { formatCurrency } from '@/lib/currency'
import { loadOrigins, type Origin } from '@/lib/engine/origin'
import { paceOf } from '@/lib/stream'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { CarePanel } from './care-panel'
import { ErpPanel } from './erp-panel'

export interface Who {
  file: ClientFile
  stages: Stage[]
  /** Whose line it is. Without it, the deal that says where they are. */
  deal?: { id: string; stage_id: string; pipeline_id: string; status?: string | null; value?: number | string | null; currency?: string | null; lost_reason?: string | null }
  /** Nobody takes them forward. */
  stopped?: boolean
  /** What brought them in, where the page knows it. */
  origin?: Origin
}
interface Acts {
  now: number
  onClose: () => void
  /** To the person before (-1) or after (1). */
  onStep?: (by: 1 | -1) => void
  /** Their data, to change it. */
  onEdit?: () => void
  editing?: boolean
  onChanged: () => void
}

/** How far they got: one light that runs through the stages up to theirs. */
function Way({ stages, deal }: { stages: Stage[]; deal: NonNullable<Who['deal']> }) {
  const path = pathOf(stages, deal.pipeline_id)
  if (path.length < 2) return null
  const at = deal.status === 'won' ? path.length - 1 : path.findIndex((s) => s.id === deal.stage_id)
  const aside = at < 0 && stages.find((s) => s.id === deal.stage_id)
  return (
    <ol className="flex min-w-0 flex-1 gap-1 max-sm:order-last max-sm:basis-full">
      {path.map((s, i) => (
        <li key={s.id} aria-current={i === at ? 'step' : undefined} title={s.name} className="min-w-0 flex-1">
          <span aria-hidden className="block h-0.75 overflow-hidden rounded-full bg-(--fill-2)">
            {i <= at && (
              <span
                className="rail-fill block h-full"
                style={{ background: 'var(--aurora)', backgroundSize: `${path.length * 100}% 100%`, backgroundPosition: `${(i / (path.length - 1)) * 100}% 0`, animationDelay: `${i * 120}ms` }}
              />
            )}
          </span>
          <span className={cn('mt-1.5 line-clamp-2 text-xs leading-tight', i === at ? 'text-foreground' : 'text-(--ink-3)')}>{s.name}</span>
        </li>
      ))}
      {aside && <li aria-current="step" className="shrink-0 self-end pl-3 text-xs">{aside.name}</li>}
    </ol>
  )
}

/**
 * A person's line on its own. It comes out of wherever it was drawn and
 * opens into everything that happened with them, in order: when they
 * talked, what was said in each call, and what comes next. `head`, `map`
 * and `below` go on the page in that order; `map` is null until it is known.
 */
export function useThread(who: Who | null, { now, onClose, onStep, onEdit, editing = false, onChanged }: Acts) {
  const t = useTranslations('Clients')
  const tThread = useTranslations('Clients.thread')
  const tOrigins = useTranslations('Origins')
  const tCard = useTranslations('Pipelines.card')
  const format = useFormatter()
  const { defaultCurrency } = useAuth()
  const top = useRef<HTMLDivElement>(null)
  const id = who?.file.id
  const chats = who?.file.conversations.map((c) => c.id).join(',') ?? ''
  const [told, setTold] = useState<{ id: string; talks: Talk[]; byAgent: number; origin?: Origin } | null>(null)
  const [lit, setLit] = useState<ReadonlySet<string> | null>(null)
  const [call, setCall] = useState<VoiceCall | null>(null)

  const known = !!who?.origin
  useEffect(() => {
    if (!id) return
    let gone = false
    const db = createClient()
    Promise.all([loadTalks(db, chats ? chats.split(',') : []), known ? undefined : loadOrigins(db, [id])])
      .then(([said, from]) => !gone && setTold({ id, ...said, origin: from?.get(id) }))
      .catch((err) => {
        // Without the chat there are still the calls and what comes next.
        console.error('[thread]', err)
        if (!gone) setTold({ id, talks: [], byAgent: 0 })
      })
    return () => {
      gone = true
    }
  }, [id, chats, known])

  useEffect(() => {
    if (!id) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCall(null)
    setLit(null)
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    top.current?.querySelector('h2')?.focus({ preventScroll: true })
  }, [id])

  useEffect(() => {
    if (!id) return
    const onKey = (e: KeyboardEvent) => {
      // Inside a field, or over something that is open, the keys belong to it.
      if (e.defaultPrevented || (e.target as HTMLElement).closest('input, select, textarea, [role="dialog"], [role="menu"], [role="tablist"]')) return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') onStep?.(1)
      if (e.key === 'ArrowLeft') onStep?.(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [id, onClose, onStep])

  const ready = told && told.id === id ? told : null
  const knots = useMemo(() => (who && ready ? threadOf(who.file, who.stages, ready.talks, now) : []), [who, ready, now])
  if (!who) return null

  const { file, stages, stopped = false } = who
  const deal = who.deal ?? mainDeal(file)
  const origin = who.origin ?? ready?.origin
  const last = lastContact(file)
  const ago = last > 0 && format.relativeTime(new Date(last), new Date(now))
  const worth = Number(deal?.value || 0)

  const openCall = async (callId: string) => {
    if (call?.id === callId) return setCall(null)
    const { data, error } = await createClient().from('voice_calls').select(CALL_COLUMNS).eq('id', callId).single()
    if (error) console.error('[thread] call', error)
    else setCall(data as unknown as VoiceCall)
  }
  const isCall = (k: Knot) => k.kind === 'call' || k.kind === 'missed'
  const lost = deal?.status === 'lost'
  const why = lost || deal?.status !== 'won' ? who.deal?.lost_reason : null
  const name = (k: Knot) => tThread(`knots.${k.kind !== 'next' ? k.kind : lost ? 'lost' : k.move === 'waiting' || k.move === 'owed' ? k.move : stopped ? 'stopped' : 'next'}`)
  // A date alone has no hour, and it is that day here too.
  const day = (at: string) =>
    at.length > 10 && !at.endsWith('T00:00:00')
      ? format.dateTime(new Date(at), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      : format.dateTime(new Date(`${at.slice(0, 10)}T12:00:00`), { day: 'numeric', month: 'long' })
  const when = (k: Knot) => (k.kind !== 'next' ? day(k.at!) : k.at && !lost ? (k.move === 'waiting' ? format.relativeTime(new Date(k.at), new Date(now)) : day(k.at)) : ago || '')

  const cell = (k: Knot, i: number): ReactNode => {
    const said = file.voice_calls.find((c) => c.id === k.id)
    return (
      <div key={k.id} className="rise max-w-80 min-w-0 space-y-2 px-3 pt-1 pb-2 text-sm" style={{ animationDelay: `${420 + i * 90}ms` }}>
        {k.kind === 'next' ? (
          <>
            <p className="line-clamp-4 text-lg leading-snug text-pretty">
              {lost ? why || tThread('unsaid') : k.text ? k.move === 'waiting' ? `«${k.text}»` : k.text : tThread(stopped ? 'still' : 'none')}
            </p>
            {!lost && why && <p className="text-(--ink-2)">{`${tCard('holdsBack')} ${why}`}</p>}
            {k.href && (
              <Link href={k.href} className={cn(buttonVariants(), 'mt-1')}>
                <MessageSquare />
                {k.move === 'waiting' ? tThread('reply') : t('openChat')}
              </Link>
            )}
          </>
        ) : said ? (
          <>
            {said.pain && <p className="line-clamp-4 text-pretty">«{said.pain}»</p>}
            {(said.agreement || (!said.pain && said.summary)) && (
              <p className="line-clamp-4 text-pretty text-(--ink-2)">{said.agreement ? `${tThread('agreed')}: ${said.agreement}` : said.summary}</p>
            )}
            <Button variant="outline" size="sm" aria-expanded={call?.id === k.id} onClick={() => void openCall(k.id)}>
              <Phone />
              {tThread('seeCall')}
            </Button>
          </>
        ) : (
          <>
            {k.text && <p className={cn('line-clamp-4 text-pretty', k.kind === 'sent' && 'text-(--ink-2)')}>{k.kind === 'talk' ? `«${k.text}»` : k.text}</p>}
            {k.count !== undefined && (
              <p className="text-xs text-(--ink-2) tabular-nums">
                {[k.kind === 'sent' && tThread('noAnswer'), tThread('messages', { count: k.count })].filter(Boolean).join(' · ')}
              </p>
            )}
          </>
        )}
      </div>
    )
  }

  // On the same columns as the line below: who it is over where they came from, how far they got over what happened.
  const head = (
    <div ref={top} className="rise flex scroll-mt-6 flex-wrap items-center gap-y-3 pt-1 pb-3">
      <div className="flex min-w-0 items-center gap-3 pr-4 max-sm:flex-1 sm:w-80">
        <Button variant="outline" size="icon" onClick={onClose} aria-label={tThread('all')} title={tThread('all')}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0">
          <h2 tabIndex={-1} className="truncate text-2xl leading-tight font-light tracking-tight outline-none max-sm:text-xl">{file.name || file.phone}</h2>
          <p className="flex items-center gap-x-3 text-sm text-(--ink-2)">
            {(file.company || file.name) && <span className="truncate">{file.company || file.phone}</span>}
            {worth > 0 && <span className="shrink-0 tabular-nums">{formatCurrency(worth, deal?.currency ?? defaultCurrency)}</span>}
          </p>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-6 pl-3 max-sm:contents">
        {deal ? <Way stages={stages} deal={deal} /> : <span className="flex-1" />}
        <div className="flex shrink-0 items-center gap-1">
          {onStep && (
            <>
              <Button variant="ghost" size="icon-sm" onClick={() => onStep(-1)} aria-label={t('previous')} title={t('previous')}><ChevronLeft /></Button>
              <Button variant="ghost" size="icon-sm" onClick={() => onStep(1)} aria-label={t('following')} title={t('following')}><ChevronRight /></Button>
            </>
          )}
          {onEdit && (
            <Button variant="outline" className="ml-1" onClick={onEdit} aria-expanded={editing}>
              <PencilLine />
              <span className="max-sm:sr-only">{t('edit')}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  )

  const map: ComponentProps<typeof ProcessMap> | null = ready && {
    told: true,
    min: '11rem',
    className: 'h-52 sm:h-[clamp(12rem,27dvh,19rem)]',
    agent: ready.byAgent ? { byAgent: ready.byAgent, pieces: [], counts: { followUp: 0, call: file.voice_calls.length } as never } : null,
    came: format.dateTime(new Date(story(file, stages).find((m) => m.kind === 'first')?.at ?? file.created_at), { day: 'numeric', month: 'short' }),
    cameAs: tThread('came'),
    ways: origin && (() => {
      const way = { name: origin.what ?? tOrigins(origin.key), icon: WAY_ICON[origin.key], media: [origin.key], count: 0, reached: [], here: [], which: [] }
      return [{ ...way, key: origin.key, parts: [{ ...way, key: origin.key }] }]
    })(),
    rest: knots.length - 1,
    stages: knots.map((k) => ({
      key: k.id,
      name: when(k),
      mark: name(k),
      ...(isCall(k) ? { onSelect: () => void openCall(k.id), open: call?.id === k.id } : { href: k.href }),
    })),
    people: knots.map((k, at) => ({
      id: k.id,
      name: '',
      at,
      // The light gets as far as things did: what nobody takes forward ends without it.
      moving: k.kind !== 'next' || !stopped,
      pace: k.at ? paceOf(k.at, now) : 1,
      medium: origin?.key,
      was: deal?.id,
    })),
    lit,
    onLit: setLit,
    onPick: (knot) => {
      if (isCall(knots.find((k) => k.id === knot)!)) void openCall(knot)
    },
    children: knots.map(cell),
  }

  const below = call ? (
    <div key={call.id} className="rise">
      <CallCard call={call} onSaved={onChanged} />
    </div>
  ) : (
    <section key={file.id} className="rise grid items-start gap-x-12 gap-y-6 rounded-xl bg-card p-5 lg:grid-cols-2" style={{ animationDelay: '240ms' }}>
      <CarePanel file={file} now={now} onChanged={onChanged} />
      <ErpPanel contactId={file.id} phone={file.phone} />
    </section>
  )

  return { head, map, below }
}

/** Where a line is drawn when a page has nothing but the person: its own module, with what is known of them inside. */
export function ClientThread({ who, onChanged, ...acts }: { who: Who } & Omit<Acts, 'onEdit' | 'editing'>) {
  const [editing, setEditing] = useState<string | null>(null)
  const open = editing === who.file.id
  const thread = useThread(who, { ...acts, onChanged, editing: open, onEdit: () => setEditing(open ? null : who.file.id) })
  if (!thread) return null
  return (
    <div data-thread className="space-y-5">
      <section className="rounded-xl bg-card p-3 sm:px-5 sm:py-4">
        {thread.head}
        {open && (
          <div className="px-1 pb-4">
            <ContactDetailView open contactId={who.file.id} onUpdated={onChanged} />
          </div>
        )}
        {thread.map ? <ProcessMap {...thread.map} /> : <div className="h-96" />}
      </section>
      {thread.below}
    </div>
  )
}

/** The same, for a page that only knows who it is. */
export function ContactThread({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<{ who: Who; now: number } | null>(null)
  const load = useCallback(() => {
    const db = createClient()
    Promise.all([loadFiles(db, [id]), loadStages(db)])
      .then(([[file], stages]) => (file ? setData({ who: { file, stages }, now: Date.now() }) : onClose()))
      .catch((err) => {
        console.error('[thread]', err)
        onClose()
      })
  }, [id, onClose])
  useEffect(load, [load])
  if (data?.who.file.id !== id) return <Skeleton className="h-96 rounded-xl" />
  return (
    <ClientThread
      who={data.who}
      now={data.now}
      onClose={onClose}
      onChanged={() => {
        load()
        onChanged()
      }}
    />
  )
}
