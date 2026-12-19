import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadVoiceConfig, voiceApiKey } from '@/lib/voice/config'
import { listAgents, listPhoneNumbers, listVoices } from '@/lib/voice/elevenlabs'

/**
 * GET /api/voice/options  (admin+)
 *
 * The agents, numbers and voices of the account's ElevenLabs workspace,
 * for the settings selects. A list the key has no permission for comes
 * back empty instead of hiding the other two.
 */
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const key = voiceApiKey(await loadVoiceConfig(supabaseAdmin(), accountId))
    if (!key) return NextResponse.json({ agents: [], numbers: [], voices: [] })
    const [agents, numbers, voices] = (
      await Promise.allSettled([listAgents(key), listPhoneNumbers(key), listVoices(key)])
    ).map((r) => (r.status === 'fulfilled' ? r.value : []))
    return NextResponse.json({ agents, numbers, voices })
  } catch (err) {
    return toErrorResponse(err)
  }
}
