import { NextResponse } from 'next/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import {
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from '@/lib/whatsapp/meta-api'
import {
  explainMetaError,
  metaErrorPayload,
  type MetaConnectStep,
  type MetaErrorContext,
} from '@/lib/whatsapp/meta-error-explain'
import {
  embeddedSignupAppSecret,
  embeddedSignupPublicConfig,
  exchangeEmbeddedSignupCode,
  generateTwoStepPin,
  getPhonePlatformInfo,
  requestSmbAppDataSync,
} from '@/lib/whatsapp/embedded-signup'
import { isNumericMetaId } from '@/lib/whatsapp/waba-pairing'
import { encrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

// The code exchange, verification, subscription and sync requests are
// sequential Graph calls; give them headroom beyond the default.
export const maxDuration = 60

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return _adminClient
}

function metaFailure(err: unknown, step: MetaConnectStep, ctx: MetaErrorContext) {
  const explained = explainMetaError(err, step, ctx)
  console.error(`[whatsapp/embedded-signup] Meta ${step} failed:`, explained.metaMessage, {
    code: explained.code,
    subcode: explained.subcode,
    fbtrace_id: explained.fbtraceId,
  })
  return NextResponse.json(
    { error: explained.summary, meta: metaErrorPayload(explained) },
    { status: explained.httpStatus },
  )
}

/**
 * GET /api/whatsapp/embedded-signup
 *
 * What the settings page needs to decide whether to show the "Connect
 * with QR" card and to open Meta's popup: the app id, the Embedded
 * Signup configuration id and the Graph version. None of it is secret.
 */
export async function GET() {
  try {
    await requireRole('admin')
    const config = embeddedSignupPublicConfig()
    return NextResponse.json({
      enabled: config.enabled,
      app_id: config.enabled ? config.appId : null,
      config_id: config.enabled ? config.configId : null,
      graph_version: config.graphVersion,
    })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error in embedded-signup GET:', error)
    return NextResponse.json({ error: t('common.internalServerError') }, { status: 500 })
  }
}

