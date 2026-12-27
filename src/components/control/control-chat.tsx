'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useFormatter, useLocale, useTranslations } from 'next-intl'
import type { VoiceConversation } from '@elevenlabs/client'
import { ArrowUp, ChevronDown, ChevronUp, Mic, Play, Plus, SkipForward, Square } from 'lucide-react'

import { CallLauncher } from '@/components/contacts/call-launcher'
import { PARTS } from '@/components/settings/settings-sections'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { useCan } from '@/hooks/use-can'
import { useVoiceConfig } from '@/hooks/use-voice-config'
import { dayOf, isDue, type CareItem, type CareKind } from '@/lib/clients/care'
import { isCustomerDeal, loadCustomers, loadFiles, loadService, loadStages } from '@/lib/clients/file'
import { isScreen, loadBriefing, SCREENS, stopsOf, type BriefingFacts, type StopKey } from '@/lib/control/briefing'
import { canDictate, dictate } from '@/lib/control/dictate'
import { aboutWhom, asks as isQuestion, dayIn, inTheirFile, laterIn, leansTo, named, orderOf, periodOf, pickOption, placeOf, sellerIn, understood, whereabouts } from '@/lib/control/pick'
import { holdCursor, justLed } from '@/lib/control/hold'
import { hush, speak } from '@/lib/control/speech'
import { formatCurrency } from '@/lib/currency'
import { browserTimeZone, loadOverview } from '@/lib/dashboard/overview'
import type { EngineData } from '@/lib/engine/flow'
import type { Source } from '@/lib/engine/origin'
import { asideIds, isAsideStage, stoppedIds, type Phase } from '@/lib/pipeline-path'
import { looseText } from '@/lib/contacts/search-filter'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import type { Contact } from '@/types'

/** Asked of one person, an order and its delivery are the same thing. */
const SENT: string[] = ['order', 'delivery']

interface Option {
  label: string
  /** Null when what follows speaks for itself. */
  run: () => Step | null | Promise<Step | null>
}
interface Step {
  text: string
  options: Option[]
  /** What was asked for is on the page now: the bar gets out of its way. */
  opened?: true
  /** It waits for an answer: nothing asked before it can take its place. */
  asks?: boolean
  /** It could not be done. */
  missed?: boolean
}
type Line = { id: number; mine: boolean; text: string }

/** The pages that can be asked for by their name. */
const PAGES = ['dashboard', 'inbox', 'pipelines', 'broadcasts', 'calls', 'customers', 'service', 'contacts', 'automations', 'agents', 'settings'] as const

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

/** An answer as it is given: word after word, not all at once. */
function Told({ text }: { text: string }) {
  return text.split(/(\s+)/).map((word, i) => (
    <span key={i} className="told" style={{ animationDelay: `${Math.min(i * 14, 900)}ms` }}>{word}</span>
  ))
}

/** Three dots that move while something is being done, and rest when it is. */
const Dots = ({ on }: { on: boolean }) => (
  <span aria-hidden className={cn('control-dots flex items-center gap-1', on && 'control-dots-on')}>
    {[0, 1, 2].map((i) => <span key={i} className="size-1.5 rounded-full bg-primary" style={{ animationDelay: `${i * 160}ms` }} />)}
  </span>
)

/**
 * The bar at the foot of every page: one line to ask from, by hand or by
 * voice. It carries out orders rather than chatting, so over it, in its
 * light, stand only what it is doing, the last answer and what can come
 * next; the whole conversation is there for whoever opens it. It floats:
 * whatever it says, the page stays where it was. There is no model behind
 * it: every step offers real options, and each one uses the same endpoints
 * and permissions as its own page. Anything that changes how the system
 * behaves asks first, and what is asked meanwhile waits its turn.
 *
 * It also tells how the business is going out loud while the screens
 * follow: with the browser's own voice, or with the account's voice agent,
 * which can be interrupted and asked. By voice it only reads and shows.
 */
