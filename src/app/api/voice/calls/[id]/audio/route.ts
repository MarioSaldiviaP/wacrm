import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { callAudio } from '@/lib/voice/audio'

/**
 * GET /api/voice/calls/<id>/audio
 *
 * The recording. The id is looked up inside the caller's account first.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { id } = await params
    const notFound = () => NextResponse.json({ error: 'not_found' }, { status: 404 })
    if (!isUuid(id)) return notFound()
    const { data: call } = await supabase
      .from('voice_calls')
      .select('account_id, conversation_id, audio_path, has_audio')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!call?.has_audio) return notFound()
    try {
      return (await callAudio(supabaseAdmin(), call)) ?? notFound()
    } catch (err) {
      console.error('[voice audio]', err instanceof Error ? err.message : err)
      return NextResponse.json({ error: 'unavailable' }, { status: 502 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
