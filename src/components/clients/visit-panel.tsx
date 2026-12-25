'use client'

import Link from 'next/link'
import { useId, useState, type FormEvent } from 'react'
import { PencilLine, Plus } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import type { VisitSettings } from '@/app/api/visits/settings/route'
import { STEP_ICON } from '@/components/automations/visits-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Rail } from '@/components/ui/rail'
import { useAuth } from '@/hooks/use-auth'
import type { CareItem } from '@/lib/clients/care'
import type { ClientFile } from '@/lib/clients/file'
import { cn } from '@/lib/utils'
import { visitPlan, wallClock, type VisitOutcome } from '@/lib/visits/plan'
import { VISIT_TEMPLATE, type VisitMessage } from '@/lib/visits/templates'

/** What a person can write down. That nobody answered is for the calls to say. */
const TOLD = ['interested', 'thinking', 'declined', 'no_show', 'cancelled'] as const satisfies readonly VisitOutcome[]
const field = 'h-8 w-full rounded-lg border border-input bg-card px-2.5 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/** The visit to show: the one in hand or, without one, the last that had a day. */
export const visitOf = (items: CareItem[]): CareItem | undefined => {
  const newest = items.filter((i) => i.kind === 'visit').sort((a, b) => b.created_at.localeCompare(a.created_at))
  return newest.find((v) => v.status !== 'done') ?? newest.find((v) => v.starts_at)
}

