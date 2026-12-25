'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useFormatter, useLocale, useTranslations } from 'next-intl'
import { Thinking } from '@/components/ui/thinking'
import type { VoiceConversation } from '@elevenlabs/client'
import { ArrowUp, ChevronDown, ChevronUp, Mic, Play, SkipForward, Square, X } from 'lucide-react'

import { CallLauncher } from '@/components/contacts/call-launcher'
import { PARTS } from '@/components/settings/settings-sections'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { useCan } from '@/hooks/use-can'
import { useVoiceConfig } from '@/hooks/use-voice-config'
import { isCustomerDeal, loadFiles, loadStages } from '@/lib/clients/file'
import { isScreen, loadBriefing, SCREENS, stopsOf, type BriefingFacts, type StopKey } from '@/lib/control/briefing'
import { pickOption } from '@/lib/control/pick'
import { hush, speak } from '@/lib/control/speech'
import { formatCurrency } from '@/lib/currency'
import { browserTimeZone, loadOverview } from '@/lib/dashboard/overview'
import type { EngineData } from '@/lib/engine/flow'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import type { Contact } from '@/types'

interface Option {
  label: string
  /** Null when what follows speaks for itself. */
  run: () => Step | null | Promise<Step | null>
}
interface Step {
  text: string
  options: Option[]
}
type Line = { id: number; mine: boolean; text: string }

async function call(path: string, method: string, body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error || '')
  return data
}

/**
 * The bar at the foot of every page. Runs the system from a conversation
 * that opens above it and always says what can be done next. There is no model behind it: every step offers real options, and
 * each one uses the same endpoints and permissions as its own page.
 * Anything that changes how the system behaves asks first.
 *
 * It also tells how the business is going out loud while the screens
 * follow: with the browser's own voice, or with the account's voice agent,
 * which can be interrupted and asked. By voice it only reads and shows.
 */
