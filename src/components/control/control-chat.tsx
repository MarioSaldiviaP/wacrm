'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useFormatter, useTranslations } from 'next-intl'
import { Thinking } from '@/components/ui/thinking'
import { ArrowUp, X } from 'lucide-react'

import { CallLauncher } from '@/components/contacts/call-launcher'
import { PARTS } from '@/components/dashboard/engine-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { useCan } from '@/hooks/use-can'
import { pickOption } from '@/lib/control/pick'
import { browserTimeZone, loadOverview } from '@/lib/dashboard/overview'
import type { EngineData } from '@/lib/engine/flow'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import type { Contact } from '@/types'

interface Option {
  label: string
  run: () => Step | Promise<Step>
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
 * Runs the system from a conversation that always says what can be done
 * next. There is no model behind it: every step offers real options, and
 * each one uses the same endpoints and permissions as its own page.
 * Anything that changes how the system behaves asks first.
 */
export function ControlChat({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('Control')
  const pieceName = useTranslations('Engine.pieces')
  const format = useFormatter()
  const router = useRouter()
  // The inbox already fills the width with its own columns: float over it.
  const docks = !usePathname().startsWith('/inbox')
  const { profile } = useAuth()
  const canAct = useCan('send-messages')

  const [lines, setLines] = useState<Line[]>([])
  const [options, setOptions] = useState<Option[]>([])
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [calling, setCalling] = useState<Contact | null>(null)
  const started = useRef(false)
  const nextId = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)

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

  const engineData = () => call('/api/engine', 'GET') as Promise<EngineData>

  async function home(): Promise<Step> {
    const [overview, engine] = await Promise.all([
      loadOverview(createClient(), 7, browserTimeZone()),
      engineData(),
    ])
    const waiting = overview.attention.waiting
    const missing = engine.pieces.filter((p) => !p.configured).length
    return {
      text: t('home', { name: firstName, waiting, missing }),
      options: [
        ...(waiting > 0 ? [{ label: t('waiting', { count: waiting }), run: waitingClients }] : []),
        { label: t('find'), run: () => ({ text: t('findHow'), options: [back()] }) },
        { label: t('sequences'), run: sequences },
        { label: t('setup'), run: setup },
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
    const [person, calls, deals, engine] = await Promise.all([
      db.from('contacts').select('*').eq('id', contactId).single(),
      db.from('voice_calls').select('next_step').eq('contact_id', contactId).eq('status', 'done')
        .order('started_at', { ascending: false }).limit(1),
      db.from('deals').select('stage:pipeline_stages(name)').eq('contact_id', contactId).eq('status', 'open')
        .order('updated_at', { ascending: false }).limit(1),
      engineData(),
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

    const facts = [
      contact.company ? t('clientOf', { name, company: contact.company }) : name,
      stage && t('stage', { stage }),
      step && t('nextStep', { step }),
      chat && agentOn && t(paused ? 'aiPaused' : 'aiOn'),
    ].filter(Boolean)

    const choices: Option[] = []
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
    return { text: `${facts.join('\n')}\n${t('whatWith', { name: name.split(' ')[0] })}`, options: [...choices, back()] }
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

  async function search(text: string): Promise<Step> {
    const db = createClient()
    const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`
    const [byName, byCompany] = await Promise.all(
      ['name', 'company'].map((column) =>
        db.from('contacts').select('id, name, company, phone').ilike(column, like).limit(6)),
    )
    if (byName.error) throw byName.error
    const found = new Map([...(byName.data ?? []), ...(byCompany.data ?? [])].map((c) => [c.id as string, c]))
    if (found.size === 0) return { text: t('notFound', { text }), options: (await home()).options }
    if (found.size === 1) return client({ contactId: [...found.keys()][0] })
    return {
      text: t('pickClient'),
      options: [
        ...[...found.values()].slice(0, 6).map((c) => ({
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
    if (said) say(true, said)
    setBusy(true)
    setTyped('')
    const before = options
    setOptions([])
    try {
      const step = await run()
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
    end.current?.scrollIntoView({ block: 'end' })
  }, [lines, options])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const text = typed.trim()
    if (!text || busy) return
    const picked = pickOption(text, options.map((o) => o.label))
    if (picked !== null) void take(options[picked].run, options[picked].label)
    else void take(() => search(text), text)
  }

  return (
    <>
      <aside
        aria-label={t('title')}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        className={cn(
          'fixed inset-y-0 right-0 z-40 w-full flex-col border-l border-border bg-background shadow-lg sm:w-96',
          docks && 'xl:static xl:shrink-0 xl:shadow-none',
          open ? 'flex' : 'hidden',
        )}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
          <h2 className="text-sm font-semibold">{t('title')}</h2>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t('close')}>
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <div role="log" aria-live="polite" className="space-y-3">
            {lines.map((l) => (
              <p
                key={l.id}
                className={cn(
                  'w-fit max-w-[90%] rounded-lg px-3 py-2 text-sm break-words whitespace-pre-line rise',
                  l.mine ? 'ml-auto bg-primary text-primary-foreground' : 'bg-muted',
                )}
              >
                {l.text}
              </p>
            ))}
          </div>
          {busy && <Thinking label={t('working')} />}
          <ol className="space-y-1.5">
            {options.map((o, i) => (
              <li key={`${i}-${o.label}`} className="rise" style={{ animationDelay: `${i * 40}ms` }}>
                <button
                  type="button"
                  onClick={() => void take(o.run, o.label)}
                  className="flex w-full items-start gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm transition-colors hover:border-primary hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="font-medium text-primary tabular-nums">{i + 1}</span>
                  <span className="min-w-0 break-words">{o.label}</span>
                </button>
              </li>
            ))}
          </ol>
          <div ref={end} />
        </div>

        <form onSubmit={submit} className="flex shrink-0 gap-2 border-t border-border p-3">
          <Input
            ref={input}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={t('placeholder')}
            aria-label={t('placeholder')}
            maxLength={80}
          />
          <Button type="submit" size="icon" disabled={busy || !typed.trim()} aria-label={t('send')}>
            <ArrowUp className="size-4" />
          </Button>
        </form>
      </aside>

      {calling && (
        <CallLauncher contact={calling} onClose={() => setCalling(null)} onStarted={() => setCalling(null)} />
      )}
    </>
  )
}
