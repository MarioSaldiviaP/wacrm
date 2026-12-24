import { NextResponse } from 'next/server'

import { getT } from '@/lib/i18n/translate'
import { issuePin, readEmail } from '@/lib/sheets/access'
import { atTheDoor, refuse, type Params } from '@/lib/sheets/door'
import { knock, mailPin, tellTeam } from '@/lib/sheets/portal'

const t = getT('Sheet')

/**
 * POST /api/r/<slug>/pin { email, via? }
 *
 * Sends a PIN to an email. It answers the same whether we knew the
 * address or not.
 */
export async function POST(request: Request, context: Params) {
  const door = await atTheDoor(request, context, 'pin', 12)
  if (door instanceof NextResponse) return door
  const { db, sheet } = door
  const body = (await request.json().catch(() => null)) as { email?: unknown; via?: unknown } | null
  const email = readEmail(body?.email)
  if (!email) return refuse('email', 400)

  const person = await knock(db, sheet, email, body?.via)
  const pin = await issuePin(db, person)
  if (!pin) return refuse('wait', 429)
  try {
    await mailPin(email, pin, `${process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(request.url).origin}/r/${sheet.slug}`, sheet.content.brand)
  } catch (err) {
    console.error('[sheet pin]', err instanceof Error ? err.message : err)
    // Somebody is at the door: the team can give them one from the page of the call.
    await tellTeam(db, sheet, person, t('crm.waits', { who: person.name || email }), email)
    return refuse('mail', 502)
  }
  return NextResponse.json({ ok: true })
}
