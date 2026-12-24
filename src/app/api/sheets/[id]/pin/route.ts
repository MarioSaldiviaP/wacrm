import { NextResponse } from 'next/server'

import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { issuePin, PIN_MINUTES } from '@/lib/sheets/access'
import { refuse } from '@/lib/sheets/door'

/**
 * POST /api/sheets/<id>/pin { personId }  (admin+)
 *
 * A PIN to tell somebody ourselves, when the mail doesn't reach them.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params
    const body = (await request.json().catch(() => null)) as { personId?: unknown } | null
    if (!isUuid(id) || typeof body?.personId !== 'string' || !isUuid(body.personId)) return refuse('not_found', 404)
    const { data: person, error } = await supabase
      .from('sheet_people')
      .select('id, sheet_id, account_id')
      .eq('id', body.personId)
      .eq('sheet_id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw new Error(`sheet_people: ${error.message}`)
    if (!person) return refuse('not_found', 404)
    return NextResponse.json({ pin: await issuePin(supabaseAdmin(), person, true), minutes: PIN_MINUTES })
  } catch (err) {
    return toErrorResponse(err)
  }
}
