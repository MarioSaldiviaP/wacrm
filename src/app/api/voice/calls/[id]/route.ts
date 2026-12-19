import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { parseDemoPatch } from '@/lib/voice/demo'

const t = getT('Api')

/**
 * PATCH /api/voice/calls/<id>  (agent+)
 *
 * The team's record of the demonstration. That the customer agreed to
 * be shown as a case is an admin's word to give.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { accountId, role } = await requireRole('agent')
    const { id } = await params
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const patch = body && typeof body === 'object' ? parseDemoPatch(body) : null
    if (!isUuid(id) || !patch || Object.keys(patch).length === 0) {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }
    if ('case_authorization' in patch && !hasMinRole(role, 'admin')) {
      return NextResponse.json({ error: t('voice.authorizationAdmin') }, { status: 403 })
    }
    const { data, error } = await supabaseAdmin()
      .from('voice_calls')
      .update(patch)
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
    if (error) {
      console.error('[voice/calls PATCH]', error.message)
      return NextResponse.json({ error: t('voice.recordFailed') }, { status: 500 })
    }
    if (!data || data.length === 0) {
      return NextResponse.json({ error: t('voice.callNotFound') }, { status: 404 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
