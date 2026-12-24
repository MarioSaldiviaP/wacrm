import type { SupabaseClient } from '@supabase/supabase-js'
import { loadVoiceConfig, voiceApiKey } from './config'
import { getCallAudio } from './elevenlabs'

export const AUDIO_BUCKET = 'call-audio'
/** As long as a session at the client's link: moving along the recording asks for it again. */
const LINK_SECONDS = 8 * 3600

/**
 * The recording of a call, from wherever it is kept: our own storage, or
 * streamed from ElevenLabs with the account's key. Whoever asks for it was
 * checked before.
 */
export async function callAudio(
  admin: SupabaseClient,
  call: { account_id: string; conversation_id: string; audio_path: string | null },
): Promise<Response | null> {
  if (call.audio_path) {
    const { data, error } = await admin.storage.from(AUDIO_BUCKET).createSignedUrl(call.audio_path, LINK_SECONDS)
    if (error) throw new Error(`call audio: ${error.message}`)
    return new Response(null, { status: 302, headers: { Location: data.signedUrl, 'Cache-Control': 'private, no-store' } })
  }
  const key = voiceApiKey(await loadVoiceConfig(admin, call.account_id))
  if (!key) return null
  const audio = await getCallAudio(key, call.conversation_id)
  const type = audio.headers.get('content-type') ?? ''
  return new Response(audio.body, {
    headers: {
      'Content-Type': type.startsWith('audio/') ? type : 'audio/mpeg',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

/** Keeps our own copy: it can be played from any point, and lasts as long as we want. */
export async function keepAudio(admin: SupabaseClient, call: { id: string; account_id: string; conversation_id: string; audio_path: string | null; has_audio: boolean }) {
  if (call.audio_path || !call.has_audio) return
  const key = voiceApiKey(await loadVoiceConfig(admin, call.account_id))
  if (!key) return
  const audio = await getCallAudio(key, call.conversation_id)
  const type = audio.headers.get('content-type')?.split(';')[0] ?? ''
  const contentType = type.startsWith('audio/') ? type : 'audio/mpeg'
  const path = `${call.account_id}/${call.id}`
  const { error } = await admin.storage.from(AUDIO_BUCKET).upload(path, await audio.arrayBuffer(), { contentType, upsert: true })
  if (error) throw new Error(`call audio: ${error.message}`)
  const { error: lost } = await admin.from('voice_calls').update({ audio_path: path }).eq('id', call.id)
  if (lost) throw new Error(`voice_calls: ${lost.message}`)
}
