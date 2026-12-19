import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadVoiceConfig, voiceApiKey } from '@/lib/voice/config'
import { getCallAudio } from '@/lib/voice/elevenlabs'

/**
 * GET /api/voice/calls/<id>/audio
 *
 * The recording, streamed from ElevenLabs with the account's key. The
 * id is looked up inside the caller's account first.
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
      .select('conversation_id, has_audio')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!call?.has_audio) return notFound()
    const key = voiceApiKey(await loadVoiceConfig(supabaseAdmin(), accountId))
    if (!key) return notFound()

    let audio: Response
    try {
      audio = await getCallAudio(key, call.conversation_id)
    } catch (err) {
      console.error('[voice audio]', err instanceof Error ? err.message : err)
      return NextResponse.json({ error: 'unavailable' }, { status: 502 })
    }
    const type = audio.headers.get('content-type') ?? ''
    return new Response(audio.body, {
      headers: {
        'Content-Type': type.startsWith('audio/') ? type : 'audio/mpeg',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
