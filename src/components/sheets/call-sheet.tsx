'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { CalendarPlus, Mail, MessageCircle, Pause, Phone, Play, Users, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'

import { clock } from '@/components/calls/call-card'
import { initialsOf } from '@/components/dashboard/initials'
import { Title } from '@/components/layout/title'
import { StageHead } from '@/components/stream/stage-head'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { buttonVariants } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { calendarHref, momentAt, MOMENTS, type Mover, type SheetContent } from '@/lib/sheets/sheet'
import { captionsOf, tidy } from '@/lib/sheets/voice'
import { hashOf, type Traveler } from '@/lib/stream'
import { cn } from '@/lib/utils'
import { StageFlow } from './stage-flow'
import { drawnAt, VOICE_PAD, VoiceCurrent } from './voice-current'

const MOVER: Record<Mover, LucideIcon> = { whatsapp: MessageCircle, call: Phone, team: Users }
/** How long a stage stays lit after what was said about it. */
const LIT = 8
/** The process as it is today, before showing it with somebody moving it. */
const TODAY_MS = 5200

/** A point of the call, as a place across the voice. */
const across = (share: number) => `calc(${VOICE_PAD}px + (100% - ${VOICE_PAD * 2}px) * ${share})`

/**
 * What a call left, on one page: the voice, what they said falling where
 * it belongs in their process, who moves each stage and what comes next.
 * It is a report of the system: the same on the call's page and on the
 * client's own dashboard.
 */
