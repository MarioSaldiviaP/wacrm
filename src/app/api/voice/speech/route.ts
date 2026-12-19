import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadVoiceConfig, voiceApiKey } from '@/lib/voice/config'
import { synthesizeSpeech } from '@/lib/voice/elevenlabs'

const t = getT('Api')

/** About a minute of speech. */
const MAX_CHARS = 1000

/**
 * POST /api/voice/speech  (agent+)  { text }
 *
 * Returns the text read aloud, as MP3. Sends nothing: the composer
 * shows it as a draft the person listens to before sending.
 */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await request.json().catch(() => null)) as { text?: unknown } | null
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > MAX_CHARS) {
      return NextResponse.json(
        { error: t('voice.noteLength', { max: MAX_CHARS }) },
        { status: 400 },
      )
    }
    const config = await loadVoiceConfig(supabaseAdmin(), accountId)
    const key = voiceApiKey(config)
    if (!key || !config?.note_voice_id) {
      return NextResponse.json({ error: t('voice.noteOff') }, { status: 403 })
    }
    const limit = checkRateLimit(`voice-note:${accountId}`, RATE_LIMITS.voiceNote)
    if (!limit.success) return rateLimitResponse(limit)
    try {
      const audio = await synthesizeSpeech(key, config.note_voice_id, text)
      return new Response(audio, { headers: { 'Content-Type': 'audio/mpeg' } })
    } catch (err) {
      console.error('[voice/speech]', err instanceof Error ? err.message : err)
      return NextResponse.json({ error: t('voice.noteFailed') }, { status: 502 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
