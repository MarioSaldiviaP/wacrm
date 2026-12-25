'use client'

import { useState, type FormEvent } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { CalendarPlus, Clapperboard, ListChecks, Loader2, Route, UserRound } from 'lucide-react'
import { toast } from 'sonner'

import { TILE_CLASS, TileBody } from '@/components/dashboard/attention-tile'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { calendarHref, missingOf, PROFILE, type Profile, type SheetContent } from '@/lib/sheets/sheet'
import { cn } from '@/lib/utils'
import { DemoButton, type SheetDemo } from './sheet-demo'

/** Eight digits or more, however they are written: what the sheet keeps for a phone. */
export const PHONE = '(\\D*\\d){8,}\\D*'

/** Down to a part of the page, ready to type what it is missing. */
function goTo(id: string) {
  const part = document.getElementById(id)
  part?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
  ;(part?.querySelector<HTMLInputElement>('input:placeholder-shown') ?? part?.querySelector('input'))?.focus({ preventScroll: true })
}

/**
 * What takes their project one step further, where the dashboard says
 * what needs somebody now: who they are, what we asked and when we meet.
 * To whoever was shown the sheet, the way to one of their own.
 */
export function SheetFirst({
  content,
  profile,
  answers,
  owner,
  wanted,
  demo,
}: {
  content: SheetContent
  profile: Profile
  answers: Record<string, string>
  owner: boolean
  wanted: boolean
  demo: SheetDemo
}) {
  const t = useTranslations('Sheet')
  const format = useFormatter()
  const missing = missingOf(profile)
  const { questions } = content
  const answered = questions.filter((q) => answers[q.id]).length
  const next = content.steps.find((s) => s.at && s.state !== 'done')

  return (
    <section aria-labelledby="para-avanzar" className="space-y-3">
      <h2 id="para-avanzar" className="scroll-mt-6 text-[11px] text-(--ink-2) uppercase">{t('first.title')}</h2>
      <div className="grid gap-3 sm:auto-cols-fr sm:grid-flow-col">
        {owner && (
          <button type="button" className={TILE_CLASS} onClick={() => goTo('perfil')}>
            <TileBody
              icon={UserRound}
              tone={missing.length ? 'waiting' : 'calm'}
              value={`${PROFILE.length - missing.length}/${PROFILE.length}`}
              label={t('profile.title')}
              meta={missing.length ? t(`first.missing.${missing[0]}`) : t('first.complete')}
            />
          </button>
        )}
        {owner && questions.length > 0 && (
          <button type="button" className={TILE_CLASS} onClick={() => goTo('respuestas')}>
            <TileBody
              icon={ListChecks}
              tone={answered < questions.length ? 'waiting' : 'calm'}
              value={`${answered}/${questions.length}`}
              label={t('first.answers')}
              meta={t(answered < questions.length ? 'first.answersMeta' : 'answered')}
            />
          </button>
        )}
        {next?.at && (
          <a href={calendarHref(`${next.title} · ${content.company}`, next.at, next.minutes)} target="_blank" rel="noreferrer" className={TILE_CLASS}>
            <TileBody icon={CalendarPlus} tone="waiting" value={next.mark ?? format.dateTime(new Date(next.at), { day: 'numeric', month: 'short' })} label={next.title} meta={t('calendar')} />
          </a>
        )}
        {!owner && (
          <>
            <button type="button" className={TILE_CLASS} onClick={() => goTo('tuyo')}>
              <TileBody icon={Route} tone={wanted ? 'calm' : 'waiting'} label={t('own.title')} meta={wanted ? t('own.done', { host: content.host.name }) : t('own.hint', { agent: content.call.agent })} />
            </button>
            <DemoButton demo={demo} to="/dashboard" className={TILE_CLASS}>
              {(busy) => <TileBody icon={busy ? Loader2 : Clapperboard} tone="calm" label={t('first.tour')} meta={t(busy ? 'demo.busy' : 'first.tourMeta')} />}
            </DemoButton>
          </>
        )}
      </div>
    </section>
  )
}

/** Who they are in the system: what is missing is asked, and what we know they can correct. */
export function SheetProfile({ profile, onSave }: { profile: Profile; onSave: (told: Partial<Profile>) => Promise<boolean> }) {
  const t = useTranslations('Sheet')
  const [busy, setBusy] = useState(false)
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const { name, job, phone } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    setBusy(true)
    if (await onSave({ name: name.trim(), job: job.trim(), phone: phone.trim() })) toast.success(t('profile.saved'))
    setBusy(false)
  }
  const field = (key: keyof Profile, label: string, how: React.ComponentProps<typeof Input>) => (
    <label className="min-w-0 text-sm text-muted-foreground">
      {label}
      <Input name={key} defaultValue={profile[key] ?? ''} placeholder={label} maxLength={120} {...how} className={cn('mt-1.5 h-10 text-foreground', how.className)} />
    </label>
  )
  return (
    <div id="perfil" className="border-t border-border px-4 py-5">
      <h3 className="text-base font-semibold">{t('profile.title')}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{t('profile.hint')}</p>
      <form onSubmit={(e) => void save(e)} className="mt-4 grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-[repeat(4,minmax(0,1fr))_auto] @4xl:items-end">
        {field('name', t('entry.name'), { required: true, autoComplete: 'name' })}
        {field('job', t('profile.job'), { autoComplete: 'organization-title' })}
        {field('phone', 'WhatsApp', { type: 'tel', inputMode: 'tel', autoComplete: 'tel', pattern: PHONE, maxLength: 40 })}
        {field('email', t('mail'), { readOnly: true, className: 'opacity-60' })}
        <Button type="submit" disabled={busy} className="h-10 px-4 max-@4xl:justify-self-start">
          {busy && <Loader2 className="size-4 animate-spin" />}
          {t('profile.save')}
        </Button>
      </form>
    </div>
  )
}
