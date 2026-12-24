'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2, MessageCircle } from 'lucide-react'

import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { SheetContent } from '@/lib/sheets/sheet'
import { cn } from '@/lib/utils'
import { VoiceCurrent, type Fall } from './voice-current'

/** Nobody's call: before the PIN there is nothing of the real one to show. */
const CALL: SheetContent['call'] = {
  at: '',
  seconds: 180,
  agent: '',
  turns: [0, 9, 15, 31, 38, 53, 72, 79, 97, 111, 132, 140, 159, 171].map((at, i) => ({ role: i % 2 ? 'user' : 'agent', text: '', at })),
}
/** What was said, falling where they type: all of it on the email, one thread on each digit. */
const FALLS: Fall[] = [44, 88, 121, 149].map((at, to) => ({ at, to }))
const silent = () => null
const PITCH = 76
const AGAIN_S = 30
const EMAIL_KEY = 'sheet.email'

type Step = 'email' | 'pin' | 'name'
/** The reasons a page has words for. */
const ERRORS = ['email', 'pin', 'wait', 'mail', 'network']

async function post(url: string, body: unknown): Promise<{ ok: boolean; error?: string; named?: boolean }> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = (await res.json().catch(() => ({}))) as { error?: string; named?: boolean }
    return { ...data, ok: res.ok, error: res.ok ? undefined : res.status === 429 ? 'wait' : data.error }
  } catch {
    return { ok: false, error: 'network' }
  }
}

