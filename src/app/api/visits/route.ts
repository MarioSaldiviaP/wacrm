import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { momentAt, VISIT_OUTCOMES, type VisitOutcome } from '@/lib/visits/plan'
import { LOOK_BACK_MS, officeOf, takeStep } from '@/lib/visits/run'
import { bookVisit, closeVisit, openVisit, updateDeal, VISIT_ROW, type VisitRow } from '@/lib/visits/store'
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils'

const t = getT('Api.visits')

const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status })
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

async function read(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null)
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
}

/** One visit of this account, or null. */
async function visitById(db: SupabaseClient, accountId: string, id: unknown): Promise<VisitRow | null> {
  if (typeof id !== 'string' || !isUuid(id)) return null
  const { data, error } = await db
    .from('care_items')
    .select(VISIT_ROW)
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('kind', 'visit')
    .maybeSingle()
  if (error) throw new Error(`visit: ${error.message}`)
  return data as unknown as VisitRow | null
}

/**
 * POST /api/visits  (agent+)
 * { contact_id, title?, day, clock, seller?, seller_phone? }
 *
 * Confirms a visit: a new one or the one the person has open. With visits
 * turned on, the customer gets the message right away.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`visits:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await read(request)
    const db = supabaseAdmin()
    const office = await officeOf(db, accountId)

    const contactId = text(body.contact_id, 40)
    const seller = text(body.seller, 80) || null
    const typedPhone = text(body.seller_phone, 40)
    const phone = parseInternationalPhone(typedPhone)
    const starts = momentAt(text(body.day, 10), text(body.clock, 5), office.zone)
    if (!isUuid(contactId) || !starts || (typedPhone && (!phone || !seller))) return bad(t('invalid'))
    if (starts.getTime() < Date.now() - LOOK_BACK_MS) return bad(t('past'))
    const { data: contact, error } = await db.from('contacts').select('id').eq('id', contactId).eq('account_id', accountId).maybeSingle()
    if (error) throw new Error(`contacts: ${error.message}`)
    if (!contact) return bad(t('notFound'), 404)

    const open = await openVisit(db, accountId, contactId)
    const visit = await bookVisit(db, { accountId, contactId, source: 'team' }, open, {
      title: text(body.title, 200) || open?.title || t('title'),
      starts_at: starts.toISOString(),
      seller,
      seller_phone: phone && `+${phone}`,
      confirmed: true,
    })
    await updateDeal(db, visit, { stage: 'booked' })
    if (office.on && starts.getTime() > Date.now()) await takeStep(db, office, [visit], 'confirm')
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * PATCH /api/visits  (agent+)
 * { id, outcome, reason? }
 *
 * What came of a visit, written down by the team. It ends its steps.
 */
export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = await read(request)
    if (!VISIT_OUTCOMES.includes(body.outcome as VisitOutcome)) return bad(t('invalid'))
    const db = supabaseAdmin()
    const visit = await visitById(db, accountId, body.id)
    if (!visit) return bad(t('notFound'), 404)
    await closeVisit(db, visit, { outcome: body.outcome as VisitOutcome, reason: text(body.reason, 200), by: 'team' })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