export function ControlChat({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  const t = useTranslations('Control')
  const pieceName = useTranslations('Engine.pieces')
  const pageName = useTranslations('Header')
  const tCare = useTranslations('Care')
  const tOrigins = useTranslations('Origins')
  const format = useFormatter()
  const router = useRouter()
  const pathname = usePathname()
  const locale = useLocale()
  const { profile, accountId, defaultCurrency, canEditSettings } = useAuth()
  const canAct = useCan('send-messages')
  const { config: voice } = useVoiceConfig()
  const canTalk = canAct && !!voice?.has_control_agent

  const [lines, setLines] = useState<Line[]>([])
  const [options, setOptions] = useState<Option[]>([])
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [calling, setCalling] = useState<{ contact: Contact; objective?: string } | null>(null)
  /** The whole conversation, not only the last answer. */
  const [whole, setWhole] = useState(false)
  /** The last thing asked, to say what is being done. */
  const [asked, setAsked] = useState('')
  /** Asked while something was being done: it goes next. */
  const [queue, setQueue] = useState<{ text: string; from: string }[]>([])
  /** Asked whether to go on with them, and not said yet: they wait quietly until the bar opens again. */
  const [left, setLeft] = useState<string[]>([])
  /** How the last one ended: done, with a question on screen, or not done. */
  const [end, setEnd] = useState<'ready' | 'asks' | 'missed'>('ready')
  const asks = end === 'asks'
  const [dictating, setDictating] = useState(false)
  /** How many times it has been closed: what was running then no longer acts. */
  const closes = useRef(0)
  const ears = useRef<ReturnType<typeof dictate> | null>(null)
  const dock = useRef<HTMLElement>(null)
  const [talking, setTalking] = useState<'off' | 'reading' | 'connecting' | 'listening' | 'speaking'>('off')
  /** The current turn of voice: an older one that wakes up finds it changed. */
  const turn = useRef(0)
  const live = useRef<VoiceConversation | null>(null)
  const facts = useRef<BriefingFacts | null>(null)
  const started = useRef(false)
  const nextId = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  /** The last page the bar itself opened. */
  const led = useRef('')
  /** When what can be chosen last changed. */
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = Date.now()
  }, [options])
  const log = useRef<HTMLDivElement>(null)

  const say = useCallback((mine: boolean, text: string) => {
    const id = nextId.current++
    setLines((all) => [...all.slice(-60), { id, mine, text }])
  }, [])

  // What was said, and what was being written, are still there after a reload of this tab.
  const memory = `draft:bar:${accountId}`
  const recalled = useRef(false)
  /** Who the last answer was about. */
  const about = useRef('')
  const again = useRef<(contactId: string) => Promise<Step>>(async () => ({ text: '', options: [] }))
  useEffect(() => {
    if (recalled.current) return
    recalled.current = true
    try {
      const kept = JSON.parse(sessionStorage.getItem(memory) ?? localStorage.getItem(memory) ?? 'null') as { typed: string; lines: Line[]; queue?: string[]; who?: string } | null
      if (!kept) return
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTyped(kept.typed)
      // What waited its turn asks before it goes on: nobody knows how long ago that was.
      setQueue((kept.queue ?? []).map((text) => ({ text, from: '' })))
      // They are asked about instead of greeting.
      if (kept.queue?.length) started.current = true
      if (!kept.lines.length) return
      nextId.current = kept.lines.at(-1)!.id + 1
      started.current = true
      setLines(kept.lines)
      const { who } = kept
      about.current = who ?? ''
      setOptions([...(who ? [{ label: t('sameClient'), run: () => again.current(who) }] : []), { label: t('back'), run: () => greeting.current() }])
    } catch {
      // Nothing that can be read: it starts anew.
    }
  }, [memory, t])
  useEffect(() => {
    if (!recalled.current || dictating) return
    try {
      const orders = [...left, ...queue.map((q) => q.text)]
      sessionStorage.setItem(memory, JSON.stringify({ typed, lines: lines.slice(-30), queue: orders, who: about.current }))
      // The talk ends with the tab; what was still to be done does not.
      if (typed || orders.length > 0) localStorage.setItem(memory, JSON.stringify({ typed, lines: [], queue: orders }))
      else localStorage.removeItem(memory)
    } catch {
      // Without storage it lives as long as the page.
    }
  }, [memory, typed, lines, queue, left, dictating])

  // With its space: the greeting reads the same without a name.
  const firstName = profile?.full_name ? ` ${profile.full_name.split(' ')[0]}` : ''

  // ---- Steps -------------------------------------------------

  const back = (): Option => ({ label: t('back'), run: home })
  const greeting = useRef<Option['run']>(() => null)
  useEffect(() => {
    greeting.current = home
    again.current = (contactId) => client({ contactId })
  })
  /** Opens a page, and remembers it was the bar who did. */
  const lead = (href: string) => {
    led.current = href.split('?')[0]
    holdCursor()
    router.push(href)
  }

  /** Shows a page next to the chat. */
  const go = (label: string, href: string): Option => ({
    label,
    run: () => {
      lead(href)
      return { text: t('shown'), options: [back()], opened: true }
    },
  })

  /** «Ver Clientes»: a way that says where it goes. */
  const seeing = (href: string) => t('see', { page: pageName(href.split(/[/?]/)[1]) })
  const seeIt = (href: string) => go(seeing(href), href)

  /** Opens a screen and lights up what it is being opened for. Resolves once it is in sight. */
  function show(href: string) {
    lead(href)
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
        spot.scrollIntoView({ block: 'center' })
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
  const deaf = useCallback(() => {
    ears.current?.cancel()
    ears.current = null
    setDictating(false)
  }, [])
  // Closed or gone, it neither speaks nor listens. One that was never open has nothing to stop.
  const wasOpen = useRef(false)
  const pending = useRef(false)
  /** Something else was asked for, or is being written. */
  const more = useRef(false)
  /** Something was answered since the page came: it is given time to be read. */
  const answered = useRef(false)
  useEffect(() => {
    pending.current = options[0]?.label === t('goOn')
    more.current = queue.length > 0 || !!typed.trim()
  })
  useEffect(() => {
    if (open && !wasOpen.current) {
      wasOpen.current = true
      if (!pending.current && left.length > 0) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setQueue((all) => [...left.map((text) => ({ text, from: '' })), ...all])
        setLeft([])
      }
    }
    if (open || !wasOpen.current) return
    wasOpen.current = false
    quiet()
    deaf()
    // What was still to be done is not lost: it is asked about when the bar opens again.
    if (!pending.current && queue.length > 0) {
      setLeft([...left, ...queue.map((q) => q.text)])
      setQueue([])
    }
    answered.current = false
    closes.current++
  }, [open, quiet, deaf, left, queue])
  useEffect(
    () => () => {
      quiet()
      deaf()
    },
    [quiet, deaf],
  )
  // The light behind the page goes along (living-light.tsx).
  const voiceNow = dictating ? 'listening' : talking
  useEffect(() => {
    if (voiceNow === 'off') return
    document.documentElement.dataset.voice = voiceNow
    return () => void delete document.documentElement.dataset.voice
  }, [voiceNow])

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
    setEnd('ready')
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
        setEnd('missed')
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
      setEnd('missed')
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
    about.current = ''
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
        // The button beside it says this while there is nobody to talk to.
        ...(canTalk ? [{ label: t('brief.start'), run: brief }] : []),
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
    const [person, calls, deals, engine, care, owed] = await Promise.all([
      db.from('contacts').select('*').eq('id', contactId).single(),
      db.from('voice_calls').select('next_step').eq('contact_id', contactId).eq('status', 'done')
        .order('started_at', { ascending: false }).limit(1),
      db.from('deals').select('stage:pipeline_stages(name)').eq('contact_id', contactId).eq('status', 'open')
        .order('updated_at', { ascending: false }).limit(1),
      engineData(),
      db.from('customer_care').select('contact_id').eq('contact_id', contactId).maybeSingle(),
      db.from('care_items').select('title').eq('contact_id', contactId).neq('status', 'done').order('due_at').limit(1),
    ])
    if (person.error) throw person.error
    const contact = person.data as Contact
    const name = contact.name || contact.phone
    about.current = contactId
    // What they are owed comes before what was agreed, as in their file.
    const step = (owed.data?.[0]?.title ?? calls.data?.[0]?.next_step) as string | null | undefined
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
          setCalling({ contact, objective: step ?? undefined })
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
    return { text, options: [{ label: t('yes'), run: yes }, { label: t('no'), run: no }], asks: true }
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
    const like = looseText(text)
    const [byName, byCompany] = await Promise.all(
      ['name', 'company'].map((column) =>
        db.from('contacts').select('id, name, company, phone').filter(column, 'imatch', like).limit(6)),
    )
    if (byName.error) throw byName.error
    return [...new Map([...(byName.data ?? []), ...(byCompany.data ?? [])].map((c) => [c.id as string, c])).values()].slice(0, 6)
  }

  /** ponytail: the latest 1000; ask the database for the nearest when a list outgrows that. */
  async function everybody() {
    const { data } = await createClient().from('contacts').select('id, name, company, phone').order('updated_at', { ascending: false }).limit(1000)
    return (data ?? []) as { id: string; name: string | null; company: string | null; phone: string }[]
  }

  /** Whether visits are looked after, said and not only shown. */
  async function visits(): Promise<Step> {
    const { on } = (await call('/api/visits/settings', 'GET')) as { on: boolean }
    return { text: t(on ? 'visitsOn' : 'visitsOff'), options: [go(pageName('automations'), '/automations'), back()] }
  }

  /** How much is being sold, as the pipeline says it. */
  async function inPlay(): Promise<Step> {
    const { deals } = await loadBriefing(createClient(), browserTimeZone())
    return { text: t('play', { count: deals.count, value: formatCurrency(deals.value, defaultCurrency) }), options: [go(pageName('pipelines'), '/pipelines'), back()] }
  }

  /** What was sold, or lost, in the period asked for, as the report counts it. */
  async function closed(status: 'won' | 'lost', asked: string): Promise<Step> {
    const { when, from, to } = periodOf(asked)
    const { data, error } = await createClient().from('deals').select('value').eq('status', status)
      .gte('updated_at', from.toISOString()).lt('updated_at', to.toISOString()).limit(1000)
    if (error) throw error
    const value = (data as { value: number | null }[]).reduce((sum, d) => sum + Number(d.value || 0), 0)
    return { text: t(status === 'won' ? 'sold' : 'lost', { when, count: data.length, value: formatCurrency(value, defaultCurrency) }), options: [go(t('seeReport'), '/pipelines?view=report'), back()] }
  }

  /** What is owed of one kind, by name. */
  async function careOf(kind: CareKind | 'late', day: 'today' | 'tomorrow' | null = null, whose?: string): Promise<Step> {
    const now = Date.now()
    const next = dayOf(now + 86_400_000)
    const { files } = await loadService(createClient())
    const ofKind = (i: CareItem) => kind === 'late' || i.kind === kind || (!!whose && SENT.includes(kind) && SENT.includes(i.kind))
    const items = files.filter((f) => !whose || f.id === whose).flatMap((f) => f.care_items.filter((i) => i.status !== 'done' && ofKind(i) && (day === 'tomorrow' ? i.due_at === next : (whose || kind !== 'late') && !day ? true : isDue(i, now))).map((i) => ({ f, i })))
    const some = items.slice(0, 6)
    // Of one person, how each stands and for when.
    if (whose) {
      const who = files.find((f) => f.id === whose) ?? (await everybody()).find((p) => p.id === whose)
      // With nothing open, the last one closed is what they ask about.
      const last = files.find((f) => f.id === whose)?.care_items.filter((i) => i.status === 'done' && ofKind(i)).sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? ''))[0]
      // Nothing of that kind, and something else of theirs is: it is said too, never «nothing» alone.
      const other = items.length === 0 && !day ? (files.find((f) => f.id === whose)?.care_items.filter((i) => i.status !== 'done') ?? []) : []
      const told = items.length > 0 ? some.map(({ i }) => i) : other.length > 0 ? other.slice(0, 3) : last ? [last] : []
      const at = (i: CareItem) => (i.status === 'done' ? i.done_at : i.due_at && `${i.due_at}T12:00:00`)
      return {
        text: [
          items.length === 0 && t('owed', { what: [who?.name || who?.phone, (other.length > 0 || day) && [kind !== 'late' && tCare(`tiles.${kind}`).toLowerCase(), day && t(day).toLowerCase()].filter(Boolean).join(', ')].filter(Boolean).join(', '), count: 0 }),
          ...told.map((i) => `${i.title}\n${[tCare(`status.${i.status}`), at(i) && format.dateTime(new Date(at(i)!), { day: 'numeric', month: 'long' })].filter(Boolean).join(' · ')}`),
        ].filter(Boolean).join('\n'),
        options: [...(who ? someone([who]) : []), seeIt(`/service?kind=${told[0]?.kind ?? (kind === 'late' ? 'order' : kind)}`), back()],
      }
    }
    return {
      text: t('owed', { what: kind === 'late' ? (day === 'tomorrow' ? t('tomorrow') : tCare('tiles.late')) : [tCare(`tiles.${kind}`), day && t(day).toLowerCase()].filter(Boolean).join(', '), count: items.length }),
      options: [...someone(some.map(({ f, i }) => ({ id: f.id, name: f.name, phone: f.phone, note: i.title }))), seeIt(`/service?kind=${kind}`), back()],
    }
  }
  /** People to choose from; `note`: what is told about each, said once and on their own button. */
  const someone = (people: { id: string; name: string | null; phone: string | null; note?: string }[]) =>
    [...new Map(people.map((p) => [p.id, p])).values()].slice(0, 6).map((p) => ({ label: [p.name || p.phone || '—', p.note].filter(Boolean).join(' · '), run: () => client({ contactId: p.id }) }))

  /** What is due comes first; without it, what the briefing would say. */
  async function firstThing(): Promise<Step> {
    const facts = await loadBriefing(createClient(), browserTimeZone())
    if (facts.oldest) return { text: advice(facts), options: [{ label: facts.oldest.name, run: () => client({ conversationId: facts.oldest!.chat }) }, back()] }
    const due = await careOf('late')
    return due.options.length > 2 ? due : { text: advice(facts), options: [back()] }
  }

  async function lapsedOnes(): Promise<Step> {
    const { lapsed } = await loadBriefing(createClient(), browserTimeZone())
    return {
      text: lapsed ? [t('brief.lapsed', { count: lapsed.count }), lapsed.monthly > 0 && t('brief.lapsedValue', { value: formatCurrency(lapsed.monthly, defaultCurrency) })].filter(Boolean).join(' ') : t('noLapsed'),
      options: [go(pageName('customers'), '/customers?view=lapsed'), back()],
    }
  }

  async function monthly(): Promise<Step> {
    const { files } = await loadCustomers(createClient())
    const value = files.reduce((sum, f) => sum + (Number(f.customer_care?.monthly_value) || 0), 0)
    return { text: t('monthly', { value: formatCurrency(value, defaultCurrency) }), options: [go(pageName('customers'), '/customers?view=value'), back()] }
  }

  /** How many wrote, as the Panel counts them. */
  async function wrote(asked: string): Promise<Step> {
    const { when } = periodOf(asked)
    const days = when === 'today' ? 1 : /\b(mes|month)\b/i.test(asked) ? 30 : 7
    const { steps } = (await call(`/api/engine/funnel?range=${days}&people=1`, 'GET')) as { steps: { reached: string[] }[] }
    return { text: t('wrote', { days, count: steps[0].reached.length }), options: [go(pageName('dashboard'), '/dashboard'), back()] }
  }

  /** Who buys the most in a month. */
  async function top(): Promise<Step> {
    const { files } = await loadCustomers(createClient())
    const best = files.filter((f) => Number(f.customer_care?.monthly_value) > 0).sort((a, b) => Number(b.customer_care!.monthly_value) - Number(a.customer_care!.monthly_value)).slice(0, 5)
    return {
      text: t(best.length ? 'top' : 'unknown'),
      options: [...someone(best.map((f) => ({ id: f.id, name: f.name, phone: f.phone, note: formatCurrency(Number(f.customer_care!.monthly_value), defaultCurrency) }))), seeIt('/customers?view=value'), back()],
    }
  }

  /** Whoever did not buy, or stopped, and what each one said. */
  async function why(): Promise<Step> {
    const db = createClient()
    const [{ files }, deals] = await Promise.all([
      loadCustomers(db),
      db.from('deals').select('status, lost_reason, stage:pipeline_stages(phase), contact:contacts(id, name, phone)').neq('status', 'won').not('lost_reason', 'is', null).order('updated_at', { ascending: false }).limit(1000),
    ])
    if (deals.error) throw deals.error
    type Said = { status: string; lost_reason: string; stage: { phase: Phase | null } | null; contact: { id: string; name: string | null; phone: string | null } | null }
    const said = [
      ...(deals.data as unknown as Said[]).filter((d) => d.contact && (d.status === 'lost' || isAsideStage(d.stage ?? {}))).map((d) => ({ who: d.contact!, reason: d.lost_reason })),
      ...files.filter((f) => f.customer_care?.no_buy_reason).map((f) => ({ who: f, reason: f.customer_care!.no_buy_reason! })),
    ].filter((s, i, all) => all.findIndex((o) => o.who.id === s.who.id && o.reason === s.reason) === i)
    return {
      text: t('whyNot', { count: said.length }),
      options: [...someone(said.slice(0, 6).map(({ who, reason }) => ({ id: who.id, name: who.name, phone: who.phone, note: reason }))), go(t('seeReport'), '/pipelines?view=report'), back()],
    }
  }

  async function calls(): Promise<Step> {
    // As its page: the latest 200.
    const { data, error } = await createClient().from('voice_calls').select('status, answered, contact:contacts(id, name, phone)').order('started_at', { ascending: false }).limit(200)
    if (error) throw error
    const rows = data as unknown as { status: string; answered: boolean | null; contact: { id: string; name: string | null; phone: string | null } | null }[]
    const missed = rows.filter((c) => c.answered === false)
    return { text: t('callsMade', { count: rows.length, missed: missed.length }), options: [...someone(missed.flatMap((c) => c.contact ?? [])), go(pageName('calls'), '/calls'), back()] }
  }

  async function sources(): Promise<Step> {
    const found = (await call('/api/engine/funnel?range=90&all=1', 'GET')) as { sources: Source[] }
    const parts = found.sources.flatMap((s) => s.parts).sort((a, b) => b.count - a.count)
    return { text: [t('sources'), ...parts.map((p) => `${tOrigins(p.key)}: ${p.count}`)].join('\n'), options: [seeIt('/pipelines'), back()] }
  }

  async function portfolio(): Promise<Step> {
    const facts = await loadBriefing(createClient(), browserTimeZone())
    return { text: t('portfolio', { count: facts.portfolio }), options: [go(pageName('customers'), '/customers'), back()] }
  }

  /** Whom nobody takes forward, by their name. */
  async function stoppedOnes(): Promise<Step> {
    const db = createClient()
    const [stages, deals] = await Promise.all([
      loadStages(db),
      db.from('deals').select('id, stage_id, pipeline_id, status, created_at, updated_at, contact:contacts(id, name, phone, conversations(last_message_at), voice_calls(started_at))').eq('status', 'open').limit(1000),
    ])
    if (deals.error) throw deals.error
    const rows = deals.data as unknown as (Parameters<typeof stoppedIds>[0][number] & { pipeline_id: string; contact: { id: string; name: string | null; phone: string } | null })[]
    const now = Date.now()
    const still = [...new Set(rows.map((d) => d.pipeline_id))].flatMap((pipeline) => {
      const path = stages.filter((s) => s.pipeline_id === pipeline)
      const away = asideIds(path)
      const ids = stoppedIds(rows, path, now)
      return rows.filter((d) => ids.has(d.id) && !away.has(d.stage_id) && d.contact)
    })
    return {
      text: t('stopped', { count: still.length }),
      options: [
        ...still.slice(0, 6).map(({ contact }) => ({ label: contact!.name || contact!.phone, run: () => client({ contactId: contact!.id }) })),
        go(pageName('pipelines'), '/pipelines'),
        back(),
      ],
    }
  }

  /** What Enter would do with what is written, before it is done. */
  function foretell(text: string): string {
    const { call, open: opens, what } = orderOf(text)
    if (call) return t('will.call', { what })
    const option = pickOption(text, options.map((o) => o.label))
    if (option !== null) return options[option].label
    const page = pickOption(what, PAGES.map((p) => pageName(p)))
    if (page !== null) return t('will.open', { what: pageName(PAGES[page]) })
    const place = placeOf(what)
    if (place) return isQuestion(text) && !understood(what, place) && !whereabouts(text) ? t('unknown') : t('will.show', { what })
    const lean = opens || isQuestion(text) ? null : leansTo(text)
    const whom = lean && aboutWhom(text)
    if (whom) return t(lean === 'call' ? 'will.call' : 'will.open', { what: whom })
    return t(opens ? 'will.open' : 'will.find', { what })
  }

  /** An order in words: something this bar does, a page to open, or somebody. */
  async function search(text: string): Promise<Step | null> {
    // Whoever goes somewhere else meanwhile stays there: they get the way, not the trip.
    strayed.current = false
    const from = window.location.pathname
    const here = () => window.location.pathname === from && !strayed.current
    const take = (label: string, href: string) => (here() ? go(label, href).run() : { text: t('stayed'), options: [go(label, href), back()] })
    const order = orderOf(text)
    const { what } = order
    let { call, open: opens, chat } = order
    const since = closes.current
    const first = await home()
    // Closed meanwhile: nothing of it is done.
    if (closes.current !== since) return null
    const meet = async (who: { id: string; name: string | null; company?: string | null }): Promise<Step> => {
      // Not a known order as it was written: the verb may only be misspelled.
      const lean = call || opens || isQuestion(text) ? null : leansTo(text)
      if (lean === 'call') call = true
      else if (lean) opens = true
      if (lean === 'chat') chat = true
      const place = placeOf(what)
      const kind = place?.startsWith('/service?kind=') ? (place.split('=')[1] as CareKind | 'late') : /\b(lleg\w*|arriv\w*|cheg\w*)\b/i.test(what) ? 'order' : /\b(debo|debemos|owe|devo|devemos)\b/i.test(what) ? 'late' : null
      if (kind && isQuestion(text) && whereabouts(text)) return careOf(kind, dayIn(what), who.id)
      const file = await client({ contactId: who.id })
      // Asked for something the file doesn't say, it is told so first.
      const step = isQuestion(text) && !inTheirFile(what, `${who.name ?? ''} ${who.company ?? ''}`) ? { ...file, text: `${t('unknown')}\n${file.text.split('\n')[0]}`, missed: true } : file
      const way = (label: string) => step.options.find((o) => o.label === label)
      if (opens && closes.current === since && here()) {
        const talk = chat && way(t('openChat'))
        if (talk) await talk.run()
        else lead(`/contacts?id=${who.id}`)
        // It is on screen already: a line says who it is, for whoever opens the bar again.
        if (!call) return { ...step, opened: true, text: file.text.split('\n')[0], options: step.options.filter((o) => (talk ? o !== talk : o.label !== t('openFile'))) }
      }
      if (!call || closes.current !== since) return step
      // A call goes out at once: one for another moment is never made now instead.
      const later = laterIn(what)
      if (later && !laterIn(who.name ?? '')) return { ...step, text: t('callsNow'), asks: true }
      // The card of the call asks before it calls.
      return (await way(t('callThem'))?.run()) || step
    }
    if (!call) {
      const page = pickOption(what, PAGES.map((p) => pageName(p)))
      if (page !== null && !/^\d/.test(what)) return take(pageName(PAGES[page]), `/${PAGES[page]}`)
      const can = pickOption(what, first.options.map((o) => o.label))
      if (can !== null && !/^\d/.test(what)) return first.options[can].run()
      // Somebody named goes before any word of a page: it is about them.
      const spoken = /\s/.test(what.trim()) ? named(what, await everybody(), true) : []
      if (spoken.length === 1) {
        if (closes.current !== since) return null
        const whole = (await people(what)).length > 0
        const step = await meet(spoken[0])
        return call || opens || whole || isQuestion(text) ? step : { ...step, text: t('beyond', { name: spoken[0].name || spoken[0].phone }), missed: true }
      }
      const place = placeOf(what)
      // Asked about somebody there are two of, first it is known which.
      if (place && spoken.length < 2) {
        const told: Record<string, () => Promise<Step>> = { stopped: stoppedOnes, waiting: waitingClients, play: inPlay, portfolio, sequences, visits, sold: () => closed('won', what), lost: () => closed('lost', what), why, monthly, top, wrote: () => wrote(what), first: firstThing, sources, calls, canCall: async () => ({ text: t('canCall'), options: [back()], asks: true }) }
        const page = place.startsWith('/') ? place : { waiting: '/inbox', play: '/pipelines', stopped: '/pipelines', sold: '/pipelines?view=report', lost: '/pipelines?view=report', why: '/pipelines?view=report', sources: '/pipelines', calls: '/calls', visits: '/automations', sequences: '/automations', first: '/service?kind=late', wrote: '/dashboard', canCall: '/calls' }[place] ?? '/customers'
        if (isQuestion(text) && !understood(what, place)) return { text: `${t('unknown')} ${t('maybeThere')}`, options: [seeIt(page), back()], missed: true }
        // Asked, it is answered; only named, it is shown.
        if ((isQuestion(text) || dayIn(what)) && place.startsWith('/service?kind=')) return careOf(place.split('=')[1] as CareKind | 'late', dayIn(what))
        if (isQuestion(text) && place === '/customers?view=lapsed') return lapsedOnes()
        return told[place]?.() ?? take(seeing(place), place)
      }
    }
    let found = await people(what)
    // Not as it was said: whoever is named in it, even misspelled.
    let beyond = false
    if (found.length === 0) {
      found = named(what, await everybody()).slice(0, 6)
      beyond = !call && !opens && what.trim().includes(' ')
    }
    if (closes.current !== since) return null
    if (found.length === 0) {
      const { files } = await loadCustomers(createClient())
      const seller = sellerIn(what, [...new Set(files.flatMap((f) => f.customer_care?.seller ?? []))])
      if (closes.current !== since) return null
      if (seller) {
        const theirs = files.filter((f) => f.customer_care?.seller === seller)
        return { text: t('sellers', { name: seller, count: theirs.length }), options: [seeIt(`/customers?seller=${encodeURIComponent(seller)}`), back()] }
      }
    }
    if (found.length === 0) return { text: isQuestion(text) ? `${t('unknown')} ${t('canDo')}` : t('notFound', { text: what }), options: first.options, missed: true }
    if (beyond && found.length === 1 && !leansTo(text) && !isQuestion(text)) {
      const step = await client({ contactId: found[0].id })
      return { ...step, text: t('beyond', { name: found[0].name || found[0].phone }), missed: true }
    }
    if (found.length === 1) return meet(found[0])
    return {
      text: t('pickClient'),
      options: [
        ...found.map((c) => ({
          label: [c.name || c.phone, c.company].filter(Boolean).join(' · '),
          run: () => meet(c),
        })),
        back(),
      ],
      asks: true,
    }
  }

  // ---- The conversation ---------------------------------------

  async function take(run: Option['run'], said?: string) {
    if (busy) return
    // Doing something by hand ends the briefing, not a conversation.
    if (!live.current) quiet()
    if (said) say(true, said)
    setAsked(said ?? '')
    setBusy(true)
    setEnd('ready')
    const since = closes.current
    let away = false
    const before = options
    setOptions([])
    try {
      const step = await run()
      if (closes.current !== since) {
        // Closed halfway: as if it had not been asked.
        setOptions(before)
        setAsked('')
        return
      }
      if (!step) return
      answered.current = true
      say(false, step.text)
      setOptions(step.options)
      setEnd(step.asks ? 'asks' : step.missed ? 'missed' : 'ready')
      if (step.opened && !more.current && !live.current) {
        away = true
        // What is typed next is still for the bar; on a phone the keyboard gets out of the way.
        if (window.matchMedia('(pointer: coarse)').matches) input.current?.blur()
        onClose()
      }
    } catch (err) {
      say(false, (err instanceof Error && err.message) || t('failed'))
      setOptions(before.length ? before : [back()])
      setEnd('missed')
    } finally {
      setBusy(false)
      if (closes.current === since && !away) input.current?.focus()
    }
  }

  // Greets once, the first time it opens.
  const greet = useRef(() => {})
  useEffect(() => {
    greet.current = () => void take(home)
  })
  // What was asked meanwhile, in its turn.
  // A way taken by hand while it works; the page itself can take a moment to come.
  const strayed = useRef(false)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('a[href]')) strayed.current = true
    }
    window.addEventListener('click', onClick, true)
    return () => window.removeEventListener('click', onClick, true)
  }, [])
  const next = useRef<(text: string) => void>(() => {})
  const resume = useRef<(text: string) => Promise<Step | null>>(async () => null)
  const heard = useRef<(text: string) => void>(() => {})
  useEffect(() => {
    next.current = carryOut
    resume.current = search
    heard.current = ask
  })
  useEffect(() => {
    if (busy || asks || queue.length === 0) return
    // The answer before it stays long enough to be read.
    const turnOf = setTimeout(() => {
      const { text, from } = queue[0]
      const done = () => setLeft((all) => all.filter((one) => one !== text))
      setQueue((all) => all.slice(1))
      // Whoever went somewhere else meanwhile is not taken out of there.
      if (!from || (pathname !== from && pathname !== led.current)) {
        say(false, t('elsewhere', { text }))
        setAsked('')
        // It stays pending until they say, however many times the page is left.
        setLeft((all) => [...all.filter((one) => one !== text), text])
        setOptions([{ label: t('goOn'), run: () => (done(), resume.current(text)) }, { label: t('leaveIt'), run: () => (done(), greeting.current()) }])
        setEnd('asks')
      } else next.current(text)
    }, !queue[0].from && !answered.current ? 0 : Math.min(6000, 1600 + 30 * (lines.at(-1)?.text.length ?? 0)))
    return () => clearTimeout(turnOf)
  }, [busy, asks, queue, lines, pathname, say, t])

  // Over the page it would stand in the way of whoever goes back to it.
  const engaged = busy || (queue.length > 0 && !asks) || dictating || talking !== 'off'
  useEffect(() => {
    if (!open || engaged) return
    const away = (e: PointerEvent) => {
      const at = e.target as HTMLElement
      if (!dock.current?.contains(at) && !at.closest('[data-control-toggle], [role="dialog"]')) onClose()
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open, engaged, onClose])

  useEffect(() => {
    if (!open) return
    input.current?.focus()
    if (started.current) return
    started.current = true
    greet.current()
  }, [open])

  // Hidden over the chats, it can't keep the cursor: what they go on typing opens it again.
  useEffect(() => {
    if (open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || !justLed()) return
      // Just hidden, it can still have the cursor for a moment: a letter there would be lost.
      const at = document.activeElement
      if (at !== document.body && !(at === input.current && !at?.checkVisibility())) return
      e.preventDefault()
      setTyped((before) => before + e.key)
      onOpen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpen])

  useEffect(() => void log.current?.scrollTo({ top: whole ? log.current.scrollHeight : 0 }), [lines, whole, open])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    // What is being heard is sent once, whole.
    if (dictating) return ears.current?.finish()
    ask(typed.trim())
    setTyped('')
  }

  /** An order: now, or behind the ones already asked for. */
  function ask(text: string) {
    if (!text) return
    onOpen()
    started.current = true
    if (busy || (queue.length > 0 && !asks)) return setQueue((all) => [...all, { text, from: pathname }])
    carryOut(text)
  }

  function carryOut(text: string) {
    if (live.current) {
      say(true, text)
      live.current.sendUserMessage(text)
      return
    }
    const picked = pickOption(text, options.map((o) => o.label))
    if (picked !== null) void take(options[picked].run, options[picked].label)
    else if (!/^\d/.test(text) && pickOption(text, [t('brief.button'), t('brief.start')]) !== null) void take(brief, text)
    else void take(() => search(text), text)
  }

  function hear() {
    if (dictating) return ears.current?.finish()
    if (!live.current) quiet()
    begin(() => {
      setTyped('')
      setDictating(true)
      ears.current = dictate(locale, setTyped, (text, error) => {
        ears.current = null
        setDictating(false)
        setTyped('')
        if (text) heard.current(text)
        else if (error && error !== 'no-speech' && error !== 'aborted') {
          say(false, t('noDictation'))
          setEnd('missed')
        }
        input.current?.focus()
      })
    })
  }

  /** Everything it is doing, off. */
  function stop() {
    setQueue([])
    if (dictating) deaf()
    if (talking === 'off') return
    quiet()
    setOptions([{ label: t('brief.start'), run: brief }, back()])
  }

  // Known once the page is in the browser: the server has no ears.
  const hears = useSyncExternalStore(() => () => {}, canDictate, () => false)
  const moving = talking === 'reading' || talking === 'speaking'
  const answer = lines.findLast((l) => !l.mine)
  // Something asked for is about to start.
  const waits = queue.length > 0 && !asks
  const will = open && !busy && !waits && !dictating && talking === 'off' && typed.trim() ? foretell(typed.trim()) : ''
  const status = will ? t('enter') : dictating ? t('dictating') : talking !== 'off' ? t(`voice.${talking}`) : busy || waits ? t('working') : t(end)

  return (
    <>
      <aside
        ref={dock}
        data-control-dock
        data-open={open || undefined}
        aria-label={t('title')}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !open) return
          input.current?.blur()
          onClose()
        }}
        className={cn(
          // As wide as the page's own boxes, over the page and never in its way.
          'pointer-events-none absolute inset-x-3 bottom-3 z-30 mx-auto max-w-[70rem] sm:inset-x-6 lg:inset-x-8 lg:bottom-4',
          // The chats have their own place to write; on a phone it is a button on top.
          !open && (pathname.startsWith('/inbox') ? 'hidden' : 'max-lg:hidden'),
        )}
      >
        {open && (
          <div className={cn('control-aura', engaged && 'control-aura-on')}>
            <div className="rise pointer-events-auto mx-auto flex max-h-[min(26rem,56dvh)] max-w-3xl flex-col items-center gap-3 pb-4 text-center">
              <div className="flex max-w-full shrink-0 items-center gap-2.5 text-sm">
                <Dots on={engaged} />
                <p role="status" className="flex min-w-0 items-baseline gap-2">
                  <span className={cn('shrink-0', engaged && 'thinking-label')}>{status}</span>
                  {(will || asked || busy) && talking === 'off' && !dictating && <span className={cn('truncate', will ? 'text-(--ink-2)' : 'text-(--ink-3)')}>{will || [asked, busy && t('more')].filter(Boolean).join(' · ')}</span>}
                </p>
                <div className="flex shrink-0 items-center">
                  {talking === 'reading' && (
                    <Button type="button" variant="ghost" size="icon-sm" onClick={hush} aria-label={t('skip')} title={t('skip')}>
                      <SkipForward className="size-3.5" />
                    </Button>
                  )}
                  {lines.length > 1 && (
                    <Button variant="ghost" size="icon-sm" onClick={() => setWhole(!whole)} aria-expanded={whole} aria-label={t(whole ? 'shrink' : 'grow')} title={t(whole ? 'shrink' : 'grow')}>
                      {whole ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                    </Button>
                  )}
                </div>
              </div>

              <div ref={log} role="log" aria-live="polite" className={cn('min-h-0 w-full overflow-y-auto transition-opacity', dictating && 'opacity-45', whole && 'pt-4 mask-t-from-[calc(100%-1.25rem)]')}>
                {whole ? (
                  <div className="space-y-2.5 text-left text-base leading-relaxed">
                    {lines.map((l) => (
                      <p key={l.id} className={cn('break-words whitespace-pre-line', l.mine && 'text-(--ink-3) italic')}>{l.text}</p>
                    ))}
                  </div>
                ) : (
                  answer && !(busy && asked) && (
                    <p key={answer.id} className={cn('text-lg leading-relaxed break-words whitespace-pre-line', answer.text.split('\n').length > 2 || answer.text.length > 150 ? 'mx-auto w-fit max-w-xl text-left text-pretty' : 'text-balance')}>
                      <Told text={answer.text} />
                    </p>
                  )
                )}
              </div>

              {options.length > 0 && !dictating && (
                <ol className="flex max-w-full shrink-0 flex-wrap justify-center gap-2">
                  {options.map((o, i) => (
                    <li key={`${i}-${o.label}`} className="rise max-w-full" style={{ animationDelay: `${i * 40}ms` }}>
                      <button type="button" onClick={() => {
                        // A second tap in a row was meant for what stood there before.
                        if (Date.now() - shownAt.current > 450) void take(o.run, o.label)
                      }} className="pill max-w-full bg-card!">
                        <b>{i + 1}</b>
                        <span className="truncate">{o.label}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              {/* The one being asked about is already on screen. */}
              {[...(options[0]?.label === t('goOn') ? left.slice(0, -1) : left), ...queue.map((q) => q.text)].map((text, i) => <p key={i} className="rise shrink-0 text-sm text-(--ink-3)">{t('queued', { text })}</p>)}
            </div>
          </div>
        )}

        <form data-control onSubmit={submit} className="control-dock pointer-events-auto relative flex h-13 items-center gap-1 rounded-[20px] pr-2 pl-2">
          <Button type="button" variant="ghost" size="icon-lg" onClick={() => (open ? onClose() : begin(() => void take(home)))} aria-expanded={open} aria-label={t(open ? 'close' : 'menu')} title={t(open ? 'close' : 'menu')}>
            <Plus className={cn('size-5 transition-transform duration-260', open && 'rotate-45')} />
          </Button>
          <input
            ref={input}
            value={typed}
            readOnly={dictating}
            onChange={(e) => {
              setTyped(e.target.value)
              onOpen()
            }}
            onClick={onOpen}
            placeholder={!open && (left[0] ?? queue[0]) ? t('elsewhere', { text: (options[0]?.label === t('goOn') ? left.at(-1) : left[0]) ?? queue[0].text }) : t(dictating ? 'dictating' : 'ask')}
            aria-label={t('ask')}
            maxLength={200}
            className={cn('h-full min-w-0 flex-1 bg-transparent px-1 text-base text-ellipsis outline-none placeholder:text-(--ink-3)', dictating && 'text-(--ink-2) italic')}
          />
          {hears && !live.current && (
            <Button type="button" variant="ghost" size="icon-lg" onClick={hear} aria-pressed={dictating} aria-label={t('dictate')} title={t('dictate')}>
              <Mic className={cn('size-4.5', dictating && 'text-primary')} />
            </Button>
          )}
          <Button type="button" variant="ghost" size="lg" className="bg-(--fill-2)" disabled={talking === 'off' && (busy || dictating)} onClick={() => (talking === 'off' ? begin(canTalk ? () => void converse() : brief) : stop())}>
            {canTalk || moving ? (
              <span aria-hidden className={cn('flex items-center gap-[3px]', moving && 'voice-wave')}>
                {[0, 1, 2].map((i) => <span key={i} className={cn('h-3.5 w-[2.5px] rounded-full', moving ? 'aurora-live' : 'bg-current', !moving && ['scale-y-60', 'scale-y-100', 'scale-y-45'][i])} style={{ animationDelay: moving ? `${i * 110}ms` : undefined }} />)}
              </span>
            ) : (
              <Play className="size-4" />
            )}
            <span className="max-sm:sr-only">{t(talking !== 'off' ? 'end' : canTalk ? 'talk' : 'brief.button')}</span>
          </Button>
          {dictating || (queue.length > 0 && !typed.trim()) ? (
            <Button type="button" variant="ghost" size="icon-lg" onClick={stop} aria-label={t('stop')} title={t('stop')}>
              <Square className="size-4 fill-current" />
            </Button>
          ) : (
            <Button type="submit" variant={typed.trim() ? 'default' : 'ghost'} size="icon-lg" disabled={!typed.trim()} aria-label={t('send')} title={t('send')}>
              <ArrowUp className="size-4.5" />
            </Button>
          )}
        </form>
      </aside>

      {calling && (
        <CallLauncher {...calling} onClose={() => {
          const { id } = calling.contact
          setCalling(null)
          // Nobody was called: back to what can be done with them.
          void take(() => client({ contactId: id }))
        }} onStarted={() => setCalling(null)} />
      )}
    </>
  )
}