/** The way into a sheet: their email, the PIN it receives and, the first time, their name. */
export function SheetEntry({
  slug,
  via,
  from,
  help,
  nameless,
  onIn,
}: {
  slug: string
  /** What the link they were sent carries. */
  via?: string
  /** Who shared it. */
  from?: string
  /** A phone to ask for the PIN when the mail doesn't arrive. */
  help?: string
  /** They are in, and we don't know their name yet. */
  nameless?: boolean
  onIn: () => void
}) {
  const t = useTranslations('Sheet')
  const [step, setStep] = useState<Step>(nameless ? 'name' : 'email')
  const [email, setEmail] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [wait, setWait] = useState(0)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // The one they used last time, so coming back is one button.
    if (field.current && !field.current.value) field.current.value = localStorage.getItem(EMAIL_KEY) ?? ''
  }, [step])
  useEffect(() => {
    if (!wait) return
    const timer = window.setTimeout(() => setWait(wait - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [wait])

  // The threads open up, or come together, as the field below changes.
  const open = useRef(0)
  const land = (to: number, w: number, still: boolean) => {
    const goal = step === 'pin' ? 1 : 0
    open.current += (goal - open.current) * (still ? 1 : 0.02)
    return w / 2 + (to - 1.5) * PITCH * open.current
  }

  const attempt = async (path: string, body: unknown) => {
    setBusy(true)
    setError(undefined)
    const res = await post(`/api/r/${slug}/${path}`, body)
    if (!res.ok) setError(res.error && ERRORS.includes(res.error) ? res.error : 'network')
    setBusy(false)
    return res
  }

  const sendPin = async (to: string) => {
    const { ok, error } = await attempt('pin', { email: to, via })
    // The mail failed, but they are at the door and somebody will read them one.
    if (!ok && error !== 'mail') return
    localStorage.setItem(EMAIL_KEY, to)
    setEmail(to)
    setPin('')
    setWait(AGAIN_S)
    setStep('pin')
  }
  const enter = async (value: string) => {
    const { ok, named } = await attempt('enter', { email, pin: value })
    if (!ok) return setPin('')
    if (named) onIn()
    else setStep('name')
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    if (step === 'email') void sendPin(String(data.get('email')).trim())
    if (step === 'pin' && pin.length === 4) void enter(pin)
    if (step === 'name') void attempt('me', { name: data.get('name'), company: data.get('company') }).then(({ ok }) => ok && onIn())
  }

  // The mail didn't leave: the way in is to ask us.
  const asks = Boolean(help) && step === 'pin' && error === 'mail'
  const title = step === 'pin' ? t('entry.pinTitle') : step === 'name' ? t('entry.nameTitle') : from ? t('entry.sharedBy', { name: from }) : t('entry.ready')
  const hint = step === 'pin' ? t(asks ? 'entry.pinAsk' : 'entry.pinHint', { email }) : t(step === 'name' ? 'entry.nameHint' : 'entry.emailHint')
  const ask = help && `https://wa.me/${help.replace(/\D/g, '')}?text=${encodeURIComponent(t('entry.helpText', { email: email || '…' }))}`

  return (
    <section className="@container flex min-h-full flex-col items-center justify-center overflow-hidden rounded-xl bg-card px-4 py-8 text-center ring-1 ring-foreground/10">
      <div key={step} className="rise">
        <h1 className="mx-auto max-w-2xl text-2xl font-semibold tracking-tight text-balance @2xl:text-3xl">{title}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-pretty text-muted-foreground">{hint}</p>
      </div>
      <div className="mt-4 -mb-px h-48 self-stretch @2xl:h-60">
        <VoiceCurrent call={CALL} falls={FALLS} stages={4} second={silent} land={land} />
      </div>

      <form onSubmit={submit} className="w-full max-w-sm">
        {step === 'email' && (
          <div className="grid gap-3">
            <Input
              ref={field}
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              autoFocus
              aria-label={t('entry.email')}
              placeholder={t('entry.email')}
              aria-invalid={error === 'email' || undefined}
              className="h-12 bg-background text-center text-base md:text-base"
            />
            <Button type="submit" disabled={busy} className="h-12 text-base">
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t(busy ? 'entry.sending' : 'entry.send')}
            </Button>
          </div>
        )}
        {step === 'pin' && (
          <div className={cn('relative mx-auto w-fit', error && 'pin-wrong')}>
            <div aria-hidden className="flex gap-3">
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={cn(
                    'flex size-16 items-center justify-center rounded-xl bg-background text-3xl font-semibold tabular-nums transition-shadow',
                    pin.length === i && !busy ? 'ring-2 ring-primary' : 'ring-1 ring-foreground/20',
                    busy && 'opacity-60',
                  )}
                >
                  {pin[i]}
                </span>
              ))}
            </div>
            {/* One real field over the four: pasting and the phone's own suggestion just work. */}
            <input
              value={pin}
              onChange={(e) => {
                const value = e.target.value.replace(/\D/g, '').slice(0, 4)
                setPin(value)
                setError(undefined)
                if (value.length === 4 && !busy) void enter(value)
              }}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              aria-label={t('entry.pin')}
              className="absolute inset-0 size-full cursor-text opacity-0"
            />
          </div>
        )}
        {step === 'name' && (
          <div className="grid gap-3">
            <Input name="name" autoComplete="name" required autoFocus maxLength={120} aria-label={t('entry.name')} placeholder={t('entry.name')} className="h-12 bg-background text-center text-base md:text-base" />
            <Input name="company" autoComplete="organization" maxLength={120} aria-label={t('entry.company')} placeholder={t('entry.company')} className="h-12 bg-background text-center text-base md:text-base" />
            <Button type="submit" disabled={busy} className="h-12 text-base">
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t('entry.enter')}
            </Button>
          </div>
        )}
      </form>

      {asks ? (
        <a href={ask} target="_blank" rel="noreferrer" className={cn(buttonVariants(), 'mt-5 mb-4 h-11 px-4')}>
          <MessageCircle />
          {t('entry.askPin')}
        </a>
      ) : (
        <p role="alert" className="mt-3 min-h-5 text-sm text-destructive">{error && t(`entry.errors.${error}` as 'entry.errors.pin')}</p>
      )}
      {step === 'pin' && (
        <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
          <button type="button" disabled={busy || wait > 0} onClick={() => void sendPin(email)} className="tabular-nums underline-offset-4 enabled:hover:text-foreground enabled:hover:underline">
            {wait ? t('entry.againIn', { seconds: wait }) : t('entry.again')}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep('email')
              setError(undefined)
            }}
            className="underline-offset-4 hover:text-foreground hover:underline"
          >
            {t('entry.change')}
          </button>
        </div>
      )}
      {ask && !asks && (step === 'pin' || error === 'wait') && (
        <a href={ask} target="_blank" rel="noreferrer" className="mt-3 text-sm text-primary underline-offset-4 hover:underline">
          {t('entry.help')}
        </a>
      )}
      {step === 'email' && <p className="mt-1 max-w-sm text-xs text-pretty text-muted-foreground">{t('entry.why')}</p>}
    </section>
  )
}
