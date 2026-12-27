'use client'

import { useState, type FormEvent } from 'react'
import { CircleAlert, ListTodo, PackageCheck, PencilLine, Plus, ShoppingBasket, Store, type LucideIcon } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { useVisits } from '@/hooks/use-visits'
import { CARE_KINDS, dayOf, isLapsed, isOverdue, momentOf, moveItem, readAmount, rhythm, type CareItem, type CareKind } from '@/lib/clients/care'
import type { ClientFile } from '@/lib/clients/file'
import { formatCurrency } from '@/lib/currency'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { VisitPanel, visitOf } from './visit-panel'

export const KIND_ICON: Record<CareKind, LucideIcon> = {
  order: ShoppingBasket,
  visit: Store,
  claim: CircleAlert,
  delivery: PackageCheck,
  task: ListTodo,
}

const field = 'h-9 rounded-md border border-input bg-card px-2 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/** When something is due, and whose move it is. */
export function DueLine({ item, now }: { item: CareItem; now: number }) {
  const t = useTranslations('Care')
  const tVisits = useTranslations('Visits')
  const format = useFormatter()
  const late = isOverdue(item, now)
  const today = item.due_at === dayOf(now)
  const day = item.starts_at
    ? format.dateTime(new Date(item.starts_at), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : today ? t('dueToday') : item.due_at && format.dateTime(new Date(`${item.due_at}T12:00:00`), { day: 'numeric', month: 'short' })
  return (
    <span title={item.source === 'agent' ? t('byAgent') : undefined} className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      {day && item.status !== 'done' && (
        <span className={cn('tabular-nums', late ? 'font-medium text-status-warning' : today && 'font-medium text-foreground')}>{late && `${t('late')} · `}{day}</span>
      )}
      {item.outcome && <span className="font-medium text-primary">{tVisits(`outcome.${item.outcome}`)}</span>}
      {item.waits_on === 'customer' && item.status !== 'done' && !item.starts_at && <span>{t('onCustomer')}</span>}
    </span>
  )
}

/** How they buy and what we owe them, inside their file. */
export function CarePanel({ file, now, onChanged }: { file: ClientFile; now: number; onChanged: () => void }) {
  const t = useTranslations('Care')
  const format = useFormatter()
  const { accountId, defaultCurrency, canSendMessages: canWrite } = useAuth()
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const { visits } = useVisits()
  const care = file.customer_care
  // The visit has a place of its own, right above.
  const shown = visits && (visits.on || visitOf(file.care_items)?.starts_at) ? visitOf(file.care_items) : undefined
  const open = file.care_items
    .filter((i) => i.status !== 'done' && i.id !== shown?.id)
    .sort((a, b) => momentOf(a).localeCompare(momentOf(b)))
  const turn = rhythm(care, now)
  const lapsed = isLapsed(care, now)

  const run = async (work: () => PromiseLike<{ error: { message: string } | null } | void>) => {
    setBusy(true)
    try {
      const result = await work()
      if (result?.error) throw new Error(result.error.message)
      onChanged()
      return true
    } catch (err) {
      console.error('[care]', err)
      toast.error(t('failed'))
      return false
    } finally {
      setBusy(false)
    }
  }

  const saveCare = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim() || null
    const saved = await run(() =>
      createClient().from('customer_care').upsert({
        contact_id: file.id,
        account_id: accountId,
        seller: text('seller'),
        zone: text('zone'),
        last_order_at: text('last_order_at'),
        order_every_days: text('order_every_days') ? Number(text('order_every_days')) : null,
        monthly_value: readAmount(text('monthly_value') ?? ''),
        no_buy_reason: text('no_buy_reason'),
        updated_at: new Date().toISOString(),
      }),
    )
    if (saved) setEditing(false)
  }

  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const title = String(form.get('title') ?? '').trim()
    if (!title) return
    const saved = await run(() =>
      createClient().from('care_items').insert({
        account_id: accountId,
        contact_id: file.id,
        kind: String(form.get('kind')),
        title,
        due_at: String(form.get('due_at')) || null,
        waits_on: form.get('waits_on') ? 'customer' : 'us',
      }),
    )
    if (saved) setAdding(false)
  }

  const facts = care && [
    [t('seller'), care.seller],
    [t('zone'), care.zone],
    [t('monthly'), care.monthly_value != null && formatCurrency(Number(care.monthly_value), defaultCurrency)],
    [t('last'), care.last_order_at && format.dateTime(new Date(`${care.last_order_at}T12:00:00`), { day: 'numeric', month: 'short' })],
  ]

  return (
    <>
      {visits && (visits.on || shown) && <VisitPanel file={file} visits={visits} now={now} onChanged={onChanged} />}

      <section className="rise" style={{ animationDelay: '120ms' }}>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-medium">{t('buying')}</h3>
          {canWrite && !editing && (
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              {care ? <PencilLine /> : <Plus />}{t(care ? 'edit' : 'fill')}
            </Button>
          )}
        </div>
        {editing ? (
          <form onSubmit={saveCare} className="grid gap-3 rounded-xl p-3 ring-1 ring-foreground/10 sm:grid-cols-2">
            {([
              ['seller', 'text', care?.seller],
              ['zone', 'text', care?.zone],
              ['last_order_at', 'date', care?.last_order_at],
              ['order_every_days', 'number', care?.order_every_days],
              ['monthly_value', 'text', care?.monthly_value],
              ['no_buy_reason', 'text', care?.no_buy_reason],
            ] as const).map(([name, type, value]) => (
              <label key={name} className="space-y-1 text-xs text-muted-foreground">
                {t(`fields.${name}`)}
                <Input name={name} type={type} defaultValue={value ?? ''} {...(type === 'number' && { min: 1, max: 365 })} />
              </label>
            ))}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>{t('cancel')}</Button>
              <Button type="submit" size="sm" disabled={busy}>{t('save')}</Button>
            </div>
          </form>
        ) : facts && (
          <div className="space-y-3 rounded-xl bg-card-2 p-4 ring-1 ring-foreground/10">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {facts.map(([label, value]) => (
                <div key={label as string} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="truncate text-sm font-medium">{value || '—'}</dd>
                </div>
              ))}
            </dl>
            {turn != null && (
              <div title={t('rhythmHint')}>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <span className={cn('rail-fill block h-full rounded-full', lapsed ? 'bg-status-warning' : 'bg-primary')} style={{ width: `${Math.min(100, (turn / 1.5) * 100)}%` }} />
                </div>
                <p className={cn('mt-1.5 text-xs', lapsed ? 'font-medium text-status-warning' : 'text-muted-foreground')}>
                  {t('rhythm', { days: Math.round(turn * (care.order_every_days ?? 30)), every: care.order_every_days ?? 30 })}
                </p>
              </div>
            )}
            {care.no_buy_reason && <p className="text-sm"><span className="text-muted-foreground">{t('why')}:</span> {care.no_buy_reason}</p>}
          </div>
        )}
      </section>

      <section className="rise" style={{ animationDelay: '180ms' }}>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-medium">{t('pending')}</h3>
          {canWrite && !adding && <Button variant="ghost" size="sm" onClick={() => setAdding(true)}><Plus />{t('add')}</Button>}
        </div>
        {adding && (
          <form onSubmit={add} className="mb-2 flex flex-wrap items-center gap-2 rounded-xl p-3 ring-1 ring-foreground/10">
            <select name="kind" aria-label={t('kind')} defaultValue="task" className={field}>
              {CARE_KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
            </select>
            <Input name="title" autoFocus required maxLength={200} placeholder={t('what')} aria-label={t('what')} className="min-w-40 flex-1" />
            <input name="due_at" type="date" aria-label={t('due')} className={field} />
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><Checkbox name="waits_on" />{t('onCustomer')}</label>
            <span className="ml-auto flex gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>{t('cancel')}</Button>
              <Button type="submit" size="sm" disabled={busy}>{t('save')}</Button>
            </span>
          </form>
        )}
        {open.length ? (
          <ul className="space-y-1">
            {open.map((i) => {
              const Icon = KIND_ICON[i.kind]
              return (
                <li key={i.id} className="flex items-start gap-3 rounded-lg p-2 hover:bg-muted">
                  <Checkbox className="mt-0.5" checked={false} disabled={!canWrite || busy} onCheckedChange={() => void run(() => moveItem(createClient(), i.id, 'done'))} aria-label={`${t('finish')}: ${i.title}`} />
                  <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{i.title}</span><DueLine item={i} now={now} /></span>
                  <span className={cn('flex shrink-0 items-center gap-1 text-xs', i.kind === 'claim' ? 'text-status-warning' : 'text-muted-foreground')}><Icon className="size-3.5" aria-hidden />{t(`kinds.${i.kind}`)}</span>
                </li>
              )
            })}
          </ul>
        ) : !adding && <p className="text-sm text-muted-foreground">{t('nothing')}</p>}
      </section>
    </>
  )
}
