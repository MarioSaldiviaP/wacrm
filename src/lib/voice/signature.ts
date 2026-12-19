import crypto from 'node:crypto'

/** Same window ElevenLabs' own SDK allows. */
const TOLERANCE_SECONDS = 30 * 60

/**
 * Checks the `ElevenLabs-Signature: t=<unix>,v0=<hex>` header: an
 * HMAC-SHA256 of `<t>.<raw body>` with the webhook's secret.
 */
export function verifyVoiceSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  if (!header || !secret) return false
  const parts = header.split(',').map((p) => p.trim())
  const timestamp = parts.find((p) => p.startsWith('t='))?.slice(2)
  const signature = parts.find((p) => p.startsWith('v0='))?.slice(3)
  if (!timestamp || !/^\d+$/.test(timestamp) || !signature) return false
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest()
  const given = Buffer.from(signature, 'hex')
  return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}
