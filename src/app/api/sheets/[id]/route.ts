import { NextResponse } from 'next/server'

import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { readEmail } from '@/lib/sheets/access'
import { refuse } from '@/lib/sheets/door'
import { setOwner } from '@/lib/sheets/portal'
import { readSheet } from '@/lib/sheets/sheet'
import { withMeeting } from '@/lib/sheets/write'

/**
 * PATCH /api/sheets/<id> { live?, meeting?, owner? }  (admin+)
 *
 * Turns the link on or off, puts the next step on a day (null takes it
 * out) and says which email took the call.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params
    if (!isUuid(id)) return refuse('not_found', 404)
    const { data, error } = await supabase
      .from('call_sheets')
      .select('id, account_id, content, call:voice_calls(contact:contacts(id, name, phone))')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw new Error(`call_sheets: ${error.message}`)
    if (!data) return refuse('not_found', 404)

    const body = ((await request.json().catch(() => null)) ?? {}) as { live?: unknown; meeting?: unknown; owner?: unknown }
    const db = supabaseAdmin()
    if (body.owner !== undefined) {
      const email = readEmail(body.owner)
      if (!email) return refuse('email', 400)
      const { call } = data as unknown as { call: { contact: { id: string; name: string | null; phone: string | null } | null } | null }
      await setOwner(db, data, email, call?.contact ?? null)
    }
    const patch: Record<string, unknown> = {}
    if (typeof body.live === 'boolean') patch.live = body.live
    if (body.meeting !== undefined) {
      const at = typeof body.meeting === 'string' ? Date.parse(body.meeting) : null
      if (Number.isNaN(at)) return refuse('meeting', 400)
      patch.content = withMeeting(readSheet(data.content), at === null ? null : new Date(at).toISOString())
    }
    if (Object.keys(patch).length) {
      const { error: lost } = await db.from('call_sheets').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
      if (lost) throw new Error(`call_sheets: ${lost.message}`)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
