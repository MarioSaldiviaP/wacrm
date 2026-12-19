import { NextResponse } from 'next/server'
import { findOrCreateContact } from '@/lib/api/v1/contacts'
import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { BRIEF_FIELDS, confirmationFor, missingFields, type CallBrief } from '@/lib/voice/brief'
import { loadVoiceConfig, voiceApiKey } from '@/lib/voice/config'
import { startOutboundCall, VoiceApiError } from '@/lib/voice/elevenlabs'
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils'

const t = getT('Api')

/** A call to the same contact is refused while one may still be going. */
const REDIAL_GUARD_MS = 2 * 60_000

const fail = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status })

/**
 * POST /api/voice/calls  (admin+)
 * { request_id, confirmation, nombre, phone, empresa, origen, escenario, objetivo }
 *
 * Rings a real person and costs money. Refused unless an admin turned
 * outgoing calls on. `confirmation` is the end of the number, typed by
 * the person for this call; `request_id` is one per card, so a repeated
 * request never dials twice.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const brief = Object.fromEntries(
      BRIEF_FIELDS.map((key) => {
        const value = body?.[key]
        return [key, typeof value === 'string' ? value.trim().slice(0, 1500) : '']
      }),
    ) as CallBrief
    const requestId = body?.request_id
    if (typeof requestId !== 'string' || !isUuid(requestId) || missingFields(brief).length > 0) {
      return fail(t('voice.callInvalid'), 400)
    }
    const phone = `+${parseInternationalPhone(brief.phone)}`
    if (body?.confirmation !== confirmationFor(phone)) {
      return fail(t('voice.notConfirmed'), 400)
    }

    const admin = supabaseAdmin()
    const config = await loadVoiceConfig(admin, accountId)
    const apiKey = voiceApiKey(config)
    if (!config?.outbound_enabled || !apiKey || !config.agent_id || !config.phone_number_id) {
      return fail(t('voice.outboundOff'), 403)
    }
    const limit = checkRateLimit(`voice-call:${accountId}`, RATE_LIMITS.voiceCall)
    if (!limit.success) return rateLimitResponse(limit)

    const { id: contactId } = await findOrCreateContact(admin, accountId, userId, {
      phone,
      name: brief.nombre,
      company: brief.empresa,
    })

    // ponytail: check-then-insert. Two people launching two cards for the
    // same contact in the same instant both pass; add a lock if it happens.
    const { data: active, error: activeError } = await admin
      .from('voice_calls')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .eq('status', 'started')
      .gte('created_at', new Date(Date.now() - REDIAL_GUARD_MS).toISOString())
      .limit(1)
    if (activeError) return fail(t('voice.callFailed'), 500)
    if (active && active.length > 0) return fail(t('voice.callInProgress'), 409)

    // The row goes in before dialing. (account_id, conversation_id) is
    // unique, so of two identical requests only one gets past here.
    const placeholder = `request:${requestId}`
    const { error: insertError } = await admin.from('voice_calls').insert({
      account_id: accountId,
      contact_id: contactId,
      conversation_id: placeholder,
      phone,
      status: 'started',
      started_by: userId,
      scenario: brief.escenario,
      objective: brief.objetivo,
    })
    if (insertError) {
      if (insertError.code === '23505') return fail(t('voice.callInProgress'), 409)
      console.error('[voice/calls POST]', insertError.message)
      return fail(t('voice.callFailed'), 500)
    }
    const update = (patch: Record<string, unknown>) =>
      admin
        .from('voice_calls')
        .update(patch)
        .eq('account_id', accountId)
        .eq('conversation_id', placeholder)

    let conversationId: string
    try {
      conversationId = await startOutboundCall(apiKey, {
        agentId: config.agent_id,
        phoneNumberId: config.phone_number_id,
        toNumber: phone,
        // Every variable is sent: one left out would be read from the
        // agent's defaults, which hold somebody else's data.
        variables: {
          nombre: brief.nombre,
          empresa: brief.empresa,
          origen: brief.origen,
          rubro: `${brief.escenario}\n${brief.objetivo}`,
          fecha_registro: '',
          whatsapp: phone,
        },
      })
    } catch (err) {
      console.error('[voice/calls POST]', err instanceof Error ? err.message : err)
      // A 4xx is a refusal. On a timeout or a 5xx the phone may be
      // ringing, so the row stays "started" and holds back a redial.
      const refused = err instanceof VoiceApiError && err.status < 500
      if (refused) await update({ status: 'failed', failure_reason: 'unknown' })
      return fail(t(refused ? 'voice.callFailed' : 'voice.callUncertain'), 502)
    }

    const { error } = await update({ conversation_id: conversationId })
    // The phone is already ringing: report success. The webhook saves
    // the call under its own id when it ends.
    if (error) console.error('[voice/calls POST] id not saved:', error.message)
    return NextResponse.json({ ok: true, contact_id: contactId })
  } catch (err) {
    return toErrorResponse(err)
  }
}