export function ControlChat({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  const t = useTranslations('Control')
  const pieceName = useTranslations('Engine.pieces')
  const format = useFormatter()
  const router = useRouter()
  const pathname = usePathname()
  const locale = useLocale()
  const { profile, defaultCurrency, canEditSettings } = useAuth()
  const canAct = useCan('send-messages')
  const { config: voice } = useVoiceConfig()
  const canTalk = canAct && !!voice?.has_control_agent

  const [lines, setLines] = useState<Line[]>([])
  const [options, setOptions] = useState<Option[]>([])
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [calling, setCalling] = useState<Contact | null>(null)
  /** Written small, to leave the screen to what is being shown. */
  const [small, setSmall] = useState(false)
  const [talking, setTalking] = useState<'off' | 'reading' | 'connecting' | 'listening' | 'speaking'>('off')
  /** The current turn of voice: an older one that wakes up finds it changed. */
  const turn = useRef(0)
  const live = useRef<VoiceConversation | null>(null)
  const facts = useRef<BriefingFacts | null>(null)
  const started = useRef(false)
  const nextId = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)

  const say = useCallback((mine: boolean, text: string) => {
    const id = nextId.current++
    setLines((all) => [...all.slice(-60), { id, mine, text }])
  }, [])

  // With its space: the greeting reads the same without a name.
  const firstName = profile?.full_name ? ` ${profile.full_name.split(' ')[0]}` : ''

  // ---- Steps -------------------------------------------------

  const back = (): Option => ({ label: t('back'), run: home })

  /** Shows a page next to the chat. */
  const go = (label: string, href: string): Option => ({
    label,
    run: () => {
      router.push(href)
      return { text: t('shown'), options: [back()] }
    },
  })

  /** Opens a screen and lights up what it is being opened for. Resolves once it is in sight. */
  function show(href: string) {
    router.push(href)
    const wanted = turn.current
    return new Promise<void>((resolve) => {
      let tries = 0
      const look = setInterval(() => {
        const there = window.location.pathname + window.location.search === href
        if (there) resolve()
        const spot = there && document.querySelector<HTMLElement>('main [data-spot], main [aria-pressed="true"]')
        // ponytail: a page with nothing to light up is looked at for 5 s and left as it is.
        if (!spot && ++tries <= 25 && wanted === turn.current) return
        clearInterval(look)
        resolve()
        if (!spot) return
        spot.scrollIntoView({ block: 'nearest' })
        spot.classList.add('stage-lit')
        setTimeout(() => spot.classList.remove('stage-lit'), 1800)
      }, 200)
    })
  }

  // ---- Voice --------------------------------------------------

  const quiet = useCallback(() => {
    turn.current++
    hush()
    const talk = live.current
    live.current = null
    void talk?.endSession().catch(() => {})
    setTalking('off')
  }, [])
  // Closed or gone, it neither speaks nor listens.
  useEffect(() => {
    if (!open) quiet()
  }, [open, quiet])
  useEffect(() => quiet, [quiet])
  // The light behind the page goes along (living-light.tsx).
  useEffect(() => {
    if (talking === 'off') return
    document.documentElement.dataset.voice = talking
    return () => void delete document.documentElement.dataset.voice
  }, [talking])

  const textOf = (key: StopKey, f: BriefingFacts): string => {
    switch (key) {
      case 'panel':
        return t('brief.panel', { talked: f.talked, portfolio: f.portfolio })
      case 'waiting':
        return t('brief.waiting', { count: f.waiting, name: f.oldest!.name, since: format.relativeTime(new Date(f.oldest!.since), new Date()) })
      case 'late':
        return t('brief.late', { count: f.late!.count, title: f.late!.title, who: f.late!.who })
      case 'lapsed': {
        const { count, monthly, reason, reasonCount } = f.lapsed!
        return [
          t('brief.lapsed', { count }),
          monthly > 0 && t('brief.lapsedValue', { value: formatCurrency(monthly, defaultCurrency) }),
          reason && t('brief.lapsedReason', { reason, count: reasonCount }),
        ].filter(Boolean).join(' ')
      }
      case 'pipelines':
        return t('brief.pipelines', { count: f.deals.count, value: formatCurrency(f.deals.value, defaultCurrency) })
    }
  }

  /** What to do first: whoever is waiting, then what is late, then who left. */
  const advice = (f: BriefingFacts) =>
    t(f.oldest ? 'brief.firstWaiting' : f.late ? 'brief.firstLate' : f.lapsed ? 'brief.firstLapsed' : 'brief.firstNone', {
      name: f.oldest?.name ?? f.late?.who ?? '',
    })

  /** Tells it with the browser's voice, one screen at a time. */
  async function read() {
    quiet()
    const mine = turn.current
    const going = () => turn.current === mine
    setTalking('reading')
    setOptions([])
    try {
      const f = (facts.current = await loadBriefing(createClient(), browserTimeZone()))
      const stops = stopsOf(f)
      for (const { href } of stops) router.prefetch(href)
      for (const { key, href } of stops) {
        if (!going()) return
        await show(href)
        if (!going()) return
        const text = textOf(key, f)
        say(false, text)
        await speak(text, locale, going)
      }
      if (!going()) return
      const last = advice(f)
      say(false, last)
      setOptions((await home()).options)
      await speak(last, locale, going)
    } catch (err) {
      console.error('[control] briefing:', err)
      if (going()) {
        say(false, t('failed'))
        setOptions([{ label: t('brief.start'), run: brief }, back()])
      }
    } finally {
      if (going()) setTalking('off')
    }
  }

  /** What the voice agent can do here: read, show and find. */
  const tools = {
    get_briefing: async () => {
      const f = (facts.current = await loadBriefing(createClient(), browserTimeZone()))
      return JSON.stringify({ stops: stopsOf(f).map(({ key }) => ({ screen: key, text: textOf(key, f) })), do_first: advice(f) })
    },
    show_screen: async ({ screen }: { screen?: unknown }) => {
      const chat = facts.current?.oldest?.chat
      const href = isScreen(screen) ? SCREENS[screen] : screen === 'waiting' ? (chat ? `/inbox?c=${chat}` : SCREENS.inbox) : null
      if (!href) return 'There is no such screen.'
      await show(href)
      return 'Shown.'
    },
    find_customer: async ({ name }: { name?: unknown }) => {
      const found = await people(String(name ?? '').slice(0, 80))
      if (found.length === 0) return 'Nobody with that name.'
      if (found.length > 1) return `Several: ${found.map((c) => [c.name, c.company].filter(Boolean).join(', ')).join('; ')}. Ask which one.`
      const [[file], stages, step] = await Promise.all([
        loadFiles(createClient(), [found[0].id]), loadStages(createClient()), client({ contactId: found[0].id })])
      const bought = file && (file.customer_care || file.deals.some((d) => isCustomerDeal(d, stages)))
      const chat = file?.conversations[0]?.id
      if (bought) await show(`/customers?open=${file.id}`)
      else if (chat) await show(`/inbox?c=${chat}`)
      setOptions(step.options)
      return JSON.stringify({
        known: step.text,
        care: file?.customer_care,
        pending: file?.care_items.filter((i) => i.status !== 'done').map(({ title, due_at }) => ({ title, due_at })),
      })
    },
  }

  /** A conversation with the account's voice agent. It spends the account's credits while it is open. */
  async function converse(opening?: string) {
    quiet()
    const mine = turn.current
    const going = () => turn.current === mine
    setTalking('connecting')
    setOptions([])
    try {
      const [{ url }, { VoiceConversation }] = await Promise.all([
        call('/api/voice/control', 'GET'),
        import('@elevenlabs/client'),
      ])
      if (!going()) return
      const talk = await VoiceConversation.startSession({
        signedUrl: url,
        clientTools: tools,
        onMessage: ({ message, role }) => going() && say(role === 'user', message),
        onModeChange: ({ mode }) => going() && setTalking(mode),
        onDisconnect: () => {
          if (!going()) return
          live.current = null
          setTalking('off')
          setOptions([{ label: t('brief.start'), run: brief }, back()])
        },
        onError: (message) => console.error('[control] voice:', message),
      })
      if (!going()) return void talk.endSession()
      live.current = talk
      setTalking('listening')
      if (opening) {
        say(true, opening)
        talk.sendUserMessage(opening)
      }
    } catch (err) {
      console.error('[control] voice:', err)
      if (!going()) return
      const noMic = err instanceof DOMException && err.name === 'NotAllowedError'
      say(false, noMic ? t('noMic') : (err instanceof Error && !('code' in err) && err.message) || t('failed'))
      setTalking('off')
      if (opening) void read()
      else setOptions([back()])
    }
  }

  function brief() {
    void (canTalk ? converse(t('brief.start')) : read())
    return null
  }

  /** Opens straight on something: there is no greeting then. */
  function begin(run: () => void) {
    started.current = true
    onOpen()
    run()
  }

  const engineData = () => call('/api/engine', 'GET') as Promise<EngineData>

  async function home(): Promise<Step> {
    const [overview, engine] = await Promise.all([
      loadOverview(createClient(), 7, browserTimeZone()),
      engineData(),
    ])
    const waiting = overview.attention.waiting
    // Only who can configure is told about it.
    const missing = canEditSettings ? engine.pieces.filter((p) => !p.configured).length : 0
    return {
      text: t(canEditSettings ? 'home' : 'homeTeam', { name: firstName, waiting, missing }),
      options: [
        { label: t('brief.start'), run: brief },
        ...(waiting > 0 ? [{ label: t('waiting', { count: waiting }), run: waitingClients }] : []),
        { label: t('find'), run: () => ({ text: t('findHow'), options: [back()] }) },
        { label: t('sequences'), run: sequences },
        ...(canEditSettings ? [{ label: t('setup'), run: setup }] : []),
        { label: t('week'), run: week },
      ],
    }
  }

  async function waitingClients(): Promise<Step> {
    const { attention } = await loadOverview(createClient(), 7, browserTimeZone())
    if (attention.queue.length === 0) return { text: t('nobodyWaiting'), options: [back()] }
    return {
      text: t('pickWaiting'),
      options: [
        ...attention.queue.slice(0, 6).map((q) => ({
          label: `${q.contactName || q.contactPhone || '—'} · ${format.relativeTime(new Date(q.waitingSince), new Date())}`,
          run: () => client({ conversationId: q.conversationId }),
        })),
        back(),
      ],
    }
  }

  async function client(by: { conversationId: string } | { contactId: string }): Promise<Step> {
    const db = createClient()
    const query = db
      .from('conversations')
      .select('id, contact_id, assigned_agent_id, ai_autoreply_disabled, ai_paused_until')
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(1)
    const { data: found, error } = await ('conversationId' in by
      ? query.eq('id', by.conversationId)
      : query.eq('contact_id', by.contactId))
    if (error) throw error
    const chat = found?.[0]
    const contactId: string = chat?.contact_id ?? ('contactId' in by ? by.contactId : '')
    const [person, calls, deals, engine, care] = await Promise.all([
      db.from('contacts').select('*').eq('id', contactId).single(),
      db.from('voice_calls').select('next_step').eq('contact_id', contactId).eq('status', 'done')
        .order('started_at', { ascending: false }).limit(1),
      db.from('deals').select('stage:pipeline_stages(name)').eq('contact_id', contactId).eq('status', 'open')
        .order('updated_at', { ascending: false }).limit(1),
      engineData(),
      db.from('customer_care').select('contact_id').eq('contact_id', contactId).maybeSingle(),
    ])
    if (person.error) throw person.error
    const contact = person.data as Contact
    const name = contact.name || contact.phone
    const step = calls.data?.[0]?.next_step as string | null | undefined
    const stage = (deals.data?.[0]?.stage as unknown as { name: string } | null)?.name
    const agentOn = engine.pieces.find((p) => p.key === 'agent')?.configured
    const paused =
      !!chat &&
      (!!chat.ai_autoreply_disabled ||
        !!chat.assigned_agent_id ||
        (!!chat.ai_paused_until && Date.parse(chat.ai_paused_until) > Date.now()))
    const same: Option = { label: t('sameClient'), run: () => client({ contactId }) }

    const known = [
      contact.company ? t('clientOf', { name, company: contact.company }) : name,
      stage && t('stage', { stage }),
      step && t('nextStep', { step }),
      chat && agentOn && t(paused ? 'aiPaused' : 'aiOn'),
    ].filter(Boolean)

    const choices: Option[] = []
    if (care.data) choices.push(go(t('openFile'), `/customers?open=${contactId}`))
    if (chat) choices.push(go(t('openChat'), `/inbox?c=${chat.id}`))
    if (canAct) {
      choices.push({
        label: t('callThem'),
        run: () => {
          setCalling(contact)
          return { text: t('callCard'), options: [same, back()] }
        },
      })
    }
    if (chat && agentOn && canAct) {
      choices.push({
        label: t(paused ? 'resumeAi' : 'pauseAi'),
        run: () =>
          confirm(
            t(paused ? 'resumeAsk' : 'pauseAsk', { name }),
            async () => {
              await call(`/api/ai/autoreply/${chat.id}`, 'POST', { paused: !paused, assign_to_me: !paused })
              return { text: t(paused ? 'resumed' : 'pausedNow', { name }), options: [same, back()] }
            },
            same.run,
          ),
      })
    }
    return { text: `${known.join('\n')}\n${t('whatWith', { name: name.split(' ')[0] })}`, options: [...choices, back()] }
  }

  function confirm(text: string, yes: Option['run'], no: Option['run']): Step {
    return { text, options: [{ label: t('yes'), run: yes }, { label: t('no'), run: no }] }
  }

  async function sequences(): Promise<Step> {
    const { data, error } = await createClient()
      .from('automations').select('id, name, is_active').order('created_at').limit(8)
    if (error) throw error
    const rows = data as { id: string; name: string; is_active: boolean }[]
    return {
      text: t(rows.length ? 'pickSequence' : 'noSequences'),
      options: [
        ...rows.map((s) => ({ label: `${s.name} · ${t(s.is_active ? 'on' : 'off')}`, run: () => sequence(s) })),
        back(),
      ],
    }
  }

  function sequence({ id, name, is_active: on }: { id: string; name: string; is_active: boolean }): Step {
    const choices: Option[] = [go(t('seeSteps'), `/automations/${id}/edit`)]
    if (canAct) {
      choices.push({
        label: t(on ? 'turnOff' : 'turnOn'),
        run: () =>
          confirm(
            t(on ? 'turnOffAsk' : 'turnOnAsk', { name }),
            async () => {
              await call(`/api/automations/${id}`, 'PATCH', { is_active: !on })
              return { text: t(on ? 'turnedOff' : 'turnedOn', { name }), options: [{ label: t('sequences'), run: sequences }, back()] }
            },
            sequences,
          ),
      })
    }
    return { text: t(on ? 'sequenceOn' : 'sequenceOff', { name }), options: [...choices, back()] }
  }

  async function setup(): Promise<Step> {
    const { pieces } = await engineData()
    const missing = pieces.filter((p) => !p.configured)
    return {
      text: t(missing.length ? 'setupMissing' : 'setupAll', { count: missing.length }),
      options: [
        ...(missing.length ? missing : pieces).map((p) => go(pieceName(p.key), PARTS[p.key].href)),
        back(),
      ],
    }
  }

  async function week(): Promise<Step> {
    const { counts } = await engineData()
    return { text: t('weekText', { ...counts }), options: [go(t('openPanel'), '/dashboard'), back()] }
  }

  async function people(text: string) {
    const db = createClient()
    const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`
    const [byName, byCompany] = await Promise.all(
      ['name', 'company'].map((column) =>
        db.from('contacts').select('id, name, company, phone').ilike(column, like).limit(6)),
    )
    if (byName.error) throw byName.error
    return [...new Map([...(byName.data ?? []), ...(byCompany.data ?? [])].map((c) => [c.id as string, c])).values()].slice(0, 6)
  }

  async function search(text: string): Promise<Step> {
    const found = await people(text)
    if (found.length === 0) return { text: t('notFound', { text }), options: (await home()).options }
    if (found.length === 1) return client({ contactId: found[0].id })
    return {
      text: t('pickClient'),
      options: [
        ...found.map((c) => ({
          label: [c.name || c.phone, c.company].filter(Boolean).join(' · '),
          run: () => client({ contactId: c.id }),
        })),
        back(),
      ],
    }
  }

  // ---- The conversation ---------------------------------------

  async function take(run: Option['run'], said?: string) {
    if (busy) return
    // Doing something by hand ends the briefing, not a conversation.
    if (!live.current) quiet()
    if (said) say(true, said)
    setBusy(true)
    setTyped('')
    const before = options
    setOptions([])
    try {
      const step = await run()
      if (!step) return
      say(false, step.text)
      setOptions(step.options)
    } catch (err) {
      say(false, (err instanceof Error && err.message) || t('failed'))
      setOptions(before.length ? before : [back()])
    } finally {
      setBusy(false)
      input.current?.focus()
    }
  }

  // Greets once, the first time it opens.
  const greet = useRef(() => {})
  useEffect(() => {
    greet.current = () => void take(home)
  })
  useEffect(() => {
    if (!open) return
    input.current?.focus()
    if (started.current) return
    started.current = true
    greet.current()
  }, [open])

  useEffect(() => {
    // Side by side the text scrolls alone; stacked, with its options.
    for (const box of [log.current, log.current?.parentElement]) box?.scrollTo({ top: box.scrollHeight })
  }, [lines, options, small, open])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const text = typed.trim()
    if (!text || busy) return
    if (live.current) {
      say(true, text)
      live.current.sendUserMessage(text)
      setTyped('')
      return
    }
    const picked = pickOption(text, options.map((o) => o.label))
    if (picked !== null) void take(options[picked].run, options[picked].label)
    else if (!/^\d/.test(text) && pickOption(text, [t('brief.button'), t('brief.start')]) !== null) void take(brief, text)
    else void take(() => search(text), text)
  }

  const moving = talking === 'reading' || talking === 'speaking'

  return (
    <>
      <aside
        data-control
        data-open={open || undefined}
        aria-label={t('title')}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !open) return
          input.current?.blur()
          onClose()
        }}
        className={cn(
          'control-dock relative z-30 mx-auto mb-4 w-[calc(100%-1.5rem)] shrink-0 flex-col overflow-hidden rounded-[22px]',
          // It waits small and quiet, and grows when you talk to it.
          open ? 'max-w-[860px] bg-card' : 'max-w-[30rem] bg-(--fill) hover:bg-(--fill-2)',
          // The chats have their own place to write; on a phone it is a button on top.
          open ? 'flex' : pathname.startsWith('/inbox') ? 'hidden' : 'hidden lg:flex',
          !open ? 'h-11' : small ? 'h-44' : options.length || busy ? 'h-[52dvh] max-h-[32rem]' : 'h-[40dvh] max-h-[24rem]',
        )}
      >
        {open && (
          <>
            <div className="flex h-12 shrink-0 items-center gap-2 pr-2.5 pl-5">
              <p role="status" className="min-w-0 truncate text-sm text-(--ink-2)">{talking === 'off' ? t('title') : t(`voice.${talking}`)}</p>
              <div className="ml-auto flex shrink-0 items-center gap-1">
                <Button variant="ghost" size="icon-sm" onClick={() => setSmall(!small)} aria-label={t(small ? 'grow' : 'shrink')} title={t(small ? 'grow' : 'shrink')}>
                  {small ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                </Button>
                <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t('close')}>
                  <X className="size-4" />
                </Button>
              </div>
            </div>

            <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 pb-3', !small && options.length > 0 && 'md:grid md:grid-cols-[1fr_18rem] md:gap-6 md:overflow-hidden')}>
              <div role="log" aria-live="polite" className={cn('space-y-3', !small && options.length > 0 && 'md:overflow-y-auto')} ref={log}>
                {(small ? lines.slice(-1) : lines).map((l, i, all) => (
                  <p
                    key={l.id}
                    className={cn(
                      'w-fit max-w-[42rem] text-base leading-relaxed break-words whitespace-pre-line transition-colors rise',
                      !small && i === all.length - 1 && !l.mine && 'text-lg',
                      small && 'line-clamp-2 leading-snug',
                      l.mine ? 'bubble-own ml-auto rounded-xl bg-primary px-3 py-1.5 text-primary-foreground' : i < all.length - 1 && 'text-muted-foreground',
                    )}
                  >
                    {l.text}
                  </p>
                ))}
                {busy && <Thinking label={t('working')} />}
              </div>
              {!small && options.length > 0 && (
                <ol className="mt-3 space-y-0.5 md:mt-0 md:overflow-y-auto">
                  {options.map((o, i) => (
                    <li key={`${i}-${o.label}`} className="rise" style={{ animationDelay: `${i * 40}ms` }}>
                      <button
                        type="button"
                        onClick={() => void take(o.run, o.label)}
                        className="group flex w-full items-start gap-3 rounded-[13px] px-3 py-2 text-left text-sm transition-colors hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="font-mono text-xs leading-5 text-muted-foreground tabular-nums transition-colors group-hover:text-primary">{i + 1}</span>
                        <span className="min-w-0 break-words transition-transform duration-260 group-hover:translate-x-0.5">{o.label}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}

        <form onSubmit={submit} className={cn('mt-auto flex shrink-0 items-center gap-1', open ? 'h-15 px-2.5' : 'h-11 px-1')}>
          <button type="button" onClick={open ? onClose : onOpen} aria-expanded={open} aria-label={t('title')} className="flex h-9.5 w-11 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span aria-hidden className={cn('flex items-center gap-[3px]', moving && 'voice-wave')}>
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className={cn('h-5 w-[2.5px] rounded-full transition-transform', moving ? 'aurora-live' : open ? 'bg-primary' : 'bg-(--ink-3)', !moving && ['scale-y-[.3]', 'scale-y-[.6]', 'scale-y-[.95]', 'scale-y-[.5]', 'scale-y-[.3]'][i])} style={{ animationDelay: moving ? `${i * 110}ms` : undefined }} />
              ))}
            </span>
          </button>
          <input
            ref={input}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value)
              onOpen()
            }}
            onClick={onOpen}
            placeholder={t(open ? 'placeholder' : 'ask')}
            aria-label={t(open ? 'placeholder' : 'ask')}
            maxLength={200}
            className={cn('h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-(--ink-3)', open ? 'text-[17px]' : 'text-sm')}
          />
          {talking === 'off' ? (
            <>
              <Button type="button" variant="ghost" onClick={() => begin(brief)} disabled={busy}>
                <Play className="size-4" />
                <span className="max-sm:sr-only">{t('brief.button')}</span>
              </Button>
              {canTalk && (
                <Button type="button" variant="ghost" size="icon-lg" onClick={() => begin(() => void converse())} disabled={busy} aria-label={t('talk')} title={t('talk')}>
                  <Mic className="size-4.5" />
                </Button>
              )}
            </>
          ) : (
            <>
              {talking === 'reading' && (
                <Button type="button" variant="ghost" size="icon-lg" onClick={hush} aria-label={t('skip')} title={t('skip')}>
                  <SkipForward className="size-4" />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  quiet()
                  setOptions([{ label: t('brief.start'), run: brief }, back()])
                }}
              >
                <Square className="size-3.5" />
                {t('stop')}
              </Button>
            </>
          )}
          {open && (
            <Button type="submit" variant={typed.trim() ? 'default' : 'secondary'} size="icon-lg" className="size-9.5" disabled={busy || !typed.trim()} aria-label={t('send')}>
              <ArrowUp className="size-4.5" />
            </Button>
          )}
        </form>
      </aside>

      {calling && (
        <CallLauncher contact={calling} onClose={() => setCalling(null)} onStarted={() => setCalling(null)} />
      )}
    </>
  )
}