/** A visit in the person's file: when it is, what has been done about it and what came of it. */
export function VisitPanel({ file, visits, now, onChanged }: { file: ClientFile; visits: VisitSettings; now: number; onChanged: () => void }) {
  const t = useTranslations('Visits')
  const format = useFormatter()
  const listId = useId()
  const { canSendMessages: canWrite } = useAuth()
  const [form, setForm] = useState<'book' | 'result' | null>(null)
  const [busy, setBusy] = useState(false)
  const [seller, setSeller] = useState('')
  const [phone, setPhone] = useState('')
  const [outcome, setOutcome] = useState<(typeof TOLD)[number]>('interested')

  const visit = visitOf(file.care_items)
  const open = visit && visit.status !== 'done' ? visit : undefined
  if (!visit && !visits.on) return null

  const edit = () => {
    setSeller(open?.seller ?? file.customer_care?.seller ?? '')
    setPhone(open?.seller_phone ?? visits.sellers.find((s) => s.name === (open?.seller ?? file.customer_care?.seller))?.phone ?? '')
    setForm('book')
  }
  const send = async (method: 'POST' | 'PATCH', body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const res = await fetch('/api/visits', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error)
      setForm(null)
      onChanged()
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  const book = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    void send('POST', { contact_id: file.id, ...Object.fromEntries(new FormData(e.currentTarget)) })
  }
  const close = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    void send('PATCH', { id: visit!.id, outcome, reason: new FormData(e.currentTarget).get('reason') })
  }

  const when = open?.starts_at ? wallClock(open.starts_at, visits.zone) : null
  const [step, why] = visit?.problem?.split(':') ?? []
  const short = (at: number) => format.dateTime(at, { day: 'numeric', month: 'short', timeZone: visits.zone })
  const plan = visit && (visits.on || visit.confirmed_at) ? visitPlan(visit, { zone: visits.zone, now, calls: visits.calls }) : []
  const back = <Button type="button" variant="ghost" size="sm" onClick={() => setForm(null)}>{t('cancel')}</Button>

  return (
    <section className="rise" style={{ animationDelay: '100ms' }} data-visit>
      <div className="mb-2 flex min-h-8 items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t('one')}</h3>
        {canWrite && !form && (
          <span className="flex gap-1">
            {open?.starts_at && open.status === 'doing' && <Button variant="ghost" size="sm" onClick={() => setForm('result')}>{t('result')}</Button>}
            <Button variant={open?.status === 'todo' ? 'default' : 'ghost'} size="sm" onClick={edit}>
              {open ? open.status === 'doing' && <PencilLine /> : <Plus />}
              {t(!open ? 'book' : open.status === 'todo' ? 'confirm' : 'change')}
            </Button>
          </span>
        )}
      </div>

      {form === 'book' && (
        <form onSubmit={book} className="grid gap-3 rounded-xl p-3 ring-1 ring-foreground/10 sm:grid-cols-2">
          <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
            {t('what')}
            <Input name="title" required maxLength={200} defaultValue={open?.title ?? ''} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            {t('day')}
            <input name="day" type="date" required defaultValue={when?.day} className={field} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            {t('hour')}
            <input name="clock" type="time" required defaultValue={when?.clock} className={field} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            {t('seller')}
            <Input
              name="seller"
              list={listId}
              maxLength={80}
              value={seller}
              required={!!phone}
              onChange={(e) => {
                setSeller(e.target.value)
                const known = visits.sellers.find((s) => s.name === e.target.value)
                if (known) setPhone(known.phone ?? '')
              }}
            />
            <datalist id={listId}>{visits.sellers.map((s) => <option key={s.name} value={s.name} />)}</datalist>
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            {t('sellerPhone')}
            <Input name="seller_phone" type="tel" placeholder="+56 9 1234 5678" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2 sm:col-span-2">
            {back}
            <Button type="submit" size="sm" disabled={busy}>{t(open?.status === 'doing' ? 'save' : 'confirm')}</Button>
          </div>
        </form>
      )}
      {form === 'result' && (
        <form onSubmit={close} className="flex flex-wrap items-center gap-2 rounded-xl p-3 ring-1 ring-foreground/10">
          <select value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)} aria-label={t('result')} className={cn(field, 'w-auto')}>
            {TOLD.map((o) => <option key={o} value={o}>{t(`outcome.${o}`)}</option>)}
          </select>
          {outcome !== 'interested' && <Input name="reason" maxLength={60} placeholder={t('why')} aria-label={t('why')} className="min-w-40 flex-1" />}
          <span className="ml-auto flex gap-2">
            {back}
            <Button type="submit" size="sm" disabled={busy}>{t('save')}</Button>
          </span>
        </form>
      )}

      {!form && visit && (
        <div className="space-y-4 rounded-xl bg-card-2 p-4 ring-1 ring-foreground/10">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{visit.title}</p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {[
                  visit.starts_at && format.dateTime(new Date(visit.starts_at), { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: visits.zone }),
                  visit.seller,
                ].filter(Boolean).join(' · ')}
              </p>
            </div>
            <span className={cn('shrink-0 text-sm font-medium', visit.outcome || visit.status === 'doing' ? 'text-primary' : 'text-muted-foreground')}>
              {visit.outcome ? t(`outcome.${visit.outcome}`) : visit.status === 'done' ? t('done') : visit.attending_at ? t('attending') : t(`status.${visit.status}`)}
            </span>
          </div>
          {plan.length > 0 && (
            <Rail
              dense
              stops={plan.map((s) => ({
                key: s.step, icon: STEP_ICON[s.step], when: short(s.at), title: t(`steps.${s.step}`), lit: s.done, failed: s.failed,
              }))}
            />
          )}
          {why && !visit.outcome && (
            <p className="text-sm text-status-warning">
              {t(`problem.${step === 'seller' && why === 'no_phone' ? 'no_seller_phone' : why}` as 'problem.no_phone', { seller: visit.seller ?? t('someSeller'), template: VISIT_TEMPLATE[step as VisitMessage] ?? '' })}
            </p>
          )}
          {(visit.outcome_note || visit.outcome_by || visit.call_id) && (
            <p className="text-sm">
              {visit.outcome_note && <span>«{visit.outcome_note}» </span>}
              <span className="text-muted-foreground">
                {visit.outcome_by && t(`by.${visit.outcome_by}`, { seller: visit.seller ?? t('someSeller') })}
                {visit.call_id && (
                  <>
                    {visit.outcome_by && ' · '}
                    <Link href={`/calls?id=${visit.call_id}`} className="font-medium text-primary underline-offset-4 hover:underline">{t('seeCall')}</Link>
                  </>
                )}
              </span>
            </p>
          )}
        </div>
      )}
    </section>
  )
}
