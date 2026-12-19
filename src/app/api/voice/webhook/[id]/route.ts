import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/v1/pagination'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { applyVoiceEvent } from '@/lib/voice/call-event'
import type { VoiceConfigRow } from '@/lib/voice/config'
import { verifyVoiceSignature } from '@/lib/voice/signature'
import { decrypt } from '@/lib/whatsapp/encryption'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

// Adding the tag runs the account's automations before answering.
export const maxDuration = 60

/**
 * POST /api/voice/webhook/<voice_configs.id>
 *
 * ElevenLabs calls it when a phone call ends. The id in the address
 * says which account it is for; the signature, made with that account's
 * own secret, proves it. Processed before answering, so a database
 * failure is a 500 that ElevenLabs can retry.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const unauthorized = () => NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!isUuid(id)) return unauthorized()

  const rawBody = await readCappedBody(request)
  if (rawBody === null) {
    return NextResponse.json({ error: 'too_large' }, { status: 413 })
  }

  try {
    const admin = supabaseAdmin()
    const { data, error } = await admin
      .from('voice_configs')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(`voice_configs: ${error.message}`)
    const config = data as VoiceConfigRow | null
    if (
      !config?.webhook_secret ||
      !verifyVoiceSignature(
        rawBody,
        request.headers.get('elevenlabs-signature'),
        decrypt(config.webhook_secret),
      )
    ) {
      return unauthorized()
    }

    let payload: unknown
    try {
      payload = JSON.parse(rawBody)
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 })
    }
    const result = await applyVoiceEvent(admin, config, payload)
    return NextResponse.json({ ok: true, result })
  } catch (err) {
    console.error('[voice webhook]', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'internal_error' }, { status: 500 })
  }
}
