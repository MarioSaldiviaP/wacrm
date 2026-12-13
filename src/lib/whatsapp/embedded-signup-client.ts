/**
 * Client-safe half of Embedded Signup (see embedded-signup.ts for the
 * overview): parsing the `message` event Meta's popup posts to the
 * page that opened it. Kept free of server imports so the settings
 * card can bundle it.
 */

// ============================================================
// Popup session event
// ============================================================

/** Finish events that carry a usable phone number + WABA. */
const FINISH_EVENTS = new Set([
  'FINISH',
  'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
])

/** Finish events we recognise but cannot connect a number from. */
const FINISH_WITHOUT_NUMBER = new Set([
  'FINISH_ONLY_WABA',
  'FINISH_OBO_MIGRATION',
  'FINISH_GRANT_ONLY_API_ACCESS',
])

export type EmbeddedSignupSession =
  | {
      kind: 'finished'
      phoneNumberId: string
      wabaId: string
      businessId: string | null
      /** True when the number came from the WhatsApp Business app (QR flow). */
      coexistence: boolean
    }
  | { kind: 'finished_without_number'; event: string }
  | { kind: 'cancelled'; step: string | null }
  | { kind: 'error'; message: string; code: string | null }

/**
 * Parse the `message` event Meta's popup posts to the opener.
 *
 * Returns null for anything that is not an Embedded Signup session
 * event — the Facebook SDK posts plenty of unrelated messages on the
 * same channel, and `event.data` is not always JSON.
 */
export function parseEmbeddedSignupMessage(
  origin: string,
  rawData: unknown
): EmbeddedSignupSession | null {
  if (!isFacebookOrigin(origin)) return null

  let payload: unknown = rawData
  if (typeof rawData === 'string') {
    try {
      payload = JSON.parse(rawData)
    } catch {
      return null
    }
  }
  if (!payload || typeof payload !== 'object') return null
  const message = payload as {
    type?: unknown
    event?: unknown
    data?: Record<string, unknown>
  }
  if (message.type !== 'WA_EMBEDDED_SIGNUP') return null

  const event = typeof message.event === 'string' ? message.event : ''
  const data = message.data && typeof message.data === 'object' ? message.data : {}

  const errorMessage = asString(data.error_message)
  if (event === 'ERROR' || errorMessage) {
    return {
      kind: 'error',
      message: errorMessage ?? 'Embedded Signup reported an error',
      code: asString(data.error_code) ?? asString(data.error_id),
    }
  }

  if (FINISH_EVENTS.has(event)) {
    const phoneNumberId = asString(data.phone_number_id)
    const wabaId = asString(data.waba_id)
    if (!phoneNumberId || !wabaId) {
      return { kind: 'finished_without_number', event }
    }
    return {
      kind: 'finished',
      phoneNumberId,
      wabaId,
      businessId: asString(data.business_id),
      coexistence: event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    }
  }

  if (FINISH_WITHOUT_NUMBER.has(event)) {
    return { kind: 'finished_without_number', event }
  }

  if (event === 'CANCEL') {
    return { kind: 'cancelled', step: asString(data.current_step) }
  }

  return null
}

/**
 * `https://www.facebook.com`, `https://web.facebook.com`, … but not
 * `https://facebook.com.evil.example` or `https://notfacebook.com`.
 */
export function isFacebookOrigin(origin: string): boolean {
  let host: string
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:') return false
    host = url.hostname
  } catch {
    return false
  }
  return host === 'facebook.com' || host.endsWith('.facebook.com')
}

function asString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}
