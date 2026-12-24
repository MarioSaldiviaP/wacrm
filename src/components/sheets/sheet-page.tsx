'use client'

import { useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { SheetContent } from '@/lib/sheets/sheet'
import { CallSheet } from './call-sheet'
import { DemoButton, useSheetDemo } from './sheet-demo'
import { SheetEntry } from './sheet-entry'
import { SheetShare } from './sheet-share'
import { SheetShell } from './sheet-shell'

export interface Visit {
  person: { name: string; email: string; owner: boolean; phone: string | null; wantsOwn: boolean; answers: Record<string, string> }
  content: SheetContent
  hears: boolean
  links: { plain: string; audio: string | null }
}

/** What a client opens: the way in and, once they are in, their sheet. The frame around never moves. */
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
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const refresh = () => router.refresh()
  const demo = useSheetDemo(slug, visit?.content.world, refresh)

  const tell = async (body: Record<string, unknown>) => {
    const res = await fetch(`/api/r/${slug}/me`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    // The session ran out: back to the way in, with their email already there.
    if (res?.status === 401) refresh()
    else if (!res?.ok) toast.error(t('entry.errors.network'))
    return Boolean(res?.ok)
  }

  if (!visit)
    return (
      <SheetShell>
        <SheetEntry slug={slug} via={via} from={from} help={help} nameless={nameless} onIn={refresh} />
      </SheetShell>
    )

  const { person, content } = visit
  return (
    <SheetShell
      company={content.company}
      person={person}
      demo={demo}
      onLeave={() => void fetch(`/api/r/${slug}/enter`, { method: 'DELETE' }).then(refresh)}
      actions={<SheetShare slug={slug} company={content.company} links={visit.links} onShared={() => void tell({ did: 'shared' })} />}
    >
      <h1 className="sr-only">{t('title')}</h1>
      <CallSheet
        content={content}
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
        answers={{ ...person.answers, ...answers }}
        onAnswer={
          person.owner
            ? (id, option) => {
                setAnswers((now) => ({ ...now, [id]: option }))
                void tell({ answers: { [id]: option } })
              }
            : undefined
        }
      >
        {!person.owner && <WantOwn agent={content.call.agent} host={content.host.name} phone={person.phone} wanted={person.wantsOwn} onWant={(phone) => tell({ phone, wantsOwn: true })} />}
      </CallSheet>
    </SheetShell>
  )
}

/** For whoever was shown somebody else's sheet: one of their own. */
function WantOwn({ agent, host, phone, wanted, onWant }: { agent: string; host: string; phone: string | null; wanted: boolean; onWant: (phone: string) => Promise<boolean> }) {
  const t = useTranslations('Sheet.own')
  const [done, setDone] = useState(wanted)
  const [busy, setBusy] = useState(false)
  const ask = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const given = String(new FormData(e.currentTarget).get('phone'))
    setBusy(true)
    setDone(await onWant(given))
    setBusy(false)
  }
  return (
    <div className="border-t border-border px-4 py-5">
      <h3 className="text-base font-semibold">{t('title')}</h3>
      {done ? (
        <p role="status" className="mt-1.5 flex items-center gap-2 text-sm">
          <Check className="size-4 text-primary" />
          {t('done', { host })}
        </p>
      ) : (
        <>
          <p className="mt-1.5 text-sm text-muted-foreground">{t('hint', { agent })}</p>
          <form onSubmit={(e) => void ask(e)} className="mt-4 flex max-w-md flex-wrap gap-2">
            <Input name="phone" type="tel" autoComplete="tel" inputMode="tel" required minLength={8} defaultValue={phone ?? ''} aria-label={t('phone')} placeholder={t('phone')} className="h-10 min-w-48 flex-1" />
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
