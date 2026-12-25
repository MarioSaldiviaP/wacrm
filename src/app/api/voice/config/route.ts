import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadVoiceConfig } from '@/lib/voice/config'
import { isSampleVoice, listAgents, VoiceApiError } from '@/lib/voice/elevenlabs'
import { encrypt } from '@/lib/whatsapp/encryption'

const t = getT('Api')

const bad = (message: string) => NextResponse.json({ error: message }, { status: 400 })

/**
 * GET /api/voice/config
 *
 * Any member: which voice features are on, so the buttons know whether
 * to show. The key and the secret never leave the server, only whether
 * they are set.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const c = await loadVoiceConfig(supabaseAdmin(), accountId)
    if (!c) return NextResponse.json({ configured: false })
    return NextResponse.json({
      configured: true,
      sample: isSampleVoice(),
      id: c.id,
      has_key: !!c.api_key,
      has_webhook_secret: !!c.webhook_secret,
      agent_id: c.agent_id,
      phone_number_id: c.phone_number_id,
      completed_tag_id: c.completed_tag_id,
      outbound_enabled: c.outbound_enabled,
      transcribe_enabled: c.transcribe_enabled,
      note_voice_id: c.note_voice_id,
      has_control_agent: !!c.control_agent_id,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/voice/config  (admin+)
 *
 * Only the fields present in the body change. A new key is checked with
 * ElevenLabs before it is stored.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`voice-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return bad(t('common.invalidRequestBody'))

    const admin = supabaseAdmin()
    const current = await loadVoiceConfig(admin, accountId)
    const patch: Record<string, unknown> = {}

    for (const field of ['agent_id', 'phone_number_id', 'note_voice_id'] as const) {
      if (field in body) {
        const value = body[field]
        patch[field] = typeof value === 'string' && value.trim() ? value.trim() : null
      }
    }
    for (const field of ['outbound_enabled', 'transcribe_enabled'] as const) {
      if (field in body) patch[field] = body[field] === true
    }

    if ('completed_tag_id' in body) {
      const tagId = body.completed_tag_id
      if (tagId) {
        if (typeof tagId !== 'string' || !isUuid(tagId)) return bad(t('voice.tagInvalid'))
        const { data: tag } = await admin
          .from('tags')
          .select('id')
          .eq('id', tagId)
          .eq('account_id', accountId)
          .maybeSingle()
        if (!tag) return bad(t('voice.tagInvalid'))
      }
      patch.completed_tag_id = tagId || null
    }

    if (typeof body.webhook_secret === 'string' && body.webhook_secret.trim()) {
      patch.webhook_secret = encrypt(body.webhook_secret.trim())
    }
    if (typeof body.api_key === 'string' && body.api_key.trim()) {
      const key = body.api_key.trim()
      try {
        await listAgents(key)
      } catch (err) {
        const refused = err instanceof VoiceApiError && [401, 403].includes(err.status)
        return bad(t(refused ? 'voice.keyRefused' : 'voice.unreachable'))
      }
      patch.api_key = encrypt(key)
      // They live in the workspace of the old key.
      Object.assign(patch, { control_agent_id: null, visit_agent_id: null, visit_calls: false })
    }

    const next = { ...current, ...patch }
    if (next.outbound_enabled && !(next.api_key && next.agent_id && next.phone_number_id)) {
      return bad(t('voice.outboundIncomplete'))
    }

    const { error } = await admin
      .from('voice_configs')
      .upsert(
        { ...patch, account_id: accountId, updated_at: new Date().toISOString() },
        { onConflict: 'account_id' },
      )
    if (error) {
      console.error('[voice/config POST]', error.message)
      return NextResponse.json({ error: t('voice.saveFailed') }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