export function CallSheet({
  content,
  whose,
  actions,
  first,
  demo,
  audio,
  onHeard,
  answers,
  onAnswer,
  children,
}: {
  content: SheetContent
  /** Whose call it was, under the title. */
  whose: string
  /** Where every page has what can be done with it. */
  actions?: ReactNode
  /** What needs whoever is looking, before the report. */
  first?: ReactNode
  /** Leads from their process to the system that moves it. */
  demo?: ReactNode
  /** Where the recording is, for whoever may hear it. */
  audio: string | null
  /** They played the recording. */
  onHeard?: () => void
  answers?: Record<string, string>
  /** Without it they are only read, once there is an answer. */
  onAnswer?: (id: string, option: string) => void
  /** Under what comes next. */
  children?: ReactNode
}) {
  const t = useTranslations('Sheet')
  const format = useFormatter()
  const { call, stages, moments, steps, host } = content

  // ---- the recording ----
  const player = useRef<HTMLAudioElement>(null)
  const started = useRef(false)
  const [second, setSecond] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const now = useCallback(() => (started.current ? (player.current?.currentTime ?? null) : null), [])
  const hear = (at?: number) => {
    const el = player.current
    if (!el) return
    if (at !== undefined) el.currentTime = at
    started.current = true
    setSecond(el.currentTime)
    void el.play().catch(() => toast.error(t('audioFailed')))
  }
  const captions = useMemo(() => captionsOf(call.turns, call.seconds), [call])
  const caption = second === null ? undefined : captions.findLast((c) => c.at <= second + 0.15)

  // ---- what they said, and where it belongs ----
  const falls = useMemo(
    () => stages.flatMap((s, to) => (s.quote && s.at !== undefined ? [{ at: s.at, to }] : [])).sort((a, b) => a.at - b.at),
    [stages],
  )
  const [pointed, setPointed] = useState<number | null>(null)
  const said = second === null ? undefined : falls.findLast((f) => f.at <= second && second < f.at + LIT)
  const lit = pointed ?? said?.to ?? null
  const [about, setAbout] = useState<number | null>(null)
  const moment = about ?? (second === null ? null : momentAt(moments, second))

  // ---- the people of the example ----
  const [then, setThen] = useState(false)
  const chose = useRef(false)
  const process = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Once by itself, so nobody has to find the button to see the change.
    const el = process.current
    if (!el) return
    let timer = 0
    const sight = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        sight.disconnect()
        timer = window.setTimeout(() => !chose.current && setThen(true), TODAY_MS)
      },
      { threshold: 0.3 },
    )
    sight.observe(el)
    return () => {
      sight.disconnect()
      window.clearTimeout(timer)
    }
  }, [])
  const people = useMemo(
    () =>
      content.people.map((p, i): Traveler => ({
        id: String(i),
        name: p.name,
        at: then ? p.then : p.at,
        moving: then || p.then === p.at,
        pace: 0.3 + 0.7 * hashOf(p.name),
      })),
    [content.people, then],
  )
  const [front, setFront] = useState<ReadonlySet<string> | null>(null)
  const crowd = people.length > 0
  const you = useMemo<Traveler[]>(
    () => [{ id: 'you', name: content.person, at: Math.max(0, steps.findIndex((s) => s.state === 'now')), moving: true, pace: 0.9 }],
    [content.person, steps],
  )
  const readable = call.turns.some((turn) => turn.text)

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4 sm:flex-nowrap">
        <div className="min-w-0 flex-1 basis-full sm:basis-0">
          <span className="hero-eyebrow">
            <i aria-hidden />
            {call.at && `${format.dateTime(new Date(call.at), { weekday: 'long', day: 'numeric', month: 'long' })} · `}
            {clock(call.seconds)} min
          </span>
          <Title className="mt-3">{content.headline || t('title')}</Title>
          <p className="mt-2.5 text-[15px] text-muted-foreground">{whose}</p>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
      {first}

      <section className="@container overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
        <div className="flex items-center gap-4 px-4 pt-5 @2xl:px-5">
          {audio && (
            <button
              type="button"
              onClick={() => (playing ? player.current?.pause() : hear())}
              aria-label={t(playing ? 'pause' : 'play')}
              className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none active:scale-95 @2xl:size-14"
            >
              {playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 translate-x-px fill-current" />}
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-h-14 items-center @2xl:min-h-8">
              <h2 className={cn('text-lg leading-7 font-medium', caption && 'sr-only')}>{t(audio ? 'play' : 'moments.title')}</h2>
              {caption && (
                <p
                  key={caption.at}
                  aria-hidden
                  className={cn('rise text-lg leading-7 font-medium text-balance @2xl:text-xl', caption.role === 'agent' && 'text-muted-foreground')}
                >
                  {caption.text}
                </p>
              )}
            </div>
            <p className="mt-0.5 flex min-h-10 flex-wrap items-start gap-x-4 gap-y-1 text-sm text-muted-foreground @2xl:min-h-5">
              {moment === null ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden className="h-0.5 w-4 rounded-full bg-primary" />
                    {content.person.split(' ')[0]}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden className="h-0.5 w-4 rounded-full bg-muted-foreground" />
                    {call.agent}
                  </span>
                </>
              ) : (
                <span>
                  <span className="font-medium text-foreground">{t(`moments.${MOMENTS[moment]}.name`)}.</span> {t(`moments.${MOMENTS[moment]}.why`)}
                </span>
              )}
            </p>
          </div>
        </div>

        <ol className="relative mt-3 h-8" aria-label={t('moments.title')}>
          {MOMENTS.map((key, i) => {
            const from = moments[i] / call.seconds
            const wide = (moments[i + 1] ?? call.seconds) / call.seconds - from
            return (
              <li key={key} className="absolute inset-y-0" style={{ left: across(from), width: `calc((100% - ${VOICE_PAD * 2}px) * ${wide} - 3px)` }}>
                <button
                  type="button"
                  disabled={!audio}
                  onClick={() => hear(moments[i])}
                  onPointerEnter={() => setAbout(i)}
                  onPointerLeave={() => setAbout(null)}
                  onFocus={() => setAbout(i)}
                  onBlur={() => setAbout(null)}
                  className={cn(
                    'block size-full text-left text-xs transition-colors focus-visible:text-foreground focus-visible:outline-none',
                    moment === i ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span aria-hidden className={cn('mb-1.5 block h-0.5 rounded-full', moment === i ? 'aurora-live' : 'bg-(--rim-2)')} />
                  <span className="sr-only @3xl:not-sr-only @3xl:block @3xl:truncate">{t(`moments.${key}.name`)}</span>
                </button>
              </li>
            )
          })}
        </ol>

        <div className="relative h-36 @4xl:h-56">
          <VoiceCurrent call={call} falls={falls} stages={stages.length} second={now} heard={second} lit={lit} />
          {audio && (
            <input
              type="range"
              min={0}
              max={call.seconds}
              step={1}
              value={Math.round(second ?? 0)}
              onChange={(e) => hear(Number(e.target.value))}
              aria-label={t('point')}
              aria-valuetext={clock(second ?? 0)}
              className="absolute inset-x-3 top-0 h-32 cursor-pointer opacity-0"
            />
          )}
        </div>
        {audio && (
          <audio
            ref={player}
            src={audio}
            preload="metadata"
            onPlay={() => {
              setPlaying(true)
              onHeard?.()
            }}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => started.current && setSecond(e.currentTarget.currentTime)}
            onEnded={() => {
              started.current = false
              setSecond(null)
            }}
          />
        )}

        <div ref={process}>
          <StageFlow
            tall="9rem"
            people={people}
            bar={
              crowd && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 pt-4 pb-1 @4xl:pt-5">
                  <Tabs
                    value={then ? 'then' : 'today'}
                    onValueChange={(value) => {
                      chose.current = true
                      setThen(value === 'then')
                    }}
                  >
                    <TabsList aria-label={t('compare')}>
                      <TabsTrigger value="today">{t('today')}</TabsTrigger>
                      <TabsTrigger value="then">{t('then')}</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <p className="text-xs text-muted-foreground">{t('sample')}</p>
                  {demo && <div className="ml-auto">{demo}</div>}
                </div>
              )
            }
            lit={front}
            onLit={setFront}
            tell={(id) => (then ? stages[content.people[Number(id)].then]?.move : content.people[Number(id)].what)}
            stages={stages.map((stage, i) => {
              const inside = people.filter((p) => p.at === i)
              const Icon = MOVER[stage.by]
              const ahead = second !== null && stage.at !== undefined && stage.at > second
              return {
                key: `${i}`,
                above: stage.quote && (
                  <button
                    type="button"
                    disabled={!audio || stage.at === undefined}
                    onClick={() => hear(stage.at)}
                    onPointerEnter={() => setPointed(i)}
                    onPointerLeave={() => setPointed(null)}
                    onFocus={() => setPointed(i)}
                    onBlur={() => setPointed(null)}
                    aria-label={stage.at === undefined ? undefined : t('listenFrom', { time: clock(stage.at), quote: stage.quote })}
                    style={{ animationDelay: `${(drawnAt((stage.at ?? 0) / call.seconds) + 0.55).toFixed(2)}s` }}
                    className={cn(
                      'rise block w-full px-3 pt-1 pb-1 text-left transition-opacity duration-500 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                      ahead && 'opacity-30',
                    )}
                  >
                    <span className={cn('block leading-snug text-pretty', stage.pain ? 'text-base font-semibold text-foreground' : 'text-sm text-foreground/85')}>«{stage.quote}»</span>
                    {stage.at !== undefined && (
                      <span className={cn('mt-1.5 flex items-center gap-1 text-xs tabular-nums transition-colors', lit === i ? 'text-primary' : 'text-muted-foreground')}>
                        {audio && <Play aria-hidden className="size-2.5 fill-current" />}
                        {clock(stage.at)}
                        {stage.pain && <span className="font-medium text-foreground"> · {t('pain')}</span>}
                      </span>
                    )}
                  </button>
                ),
                head: (
                  <StageHead
                    name={stage.name}
                    here={inside.length}
                    stopped={inside.filter((p) => !p.moving).length}
                    onLit={(on) => setFront(on && inside.length ? new Set(inside.map((p) => p.id)) : null)}
                  />
                ),
                below: (
                  <p className={cn('px-3 text-sm leading-snug text-pretty transition-opacity duration-700 @4xl:pt-1 @4xl:pb-5', !then && crowd && 'opacity-45')}>
                    <span className="flex items-center gap-1.5 pb-1 text-xs text-muted-foreground">
                      <Icon aria-hidden className={cn('size-3.5', stage.ready && 'text-primary')} />
                      {t(stage.ready ? 'ready' : 'setup')}
                    </span>
                    {stage.move}
                  </p>
                ),
              }
            })}
          />
        </div>

        {readable && (
          <details className="group border-t border-border">
            <summary className="cursor-pointer list-none px-4 py-3 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
              <span className="group-open:hidden">{t('read')}</span>
              <span className="hidden group-open:inline">{t('hide')}</span>
            </summary>
            <ol className="mx-auto max-w-2xl space-y-3 px-4 pb-6 text-sm leading-relaxed">
              {call.turns.map((turn, i) => (
                <li key={i} className={cn(turn.role !== 'user' && 'pl-6 text-muted-foreground')}>
                  <span className="sr-only">{turn.role === 'user' ? content.person : call.agent}: </span>
                  {tidy(turn.text)}
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>

      {(steps.length > 0 || children) && (
        <section className="@container overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
          {steps.length > 0 && (
            <StageFlow
              tall="4.5rem"
              people={you}
              stages={steps.map((step, i) => ({
                key: `${i}`,
                head: (
                  <StageHead
                    name={step.title}
                    mark={step.mark ?? (step.at ? format.dateTime(new Date(step.at), { day: 'numeric', month: 'short' }) : '')}
                    note={step.note ?? (step.at ? format.dateTime(new Date(step.at), { weekday: 'long', hour: 'numeric', minute: '2-digit' }) : '')}
                  />
                ),
                below: step.at && step.state !== 'done' && (
                  <a
                    href={calendarHref(`${step.title} · ${content.company}`, step.at, step.minutes)}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mx-3 @4xl:mb-4')}
                  >
                    <CalendarPlus className="size-3.5" />
                    {t('calendar')}
                  </a>
                ),
              }))}
            />
          )}

          {content.questions.length > 0 && (onAnswer || Object.keys(answers ?? {}).length > 0) && (
            <div id="respuestas" className="border-t border-border px-4 py-5">
              <h3 className="text-base font-semibold">{t(content.questions.every((q) => answers?.[q.id]) ? 'answered' : 'questions', { count: content.questions.length })}</h3>
              <div className="mt-4 grid gap-6 @3xl:grid-cols-3">
                {content.questions.map((q) => (
                  <fieldset key={q.id} className="min-w-0">
                    <legend className="text-sm text-muted-foreground">{q.text}</legend>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {q.options.map((option) => (
                        <label
                          key={option}
                          className={cn(
                            'rounded-lg px-3 py-2 text-sm font-medium ring-1 ring-foreground/15 transition-colors has-checked:bg-primary has-checked:text-primary-foreground has-checked:ring-primary has-focus-visible:ring-2 has-focus-visible:ring-ring',
                            onAnswer ? 'cursor-pointer hover:not-has-checked:bg-muted' : 'not-has-checked:text-muted-foreground',
                          )}
                        >
                          <input type="radio" name={q.id} className="sr-only" disabled={!onAnswer} checked={answers?.[q.id] === option} onChange={() => onAnswer?.(q.id, option)} />
                          {option}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
            </div>
          )}
          {children}

          {host.name && (
            <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3.5">
              <Avatar size="lg">
                <AvatarFallback>{initialsOf(host.name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{host.name}</p>
                <p className="truncate text-xs text-muted-foreground">{host.role}</p>
              </div>
              {host.phone && (
                <a href={`https://wa.me/${host.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  <MessageCircle className="size-3.5" />
                  WhatsApp
                </a>
              )}
              {host.email && (
                <a href={`mailto:${host.email}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  <Mail className="size-3.5" />
                  {t('mail')}
                </a>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
