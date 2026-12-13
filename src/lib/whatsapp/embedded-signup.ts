/**
 * Meta Embedded Signup — connect a WhatsApp number by scanning a QR code.
 *
 * The manual path (Settings → WhatsApp → paste Phone Number ID, WABA ID
 * and a System User token) needs someone who knows their way around
 * Meta Business Manager. Embedded Signup is Meta's official alternative:
 * a popup hosted by Meta where the business owner logs in, picks (or
 * creates) the WhatsApp Business Account and number, and — for a number
 * that already lives on the **WhatsApp Business app** — scans a QR code
 * from the phone. That last flow is "coexistence": the phone keeps
 * working, and the same number becomes reachable through Cloud API.
 *
 * What the popup hands back:
 *
 *   1. `FB.login` callback → a short-lived `code` (30 s) that this
 *      server exchanges for a business access token.
 *   2. A `message` event (`type: 'WA_EMBEDDED_SIGNUP'`) → the
 *      `phone_number_id` and `waba_id` the customer picked, and which
 *      flow finished (`FINISH` vs `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`).
 *
 * After a coexistence onboarding the number is already registered —
 * calling /register would be rejected — and Meta gives 24 hours to
 * request the contact + history sync (`smb_app_data`), once each.
 *
 * Requirements (Meta side): the app needs Facebook Login for Business
 * with an Embedded Signup configuration, and to onboard *other*
 * businesses it must be a Tech Provider / Solution Partner with
 * advanced access. See docs/embedded-signup-qr.md.
 *
 * Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
 */

import { MetaApiError } from './meta-api'
import { metaApiBase, metaApiVersion } from './meta-version'
import { parseAppSecrets } from './webhook-signature'

// ============================================================
// Configuration
// ============================================================

export interface EmbeddedSignupPublicConfig {
  enabled: boolean
  appId: string | null
  configId: string | null
  graphVersion: string
}

interface EnvLike {
  [key: string]: string | undefined
}

const NUMERIC_ID = /^\d{5,25}$/

function cleanId(raw: string | undefined): string | null {
  const value = raw?.trim()
  return value && NUMERIC_ID.test(value) ? value : null
}

/**
 * What the browser needs to open the popup. Nothing here is secret —
 * the app id and configuration id are visible to anyone who loads the
 * page — but the feature only turns on when both are set, plus an app
 * secret to exchange the code with.
 */
export function embeddedSignupPublicConfig(
  env: EnvLike = process.env
): EmbeddedSignupPublicConfig {
  const appId = cleanId(env.META_APP_ID)
  const configId = cleanId(env.META_EMBEDDED_SIGNUP_CONFIG_ID)
  const secret = embeddedSignupAppSecret(env)
  return {
    enabled: !!appId && !!configId && !!secret,
    appId,
    configId,
    graphVersion: metaApiVersion(env.META_API_VERSION),
  }
}

/**
 * The secret of the app named in `META_APP_ID`, used for the code
 * exchange. `META_APP_SECRET` may list several apps' secrets (multi-WABA
 * setup B); the exchange only works with the one that belongs to
 * `META_APP_ID`, so an explicit `META_EMBEDDED_SIGNUP_APP_SECRET` wins
 * and otherwise the first listed secret is used.
 */
export function embeddedSignupAppSecret(env: EnvLike = process.env): string | null {
  const explicit = env.META_EMBEDDED_SIGNUP_APP_SECRET?.trim()
  if (explicit) return explicit
  const listed = parseAppSecrets(env.META_APP_SECRET)
  return listed[0] ?? null
}

// The popup's session event parser lives in embedded-signup-client.ts
// (it runs in the browser); re-exported so server code and tests have
// one import path.
export {
  isFacebookOrigin,
  parseEmbeddedSignupMessage,
  type EmbeddedSignupSession,
} from './embedded-signup-client'

// ============================================================
// Graph calls
// ============================================================

async function metaErrorFrom(response: Response, fallback: string): Promise<MetaApiError> {
  let message = fallback
  let envelope:
    | {
        message?: string
        code?: number
        error_subcode?: number
        type?: string
        fbtrace_id?: string
        error_data?: { details?: string }
      }
    | undefined
  try {
    const data = (await response.json()) as { error?: typeof envelope }
    envelope = data.error
    if (envelope?.message) message = envelope.message
  } catch {
    // not JSON — keep the fallback
  }
  return new MetaApiError(message, {
    code: typeof envelope?.code === 'number' ? envelope.code : null,
    subcode: typeof envelope?.error_subcode === 'number' ? envelope.error_subcode : null,
    type: envelope?.type ?? null,
    fbtraceId: envelope?.fbtrace_id ?? null,
    httpStatus: response.status,
    details: envelope?.error_data?.details ?? null,
  })
}

export interface ExchangeCodeArgs {
  code: string
  appId: string
  appSecret: string
}

/**
 * Exchange the popup's 30-second `code` for the customer's business
 * access token. Server-side only: the app secret never leaves here.
 */
export async function exchangeEmbeddedSignupCode(
  args: ExchangeCodeArgs
): Promise<string> {
  const params = new URLSearchParams({
    client_id: args.appId,
    client_secret: args.appSecret,
    code: args.code,
  })
  const response = await fetch(`${metaApiBase()}/oauth/access_token?${params.toString()}`)
  if (!response.ok) {
    throw await metaErrorFrom(response, `Meta API error: ${response.status}`)
  }
  const data = (await response.json()) as { access_token?: string }
  if (!data.access_token) {
    throw new MetaApiError('Meta returned no access token for the signup code', {
      httpStatus: 502,
    })
  }
  return data.access_token
}

export interface PhonePlatformInfo {
  id: string
  display_phone_number?: string
  verified_name?: string
  /** True when the number is also active on the WhatsApp Business app. */
  is_on_biz_app?: boolean
  /** `CLOUD_API` once onboarding completed. */
  platform_type?: string
}

export async function getPhonePlatformInfo(args: {
  phoneNumberId: string
  accessToken: string
}): Promise<PhonePlatformInfo> {
  const url = `${metaApiBase()}/${args.phoneNumberId}?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type`
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${args.accessToken}` },
  })
  if (!response.ok) {
    throw await metaErrorFrom(response, `Meta API error: ${response.status}`)
  }
  return response.json()
}

export type SmbSyncType = 'smb_app_state_sync' | 'history'

/**
 * Ask Meta to start sending the WhatsApp Business app's contacts
 * (`smb_app_state_sync`) or chat history (`history`) as webhooks.
 *
 * Each can be requested once per onboarding, within 24 hours of it.
 * Contacts must be requested before history.
 */
export async function requestSmbAppDataSync(args: {
  phoneNumberId: string
  accessToken: string
  syncType: SmbSyncType
}): Promise<{ requestId: string | null }> {
  const response = await fetch(`${metaApiBase()}/${args.phoneNumberId}/smb_app_data`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${args.accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      sync_type: args.syncType,
    }),
  })
  if (!response.ok) {
    throw await metaErrorFrom(response, `Meta API error: ${response.status}`)
  }
  const data = (await response.json().catch(() => ({}))) as { request_id?: string }
  return { requestId: data.request_id ?? null }
}

/** A 6-digit two-step PIN for a number registered through the popup. */
export function generateTwoStepPin(
  random: (max: number) => number = (max) => {
    const buf = new Uint32Array(1)
    crypto.getRandomValues(buf)
    return buf[0] % max
  }
): string {
  return String(random(1_000_000)).padStart(6, '0')
}
