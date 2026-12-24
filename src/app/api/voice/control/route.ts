import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadVoiceConfig, voiceApiKey } from '@/lib/voice/config'
import { CONTROL_TOOLS, controlAgent } from '@/lib/voice/control-agent'
import { createAgent, createTool, getSignedUrl } from '@/lib/voice/elevenlabs'

const t = getT('Api')

/**
 * GET /api/voice/control  (agent+)
 *
 * The address this browser uses to talk to the account's voice control.
 * Connecting to it spends the account's ElevenLabs credits, so viewers
 * don't get one.
 */
export async function GET() {
  try {
    const { accountId } = await requireRole('agent')
    const limit = checkRateLimit(`voice-control:${accountId}`, RATE_LIMITS.voiceControl)
    if (!limit.success) return rateLimitResponse(limit)
    const config = await loadVoiceConfig(supabaseAdmin(), accountId)
    const key = voiceApiKey(config)
    if (!key || !config?.control_agent_id) {
      return NextResponse.json({ error: t('voice.controlOff') }, { status: 409 })
    }
    try {
      return NextResponse.json(
        { url: await getSignedUrl(key, config.control_agent_id) },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    } catch (err) {
      console.error('[voice/control GET]', err instanceof Error ? err.message : err)
      return NextResponse.json({ error: t('voice.unreachable') }, { status: 502 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/voice/control  (admin+)
 *
 * Creates the agent in the account's ElevenLabs workspace. Creating it
 * costs nothing; talking to it does. Asking again keeps the one it has.
 */
export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`voice-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const admin = supabaseAdmin()
    const config = await loadVoiceConfig(admin, accountId)
    const key = voiceApiKey(config)
    if (!key || !config) return NextResponse.json({ error: t('voice.controlNeedsKey') }, { status: 400 })
    if (config.control_agent_id) return NextResponse.json({ ok: true })
    let agentId: string
    try {
      const tools = await Promise.all(CONTROL_TOOLS.map((tool) => createTool(key, tool)))
      agentId = await createAgent(
        key,
        controlAgent(process.env.NEXT_PUBLIC_APP_LOCALE ?? 'en', t('voice.controlName'), tools, config.note_voice_id),
      )
    } catch (err) {
      console.error('[voice/control POST]', err instanceof Error ? err.message : err)
      return NextResponse.json({ error: t('voice.controlFailed') }, { status: 502 })
    }
    const { error } = await admin.from('voice_configs').update({ control_agent_id: agentId }).eq('account_id', accountId)
    if (error) {
      console.error('[voice/control POST]', error.message)
      return NextResponse.json({ error: t('voice.saveFailed') }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
