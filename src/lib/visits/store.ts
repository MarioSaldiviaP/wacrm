import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanReason, dayOf } from '@/lib/clients/care'
import { isAsideStage, type Phase } from '@/lib/pipeline-path'
import { FRESH, VISIT_COLUMNS, VISIT_STAGE, type Visit, type VisitOutcome, type VisitSource } from './plan'

// What gets written down about a visit, whoever says it: the team, the
// assistant or a phone call. Messages, calls and alerts are steps, and
// those are in run.ts.

export interface VisitRow extends Visit {
  id: string
  account_id: string
  contact_id: string
  title: string
}
export const VISIT_ROW = `id, account_id, contact_id, title, status, ${VISIT_COLUMNS}`

/** The visit still in hand, asked for or agreed. The newest, should there be two. */
export async function openVisit(db: SupabaseClient, accountId: string, contactId: string): Promise<VisitRow | null> {
  const { data, error } = await db
    .from('care_items')
    .select(VISIT_ROW)
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('kind', 'visit')
    .in('status', ['todo', 'doing'])
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(`visit: ${error.message}`)
  return ((data ?? [])[0] as unknown as VisitRow | undefined) ?? null
}

export interface Booking {
  title?: string
  /** Null while nobody knows the day and the hour. */
  starts_at: string | null
  seller?: string | null
  seller_phone?: string | null
  /** Only a person of the team confirms. What the assistant writes down is a request. */
  confirmed: boolean
}

/** Writes down when the visit is and who receives them. A new moment starts its steps over. */
export async function bookVisit(
  db: SupabaseClient,
  who: { accountId: string; contactId: string; source: 'team' | 'agent' },
  open: VisitRow | null,
  { confirmed, ...booking }: Booking,
): Promise<VisitRow> {
  const same =
    confirmed && open?.status === 'doing' && !!open.starts_at && !!booking.starts_at &&
    Date.parse(open.starts_at) === Date.parse(booking.starts_at)
  const row = {
    ...booking,
    ...(same ? {} : { ...FRESH, status: confirmed ? 'doing' : 'todo', waits_on: confirmed ? 'customer' : 'us',
      // Whoever asks for an hour is waiting for an answer today.
      due_at: confirmed ? null : dayOf(Date.now()) }),
  }
  const query = open
    ? db.from('care_items').update(row).eq('id', open.id).eq('account_id', who.accountId)
    : db.from('care_items').insert({ ...row, title: booking.title, account_id: who.accountId, contact_id: who.contactId, kind: 'visit', source: who.source })
  const { data, error } = await query.select(VISIT_ROW).single()
  if (error || !data) throw new Error(`visit: ${error?.message ?? 'not saved'}`)
  return data as unknown as VisitRow
}

type VisitRef = Pick<VisitRow, 'id' | 'account_id' | 'contact_id'>

/**
 * What a visit changes in the person's open deal: the stage, only
 * forward, and why they don't buy. Closing it as lost is for a person.
 */
export async function updateDeal(
  db: SupabaseClient,
  visit: VisitRef,
  change: { stage?: keyof typeof VISIT_STAGE; lostReason?: string | null },
) {
  const { data: deals } = await db
    .from('deals')
    .select('id, stage_id, pipeline_id')
    .eq('account_id', visit.account_id)
    .eq('contact_id', visit.contact_id)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .limit(1)
  const deal = (deals ?? [])[0] as { id: string; stage_id: string; pipeline_id: string } | undefined
  if (!deal) return
  const patch: Record<string, string> = {}
  if (change.lostReason) patch.lost_reason = change.lostReason
  if (change.stage) {
    const { data: stages } = await db.from('pipeline_stages').select('id, name, position, phase').eq('pipeline_id', deal.pipeline_id)
    const list = (stages ?? []) as { id: string; name: string; position: number; phase: Phase | null }[]
    const now = list.find((s) => s.id === deal.stage_id)
    const next = list.find((s) => VISIT_STAGE[change.stage!].test(s.name))
    if (now && next && next.id !== now.id && (isAsideStage(now) || next.position > now.position)) patch.stage_id = next.id
  }
  if (Object.keys(patch).length === 0) return
  const { error } = await db.from('deals').update(patch).eq('id', deal.id)
  if (error) console.error('[visits] deal not updated:', error.message)
}

export interface VisitSaid {
  outcome: VisitOutcome
  /** Why, in the few words it is counted by. */
  reason?: string | null
  /** What they said, in a sentence. */
  detail?: string | null
  /** Null when nobody said anything. */
  by: VisitSource | null
}

/** Writes down what came of it. The first word stands, except for the team, who can correct it. */
export async function closeVisit(db: SupabaseClient, visit: VisitRef, { outcome, reason, detail, by }: VisitSaid): Promise<boolean> {
  const why = cleanReason(reason ?? '')
  let query = db
    .from('care_items')
    .update({
      status: 'done',
      done_at: new Date().toISOString(),
      outcome,
      outcome_note: [why, detail?.trim()].filter(Boolean).join(': ').slice(0, 300) || null,
      outcome_by: by,
      problem: null,
    })
    .eq('id', visit.id)
    .eq('account_id', visit.account_id)
  if (by !== 'team') query = query.is('outcome', null)
  const { data, error } = await query.select('id')
  if (error) throw new Error(`visit outcome: ${error.message}`)
  if (!data?.length) return false
  const went = outcome === 'interested' || outcome === 'thinking' || outcome === 'declined'
  await updateDeal(db, visit, {
    stage: went ? 'made' : undefined,
    lostReason: outcome === 'declined' || outcome === 'thinking' ? why : null,
  })
  return true
}
