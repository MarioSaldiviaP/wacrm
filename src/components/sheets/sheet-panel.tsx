'use client'

import Link from 'next/link'
import { useMemo, useState, type FormEvent } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Copy, ExternalLink, KeyRound, Loader2, MessageCircle } from 'lucide-react'
import { toast } from 'sonner'

import { initialsOf } from '@/components/dashboard/initials'
import { ProcessMap } from '@/components/stream/process-map'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useCan } from '@/hooks/use-can'
import { REACH, reachOf, type SheetContent } from '@/lib/sheets/sheet'
import { paceOf, type Traveler } from '@/lib/stream'
import { cn } from '@/lib/utils'

export interface SheetReader {
  id: string
  name: string | null
  email: string
  phone: string | null
  job: string | null
  role: 'owner' | 'guest'
  invited_by: string | null
  contact_id: string | null
  answers: Record<string, string>
  created_at: string
  events: { kind: string; at: string }[]
}

/** Without a move in this long, nobody is reading it. */
const STILL_MS = 3 * 86_400_000

/** What a date field speaks: the day and the hour here, without a zone. */
const local = (iso: string | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

/**
 * The client's link, from our side: whether it opens, who it reached and
 * how far each one took it. The same current that moves the deals.
 */
export function SheetPanel({
  sheet,
  content,
  readers,
  onChanged,
}: {
  sheet: { id: string; slug: string; live: boolean }
  content: SheetContent
  readers: SheetReader[]
  onChanged: () => Promise<unknown>
}) {
  const t = useTranslations('Sheet.admin')
  const tShare = useTranslations('Sheet.share')
  const format = useFormatter()
  const canEdit = useCan('edit-settings')
  const [busy, setBusy] = useState(false)
  const [lit, setLit] = useState<ReadonlySet<string> | null>(null)
  /** The PINs read out from here, and how many times each one had come in by then. */
  const [pins, setPins] = useState<Record<string, { pin: string; entries: number }>>({})
  const [now] = useState(() => Date.now())
  const owner = readers.find((r) => r.role === 'owner')
  const nameOf = (r: SheetReader | undefined) => r?.name || r?.email || ''
  const lastOf = (r: SheetReader) => r.events.reduce<SheetReader['events'][number] | null>((last, e) => (!last || e.at > last.at ? e : last), null)

  const people = useMemo<Traveler[]>(
    () =>
      readers.map((r) => {
        const last = lastOf(r)?.at ?? r.created_at
        return { id: r.id, name: r.name || r.email, at: reachOf(r.events), moving: now - Date.parse(last) < STILL_MS, pace: paceOf(last, now) }
      }),
    [readers, now],
  )
  const did = (r: SheetReader) => {
    const last = lastOf(r)
    if (!last) return t('did.link')
    // The clock of this page is from when it opened; what came after is just now.
    return `${t(`did.${last.kind}` as 'did.pin')} ${format.relativeTime(new Date(last.at), new Date(Math.max(now, Date.parse(last.at))))}`
  }

  const send = async (path: string, method: 'PATCH' | 'POST', body: unknown) => {
    setBusy(true)
    const res = await fetch(`/api/sheets/${sheet.id}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    const data = (await res?.json().catch(() => null)) as { error?: string; pin?: string; minutes?: number } | null
    if (res?.ok) await onChanged()
    else toast.error(t(data?.error === 'email' ? 'badEmail' : 'failed'))
    setBusy(false)
    return res?.ok ? data : null
  }
  const copy = (text: string, done: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(done),
      () => toast.error(tShare('copyFailed')),
    )
  const entriesOf = (r: SheetReader) => r.events.filter((e) => e.kind === 'entered').length
  /** The PIN still good for somebody: it works once. */
  const pinOf = (r: SheetReader) => (pins[r.id]?.entries === entriesOf(r) ? pins[r.id].pin : undefined)
  const readPin = async (r: SheetReader) => {
    let pin = pinOf(r)
    if (!pin) {
      const made = await send('/pin', 'POST', { personId: r.id })
      if (!made?.pin) return
      pin = made.pin
      const given = { pin, entries: entriesOf(r) }
      setPins((all) => ({ ...all, [r.id]: given }))
      window.setTimeout(() => setPins((all) => Object.fromEntries(Object.entries(all).filter(([, v]) => v !== given))), (made.minutes ?? 0) * 60_000)
    }
    void copy(pin, t('pinCopied'))
  }

  const link = `/r/${sheet.slug}`
  const url = () => `${location.origin}${link}`
  const meeting = content.steps.find((s) => s.state === 'next')?.at
  const phone = owner?.phone?.replace(/\D/g, '')

  return (
    <section className="@container overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
        <label className="flex min-w-0 flex-1 basis-60 cursor-pointer items-center gap-3">
          <Switch checked={sheet.live} disabled={!canEdit || busy} onCheckedChange={(live) => void send('', 'PATCH', { live })} className="data-[unchecked]:bg-muted-foreground/50" />
          <span className="min-w-0">
            <span className="block text-sm font-medium">{t(sheet.live ? 'on' : 'off')}</span>
            <span className="block truncate text-xs text-muted-foreground">{sheet.live ? `${location.host}${link}` : t('offHint')}</span>
          </span>
        </label>
        {sheet.live && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void copy(url(), tShare('copied'))}>
              <Copy />
              {tShare('copy')}
            </Button>
            <a
              href="#"
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: 'outline' })}
              onClick={(e) => {
                e.currentTarget.href = `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(t('message', { name: (owner?.name || content.person).split(' ')[0], url: url() }))}`
              }}
            >
              <MessageCircle />
              WhatsApp
            </a>
            <a href={link} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}>
              <ExternalLink />
              {t('open')}
            </a>
          </div>
        )}
      </div>

      {readers.length > 0 && (
        <div className="border-t border-border">
          <ProcessMap
            className="h-24"
            min="8.5rem"
            people={people}
            lit={lit}
            onLit={setLit}
            tell={(id) => did(readers.find((r) => r.id === id)!)}
            stages={REACH.map((key) => ({ key, name: t(`reach.${key}`) }))}
          />
          <ul className="border-t border-border py-1.5">
            {readers.map((r) => (
              <li
                key={r.id}
                onPointerEnter={() => setLit(new Set([r.id]))}
                onPointerLeave={() => setLit(null)}
                className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 transition-colors hover:bg-muted/50', lit && !lit.has(r.id) && 'opacity-50')}
              >
                <Avatar>
                  <AvatarFallback>{initialsOf(nameOf(r))}</AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1 basis-40">
                  {r.contact_id ? (
                    <Link href={`/contacts?id=${r.contact_id}`} className="block truncate text-sm font-medium underline-offset-4 hover:underline">{nameOf(r)}</Link>
                  ) : (
                    <span className="block truncate text-sm font-medium">{nameOf(r)}</span>
                  )}
                  <span className="block truncate text-xs text-muted-foreground">
                    {r.role === 'owner' ? t('owner') : r.invited_by ? t('invitedBy', { name: nameOf(readers.find((x) => x.id === r.invited_by)) }) : t('byLink')}
                    {[r.job, r.name && r.email].filter(Boolean).map((x) => ` · ${x}`)}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{did(r)}</span>
                {canEdit && sheet.live && (
                  <Button variant="outline" size="sm" disabled={busy} title={t('pinHint')} onClick={() => void readPin(r)} className="tabular-nums">
                    <KeyRound />
                    {pinOf(r) ?? t('pin')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3 border-t border-border px-4 py-3">
          <form
            key={owner?.email}
            className="flex min-w-0 flex-1 basis-64 items-end gap-2 @2xl:max-w-md"
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault()
              void send('', 'PATCH', { owner: new FormData(e.currentTarget).get('owner') })
            }}
          >
            <label className="min-w-0 flex-1 text-xs text-muted-foreground">
              {t('ownerEmail', { name: content.person.split(' ')[0] || t('client') })}
              <Input name="owner" type="email" required defaultValue={owner?.email} placeholder="nombre@empresa.cl" className="mt-1 text-foreground" />
            </label>
            <Button type="submit" variant="outline" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {t('save')}
            </Button>
          </form>
          <label className="text-xs text-muted-foreground">
            {t('meeting')}
            <Input
              key={meeting}
              type="datetime-local"
              defaultValue={local(meeting)}
              disabled={busy}
              onBlur={(e) => {
                const at = e.target.value ? new Date(e.target.value).toISOString() : null
                if (at !== (meeting ? new Date(meeting).toISOString() : null)) void send('', 'PATCH', { meeting: at })
              }}
              className="mt-1 text-foreground"
            />
          </label>
        </div>
      )}
    </section>
  )
}