/**
 * POST /api/whatsapp/embedded-signup
 *
 * Finishes an Embedded Signup session: exchanges the popup's `code`
 * for the business token, checks the number, subscribes the WABA to
 * this app, registers the number when it is a fresh Cloud API number,
 * and — for a WhatsApp Business app number (QR flow) — requests the
 * one-time contacts + history sync. The token is stored encrypted,
 * exactly like one pasted into the manual form.
 *
 * Body: { code, phone_number_id, waba_id, coexistence?: boolean }
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const publicConfig = embeddedSignupPublicConfig()
    const appSecret = embeddedSignupAppSecret()
    if (!publicConfig.enabled || !publicConfig.appId || !appSecret) {
      return NextResponse.json(
        { error: t('whatsappConfig.embeddedSignupNotConfigured') },
        { status: 503 }
      )
    }

    const body = await request.json().catch(() => null)
    const code = typeof body?.code === 'string' ? body.code.trim() : ''
    const phoneNumberId =
      typeof body?.phone_number_id === 'string' ? body.phone_number_id.trim() : ''
    const wabaId = typeof body?.waba_id === 'string' ? body.waba_id.trim() : ''
    const claimedCoexistence = body?.coexistence === true

    if (!code || !isNumericMetaId(phoneNumberId) || !isNumericMetaId(wabaId)) {
      return NextResponse.json(
        { error: t('whatsappConfig.embeddedSignupIncomplete') },
        { status: 400 }
      )
    }
    const metaCtx: MetaErrorContext = { phoneNumberId, wabaId }

    // Same guard as the manual form: one number, one account (issue #136).
    const { data: claimed, error: claimedError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('account_id')
      .eq('phone_number_id', phoneNumberId)
      .neq('account_id', accountId)
      .maybeSingle()
    if (claimedError) {
      console.error('Error checking phone_number_id ownership:', claimedError)
      return NextResponse.json({ error: t('whatsappConfig.validateFailed') }, { status: 500 })
    }
    if (claimed) {
      return NextResponse.json(
        { error: t('whatsappConfig.numberLinkedElsewhere') },
        { status: 409 }
      )
    }

    // 1. code → business token. The code lives 30 seconds, so this is
    //    first; everything after it can take its time.
    let accessToken: string
    try {
      accessToken = await exchangeEmbeddedSignupCode({
        code,
        appId: publicConfig.appId,
        appSecret,
      })
    } catch (err) {
      console.error(
        '[whatsapp/embedded-signup] code exchange failed:',
        err instanceof Error ? err.message : err
      )
      return NextResponse.json(
        { error: t('whatsappConfig.embeddedSignupExchangeFailed') },
        { status: 400 }
      )
    }

    // 2. The number must resolve with that token.
    let phoneInfo
    try {
      phoneInfo = await verifyPhoneNumber({ phoneNumberId, accessToken })
    } catch (err) {
      return metaFailure(err, 'verify_number', metaCtx)
    }

    // Trust Meta over the browser for "is this a phone-app number":
    // it decides whether /register must be skipped.
    let coexistence = claimedCoexistence
    try {
      const platform = await getPhonePlatformInfo({ phoneNumberId, accessToken })
      if (typeof platform.is_on_biz_app === 'boolean') coexistence = platform.is_on_biz_app
    } catch (err) {
      console.warn(
        '[whatsapp/embedded-signup] platform lookup failed, using the popup result:',
        err instanceof Error ? err.message : err
      )
    }

    // 3. Subscribe the WABA to this app — without it nothing is delivered.
    try {
      await subscribeWabaToApp({ wabaId, accessToken })
    } catch (err) {
      return metaFailure(err, 'subscribe_waba', metaCtx)
    }
    const nowIso = new Date().toISOString()

    // 4. Registration. A phone-app number is already registered (Meta
    //    rejects /register for it). A fresh number needs /register with
    //    a two-step PIN; the PIN is generated here and returned once so
    //    the owner can keep it.
    let registeredAt: string | null = coexistence ? nowIso : null
    let registrationError: string | null = null
    let generatedPin: string | null = null
    if (!coexistence) {
      const pin = generateTwoStepPin()
      try {
        await registerPhoneNumber({ phoneNumberId, accessToken, pin })
        registeredAt = nowIso
        generatedPin = pin
      } catch (err) {
        const explained = explainMetaError(err, 'register', metaCtx)
        registrationError = explained.summary
        console.error('[whatsapp/embedded-signup] /register failed:', explained.metaMessage)
      }
    }

    // 5. Persist (encrypted), keeping any verify token already saved.
    const { data: existing } = await supabase
      .from('whatsapp_config')
      .select('id, verify_token, phone_number_id, coexistence_sync_requested_at')
      .eq('account_id', accountId)
      .maybeSingle()

    let encryptedAccessToken: string
    try {
      encryptedAccessToken = encrypt(accessToken)
    } catch (err) {
      console.error('Encryption failed:', err instanceof Error ? err.message : err)
      return NextResponse.json({ error: t('whatsappConfig.encryptFailed') }, { status: 500 })
    }

    const sameNumber = existing?.phone_number_id === phoneNumberId
    const baseRow = {
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
      access_token: encryptedAccessToken,
      verify_token: existing?.verify_token ?? null,
      status: registrationError ? 'disconnected' : 'connected',
      connected_at: registrationError ? null : nowIso,
      registered_at: registrationError ? null : registeredAt,
      subscribed_apps_at: nowIso,
      last_registration_error: registrationError,
      onboarding_method: coexistence ? 'coexistence' : 'embedded_signup',
      coexistence_sync_requested_at: sameNumber
        ? (existing?.coexistence_sync_requested_at ?? null)
        : null,
      // A different app may sign this account's webhooks now.
      app_secret_binding: null,
      updated_at: nowIso,
    }

    const write = existing
      ? await supabaseAdmin().from('whatsapp_config').update(baseRow).eq('account_id', accountId)
      : await supabaseAdmin()
          .from('whatsapp_config')
          .insert({ account_id: accountId, user_id: userId, ...baseRow })
    if (write.error) {
      console.error('Error saving whatsapp_config from Embedded Signup:', write.error)
      return NextResponse.json({ error: t('whatsappConfig.saveFailed') }, { status: 500 })
    }

    // 6. Phone-app number: ask for the address book, then the history.
    //    Once per onboarding — skipped when already requested for this
    //    number. Never fatal: live messages flow either way.
    let sync: { contacts: boolean; history: boolean; error: string | null } | null = null
    if (coexistence && !baseRow.coexistence_sync_requested_at) {
      sync = { contacts: false, history: false, error: null }
      try {
        await requestSmbAppDataSync({ phoneNumberId, accessToken, syncType: 'smb_app_state_sync' })
        sync.contacts = true
        await requestSmbAppDataSync({ phoneNumberId, accessToken, syncType: 'history' })
        sync.history = true
      } catch (err) {
        sync.error = err instanceof Error ? err.message : 'sync request failed'
        console.warn('[whatsapp/embedded-signup] smb_app_data sync request failed:', sync.error)
      }
      if (sync.contacts || sync.history) {
        await supabaseAdmin()
          .from('whatsapp_config')
          .update({ coexistence_sync_requested_at: new Date().toISOString() })
          .eq('account_id', accountId)
      }
    }

    return NextResponse.json({
      success: !registrationError,
      saved: true,
      registered: registeredAt != null && !registrationError,
      coexistence,
      registration_error: registrationError,
      // Shown once in the UI; not stored anywhere.
      two_step_pin: generatedPin,
      sync,
      phone_info: phoneInfo,
    })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error in embedded-signup POST:', error)
    return NextResponse.json({ error: t('common.internalServerError') }, { status: 500 })
  }
}
