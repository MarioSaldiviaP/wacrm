'use client'

import { useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Profile, SheetContent } from '@/lib/sheets/sheet'
import { CallSheet } from './call-sheet'
import { DemoButton, useSheetDemo, type SheetReady } from './sheet-demo'
import { SheetEntry } from './sheet-entry'
import { PHONE, SheetFirst, SheetProfile } from './sheet-first'
import { SheetShare } from './sheet-share'
import { SheetShell } from './sheet-shell'

export interface Visit {
  person: Profile & { name: string; email: string; owner: boolean; wantsOwn: boolean; answers: Record<string, string> }
  content: SheetContent
  hears: boolean
  /** The rest of the system is already open for them in this browser. */
  ready: SheetReady
  links: { plain: string; audio: string | null }
}

/** What a client opens: the way in and, once they are in, their dashboard with the report of the call. The system around it never moves. */
export function SheetPage({
  slug,
  via,
  from,
  help,
  nameless,
  visit,
}: {
  slug: string
  via?: string
  from?: string
  help?: string
  nameless?: boolean
  visit: Visit | null
}) {
  const router = useRouter()
  const t = useTranslations('Sheet')
  const heard = useRef(false)
  const [told, setTold] = useState<{ answers: Record<string, string>; profile: Partial<Profile>; wantsOwn?: boolean }>({ answers: {}, profile: {} })
  const refresh = () => router.refresh()
  const door = `/r/${slug}`
  const demo = useSheetDemo(slug, { ...visit?.content, ready: visit?.ready }, refresh)

  const tell = async (body: Record<string, unknown>) => {
    const res = await fetch(`/api/r/${slug}/me`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    // The session ran out: back to the way in, with their email already there.
    if (res?.status === 401) refresh()
    else if (!res?.ok) toast.error(t('entry.errors.network'))
    return Boolean(res?.ok)
  }

  if (!visit)
    return (
      <SheetShell door={door}>
        <SheetEntry slug={slug} via={via} from={from} help={help} nameless={nameless} onIn={refresh} />
      </SheetShell>
    )

  const { person, content } = visit
  const { agent } = content.call
  const profile = { name: person.name, job: person.job, phone: person.phone, email: person.email, ...told.profile }
  const answers = { ...person.answers, ...told.answers }
  const wantsOwn = told.wantsOwn ?? person.wantsOwn
  return (
    <SheetShell door={door} company={content.company} person={{ name: profile.name || person.name, email: person.email }} demo={demo}>
      <CallSheet
        content={content}
        whose={person.owner ? t('about.yours', { agent }) : t('about.theirs', { company: content.company, name: content.person, agent })}
        actions={<SheetShare slug={slug} company={content.company} links={visit.links} onShared={() => void tell({ did: 'shared' })} />}
        first={<SheetFirst content={content} profile={profile} answers={answers} owner={person.owner} wanted={wantsOwn} demo={demo} />}
        demo={
          <DemoButton demo={demo} to="/pipelines" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'max-sm:h-9' })}>
            {t('demo.process')}
          </DemoButton>
        }
        audio={visit.hears ? `/api/r/${slug}/audio` : null}
        onHeard={() => {
          if (heard.current) return
          heard.current = true
          void tell({ did: 'listened' })
        }}
        answers={answers}
        onAnswer={
          person.owner
            ? (id, option) => {
                setTold((now) => ({ ...now, answers: { ...now.answers, [id]: option } }))
                void tell({ answers: { [id]: option } })
              }
            : undefined
        }
      >
        {person.owner ? (
          <SheetProfile
            profile={profile}
            onSave={async (given) => {
              const ok = await tell(given)
              if (ok) setTold((now) => ({ ...now, profile: { ...now.profile, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v)) } }))
              return ok
            }}
          />
        ) : (
          <WantOwn
            agent={agent}
            host={content.host.name}
            profile={profile}
            wanted={wantsOwn}
            onWant={async (given) => {
              const ok = await tell({ ...given, wantsOwn: true })
              if (ok) setTold((now) => ({ ...now, wantsOwn: true }))
              return ok
            }}
          />
        )}
      </CallSheet>
    </SheetShell>
  )
}

/** For whoever was shown somebody else's sheet: one of their own. */
function WantOwn({
  agent,
  host,
  profile,
  wanted,
  onWant,
}: {
  agent: string
  host: string
  profile: Profile
  wanted: boolean
  onWant: (told: { job: string; phone: string }) => Promise<boolean>
}) {
  const t = useTranslations('Sheet.own')
  const tProfile = useTranslations('Sheet.profile')
  const [busy, setBusy] = useState(false)
  const ask = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const given = new FormData(e.currentTarget)
    setBusy(true)
    await onWant({ job: String(given.get('job')), phone: String(given.get('phone')) })
    setBusy(false)
  }
  return (
    <div id="tuyo" className="border-t border-border px-4 py-5">
      <h3 className="text-base font-semibold">{t('title')}</h3>
      {wanted ? (
        <p role="status" className="mt-1.5 flex items-center gap-2 text-sm">
          <Check className="size-4 text-primary" />
          {t('done', { host })}
        </p>
      ) : (
        <>
          <p className="mt-1.5 text-sm text-muted-foreground">{t('hint', { agent })}</p>
          <form onSubmit={(e) => void ask(e)} className="mt-4 flex max-w-2xl flex-wrap gap-2">
            <Input name="job" autoComplete="organization-title" maxLength={120} defaultValue={profile.job ?? ''} aria-label={tProfile('job')} placeholder={tProfile('job')} className="h-10 min-w-48 flex-1" />
            <Input name="phone" type="tel" autoComplete="tel" inputMode="tel" required pattern={PHONE} maxLength={40} defaultValue={profile.phone ?? ''} aria-label={t('phone')} placeholder={t('phone')} className="h-10 min-w-48 flex-1" />
            <Button type="submit" disabled={busy} className="h-10 px-4">
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t('ask')}
            </Button>
          </form>
        </>
      )}
    </div>
  )
}
